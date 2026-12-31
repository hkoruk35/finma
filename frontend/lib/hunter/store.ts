/**
 * HUNTER sunucu motoru: 2 sn'de bir canlı Tradier fiyatıyla açık işlemleri izler, her 1m kapanışta yeni giriş arar. Kayıt shared_store:
 *   hunter:state            → ayarlar (açık/kapalı, adet, hesap)
 *   hunter:day:YYYY-AA-GG   → günün işlemleri, günlüğü ve (gerçek hesapta) emir fişleri
 * Simülasyon: alış o anki SATICI fiyatından (ask), satış ALICI fiyatından (bid) — makas gerçek maliyettir.
 * Aynı karar yolu gerçek hesapta da kullanılır; tek fark emri live.ts'nin göndermesidir. Sandbox kullanılmaz.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { isTradingDay, nyClock, nyParts, rthCloseMinOf, type Bar } from "../spyengine/core";
import { expAt } from "../spyengine/experienceStore";
import { pulseNow } from "../spyengine/pulseStore";
import { leftOf, LIVE_WORD, sellN, type Ticket } from "../spyengine/orderDesk";
import { occSymbol } from "../spyengine/tradier";
import { readBalance } from "../spyengine/tradierBalance";
import { deskToken } from "../spyengine/tradierTrade";
import {
  closedOf, gateOf, HSYMS, HUNTER_VERSION, HUNTER_VERSION_DATE, lossStreak, turnBroken, pctOf, readDir, readPlan, rebuyWait, restUntil, RULES, sideOf, statOf, tickExit, tpOf, turnedBars,
  type DirRead, type ExitWhy, type HSym, type HTrade, type Trigger,
} from "./engine";
import { readEntry } from "../spyengine/follow";
import { chiefNow } from "../spyengine/followStore";
import { chiefOf } from "./chief";
import { barAge, barsOf, expirations, feedInfo, feedTight, paintLast, quotes, refreshBars, type Quote } from "./feed";
import { liveBuy, liveClose, liveOrders, liveResult, liveStep } from "./live";

const PROD = process.platform === "linux";
const PRE = PROD ? "hunter" : "hunterdev";
/** varsayım: borsa/takas ücretleri, kontrat ve yön başına $ (Tradier komisyonu plana göre değişir) */
export const HUNTER_FEE = 0.05;
export const HUNTER_MAX_QTY = 10;
/** makas alış fiyatının bu oranından genişse alınmaz */
const MAX_SPREAD = 0.1;
/** tetik mumu kapandıktan sonra en geç giriş (sn) */
const LATE_SEC = 25;

export interface HState { on: boolean; qty: number; env: "sim" | "live"; since: number }
export interface HLog { t: number; sym: HSym | null; text: string }
interface Day { date: string; trades: HTrade[]; log: HLog[]; tickets: Ticket[]; asked: Record<string, ExitWhy> }
interface Mem { /** v3.5: geri çekilme beklendiği için alınmayan Engine alışı (bir kez yazılır) */ skip?: number; /** v3.3: günün son trend dönüşünün yönü (0: yok); ters yöne alış yapılmaz */ turn?: number; /** v3.2: son kapanan 5m mumda 15m yön hangi işlemin tersine */ m15?: { at: number; /** o mumun kapanışı */ px: number; rev: Record<"CALL" | "PUT", boolean> }; st: HState | null; day: Day | null; past: HTrade[]; q: Record<string, Quote>; qAt: number; min: Record<string, number>; read: Partial<Record<HSym, { dir: DirRead; trig: Trigger; at: number }>>; dirty: boolean; savedAt: number; err: string | null; chain: Promise<unknown>; timer?: NodeJS.Timeout; slow: number; vix?: [number, number][]; stDirty?: boolean }
const G = globalThis as typeof globalThis & { __hunter?: Mem };
const M = (G.__hunter ??= { st: null, day: null, past: [], q: {}, qAt: 0, min: {}, read: {}, dirty: false, savedAt: 0, err: null, chain: Promise.resolve(), slow: 0 });

const sec = () => Math.floor(Date.now() / 1000);
const lock = <T>(fn: () => Promise<T>): Promise<T> => { const p = M.chain.then(fn, fn); M.chain = p.catch(() => undefined); return p; };
const say = (sym: HSym | null, text: string) => { const l = (M.day as Day).log; l.push({ t: sec(), sym, text }); if (l.length > 400) l.splice(0, l.length - 400); M.dirty = true; };
const usd = (v: number) => `$${v.toFixed(2)}`;

async function read<T>(key: string): Promise<T | null> {
  const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(`Hunter kaydı okunamadı: ${error.message}`);
  return (data?.value as T | undefined) ?? null;
}
async function write(key: string, value: unknown): Promise<void> {
  const { error } = await supabaseAdmin.from("shared_store").upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(`Hunter kaydı yazılamadı: ${error.message}`);
}
const save = async () => { const d = M.day as Day; await write(`${PRE}:day:${d.date}`, d); M.dirty = false; M.savedAt = Date.now(); };

async function ensure(now: number): Promise<{ st: HState; day: Day }> {
  const date = nyParts(now).ymd;
  if (!M.st) M.st = (await read<HState>(`${PRE}:state`)) ?? { on: false, qty: 1, env: "sim", since: now };
  if (M.day?.date !== date) {
    if (M.day && M.dirty) await save();
    const { data, error } = await supabaseAdmin.from("shared_store").select("key,value").like("key", `${PRE}:day:%`).order("key", { ascending: false }).limit(130);
    if (error) throw new Error(`Hunter geçmişi okunamadı: ${error.message}`);
    const days = (data ?? []).map((r) => r.value as Day);
    M.past = days.filter((d) => d.date < date).sort((a, b) => a.date.localeCompare(b.date)).flatMap((d) => d.trades.filter((t) => t.out && t.sym === "SPY"));
    M.day = days.find((d) => d.date === date) ?? { date, trades: [], log: [], tickets: [], asked: {} };
    M.min = {}; M.read = {}; M.m15 = undefined; M.turn = 0;
  }
  return { st: M.st, day: M.day as Day };
}

/** tüm günlerin kapanan işlemleri (simülasyon ya da gerçek, hangisi açıksa) */
const account = (env: HState["env"]) => statOf([...M.past, ...(M.day?.trades ?? [])].filter((t) => t.out && t.mode === env), HUNTER_FEE);

function close(t: HTrade, x: { why: ExitWhy; px: number; text: string }, now: number): void {
  const st = M.st as HState;
  const u = M.q[t.sym]?.last ?? t.under;
  t.out = { at: now, px: x.px, why: x.why, under: u, text: x.text };
  say(t.sym, `${t.side} ${t.strike} kapandı: ${x.why} · ${usd(t.entry)} → ${usd(x.px)} (${pctOf(t, x.px) >= 0 ? "+" : "−"}%${Math.abs(pctOf(t, x.px) * 100).toFixed(1)}) · ${x.text}`);
  // art arda 2 zarar (otomasyon açıldıktan sonra kapananlar sayılır): simülasyonda mola, gerçek hesapta otomasyon durur
  const rest = st.on && t.mode === "sim" ? restUntil((M.day as Day).trades, HUNTER_FEE, st.since, now) : null;
  if (rest) say(null, `Hızlı Şef: art arda ${RULES.maxLosses} zarar, ${nyClock(rest)} saatine kadar mola`);
  else if (st.on && t.mode === "live" && lossStreak((M.day as Day).trades.filter((y) => y.out && y.out.at >= st.since), HUNTER_FEE) >= RULES.maxLosses) {
    st.on = false; M.stDirty = true; say(null, `Hızlı Şef: art arda ${RULES.maxLosses} zarar, otomasyon durduruldu`);
  }
}
/** otomatik girişin freni: saat, açık işlem, 1m kapanış ve mola */
const gateNow = (st: HState, day: Day, now: number): string | null => {
  const g = gateOf(day.trades, now), r = g || st.env !== "sim" ? null : restUntil(day.trades, HUNTER_FEE, st.since, now);
  return g ?? (r ? `art arda ${RULES.maxLosses} zarar, ${nyClock(r)} saatine kadar mola` : null);
};
/** elde kalan (satışı istenmemiş) kontrat: gerçek hesapta fişten, simülasyonda işlemin adedi */
function heldQty(t: HTrade): number {
  const k = t.mode === "live" ? M.day?.tickets.find((y) => y.id === t.id) : null;
  return k?.buy.settled ? k.legs.reduce((a, l) => a + (l.mkt ? 0 : leftOf(l)), 0) : t.qty;
}
/** çıkış kararı: sim hemen kapanır, gerçek hesapta satış emri istenir */
function exit(t: HTrade, x: { why: ExitWhy; px: number; text: string }, now: number): void {
  const d = M.day as Day;
  if (t.mode === "sim") return close(t, x, now);
  const k = d.tickets.find((y) => y.id === t.id);
  if (!k || x.why === "TP" || x.why === "STOP" || d.asked[t.id]) return; // hedef Tradier'daki emirde
  d.asked[t.id] = x.why; liveClose(k); say(t.sym, `${t.side} ${t.strike}: ${x.why}, piyasadan satış istendi · ${x.text}`);
}

/** son kapanan işlem: kâr alınan yerden yeniden alınmasın diye */
const lastOut = (day: Day) => { const t = day.trades.filter((y) => y.out).sort((a, b) => b.out!.at - a.out!.at)[0]; return t ? { at: t.out!.at, px: t.out!.under, d: t.side === "CALL" ? 1 as const : -1 as const } : null; };

/** 15m yön (Engine'in tanımı) bu işlemin tersini gösteriyor mu */
const against = (m1: Bar[], side: "CALL" | "PUT", now: number) => readEntry(m1, side === "CALL" ? "PUT" : "CALL", now, null).m15 === true;

/** alış; alınamazsa nedenini döner. eng: BOGA Şef'in aldığı kontrat (aynı anda alınır). manual: elle düğmeyle */
async function enter(sym: HSym, dir: DirRead, trig: Trigger, sig: number, manual?: "CALL" | "PUT", eng?: { strike: number; expiry: string }): Promise<string | null> {
  const st = M.st as HState, d = M.day as Day, side = manual ?? sideOf(dir.d);
  const fail = (why: string) => { say(sym, `${side} ${manual ? "elle alış" : "tetiği"} ${nyClock(sig)}: alınmadı, ${why}`); return `Alınmadı: ${why}`; };
  // elle alış dönüşün ters yönündeyse normal hedef ve süreyle takip edilir
  const off = !!manual && dir.regime === "DÖNÜŞ" && manual !== sideOf(dir.d), spot = M.q[sym]?.last ?? dir.px;
  if (!side || spot == null || dir.atr1 == null) return "Alınmadı: fiyat henüz okunmadı";
  const strike = eng?.strike ?? Math.round(spot), exps = eng ? [eng.expiry] : (await expirations(sym)).slice(0, 2);
  if (!exps.length) return fail("vade listesi okunamadı");
  const occ = exps.map((e) => occSymbol(sym, e, side, strike)), q = await quotes(occ);
  let why = "kontrat fiyatı okunamadı", at = -1;
  for (let i = 0; i < occ.length && at < 0; i++) {
    const x = q[occ[i]];
    if (!x || !x.bid || !x.ask || sec() - x.t > 60) continue;
    if (!eng && x.ask < RULES.minPrem) { why = `prim ${usd(x.ask)}, en az ${usd(RULES.minPrem)}`; continue; }
    if ((x.ask - x.bid) / x.ask > MAX_SPREAD) { why = `makas geniş (${usd(x.bid)}/${usd(x.ask)})`; break; }
    at = i;
  }
  if (at < 0) return fail(why);
  const x = q[occ[at]] as { bid: number; ask: number }, now = sec();
  if (now - sig > LATE_SEC) return fail("fiyat geç geldi");
  const t: HTrade = {
    id: `h${sym.toLowerCase()}${sig}`, sym, side, strike, expiry: exps[at], occ: occ[at], qty: st.qty, mode: st.env, sig, at: now, entry: x.ask, under: spot, atr1: dir.atr1,
    bid0: x.bid, ask0: x.ask, rvol: trig.rvol, why: manual ? "elle alış" : trig.text, regime: off ? "NORMAL" : dir.regime, tp: off ? RULES.tpNormal : dir.tp || RULES.tpNormal, stopPx: manual ? null : trig.stopPx, hi: x.bid, lo: x.bid, best: 0, bestAt: now, seen: now, note: "yeni açıldı", out: null,
  };
  if (d.trades.some((y) => y.id === t.id)) return "Bu tetik zaten alındı";
  if (t.mode === "live") {
    try {
      const bad = await liveBuy(t, now, async (k) => { d.tickets.push(k); d.trades.push(t); await save(); });
      if (bad) { d.trades = d.trades.filter((y) => y !== t); return fail(bad); }
    } catch (e) {
      // emir gitmiş olabilir: fiş kayıtlıysa izlenmeye devam eder (etiketinden bulunur)
      if (!d.tickets.some((k) => k.id === t.id)) return fail(e instanceof Error ? e.message : String(e));
    }
  } else d.trades.push(t);
  M.q[t.occ] = q[t.occ];
  t.pulse = pulseNow(side, now);
  // deneyim notu alıştan sonra yazılır, girişi geciktirmez
  void expAt(side, now).then((e) => { t.exp = e; M.dirty = true; });
  say(sym, `${side} ${strike} (${t.expiry.slice(8)}.${t.expiry.slice(5, 7)}) ${t.mode === "live" ? "GERÇEK alış gönderildi" : "alındı"}: ${t.qty} kontrat ${usd(t.entry)} · ${t.why}`);
  return null;
}

/** Gerçek hesap fişlerini Tradier'la eşitler */
async function stepLive(now: number, rth: boolean): Promise<void> {
  const d = M.day as Day, open = d.tickets.filter((k) => !k.done);
  if (!open.length) return;
  const orders = await liveOrders(open);
  for (const k of open) {
    const t = d.trades.find((y) => y.id === k.id), was = k.buy.settled;
    if (await liveStep(k, orders, M.q[k.occ]?.bid ?? null, now, rth, save)) M.dirty = true;
    if (!t) continue;
    if (!was && k.buy.settled && k.buy.filled) { t.entry = k.buy.avg ?? t.entry; t.qty = k.buy.filled; t.at = now; M.dirty = true; }
    if (!k.done) continue;
    const r = liveResult(k, d.asked[t.id] ?? null);
    if (r) close(t, { ...r, text: d.asked[t.id] ? "piyasadan satıldı" : r.why === "TP" ? `hedef +%${Math.round(tpOf(t) * 100)}` : "piyasadan satıldı" }, now);
    else { d.trades = d.trades.filter((y) => y !== t); say(t.sym, `${t.side} ${t.strike}: alış dolmadı, işlem yok`); }
  }
}

async function tick(): Promise<void> {
  const now = sec(), p = nyParts(now), close1 = rthCloseMinOf(p.ymd);
  if (!isTradingDay(p.ymd) || p.minutes < 568 || p.minutes >= close1 + 5) return;
  const { st, day } = await ensure(now), rth = p.minutes >= 570 && p.minutes < close1;
  const openT = () => day.trades.filter((t) => !t.out);
  const q = await quotes([...HSYMS, "VIX", ...openT().map((t) => t.occ)]);
  if (Object.keys(q).length) { M.q = q; M.qAt = now; }
  const v = q.VIX?.last, vx = (M.vix ??= []);
  if (v && now - (vx.at(-1)?.[0] ?? 0) >= 30) { vx.push([now, v]); if (vx.length > 60) vx.shift(); }
  const usable = (t: HTrade) => { const x = q[t.occ]; return x?.bid != null && x.bid > 0 ? x.bid : null; };
  for (const t of openT()) {
    const k = t.mode === "live" ? day.tickets.find((y) => y.id === t.id) : null, bid = usable(t);
    if (bid == null || (k && !k.buy.settled)) continue;
    const seen = t.seen, x = tickExit(t, bid, q[t.sym]?.last ?? null, now, turnedBars(t, closedOf(barsOf(t.sym), 60, now)), !!M.m15 && M.m15.at >= t.at && M.m15.rev[t.side] && turnBroken(t, M.m15.px));
    if (t.seen !== seen) M.dirty = true;
    if (x) exit(t, x, now);
  }
  // v3.2: Engine/BOGA Şef aldı → açık işlem yoksa aynı kontrat aynı anda (mola ve 1m bekleme aranmaz)
  if (rth && st.on && !openT().length && p.minutes < close1 - RULES.eod) for (const f of chiefNow(p.ymd, now).items) {
    if (!f.buy || f.out || f.manual || f.trigAt < st.since || M.turn === (f.side === "CALL" ? -1 : 1) || now - f.buy.t > LATE_SEC || day.trades.some((t) => t.id === `hspy${f.buy!.t}`)) continue;
    const m1 = closedOf(barsOf("SPY"), 60, now), dir = { ...readDir(m1, now), d: f.side === "CALL" ? 1 as const : -1 as const, regime: "ENGINE" as const, tp: RULES.tpTrend };
    const no = rebuyWait(m1, dir.d, dir.atr5, now, lastOut(day));
    if (no) { if (M.skip !== f.buy.t) { M.skip = f.buy.t; say("SPY", `${f.side} ${f.strike} Engine alışı: alınmadı, ${no}`); } continue; }
    await enter("SPY", dir, { ok: true, text: "Engine ile aynı anda", rvol: null, stopPx: null }, f.buy.t, undefined, { strike: f.strike, expiry: f.expiry });
    break;
  }
  // yeni kapanan 1m mum
  const slot = Math.floor(now / 60) * 60;
  await Promise.all(HSYMS.map(async (sym) => {
    if (M.min[sym] === slot || now - slot < 2) return;
    const top = (await refreshBars(sym)) ?? 0;
    const m1 = closedOf(barsOf(sym), 60, now), l = m1.at(-1);
    if (!l) return;
    if (l.time + 60 !== slot || top < l.time) { if (now - slot > 20) M.min[sym] = slot; return; } // mum henüz gelmedi, sonraki turda yeniden
    M.min[sym] = slot;
    const { dir, trig, turn } = readPlan(m1, readDir(m1, now), now, lastOut(day));
    M.turn = turn?.d ?? 0;
    M.read[sym] = { dir, trig, at: slot };
    if (slot % 300 === 0) M.m15 = { at: slot, px: l.close, rev: { CALL: against(m1, "CALL", now), PUT: against(m1, "PUT", now) } };
    if (!rth) return;
    if (!trig.ok) return;
    // v3.2: tetik mumu kapanınca hemen alınır; 15m yön terse (stop anında çalışırdı) alınmaz
    const side = sideOf(dir.d), gate = !st.on ? "otomasyon kapalı" : gateNow(st, day, now) ?? (side && dir.regime !== "DÖNÜŞ" && against(m1, side, now) ? `15m yön ${side === "CALL" ? "aşağı" : "yukarı"}` : null) ?? rebuyWait(m1, dir.d, dir.atr5, now, lastOut(day));
    if (!gate) await enter(sym, dir, trig, slot);
    else if (st.on && gate !== "açık işlem var") say(sym, `${side} tetiği ${nyClock(slot)}: alınmadı, ${gate}`);
  }));
  for (const sym of HSYMS) paintLast(sym, q[sym]?.last ?? null);
  if (day.tickets.some((k) => !k.done)) await stepLive(now, rth);
  if (M.stDirty) { M.stDirty = false; await write(`${PRE}:state`, st); }
  if (M.dirty) await save();
}

export function startHunter(): void {
  if (M.timer) return;
  let running = false;
  M.timer = setInterval(() => {
    if (running || (feedTight() && ++M.slow % 3)) return;
    running = true;
    void lock(tick).then(() => { M.err = null; }).catch((e) => { const m = e instanceof Error ? e.message : String(e); if (m !== M.err) console.error(`[hunter] ${m}`); M.err = m; }).finally(() => { running = false; });
  }, 2000);
  M.timer.unref();
  console.log(`[hunter] v${HUNTER_VERSION} başladı (Tradier anahtarı ${process.env.TRADIER_TOKEN ? "var" : "yok"})`);
}

export async function hunterView() {
  const now = sec(), { st, day } = await lock(() => ensure(now));
  const syms = Object.fromEntries(HSYMS.map((s) => [s, { px: M.q[s]?.last ?? barsOf(s).at(-1)?.close ?? null, read: M.read[s] ?? null, gate: gateNow(st, day, now), bar: barsOf(s).at(-1)?.time ?? null }]));
  const open = day.trades.find((t) => !t.out) ?? null, old = (M.vix ?? []).filter((x) => x[0] <= now - 840).at(-1), v = M.q.VIX?.last;
  const chief = chiefOf({
    on: st.on, gate: syms.SPY.gate, dir: M.read.SPY?.dir ?? null, trig: M.read.SPY?.trig ?? null, open, bid: open ? M.q[open.occ]?.bid ?? null : null,
    last: day.trades.filter((t) => t.out).sort((a, b) => b.out!.at - a.out!.at)[0] ?? null, m1: barsOf("SPY"), vixMove: v && old ? (v / old[1] - 1) * 100 : null, now,
  });
  return {
    version: HUNTER_VERSION, versionDate: HUNTER_VERSION_DATE, now, state: st, fee: HUNTER_FEE, maxQty: HUNTER_MAX_QTY, account: account(st.env), chief, liveReady: PROD && !!deskToken("live"),
    feed: { ...feedInfo(), quoteAt: M.qAt, error: M.err }, syms, trades: day.trades, live: Object.fromEntries(day.trades.filter((t) => !t.out).map((t) => [t.id, M.q[t.occ]?.bid ?? null])),
    held: Object.fromEntries(day.trades.filter((t) => !t.out).map((t) => [t.id, heldQty(t)])),
    log: day.log.slice(-120), date: day.date,
  };
}
export type HView = Awaited<ReturnType<typeof hunterView>>;

export async function hunterReport() {
  await lock(() => ensure(sec()));
  return { trades: [...M.past, ...(M.day as Day).trades.filter((t) => t.out)], fee: HUNTER_FEE };
}

export async function hunterBars(sym: HSym) {
  // seans içinde seriyi zamanlayıcı günceller; dışında ya da yeni açılışta sayfa isteği yükler
  if (barsOf(sym).length < 300 || barAge(sym) > 90) await refreshBars(sym);
  return barsOf(sym).slice(-4000);
}

export type HunterAct = { a: "on"; on: boolean } | { a: "buy"; side: "CALL" | "PUT" } | { a: "qty"; qty: number } | { a: "close"; id: string } | { a: "add"; id: string; qty: number } | { a: "half" } | { a: "closeAll" } | { a: "env"; env: "sim" | "live"; word?: string };
const bad = (m: string): never => { throw new Error(m); };

export const hunterAct = (x: HunterAct): Promise<void> => lock(async () => {
  const now = sec(), { st, day } = await ensure(now), open = day.trades.filter((t) => !t.out);
  if (x.a === "on") { st.on = !!x.on; if (st.on) st.since = now; say(null, st.on ? "Otomasyon açıldı" : "Otomasyon durduruldu; açık işlemler izlenmeye devam eder"); }
  else if (x.a === "buy") {
    if (x.side !== "CALL" && x.side !== "PUT") bad("Geçersiz yön");
    const p = nyParts(now), end = rthCloseMinOf(p.ymd);
    if (!isTradingDay(p.ymd) || p.minutes < 570 || p.minutes >= end - RULES.eod) bad("Seans kapalı");
    if (open.length) bad("Açık işlem var; önce sat");
    const read1 = M.read.SPY;
    if (!read1 || now - M.qAt > 10) bad("Canlı fiyat bekleniyor");
    const no = await enter("SPY", read1!.dir, read1!.trig, now, x.side);
    if (no) bad(no);
  }
  else if (x.a === "qty") {
    if (!Number.isInteger(x.qty) || x.qty < 1 || x.qty > HUNTER_MAX_QTY) bad(`Kontrat sayısı 1–${HUNTER_MAX_QTY} olmalı`);
    st.qty = x.qty; say(null, `Kontrat sayısı ${x.qty}`);
  } else if (x.a === "add") {
    const t = open.find((y) => y.id === x.id) ?? bad("Açık işlem yok"), q = M.q[t.occ];
    if (!Number.isInteger(x.qty) || x.qty < 1 || open.reduce((a, y) => a + heldQty(y), 0) + x.qty > HUNTER_MAX_QTY) bad(`Bir işlemde en çok ${HUNTER_MAX_QTY} kontrat olabilir`);
    if (!q?.ask || now - M.qAt > 10) bad("Canlı satıcı fiyatı yok");
    const ask = q.ask as number;
    if (t.mode === "live") {
      // gerçek hesapta eklenen kontrat ayrı emirdir: kendi alış fiyatından aynı hedef ve stop
      const p = nyParts(now), root = t.part ?? t.id;
      if (p.minutes < 570 || p.minutes >= rthCloseMinOf(p.ymd) - RULES.eod) bad("Seans kapalı");
      if (day.asked[t.id]) bad("Bu işlem kapanıyor, kontrat eklenmez");
      const n: HTrade = { ...t, id: `${root}-e${now}`, part: root, qty: x.qty, at: now, entry: ask, bid0: q.bid ?? ask, ask0: ask, under: M.q[t.sym]?.last ?? t.under, hi: q.bid ?? ask, lo: q.bid ?? ask, best: 0, bestAt: now, seen: now, why: "elle eklendi", note: "yeni eklendi", out: null };
      let no: string | null = null;
      try { no = await liveBuy(n, now, async (k) => { day.tickets.push(k); day.trades.push(n); await save(); }); }
      catch (e) { if (!day.tickets.some((k) => k.id === n.id)) no = e instanceof Error ? e.message : String(e); } // emir gitmiş olabilir: fiş kayıtlıysa izlenir
      if (no) { day.trades = day.trades.filter((y) => y !== n); say(t.sym, `Kontrat eklenmedi: ${no}`); await save(); bad(`Eklenmedi: ${no}`); }
      say(t.sym, `${t.side} ${t.strike}: elle ${x.qty} kontrat ekleme GERÇEK emri gönderildi ${usd(ask)}`);
      await save(); return;
    }
    t.entry = (t.entry * t.qty + ask * x.qty) / (t.qty + x.qty); t.qty += x.qty;
    say(t.sym, `${t.side} ${t.strike}: elle ${x.qty} kontrat eklendi ${usd(ask)}, yeni ortalama ${usd(t.entry)}, toplam ${t.qty}`);
  } else if (x.a === "half") {
    let k = 0;
    for (const t of open) {
      const n = Math.floor(heldQty(t) / 2), bid = M.q[t.occ]?.bid;
      if (!n) continue;
      if (t.mode === "live") { const f = day.tickets.find((y) => y.id === t.id); if (f?.buy.settled) k += sellN(f, n); continue; }
      if (!bid || now - M.qAt > 10) bad("Canlı alıcı fiyatı yok");
      const p: HTrade = { ...t, id: `${t.id}-y${day.trades.length}`, qty: n, part: t.id };
      t.qty -= n; day.trades.push(p); k += n;
      close(p, { why: "ELLE", px: bid as number, text: `yarısı elle kapatıldı (${n} kontrat)` }, now);
    }
    if (!k) bad("Yarısı satılacak işlem yok (en az 2 kontrat gerekir)");
  } else if (x.a === "close" || x.a === "closeAll") {
    const ts = x.a === "closeAll" ? open : open.filter((t) => t.id === x.id);
    if (!ts.length) bad("Açık işlem yok");
    for (const t of ts) {
      const bid = M.q[t.occ]?.bid;
      if (t.mode === "sim" && !bid) bad("Canlı alıcı fiyatı yok");
      exit(t, { why: "ELLE", px: bid ?? 0, text: "elle kapatıldı" }, now);
    }
  } else if (x.a === "env") {
    if (x.env !== "sim" && x.env !== "live") bad("Geçersiz hesap");
    if (x.env === "live" && st.env !== "live") {
      if (x.word !== LIVE_WORD) bad(`Onay için "${LIVE_WORD}" yazılmalı`);
      if (!PROD || !deskToken("live")) bad("Gerçek hesap yalnız canlı sunucuda bağlanır");
      await readBalance("live");
      st.on = false; // bağlanmak alım başlatmaz: Hunter ayrıca açılır
    }
    st.env = x.env; say(null, x.env === "live" ? `GERÇEK HESABA bağlandı, her işlemde ${st.qty} kontrat. Otomasyon kapalı; ayrıca açılmalı` : `Gerçek hesap bağlantısı kapatıldı, simülasyona dönüldü${open.some((t) => t.mode === "live") ? "; açık gerçek işlem kapanana kadar izlenir" : ""}`);
  } else bad("Geçersiz işlem");
  await write(`${PRE}:state`, st);
  await save();
});
