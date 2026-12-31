/**
 * SPY OPSİYON sayfasının prim verisi (sunucu, yalnız okuma — emir ucu yok). Tradier: tek istekte canlı alış/satış, kontrat başına 1m mum.
 * SPY Engine (spyengine/tradier.ts) ve Hunter'ın (hunter/feed.ts) istemcilerinden AYRIDIR: buradaki hata ya da duraklama onları etkilemez.
 * Dakikalık kota (120) ortak anahtarda paylaşılır: sayfa kapalıyken hiç istek atılmaz; kota azalınca önce bu sayfa yavaşlar, sonra durur.
 */
import { isTradingDay, nyDateTimeToEpoch, nyParts, rthCloseMinOf } from "../spyengine/core";
import { occSymbol } from "../spyengine/tradier";
import { expiryAt, nextAtm, SIDES, strikeOf, type OptBar, type OptBoard, type OptLeg, type OptQuote } from "./calc";

const HOST = "https://api.tradier.com";
/** bu sayfanın dakikada en çok isteği · kota bu kadar kalınca yavaşla / dur */
const MAX_PER_MIN = 40, SLOW_AT = 45, STOP_AT = 25;
const sec = () => Math.floor(Date.now() / 1000);
const list = <T>(v: T | T[] | null | undefined): T[] => (Array.isArray(v) ? v : v ? [v] : []);
const num = (v: unknown) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

interface Mem { q: Map<string, { at: number; v: Record<string, OptQuote> }>; b: Map<string, { at: number; v: OptBar[] }>; busy: Map<string, Promise<unknown>>; sent: number[]; left: number | null; pausedUntil: number; err: string | null; spot: number | null }
const G = globalThis as typeof globalThis & { __spyopt?: Mem };
const M = (G.__spyopt ??= { q: new Map(), b: new Map(), busy: new Map(), sent: [], left: null, pausedUntil: 0, err: null, spot: null });

async function get(path: string, params: Record<string, string>): Promise<Record<string, unknown> | null> {
  const token = process.env.TRADIER_TOKEN?.trim(), now = Date.now();
  if (!token) { M.err = "Opsiyon verisi anahtarı tanımlı değil"; return null; }
  M.sent = M.sent.filter((t) => now - t < 60_000);
  if (now < M.pausedUntil || M.sent.length >= MAX_PER_MIN) return null;
  M.sent.push(now);
  try {
    const r = await fetch(`${HOST}${path}?${new URLSearchParams(params)}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(5000) });
    M.left = num(r.headers.get("x-ratelimit-available"));
    if (M.left != null && M.left < STOP_AT) M.pausedUntil = Date.now() + 15_000;
    if (!r.ok) {
      M.err = `Tradier HTTP ${r.status}`;
      if (r.status !== 400) M.pausedUntil = Date.now() + (r.status === 401 ? 300_000 : 20_000);
      return null;
    }
    const j = (await r.json()) as Record<string, unknown>;
    M.err = null;
    return j;
  } catch (e) { M.err = `Tradier ${e instanceof Error ? e.name : "hata"}`; return null; }
}

/** aynı anda gelen aynı istek bir kez gider */
function once<T>(key: string, f: () => Promise<T>): Promise<T> {
  const p = M.busy.get(key) as Promise<T> | undefined;
  if (p) return p;
  const n = f().finally(() => M.busy.delete(key));
  M.busy.set(key, n);
  return n;
}
const trim = <T>(m: Map<string, T>, n: number) => { while (m.size > n) m.delete(m.keys().next().value as string); };
const isOpen = (now: number) => { const p = nyParts(now); return isTradingDay(p.ymd) && p.minutes >= 570 && p.minutes < rthCloseMinOf(p.ymd) + 15; };
const slow = () => M.left != null && M.left < SLOW_AT;

async function quotes(syms: string[], open: boolean): Promise<{ at: number; v: Record<string, OptQuote> } | null> {
  const key = syms.join(","), c = M.q.get(key), ttl = open ? (slow() ? 10_000 : 2800) : 30_000;
  if (c && Date.now() - c.at < ttl) return c;
  return once(`q${key}`, async () => {
    const j = await get("/v1/markets/quotes", { symbols: key, greeks: "false" });
    const rows = list((j?.quotes as { quote?: unknown } | undefined)?.quote) as Record<string, unknown>[];
    if (!rows.length) return c ?? null;
    const v: Record<string, OptQuote> = {};
    for (const q of rows) v[String(q.symbol)] = { bid: num(q.bid), ask: num(q.ask), last: num(q.last), lt: Math.floor((num(q.trade_date) ?? 0) / 1000), t: Math.max(num(q.bid_date) ?? 0, num(q.ask_date) ?? 0) / 1000 };
    const n = { at: Date.now(), v };
    M.q.delete(key); M.q.set(key, n); trim(M.q, 12);
    return n;
  });
}

const stamp = (t: number) => { const p = nyParts(t); return `${p.ymd} ${String(Math.floor(p.minutes / 60)).padStart(2, "0")}:${String(p.minutes % 60).padStart(2, "0")}`; };

const parseBars = (j: Record<string, unknown>): OptBar[] => (list((j.series as { data?: unknown } | null | undefined)?.data) as Record<string, unknown>[])
  .map((x) => [x.timestamp, x.open, x.high, x.low, x.close, x.volume ?? 0].map(Number) as OptBar).filter((b) => b.every(Number.isFinite) && b[4] > 0);

/** ilk istekte önceki işlem gününden bugüne; sonra yalnız son dakikalar */
async function bars(occ: string, now: number, open: boolean, calm = false): Promise<OptBar[]> {
  const c: { at: number; v: OptBar[] } | undefined = M.b.get(occ), ttl = open ? (slow() ? (calm ? 300_000 : 90_000) : calm ? 120_000 : 30_000) : 10 * 60_000;
  if (c && Date.now() - c.at < ttl) return c.v;
  return once(`b${occ}`, async () => {
    let d = nyParts(now).ymd;
    const back = (x: string) => { let e = x; do e = new Date(Date.parse(`${e}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10); while (!isTradingDay(e)); return e; };
    if (!isTradingDay(d) || nyParts(now).minutes < 570) d = back(d);
    const from = c?.v.length ? c.v[c.v.length - 1][0] - 180 : nyDateTimeToEpoch(back(d), 570);
    const j = await get("/v1/markets/timesales", { symbol: occ, interval: "1min", start: stamp(from), end: stamp(now + 60), session_filter: "open" });
    if (!j) return c?.v ?? [];
    const m = new Map<number, OptBar>((c?.v ?? []).map((b) => [b[0], b]));
    for (const b of parseBars(j)) m.set(b[0], b);
    const v = [...m.values()].sort((a, b) => a[0] - b[0]);
    M.b.delete(occ); M.b.set(occ, { at: Date.now(), v }); trim(M.b, 60);
    return v;
  });
}

/** Arşiv için: bir kontratın (ya da SPY'ın) bir seanstaki tüm 1m mumları; okunamadıysa null, işlem yoksa [] */
export async function dayBars(symbol: string, date: string): Promise<OptBar[] | null> {
  const j = await get("/v1/markets/timesales", { symbol, interval: "1min", start: `${date} 09:30`, end: `${date} 16:15`, session_filter: "open" });
  return j ? parseBars(j) : null;
}

/** Yalnız OTM2 CALL ve PUT (kullanıcı kararı 2026-12-30; ATM takibi SPY Engine'in işi). want: istenen ATM strike (yoksa fiyattan) · have: istemcide mumları olan kontratlar, since: oradan sonrası yeter */
export async function board(want: number | null, have: Set<string>, since: number): Promise<OptBoard> {
  const now = sec(), open = isOpen(now), expiry = expiryAt(now);
  if (M.spot == null) M.spot = (await quotes(["SPY"], open))?.v.SPY?.last ?? null;
  if (M.spot == null) throw new Error(M.err ?? "SPY fiyatı okunamadı");
  const atm = want != null && Math.abs(want - M.spot) <= 15 ? want : nextAtm(null, M.spot);
  const legs = SIDES.flatMap((side) => ([2] as const).map((otm) => { const strike = strikeOf(side, atm, otm); return { side, otm, strike, occ: occSymbol("SPY", expiry, side, strike) }; }));
  const [q, all] = await Promise.all([quotes(["SPY", ...legs.map((l) => l.occ)], open), Promise.all(legs.map((l) => bars(l.occ, now, open)))]);
  M.spot = q?.v.SPY?.last ?? M.spot;
  const out: OptLeg[] = legs.map((l, i) => { const delta = since > 0 && have.has(l.occ); return { ...l, q: q?.v[l.occ] ?? null, bars: delta ? all[i].filter((b) => b[0] >= since) : all[i], delta }; });
  const paused = Date.now() < M.pausedUntil || M.sent.length >= MAX_PER_MIN;
  return { now, expiry, dte0: expiry === nyParts(now).ymd, atm, spot: M.spot, legs: out, quoteAt: Math.floor((q?.at ?? 0) / 1000), note: M.err ?? (open && paused ? "Veri kotası azaldı; primler birkaç saniye gecikebilir" : null) };
}

export const OCC = /^SPY(\d{6})([CP])(\d{8})$/;
/** SPY Opsiyon sayfası: SPY Engine'in bugün önerdiği kontratlar (picks) ve onların OTM1 / OTM2'leri (otm; mumları daha seyrek okunur, anlık fiyatı aynı istekte gelir). have / since: board ile aynı */
export async function picksBoard(picks: string[], otm: string[], have: Set<string>, since: number): Promise<OptBoard> {
  const now = sec(), open = isOpen(now), calm = picks.length > 4, occs = [...picks, ...otm];
  const [q, all] = await Promise.all([quotes(["SPY", ...occs], open), Promise.all(occs.map((o, i) => bars(o, now, open, calm || i >= picks.length)))]);
  M.spot = q?.v.SPY?.last ?? M.spot;
  if (M.spot == null) throw new Error(M.err ?? "SPY fiyatı okunamadı");
  const legs: OptLeg[] = occs.map((occ, i) => {
    const m = OCC.exec(occ) as RegExpExecArray, delta = since > 0 && have.has(occ);
    return { occ, side: m[2] === "C" ? "CALL" : "PUT", otm: 0, strike: Number(m[3]) / 1000, q: q?.v[occ] ?? null, bars: delta ? all[i].filter((b) => b[0] >= since) : all[i], delta };
  });
  const paused = Date.now() < M.pausedUntil || M.sent.length >= MAX_PER_MIN, expiry = expiryAt(now);
  return { now, expiry, dte0: expiry === nyParts(now).ymd, atm: Math.round(M.spot), spot: M.spot, legs, quoteAt: Math.floor((q?.at ?? 0) / 1000), note: M.err ?? (open && paused ? "Veri kotası azaldı; primler birkaç saniye gecikebilir" : null) };
}
