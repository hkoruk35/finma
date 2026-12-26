/**
 * HUNTER veri akışı (sunucu): Tradier CANLI fiyat ve 1m mumlar — SPY, QQQ, IWM. Yalnız okuma.
 * SPY Engine'in istemcisinden (spyengine/tradier.ts) ayrıdır: buradaki bir hata ya da kota duraklaması SPY sayfasını etkilemez.
 * Dakikalık kota (120) ortak anahtarda paylaşılır; kalan kota azalınca Hunter kendini yavaşlatır.
 */
import { nyParts, type Bar } from "../spyengine/core";
import { HSYMS, type HSym } from "./engine";

const HOST = "https://api.tradier.com";
const list = <T>(v: T | T[] | null | undefined): T[] => (Array.isArray(v) ? v : v ? [v] : []);
const num = (v: unknown) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

export interface Quote { bid: number | null; ask: number | null; last: number | null; /** dünkü kapanış */ prev?: number | null; /** en yeni alış/satış anı (sn) */ t: number }
interface Feed { bars: Record<HSym, Bar[]>; barAt: Record<HSym, number>; day: string; pausedUntil: number; left: number | null; err: { t: number; text: string } | null; okAt: number; exp: Record<string, { ymd: string; v: string[] }> }
const G = globalThis as typeof globalThis & { __hunterFeed?: Feed };
const zero = <T>(f: () => T) => Object.fromEntries(HSYMS.map((s) => [s, f()])) as Record<HSym, T>;
const F = (G.__hunterFeed ??= { bars: zero(() => []), barAt: zero(() => 0), day: "", pausedUntil: 0, left: null, err: null, okAt: 0, exp: {} });

const sec = () => Math.floor(Date.now() / 1000);
export const feedInfo = () => ({ okAt: F.okAt, left: F.left, err: F.err, paused: Date.now() < F.pausedUntil });
/** ortak kota azaldı: SPY Engine'e yer bırak */
export const feedTight = () => F.left != null && F.left < 30;

async function get(path: string, params: Record<string, string>): Promise<Record<string, unknown> | null> {
  const token = process.env.TRADIER_TOKEN?.trim();
  if (!token) { F.err = { t: sec(), text: "TRADIER_TOKEN tanımlı değil" }; return null; }
  if (Date.now() < F.pausedUntil) return null;
  try {
    const r = await fetch(`${HOST}${path}?${new URLSearchParams(params)}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(5000) });
    F.left = num(r.headers.get("x-ratelimit-available"));
    if (!r.ok) {
      F.err = { t: sec(), text: `Tradier HTTP ${r.status} ${path}` };
      if (r.status !== 400) F.pausedUntil = Date.now() + (r.status === 401 ? 300_000 : 15_000);
      return null;
    }
    const j = (await r.json()) as Record<string, unknown>;
    F.okAt = sec();
    return j;
  } catch (e) { F.err = { t: sec(), text: `${e instanceof Error ? e.name : "hata"} ${path}` }; return null; }
}

/** Tek istekte dayanaklar + açık kontratlar. Okunamazsa boş. */
export async function quotes(syms: string[]): Promise<Record<string, Quote>> {
  if (!syms.length) return {};
  const j = await get("/v1/markets/quotes", { symbols: [...new Set(syms)].join(","), greeks: "false" });
  const out: Record<string, Quote> = {};
  for (const q of list((j?.quotes as { quote?: unknown } | undefined)?.quote) as Record<string, unknown>[])
    out[String(q.symbol)] = { bid: num(q.bid), ask: num(q.ask), last: num(q.last), prev: num(q.prevclose), t: Math.max(num(q.bid_date) ?? 0, num(q.ask_date) ?? 0) / 1000 };
  return out;
}

const stamp = (t: number) => { const p = nyParts(t), m = p.minutes; return `${p.ymd} ${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };

/** dönen değer: Tradier'ın verdiği son mumun anı (canlı fiyattan boyanan mum sayılmaz) */
async function load(sym: HSym, from: number): Promise<number | null> {
  const j = await get("/v1/markets/timesales", { symbol: sym, interval: "1min", start: stamp(from), end: stamp(sec() + 60), session_filter: "all" });
  if (!j) return null;
  let top = 0;
  const m = new Map(F.bars[sym].map((b) => [b.time, b]));
  for (const x of list((j.series as { data?: unknown } | null | undefined)?.data) as Record<string, unknown>[]) {
    const [time, open, high, low, close, volume] = [x.timestamp, x.open, x.high, x.low, x.close, x.volume].map(Number);
    if ([time, open, high, low, close].every(Number.isFinite) && close > 0 && time % 60 === 0) { m.set(time, { time, open, high, low, close, volume: volume || 0 }); top = Math.max(top, time); }
  }
  F.bars[sym] = [...m.values()].sort((a, b) => a.time - b.time).slice(-12000);
  F.barAt[sym] = sec();
  return top;
}

/** 1m seriyi günceller: günde bir kez birkaç günlük geçmiş, sonra yalnız son dakikalar */
export async function refreshBars(sym: HSym): Promise<number | null> {
  const now = sec(), ymd = nyParts(now).ymd;
  if (F.day !== ymd) { F.day = ymd; F.bars = zero(() => []); F.barAt = zero(() => 0); }
  const last = F.bars[sym].at(-1)?.time ?? 0;
  return load(sym, F.bars[sym].length < 300 ? now - 10 * 86400 : Math.max(last - 180, now - 5 * 86400));
}
export const barsOf = (sym: HSym) => F.bars[sym];
export const barAge = (sym: HSym) => sec() - F.barAt[sym];
/** canlı fiyat oluşan 1m muma işlenir (yalnız grafik; kararlar kapanmış mumla) */
export function paintLast(sym: HSym, px: number | null): void {
  const b = F.bars[sym], t = Math.floor(sec() / 60) * 60, l = b.at(-1);
  if (px == null || !l) return;
  if (l.time === t) b[b.length - 1] = { ...l, close: px, high: Math.max(l.high, px), low: Math.min(l.low, px) };
  else if (l.time < t && t - l.time <= 600) b.push({ time: t, open: px, high: px, low: px, close: px, volume: 0 });
}

export async function expirations(sym: HSym): Promise<string[]> {
  const ymd = nyParts(sec()).ymd, c = F.exp[sym];
  if (c?.ymd === ymd) return c.v;
  const j = await get("/v1/markets/options/expirations", { symbol: sym, includeAllRoots: "true" });
  const v = list((j?.expirations as { date?: string | string[] } | undefined)?.date).filter((d) => d >= ymd).sort();
  if (v.length) F.exp[sym] = { ymd, v };
  return v;
}
