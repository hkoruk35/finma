/**
 * HUNTER sunucu motoru: 2 sn'de bir canlı Tradier fiyatıyla açık işlemleri izler, her 1m kapanışta yeni giriş arar. Kayıt shared_store:
 *   hunter:state            → ayarlar (açık/kapalı, adet, hesap)
 *   hunter:day:YYYY-AA-GG   → günün işlemleri, günlüğü ve (gerçek hesapta) emir fişleri
 * Simülasyon: alış o anki SATICI fiyatından (ask), satış ALICI fiyatından (bid) — makas gerçek maliyettir.
 * Aynı karar yolu gerçek hesapta da kullanılır; tek fark emri live.ts'nin göndermesidir. Sandbox kullanılmaz.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { nyClock, nyParts, rthCloseMinOf } from "../spyengine/core";
import { LIVE_WORD, type Ticket } from "../spyengine/orderDesk";
import { occSymbol } from "../spyengine/tradier";
import { readBalance } from "../spyengine/tradierBalance";
import { deskToken } from "../spyengine/tradierTrade";
import {
  barExit, closedOf, gateOf, HSYMS, HUNTER_VERSION, HUNTER_VERSION_DATE, pctOf, readDir, readTrigger, RULES, sideOf, statOf, tickExit,
  type DirRead, type ExitWhy, type HSym, type HTrade, type Trigger,
} from "./engine";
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
interface Mem { st: HState | null; day: Day | null; past: HTrade[]; q: Record<string, Quote>; qAt: number; min: Record<string, number>; read: Partial<Record<HSym, { dir: DirRead; trig: Trigger; at: number }>>; dirty: boolean; savedAt: number; err: string | null; chain: Promise<unknown>; timer?: NodeJS.Timeout; slow: number }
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
  if (!M.st) M.st = (await read<HState>(`${PRE}:state`)) ?? { on: true, qty: 1, env: "sim", since: now };
  if (M.day?.date !== date) {
    if (M.day && M.dirty) await save();
    const { data, error } = await supabaseAdmin.from("shared_store").select("key,value").like("key", `${PRE}:day:%`).order("key", { ascending: false }).limit(130);
    if (error) throw new Error(`Hunter geçmişi okunamadı: ${error.message}`);
    const days = (data ?? []).map((r) => r.value as Day);
    M.past = days.filter((d) => d.date < date).sort((a, b) => a.date.localeCompare(b.date)).flatMap((d) => d.trades.filter((t) => t.out));
    M.day = days.find((d) => d.date === date) ?? { date, trades: [], log: [], tickets: [], asked: {} };
    M.min = {}; M.read = {};
  }
  return { st: M.st, day: M.day as Day };
}

/** Her endeksin ayrı hesabı: tüm günlerin kapanan işlemleri (simülasyon ya da gerçek, hangisi açıksa) */
function accounts(env: HState["env"]) {
  const all = [...M.past, ...(M.day?.trades ?? [])].filter((t) => t.out && t.mode === env);
  return Object.fromEntries(HSYMS.map((s) => [s, statOf(all.filter((t) => t.sym === s), HUNTER_FEE)])) as Record<HSym, ReturnType<typeof statOf>>;
}

/** Tek kontrat aşaması: son 50 kapanan işlem net artıda mı (masraf dahil) */
function proof() {
  const all = [...M.past, ...(M.day?.trades ?? [])].filter((t) => t.out && t.mode === "sim"), s = statOf(all.slice(-RULES.proveTrades), HUNTER_FEE);
  return { n: all.length, need: RULES.proveTrades, net: s.net, ok: all.length >= RULES.proveTrades && s.net > 0 };
}

function close(t: HTrade, x: { why: ExitWhy; px: number; text: string }, now: number): void {
  const u = M.q[t.sym]?.last ?? t.under;
  t.out = { at: now, px: x.px, why: x.why, under: u, text: x.text };
  say(t.sym, `${t.side} ${t.strike} kapandı: ${x.why} · ${usd(t.entry)} → ${usd(x.px)} (${pctOf(t, x.px) >= 0 ? "+" : "−"}%${Math.abs(pctOf(t, x.px) * 100).toFixed(1)}) · ${x.text}`);
}
/** çıkış kararı: sim hemen kapanır, gerçek hesapta satış emri istenir */
function exit(t: HTrade, x: { why: ExitWhy; px: number; text: string }, now: number): void {
  const d = M.day as Day;
  if (t.mode === "sim") return close(t, x, now);
  const k = d.tickets.find((y) => y.id === t.id);
  if (!k || x.why === "TP" || x.why === "STOP" || d.asked[t.id]) return; // hedef ve stop Tradier'daki OCO emrinde
  d.asked[t.id] = x.why; liveClose(k); say(t.sym, `${t.side} ${t.strike}: ${x.why}, piyasadan satış istendi · ${x.text}`);
}

async function enter(sym: HSym, dir: DirRead, trig: Trigger, sig: number): Promise<void> {
  const st = M.st as HState, d = M.day as Day, side = sideOf(dir.d);
  const fail = (why: string) => say(sym, `${side} tetiği ${nyClock(sig)}: alınmadı, ${why}`);
  const spot = M.q[sym]?.last ?? dir.px;
  if (!side || spot == null || dir.atr1 == null) return;
  const strike = Math.round(spot), exps = (await expirations(sym)).slice(0, 2);
  if (!exps.length) return fail("vade listesi okunamadı");
  const occ = exps.map((e) => occSymbol(sym, e, side, strike)), q = await quotes(occ);
  let why = "kontrat fiyatı okunamadı", at = -1;
  for (let i = 0; i < occ.length && at < 0; i++) {
    const x = q[occ[i]];
    if (!x || !x.bid || !x.ask || sec() - x.t > 60) continue;
    if (x.ask < RULES.minPrem) { why = `prim ${usd(x.ask)}, en az ${usd(RULES.minPrem)}`; continue; }
    if ((x.ask - x.bid) / x.ask > MAX_SPREAD) { why = `makas geniş (${usd(x.bid)}/${usd(x.ask)})`; break; }
    at = i;
  }
  if (at < 0) return fail(why);
  const x = q[occ[at]] as { bid: number; ask: number }, now = sec();
  if (now - sig > LATE_SEC) return fail("fiyat geç geldi");
  const t: HTrade = {
    id: `h${sym.toLowerCase()}${sig}`, sym, side, strike, expiry: exps[at], occ: occ[at], qty: proof().ok ? st.qty : 1, mode: st.env, sig, at: now, entry: x.ask, under: spot, atr1: dir.atr1,
    bid0: x.bid, ask0: x.ask, crossAgo: dir.cross?.d === dir.d ? dir.cross.ago : null, rvol: trig.rvol, why: `${dir.setup} · ${trig.text}`, setup: dir.setup, hi: x.bid, lo: x.bid, best: 0, seen: sig - 60, note: "yeni açıldı", out: null,
  };
  if (d.trades.some((y) => y.id === t.id)) return;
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
  say(sym, `${side} ${strike} (${t.expiry.slice(8)}.${t.expiry.slice(5, 7)}) ${t.mode === "live" ? "GERÇEK alış gönderildi" : "alındı"}: ${t.qty} kontrat ${usd(t.entry)} · ${t.why}`);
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
    if (r) close(t, { ...r, text: d.asked[t.id] ? "piyasadan satıldı" : r.why === "TP" ? "hedef +%20" : "stop −%20" }, now);
    else { d.trades = d.trades.filter((y) => y !== t); say(t.sym, `${t.side} ${t.strike}: alış dolmadı, işlem yok`); }
  }
}

async function tick(): Promise<void> {
  const now = sec(), p = nyParts(now), close1 = rthCloseMinOf(p.ymd);
  if (p.weekday < 1 || p.weekday > 5 || p.minutes < 568 || p.minutes >= close1 + 5) return;
  const { st, day } = await ensure(now), rth = p.minutes >= 570 && p.minutes < close1;
  const openT = () => day.trades.filter((t) => !t.out);
  const q = await quotes([...HSYMS, ...openT().map((t) => t.occ)]);
  if (Object.keys(q).length) { M.q = q; M.qAt = now; }
  const usable = (t: HTrade) => { const x = q[t.occ]; return x?.bid != null && x.bid > 0 ? x.bid : null; };
  for (const t of openT()) {
    const k = t.mode === "live" ? day.tickets.find((y) => y.id === t.id) : null, bid = usable(t);
    if (bid == null || (k && !k.buy.settled)) continue;
    const x = tickExit(t, bid, q[t.sym]?.last ?? null, now);
    if (x) exit(t, x, now);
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
    const dir = readDir(m1, now), trig = readTrigger(m1, dir.d);
    M.read[sym] = { dir, trig, at: slot };
    if (!rth) return;
    for (const t of openT().filter((y) => y.sym === sym)) {
      const bid = usable(t), k = t.mode === "live" ? day.tickets.find((y) => y.id === t.id) : null;
      if (bid == null || (k && !k.buy.settled)) continue;
      const x = barExit(t, m1, bid, now);
      M.dirty = true;
      if (x) exit(t, x, now);
    }
    if (!trig.ok) return;
    const gate = !st.on ? "Hunter kapalı" : gateOf(sym, day.trades, now);
    if (!gate) return enter(sym, dir, trig, slot);
    if (gate !== "açık işlem var") say(sym, `${sideOf(dir.d)} tetiği ${nyClock(slot)}: alınmadı, ${gate}`);
  }));
  for (const sym of HSYMS) paintLast(sym, q[sym]?.last ?? null);
  if (day.tickets.some((k) => !k.done)) await stepLive(now, rth);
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
  const syms = Object.fromEntries(HSYMS.map((s) => [s, { px: M.q[s]?.last ?? barsOf(s).at(-1)?.close ?? null, read: M.read[s] ?? null, gate: st.on ? gateOf(s, day.trades, now) : "Hunter kapalı", bar: barsOf(s).at(-1)?.time ?? null }]));
  return {
    version: HUNTER_VERSION, versionDate: HUNTER_VERSION_DATE, now, state: st, fee: HUNTER_FEE, maxQty: HUNTER_MAX_QTY, proof: proof(), accounts: accounts(st.env), liveReady: PROD && !!deskToken("live"),
    feed: { ...feedInfo(), quoteAt: M.qAt, error: M.err }, syms, trades: day.trades, live: Object.fromEntries(day.trades.filter((t) => !t.out).map((t) => [t.id, M.q[t.occ]?.bid ?? null])),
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
  return barsOf(sym);
}

export type HunterAct = { a: "on"; on: boolean } | { a: "qty"; qty: number } | { a: "close"; id: string } | { a: "closeAll" } | { a: "env"; env: "sim" | "live"; word?: string };
const bad = (m: string): never => { throw new Error(m); };

export const hunterAct = (x: HunterAct): Promise<void> => lock(async () => {
  const now = sec(), { st, day } = await ensure(now), open = day.trades.filter((t) => !t.out);
  if (x.a === "on") { st.on = !!x.on; say(null, st.on ? "Hunter açıldı" : "Hunter durduruldu; açık işlemler izlenmeye devam eder"); }
  else if (x.a === "qty") {
    if (!Number.isInteger(x.qty) || x.qty < 1 || x.qty > HUNTER_MAX_QTY) bad(`Kontrat sayısı 1–${HUNTER_MAX_QTY} olmalı`);
    if (x.qty > 1 && !proof().ok) bad(`Adet, son ${RULES.proveTrades} işlem net artıda bitince artırılabilir`);
    st.qty = x.qty; say(null, `Kontrat sayısı ${x.qty}`);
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
    if (open.length) bad("Açık işlem var; önce kapanmalı");
    if (x.env === "live" && st.env !== "live") {
      if (!proof().ok) bad(`Kilitli: önce son ${RULES.proveTrades} simülasyon işlemi net artıda bitmeli`);
      if (x.word !== LIVE_WORD) bad(`Onay için "${LIVE_WORD}" yazılmalı`);
      if (!PROD || !deskToken("live")) bad("Gerçek hesap yalnız canlı sunucuda bağlanır");
      await readBalance("live");
      st.on = false; // bağlanmak alım başlatmaz: Hunter ayrıca açılır
    }
    st.env = x.env; say(null, x.env === "live" ? "GERÇEK HESABA bağlandı. Hunter kapalı; ayrıca açılmalı" : "Simülasyona dönüldü");
  } else bad("Geçersiz işlem");
  await write(`${PRE}:state`, st);
  await save();
});
