/**
 * OPSİYON ŞEFİ sunucu motoru (yalnız simülasyon — emir ucu yok). v1.1: otomatik işlemler Engine/BOGA Şef kaydını saniyesi saniyesine izler (followEngine);
 * 3 sn'de bir canlı Tradier primiyle açık işlemlerin değerini ve elle alınanların çıkışını izler.
 *   opsefi:state          → {on, qty (elle alış adedi), since}
 *   opsefi:day:YYYY-AA-GG → günün işlemleri ve günlüğü
 * Elle alış o anki SATICI fiyatından, satış ALICI fiyatından. Engine kaydı yalnız OKUNUR;
 * prim istemcisi ayrıdır: buradaki hata ya da duraklama diğer sistemleri etkilemez. Ortak kota azalınca önce bu sayfa yavaşlar.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { isTradingDay, nyParts, rthCloseMinOf } from "../spyengine/core";
import { occSymbol } from "../spyengine/tradier";
import { chiefNow } from "../spyengine/followStore";
import { pctOf, statOf, type ExitWhy, type HTrade } from "../hunter/engine";
import { barsOf } from "../hunter/feed";
import { CHEF, CHEF_VERSION, CHEF_VERSION_DATE, followEngine, heldOf, openNet, outPx, sellPart, stepChef, type ChefTrade, type Side } from "./engine";

const PRE = process.platform === "linux" ? "opsefi" : "opsefidev";
/** varsayım: kontrat ve yön başına ücret ($), Hunter ile aynı */
export const CHEF_FEE = 0.05;
const SIDES: Side[] = ["CALL", "PUT"];

interface Quote { bid: number | null; ask: number | null; last: number | null; t: number }
export interface ChefState { on: boolean; /** elle alış adedi; otomatik işlemde adet Engine'inkidir */ qty: number; since: number }
export interface ChefLog { t: number; text: string }
interface Day { date: string; trades: ChefTrade[]; log: ChefLog[] }
interface Mem { st: ChefState | null; day: Day | null; past: ChefTrade[]; q: Record<string, Quote>; qAt: number; dirty: boolean; stDirty: boolean; err: string | null; feedErr: string | null; left: number | null; pausedUntil: number; nextQ: number; chain: Promise<unknown>; timer?: NodeJS.Timeout }
const G = globalThis as typeof globalThis & { __optchef?: Mem };
const M = (G.__optchef ??= { st: null, day: null, past: [], q: {}, qAt: 0, dirty: false, stDirty: false, err: null, feedErr: null, left: null, pausedUntil: 0, nextQ: 0, chain: Promise.resolve() });

const sec = () => Math.floor(Date.now() / 1000);
const lock = <T>(fn: () => Promise<T>): Promise<T> => { const p = M.chain.then(fn, fn); M.chain = p.catch(() => undefined); return p; };
const usd = (v: number) => `$${v.toFixed(2)}`;
const pc = (v: number) => `${v < 0 ? "−" : "+"}%${Math.abs(v * 100).toFixed(1)}`;
const say = (text: string) => { const l = (M.day as Day).log; l.push({ t: sec(), text }); if (l.length > 300) l.splice(0, l.length - 300); M.dirty = true; };
const num = (v: unknown) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

async function quotes(syms: string[]): Promise<Record<string, Quote>> {
  const token = process.env.TRADIER_TOKEN?.trim();
  if (!token) { M.feedErr = "Opsiyon verisi anahtarı tanımlı değil"; return {}; }
  if (Date.now() < M.pausedUntil) return {};
  try {
    const r = await fetch(`https://api.tradier.com/v1/markets/quotes?${new URLSearchParams({ symbols: [...new Set(syms)].join(","), greeks: "false" })}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(5000) });
    M.left = num(r.headers.get("x-ratelimit-available"));
    if (!r.ok) { M.feedErr = `Tradier HTTP ${r.status}`; M.pausedUntil = Date.now() + (r.status === 401 ? 300_000 : 15_000); return {}; }
    const j = (await r.json()) as { quotes?: { quote?: unknown } }, raw = j.quotes?.quote, out: Record<string, Quote> = {};
    for (const q of (Array.isArray(raw) ? raw : raw ? [raw] : []) as Record<string, unknown>[])
      out[String(q.symbol)] = { bid: num(q.bid), ask: num(q.ask), last: num(q.last), t: Math.max(num(q.bid_date) ?? 0, num(q.ask_date) ?? 0) / 1000 };
    M.feedErr = null;
    return out;
  } catch (e) { M.feedErr = `Tradier ${e instanceof Error ? e.name : "hata"}`; return {}; }
}

async function write(key: string, value: unknown): Promise<void> {
  const { error } = await supabaseAdmin.from("shared_store").upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(`Opsiyon Şefi kaydı yazılamadı: ${error.message}`);
}
const save = async () => {
  if (M.stDirty) { await write(`${PRE}:state`, M.st); M.stDirty = false; }
  if (M.dirty) { const d = M.day as Day; await write(`${PRE}:day:${d.date}`, d); M.dirty = false; }
};

async function ensure(now: number): Promise<{ st: ChefState; day: Day }> {
  const date = nyParts(now).ymd;
  if (!M.st) {
    const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", `${PRE}:state`).maybeSingle();
    if (error) throw new Error(`Opsiyon Şefi ayarı okunamadı: ${error.message}`);
    M.st = (data?.value as ChefState | undefined) ?? { on: true, qty: 1, since: 0 };
  }
  if (M.day?.date !== date) {
    if (M.day) await save();
    const { data, error } = await supabaseAdmin.from("shared_store").select("key,value").like("key", `${PRE}:day:%`).order("key", { ascending: false }).limit(130);
    if (error) throw new Error(`Opsiyon Şefi geçmişi okunamadı: ${error.message}`);
    const days = (data ?? []).map((r) => r.value as Day);
    M.past = days.filter((d) => d.date < date).sort((a, b) => a.date.localeCompare(b.date)).flatMap((d) => d.trades.filter((t) => t.out));
    M.day = days.find((d) => d.date === date) ?? { date, trades: [], log: [] };
    M.q = {}; M.qAt = 0;
  }
  return { st: M.st, day: M.day as Day };
}

function close(t: ChefTrade, x: { why: ExitWhy; px: number; text: string }, now: number): void {
  t.out = { at: now, px: x.px, why: x.why, under: M.q.SPY?.last ?? t.under, text: x.text };
  say(`${t.side} ${t.strike} kapandı: ${x.why} · ${usd(t.entry)} → ${usd(x.px)} (${pc(pctOf(t, x.px))}) · ${x.text}`);
}

/** izlenen dört kontrat: ATM ve OTM1, iki yön */
const legsOf = (spot: number, date: string) => SIDES.flatMap((side) => ([0, 1] as const).map((otm) => { const strike = Math.round(spot) + (side === "CALL" ? otm : -otm); return { side, otm, strike, occ: occSymbol("SPY", date, side, strike) }; }));

/** alış; alınamazsa nedenini döner */
async function enter(side: Side, strike: number, sig: number): Promise<string | null> {
  const { qty } = M.st as ChefState, d = M.day as Day, occ = occSymbol("SPY", d.date, side, strike), name = `${side} ${strike}`;
  const fail = (why: string) => { say(`${name} elle alış: alınmadı, ${why}`); return `Alınmadı: ${why}`; };
  const q = await quotes(["SPY", occ]), x = q[occ], now = sec();
  if (!x?.bid || !x.ask || now - x.t > 60) return fail("kontrat fiyatı okunamadı");
  M.q = { ...M.q, ...q };
  if ((x.ask - x.bid) / x.ask > CHEF.maxSpread && x.ask - x.bid > 0.011) return fail(`makas geniş (${usd(x.bid)}/${usd(x.ask)})`);
  const t: ChefTrade = {
    id: `oc${sig}`, sym: "SPY", side, strike, expiry: d.date, occ, qty, mode: "sim", sig, at: now, entry: x.ask, under: q.SPY?.last ?? strike, atr1: 0, bid0: x.bid, ask0: x.ask,
    rvol: null, why: "elle alış", stopPx: null, hi: x.bid, lo: x.bid, best: 0, seen: now, note: "yeni açıldı", out: null,
  };
  if (d.trades.some((y) => y.id === t.id)) return "Bu tetik zaten alındı";
  d.trades.push(t);
  say(`${name} elle alındı: ${qty} kontrat ${usd(t.entry)}`);
  return null;
}

async function tick(): Promise<void> {
  const now = sec(), p = nyParts(now), end = rthCloseMinOf(p.ymd);
  if (!isTradingDay(p.ymd) || p.minutes < 568 || p.minutes >= end + 2) return;
  const { st, day } = await ensure(now);
  for (const f of chiefNow(day.date, now).items) {
    const log = followEngine(day.trades, f, st.on && f.trigAt >= st.since);
    if (log.length) { day.log.push(...log); M.dirty = true; }
  }
  const open = day.trades.filter((t) => !t.out);
  // kota: rahatken 3 sn; azalınca açık işlem yoksa önce yavaşlar sonra bekler
  if (Date.now() >= M.nextQ) {
    const l = M.left ?? 120, gap = open.length ? (l < 25 ? 6 : 3) : l < 25 ? 15 : l < 45 ? 9 : 4;
    M.nextQ = Date.now() + gap * 1000 - 200;
    const spot = M.q.SPY?.last ?? barsOf("SPY").at(-1)?.close;
    const q = await quotes(["SPY", ...(spot ? legsOf(spot, day.date).map((x) => x.occ) : []), ...open.map((t) => t.occ)]);
    if (Object.keys(q).length) { M.q = q; M.qAt = sec(); }
    for (const t of open) {
      const x = q[t.occ], out = !t.eng && x?.bid && now - x.t <= 60 ? stepChef(t, x.bid, now) : null;
      if (out) close(t, out, now);
      else if (now - t.seen >= 30) { t.seen = now; M.dirty = true; }
    }
  }
  if (M.dirty || M.stDirty) await save();
}

export function startOptChef(): void {
  if (M.timer) return;
  let busy = false;
  M.timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void lock(tick).then(() => { M.err = null; }).catch((e) => { const m = e instanceof Error ? e.message : String(e); if (m !== M.err) console.error(`[opsefi] ${m}`); M.err = m; }).finally(() => { busy = false; });
  }, 1000);
  M.timer.unref();
  console.log(`[opsefi] v${CHEF_VERSION} başladı (yalnız simülasyon)`);
}

/** Engine şu an ne yapıyor (açık işlem yokken gösterilir) */
function engineWord(date: string, now: number): { step: "BEKLE" | "HAZIR"; text: string } {
  const c = chiefNow(date, now), w = c.items.find((f) => !f.buy && !f.pass && !f.out);
  return w ? { step: "HAZIR", text: `Engine ${w.side} ${w.strike} için alışa hazırlanıyor, aynı anda alınacak.` } : { step: "BEKLE", text: c.err ? `${c.err}.` : "Engine'in yeni işlemi bekleniyor." };
}

export async function chefView() {
  const now = sec(), { st, day } = await lock(() => ensure(now)), spot = M.q.SPY?.last ?? barsOf("SPY").at(-1)?.close ?? null;
  const p = nyParts(now), rth = isTradingDay(p.ymd) && p.minutes >= 570 && p.minutes < rthCloseMinOf(p.ymd);
  return {
    version: CHEF_VERSION, versionDate: CHEF_VERSION_DATE, now, date: day.date, rth, state: st, maxQty: CHEF.maxQty, fee: CHEF_FEE, spot, engine: engineWord(day.date, now), quoteAt: M.qAt, error: M.err ?? M.feedErr,
    legs: spot == null ? [] : legsOf(spot, day.date).map((x) => ({ ...x, bid: M.q[x.occ]?.bid ?? null, ask: M.q[x.occ]?.ask ?? null })),
    trades: day.trades, live: Object.fromEntries(day.trades.filter((t) => !t.out).map((t) => [t.id, { bid: M.q[t.occ]?.bid ?? null, out: t.eng ? null : outPx(t), held: heldOf(t), net: M.q[t.occ]?.bid != null ? openNet(t, M.q[t.occ].bid as number) - CHEF_FEE * 2 * t.qty : null }])),
    account: statOf([...M.past, ...day.trades], CHEF_FEE), log: day.log.slice(-120),
    days: Object.entries([...M.past, ...day.trades.filter((t) => t.out)].reduce<Record<string, HTrade[]>>((a, t) => { (a[t.expiry] ??= []).push(t); return a; }, {})).map(([date, ts]) => ({ date, ...statOf(ts, CHEF_FEE) })).sort((a, b) => b.date.localeCompare(a.date)),
  };
}
export type ChefView = Awaited<ReturnType<typeof chefView>>;

export type ChefAct = { a: "on"; on: boolean } | { a: "qty"; qty: number } | { a: "buy"; side: Side; strike: number } | { a: "add"; id: string } | { a: "half"; id: string } | { a: "close"; id?: string };
const bad = (m: string): never => { throw new Error(m); };

export const chefAct = (x: ChefAct): Promise<void> => lock(async () => {
  const now = sec(), { st, day } = await ensure(now), all = day.trades.filter((t) => !t.out), id = "id" in x ? x.id : undefined, open = all.find((t) => t.id === id), q = open ? M.q[open.occ] : null;
  const p = nyParts(now), end = rthCloseMinOf(p.ymd), need = () => { if (!open) bad("Açık işlem yok"); if (now - M.qAt > 20 || !q?.bid || !q.ask) bad("Canlı prim bekleniyor"); };
  if (x.a === "on") { st.on = x.on === true; if (st.on) st.since = now; say(st.on ? "Otomasyon açıldı" : "Otomasyon durduruldu; açık işlem izlenmeye devam eder"); }
  else if (x.a === "qty") { if (!Number.isInteger(x.qty) || x.qty < 1 || x.qty > CHEF.maxQty) bad(`Kontrat sayısı 1–${CHEF.maxQty} olmalı`); st.qty = x.qty; say(`Kontrat sayısı ${x.qty}`); }
  else if (x.a === "buy") {
    if (!SIDES.includes(x.side) || !Number.isInteger(x.strike)) bad("Geçersiz kontrat");
    if (!isTradingDay(p.ymd) || p.minutes < 570 || p.minutes >= end - CHEF.eod) bad("Seans kapalı");
    if (all.some((t) => !t.eng)) bad("Elle alınmış açık işlem var; önce kapat");
    const spot = M.q.SPY?.last;
    if (!spot || now - M.qAt > 20) bad("Canlı fiyat bekleniyor");
    if (Math.abs(x.strike - (spot as number)) > 4) bad("Strike fiyattan uzak, sayfayı yenile");
    const no = await enter(x.side, x.strike, now);
    if (no) { await save(); bad(no); }
  } else if (x.a === "add") {
    need();
    const t = open as ChefTrade, ask = q!.ask as number;
    if (heldOf(t) + 1 > Math.max(CHEF.maxQty, 1)) bad(`Bir işlemde en çok ${CHEF.maxQty} kontrat olabilir`);
    // ortalama değişince kâr kilidi yeni ortalamaya göre yeniden başlar
    t.entry = (t.entry * t.qty + ask) / (t.qty + 1); t.qty += 1; t.hi = q!.bid as number; t.low2 = false;
    say(`${t.side} ${t.strike}: 1 kontrat eklendi ${usd(ask)}, yeni ortalama ${usd(t.entry)}, toplam ${t.qty}`);
  } else if (x.a === "half") {
    need();
    const t = open as ChefTrade, n = Math.floor(heldOf(t) / 2);
    if (!n) bad("Yarısını kapatmak için en az 2 kontrat gerekir");
    if (t.eng) { sellPart(t, n, { at: now, px: q!.bid as number, why: "ELLE", text: `yarısı elle kapatıldı (${n} kontrat)` }, M.q.SPY?.last ?? t.under); say(`${t.side} ${t.strike}: ${n} kontrat elle satıldı ${usd(q!.bid as number)}`); M.dirty = true; await save(); return; }
    const part: ChefTrade = { ...t, id: `${t.id}-y${day.trades.length}`, qty: n, part: t.id };
    t.qty -= n; day.trades.push(part);
    close(part, { why: "ELLE", px: q!.bid as number, text: `yarısı elle kapatıldı (${n} kontrat)` }, now);
  } else if (x.a === "close") {
    const ts = x.id ? all.filter((t) => t.id === x.id) : all;
    if (!ts.length) bad("Açık işlem yok");
    if (now - M.qAt > 20 || ts.some((t) => !M.q[t.occ]?.bid)) bad("Canlı prim bekleniyor");
    for (const t of ts) {
      const px = M.q[t.occ].bid as number;
      if (t.eng) { sellPart(t, heldOf(t), { at: now, px, why: "ELLE", text: "elle kapatıldı" }, M.q.SPY?.last ?? t.under); say(`${t.side} ${t.strike}: kalan kontratlar elle satıldı ${usd(px)}`); }
      else close(t, { why: "ELLE", px, text: "elle kapatıldı" }, now);
    }
  }
  else bad("Geçersiz işlem");
  if (x.a === "on" || x.a === "qty") M.stDirty = true;
  M.dirty = true;
  await save();
});
