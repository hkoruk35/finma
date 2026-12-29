/**
 * OPSİYON ŞEFİ sunucu motoru (yalnız simülasyon — emir ucu yok): 3 sn'de bir canlı Tradier primiyle açık işlemi izler, her 1m kapanışta tetik arar.
 *   opsefi:state          → {on, qty, otm, since}
 *   opsefi:day:YYYY-AA-GG → günün işlemleri ve günlüğü
 * Alış o anki SATICI fiyatından, satış ALICI fiyatından. SPY 1m mumları Hunter'ın bellekteki serisinden YALNIZ OKUNUR (fazladan istek atılmaz);
 * prim istemcisi ayrıdır: buradaki hata ya da duraklama diğer sistemleri etkilemez. Ortak kota azalınca önce bu sayfa yavaşlar.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { isRthBar, isTradingDay, nyClock, nyParts, rthCloseMinOf } from "../spyengine/core";
import { occSymbol } from "../spyengine/tradier";
import { closedOf, pctOf, statOf, type ExitWhy, type HTrade } from "../hunter/engine";
import { barsOf } from "../hunter/feed";
import { CHEF, CHEF_VERSION, CHEF_VERSION_DATE, chefGate, outPx, readChef, stepChef, whyOf, type ChefRead, type ChefTrade, type Side } from "./engine";

const PRE = process.platform === "linux" ? "opsefi" : "opsefidev";
/** varsayım: kontrat ve yön başına ücret ($), Hunter ile aynı */
export const CHEF_FEE = 0.05;
const SIDES: Side[] = ["CALL", "PUT"];

interface Quote { bid: number | null; ask: number | null; last: number | null; t: number }
export interface ChefState { on: boolean; qty: number; /** otomatik alışta strike: 0 = ATM, 1 = OTM1 */ otm: 0 | 1; since: number }
export interface ChefLog { t: number; text: string }
interface Day { date: string; trades: ChefTrade[]; log: ChefLog[] }
interface Mem { st: ChefState | null; day: Day | null; past: ChefTrade[]; q: Record<string, Quote>; qAt: number; min: number; read: ChefRead | null; dirty: boolean; stDirty: boolean; err: string | null; feedErr: string | null; left: number | null; pausedUntil: number; nextQ: number; chain: Promise<unknown>; timer?: NodeJS.Timeout }
const G = globalThis as typeof globalThis & { __optchef?: Mem };
const M = (G.__optchef ??= { st: null, day: null, past: [], q: {}, qAt: 0, min: 0, read: null, dirty: false, stDirty: false, err: null, feedErr: null, left: null, pausedUntil: 0, nextQ: 0, chain: Promise.resolve() });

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
    M.st = (data?.value as ChefState | undefined) ?? { on: true, qty: 1, otm: 0, since: now };
  }
  if (M.day?.date !== date) {
    if (M.day) await save();
    const { data, error } = await supabaseAdmin.from("shared_store").select("key,value").like("key", `${PRE}:day:%`).order("key", { ascending: false }).limit(130);
    if (error) throw new Error(`Opsiyon Şefi geçmişi okunamadı: ${error.message}`);
    const days = (data ?? []).map((r) => r.value as Day);
    M.past = days.filter((d) => d.date < date).sort((a, b) => a.date.localeCompare(b.date)).flatMap((d) => d.trades.filter((t) => t.out));
    M.day = days.find((d) => d.date === date) ?? { date, trades: [], log: [] };
    M.min = 0; M.read = null; M.q = {}; M.qAt = 0;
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
async function enter(side: Side, strike: number, sig: number, auto: { stopPx: number; why: string } | null): Promise<string | null> {
  const { qty } = M.st as ChefState, d = M.day as Day, occ = occSymbol("SPY", d.date, side, strike), name = `${side} ${strike}`;
  const fail = (why: string) => { say(`${name} ${auto ? `tetiği ${nyClock(sig)}` : "elle alış"}: alınmadı, ${why}`); return `Alınmadı: ${why}`; };
  const q = await quotes(["SPY", occ]), x = q[occ], now = sec();
  if (!x?.bid || !x.ask || now - x.t > 60) return fail("kontrat fiyatı okunamadı");
  M.q = { ...M.q, ...q };
  if (auto && x.ask < CHEF.minPrem) return fail(`prim ${usd(x.ask)}, en az ${usd(CHEF.minPrem)}`);
  if ((x.ask - x.bid) / x.ask > CHEF.maxSpread && x.ask - x.bid > 0.011) return fail(`makas geniş (${usd(x.bid)}/${usd(x.ask)})`);
  if (auto && now - sig > CHEF.lateSec) return fail("fiyat geç geldi");
  const t: ChefTrade = {
    id: `oc${sig}`, sym: "SPY", side, strike, expiry: d.date, occ, qty, mode: "sim", sig, at: now, entry: x.ask, under: q.SPY?.last ?? M.read?.px ?? strike, atr1: 0, bid0: x.bid, ask0: x.ask,
    rvol: null, why: auto?.why ?? "elle alış", stopPx: auto?.stopPx ?? null, hi: x.bid, lo: x.bid, best: 0, seen: now, note: "yeni açıldı", out: null,
  };
  if (d.trades.some((y) => y.id === t.id)) return "Bu tetik zaten alındı";
  d.trades.push(t);
  say(`${name} ${auto ? "otomatik" : "elle"} alındı: ${qty} kontrat ${usd(t.entry)} · ${t.why}`);
  return null;
}

async function tick(): Promise<void> {
  const now = sec(), p = nyParts(now), end = rthCloseMinOf(p.ymd);
  if (!isTradingDay(p.ymd) || p.minutes < 568 || p.minutes >= end + 2) return;
  const { st, day } = await ensure(now), open = day.trades.filter((t) => !t.out);
  // kota: rahatken 3 sn; azalınca açık işlem yoksa önce yavaşlar sonra bekler
  if (Date.now() >= M.nextQ) {
    const l = M.left ?? 120, gap = open.length ? (l < 25 ? 6 : 3) : l < 25 ? 15 : l < 45 ? 9 : 4;
    M.nextQ = Date.now() + gap * 1000 - 200;
    const spot = M.q.SPY?.last ?? barsOf("SPY").at(-1)?.close;
    const q = await quotes(["SPY", ...(spot ? legsOf(spot, day.date).map((x) => x.occ) : []), ...open.map((t) => t.occ)]);
    if (Object.keys(q).length) { M.q = q; M.qAt = sec(); }
    const bar = closedOf(barsOf("SPY"), 60, now).at(-1);
    for (const t of open) {
      const x = q[t.occ], out = x?.bid && now - x.t <= 60 ? stepChef(t, x.bid, now, bar?.volume ? bar : undefined) : null;
      if (out) close(t, out, now);
      else if (now - t.seen >= 30) { t.seen = now; M.dirty = true; }
    }
  }
  const slot = Math.floor(now / 60) * 60;
  if (M.min !== slot && now - slot >= 2 && p.minutes >= 571) {
    const m1 = closedOf(barsOf("SPY"), 60, now), l = m1.at(-1);
    // hacmi 0 olan mum canlı fiyattan boyanmıştır: gerçek mum gelene kadar beklenir
    if (l && l.time + 60 === slot && l.volume && isRthBar(l)) {
      M.min = slot;
      M.read = readChef(m1, now);
      const hit = M.read && SIDES.map((s) => M.read!.sides[s]).find((s) => s.ok);
      if (hit && M.read) {
        const gate = !st.on ? "otomasyon kapalı" : chefGate(day.trades, now);
        if (!gate) await enter(hit.side, Math.round(M.q.SPY?.last ?? M.read.px) + (hit.side === "CALL" ? st.otm : -st.otm), slot, { stopPx: hit.stopPx, why: whyOf(M.read, hit.side) });
        else if (gate !== "açık işlem var") say(`${hit.side} tetiği ${nyClock(slot)}: alınmadı, ${gate}`);
      }
    } else if (now - slot > 25) { M.min = slot; say(`${nyClock(slot)} mumu gelmedi, bu dakika karar yok`); }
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

export async function chefView() {
  const now = sec(), { st, day } = await lock(() => ensure(now)), spot = M.q.SPY?.last ?? barsOf("SPY").at(-1)?.close ?? null;
  const p = nyParts(now), rth = isTradingDay(p.ymd) && p.minutes >= 570 && p.minutes < rthCloseMinOf(p.ymd);
  return {
    version: CHEF_VERSION, versionDate: CHEF_VERSION_DATE, now, date: day.date, rth, state: st, maxQty: CHEF.maxQty, fee: CHEF_FEE, spot, gate: chefGate(day.trades, now), read: M.read, quoteAt: M.qAt, error: M.err ?? M.feedErr,
    legs: spot == null ? [] : legsOf(spot, day.date).map((x) => ({ ...x, bid: M.q[x.occ]?.bid ?? null, ask: M.q[x.occ]?.ask ?? null })),
    trades: day.trades, live: Object.fromEntries(day.trades.filter((t) => !t.out).map((t) => [t.id, { bid: M.q[t.occ]?.bid ?? null, out: outPx(t) }])),
    account: statOf([...M.past, ...day.trades], CHEF_FEE), log: day.log.slice(-120),
    days: Object.entries([...M.past, ...day.trades.filter((t) => t.out)].reduce<Record<string, HTrade[]>>((a, t) => { (a[t.expiry] ??= []).push(t); return a; }, {})).map(([date, ts]) => ({ date, ...statOf(ts, CHEF_FEE) })).sort((a, b) => b.date.localeCompare(a.date)),
  };
}
export type ChefView = Awaited<ReturnType<typeof chefView>>;

export type ChefAct = { a: "on"; on: boolean } | { a: "qty"; qty: number } | { a: "otm"; otm: 0 | 1 } | { a: "buy"; side: Side; strike: number } | { a: "add" } | { a: "half" } | { a: "close" };
const bad = (m: string): never => { throw new Error(m); };

export const chefAct = (x: ChefAct): Promise<void> => lock(async () => {
  const now = sec(), { st, day } = await ensure(now), open = day.trades.find((t) => !t.out), q = open ? M.q[open.occ] : null;
  const p = nyParts(now), end = rthCloseMinOf(p.ymd), need = () => { if (!open) bad("Açık işlem yok"); if (now - M.qAt > 20 || !q?.bid || !q.ask) bad("Canlı prim bekleniyor"); };
  if (x.a === "on") { st.on = x.on === true; if (st.on) st.since = now; say(st.on ? "Otomasyon açıldı" : "Otomasyon durduruldu; açık işlem izlenmeye devam eder"); }
  else if (x.a === "qty") { if (!Number.isInteger(x.qty) || x.qty < 1 || x.qty > CHEF.maxQty) bad(`Kontrat sayısı 1–${CHEF.maxQty} olmalı`); st.qty = x.qty; say(`Kontrat sayısı ${x.qty}`); }
  else if (x.a === "otm") { if (x.otm !== 0 && x.otm !== 1) bad("Geçersiz strike"); st.otm = x.otm; say(`Otomatik alış strike'ı ${x.otm ? "OTM1" : "ATM"}`); }
  else if (x.a === "buy") {
    if (!SIDES.includes(x.side) || !Number.isInteger(x.strike)) bad("Geçersiz kontrat");
    if (!isTradingDay(p.ymd) || p.minutes < 570 || p.minutes >= end - CHEF.eod) bad("Seans kapalı");
    if (open) bad("Açık işlem var; önce kapat");
    const spot = M.q.SPY?.last;
    if (!spot || now - M.qAt > 20) bad("Canlı fiyat bekleniyor");
    if (Math.abs(x.strike - (spot as number)) > 4) bad("Strike fiyattan uzak, sayfayı yenile");
    const no = await enter(x.side, x.strike, now, null);
    if (no) { await save(); bad(no); }
  } else if (x.a === "add") {
    need();
    const t = open as ChefTrade, ask = q!.ask as number;
    if (t.qty + 1 > CHEF.maxQty) bad(`Bir işlemde en çok ${CHEF.maxQty} kontrat olabilir`);
    // ortalama değişince kâr kilidi yeni ortalamaya göre yeniden başlar
    t.entry = (t.entry * t.qty + ask) / (t.qty + 1); t.qty += 1; t.hi = q!.bid as number; t.low2 = false;
    say(`${t.side} ${t.strike}: 1 kontrat eklendi ${usd(ask)}, yeni ortalama ${usd(t.entry)}, toplam ${t.qty}`);
  } else if (x.a === "half") {
    need();
    const t = open as ChefTrade, n = Math.floor(t.qty / 2);
    if (!n) bad("Yarısını kapatmak için en az 2 kontrat gerekir");
    const part: ChefTrade = { ...t, id: `${t.id}-y${day.trades.length}`, qty: n, part: t.id };
    t.qty -= n; day.trades.push(part);
    close(part, { why: "ELLE", px: q!.bid as number, text: `yarısı elle kapatıldı (${n} kontrat)` }, now);
  } else if (x.a === "close") { need(); close(open as ChefTrade, { why: "ELLE", px: q!.bid as number, text: "elle kapatıldı" }, now); }
  else bad("Geçersiz işlem");
  if (x.a === "on" || x.a === "qty" || x.a === "otm") M.stDirty = true;
  M.dirty = true;
  await save();
});
