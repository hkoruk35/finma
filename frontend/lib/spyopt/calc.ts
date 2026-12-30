/** SPY OPSİYON sayfası: OTM2 CALL ve PUT primlerinin hesapları (saf; istemci + sunucu). Karar üretmez, emir vermez. */
import { ema, isRthBar, nextTradingDay, nyDateTimeToEpoch, nyParts, isTradingDay, rthCloseMinOf, sessionVwap, type Bar } from "../spyengine/core";
import { bs, impliedVol, yearsToExpiry, type OptSide } from "../spyengine/optionPick";

/** [zaman, açılış, tepe, dip, kapanış, hacim] */
export type OptBar = [number, number, number, number, number, number];
/** lt: son işlemin anı (sn) */
export interface OptQuote { bid: number | null; ask: number | null; last: number | null; lt: number; t: number }
export interface OptLeg { occ: string; side: OptSide; otm: 0 | 1 | 2; strike: number; q: OptQuote | null; bars: OptBar[]; /** bars yalnız son dakikalar (eldekine eklenir) */ delta: boolean }
export interface OptBoard { now: number; expiry: string; dte0: boolean; atm: number; spot: number; legs: OptLeg[]; quoteAt: number; note: string | null }

export const OTM_NAMES = ["ATM", "OTM1", "OTM2"] as const;
export const SIDES: OptSide[] = ["CALL", "PUT"];
export const strikeOf = (side: OptSide, atm: number, otm: number) => atm + (side === "CALL" ? otm : -otm);

/** ATM en yakın tam dolar; fiyat iki strike'ın tam ortasında gidip gelirken grafikler sürekli değişmesin diye 0,65$ uzaklaşmadan geçilmez */
export const nextAtm = (prev: number | null, spot: number) => (prev != null && Math.abs(spot - prev) <= 0.65 ? prev : Math.round(spot));

/** Seans günü kapanışa kadar aynı günün vadesi; kapanıştan sonra ve tatilde sıradaki işlem günü */
export function expiryAt(now: number): string {
  const ymd = nyParts(now).ymd;
  return isTradingDay(ymd) && now < nyDateTimeToEpoch(ymd, rthCloseMinOf(ymd)) ? ymd : nextTradingDay(ymd);
}

/** Günlük arşiv: seansın SPY 1m mumları ve o gün ATM/OTM1/OTM2 olabilmiş tüm kontratların 1m primleri */
export interface DayLeg { occ: string; side: OptSide; strike: number; bars: OptBar[] }
export interface DayDoc { v: 1; date: string; spy: OptBar[]; legs: DayLeg[]; savedAt: number }

/** gün içinde ATM olan strike'lar ve kaçar dakika kaldıkları (sayfadaki geçiş kuralıyla) */
export function atmMinutes(spy: OptBar[]): { atm: number; min: number }[] {
  const m = new Map<number, number>();
  let a: number | null = null;
  for (const b of spy) { a = nextAtm(a, b[4]); m.set(a, (m.get(a) ?? 0) + 1); }
  return [...m].map(([atm, min]) => ({ atm, min })).sort((x, y) => x.atm - y.atm);
}

export const toBars = (b: OptBar[]): Bar[] => b.map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume }));

/** Eldeki mumlara yenileri eklenir; canlı işlem fiyatı oluşan muma yazılır */
export function mergeLeg(old: OptBar[] | undefined, leg: OptLeg): OptBar[] {
  const m = new Map((leg.delta ? old ?? [] : []).map((b) => [b[0], b]));
  for (const b of leg.bars) m.set(b[0], b);
  const out = [...m.values()].sort((a, b) => a[0] - b[0]), l = out.at(-1), px = leg.q?.last, t = Math.floor((leg.q?.lt ?? 0) / 60) * 60;
  if (!l || px == null || px <= 0 || !isRthBar({ time: t } as Bar)) return out;
  if (l[0] === t) out[out.length - 1] = [t, l[1], Math.max(l[2], px), Math.min(l[3], px), px, l[5]];
  else if (t > l[0]) out.push([t, px, px, px, px, 0]);
  return out;
}

export interface LegRead {
  mid: number | null; spread: number | null; delta: number | null; iv: number | null; breakeven: number | null;
  /** son 20 dk tepesinden ucuzlama ve dibinden yükselme (oran) */
  back: number | null; up: number | null;
  /** 1 / 5 / 15 / 60 dk değişim oranı */
  ch: (number | null)[]; /** seans başından (ilk mumun açılışı) bu yana */ chOpen: number | null;
  dayHi: number | null; dayLo: number | null; /** günün zirvesinin dakikası */ dayHiAt: number | null;
}
export const SPANS = [1, 5, 15, 60] as const;

/** `now` anından n dakika önceki kapanış; o dakika işlem yoksa en son bilinen (en çok 5 dk eskisi) */
export function closeBefore(b: { time: number; close: number }[], now: number, n: number): number | null {
  const t = Math.floor(now / 60) * 60 - n * 60;
  for (let i = b.length - 1; i >= 0; i--) if (b[i].time <= t) return t - b[i].time <= 300 ? b[i].close : null;
  return null;
}

/** primin zirve yaptığı mum */
export const peakBar = (b: Bar[]): Bar | null => b.reduce<Bar | null>((a, x) => (!a || x.high > a.high ? x : a), null);

/** now: mumların bittiği an (seans kapalıyken son mum) */
export function readLeg(leg: OptLeg, bars: Bar[], spot: number, expiry: string, now: number): LegRead {
  const q = leg.q, ok = q?.bid != null && q.ask != null && q.bid > 0 && q.ask >= q.bid, mid = ok ? ((q.bid as number) + (q.ask as number)) / 2 : null;
  const T = yearsToExpiry(expiry, Math.floor(Date.now() / 1000)), iv = mid != null ? impliedVol(leg.side, mid, spot, leg.strike, T) : null;
  const at = bars.at(-1)?.time, day = at != null ? nyParts(at).ymd : "", today = bars.filter((b) => nyParts(b.time).ymd === day), cur = bars.at(-1)?.close ?? null;
  const top = peakBar(today);
  const w = today.filter((b) => b.time > now - 20 * 60), hi = w.length ? Math.max(...w.map((b) => b.high)) : null, lo = w.length ? Math.min(...w.map((b) => b.low)) : null;
  return {
    mid, spread: ok && mid ? ((q.ask as number) - (q.bid as number)) / mid : null, iv, delta: iv != null ? bs(leg.side, spot, leg.strike, T, iv).delta : null,
    breakeven: ok ? leg.strike + (leg.side === "CALL" ? 1 : -1) * (q.ask as number) : null,
    back: cur != null && hi ? 1 - cur / hi : null, up: cur != null && lo ? cur / lo - 1 : null,
    ch: SPANS.map((n) => { const p = closeBefore(today, now, n); return cur != null && p ? cur / p - 1 : null; }),
    chOpen: cur != null && today[0]?.open ? cur / today[0].open - 1 : null,
    dayHi: top?.high ?? null, dayHiAt: top?.time ?? null, dayLo: today.length ? Math.min(...today.map((b) => b.low)) : null,
  };
}

/** Prim grafiğinin çizgileri: günlük sıfırlanan VWAP, EMA8, EMA20 (1m) */
export function premLines(bars: Bar[]) {
  const c = bars.map((b) => b.close);
  return { vwap: sessionVwap(bars) as (number | null)[], e8: ema(c, 8), e20: ema(c, 20) };
}

/** Günün OTM2 takibi: sayfanın gün boyu OTM2 olarak gösterdiği her kontrat ve o andan bu yana değişimi (2026-12-30, kullanıcı talebi) */
export interface TrackRow {
  side: OptSide; strike: number; /** ilk kez OTM2 olduğu an (sn) ve o anki primi */ at: number; first: number | null;
  now: number | null; /** ilk primden bu yana */ ch: number | null; spans: (number | null)[]; open: number | null;
  /** OTM2 olduktan sonraki en yüksek prim */ hi: number | null; hiAt: number | null;
}
/** SPY'ın 1m mumlarından: sayfadaki geçiş kuralıyla (nextAtm) hangi strike ne zaman OTM2 oldu */
export function otm2Seen(spy: OptBar[]): { side: OptSide; strike: number; at: number }[] {
  const out: { side: OptSide; strike: number; at: number }[] = [];
  let a: number | null = null;
  const add = (px: number, at: number) => { a = nextAtm(a, px); for (const side of SIDES) { const strike = strikeOf(side, a, 2); if (!out.some((x) => x.side === side && x.strike === strike)) out.push({ side, strike, at }); } };
  if (spy.length) add(spy[0][1], spy[0][0]);
  for (const b of spy) add(b[4], b[0] + 60);
  return out;
}
/** bars: o günün 1m primleri · last: canlı fiyat (yoksa son mumun kapanışı) */
export function trackRow(x: { side: OptSide; strike: number; at: number }, bars: OptBar[], last: number | null, now: number): TrackRow {
  const b = toBars(bars), cur = last ?? b.at(-1)?.close ?? null, before = b.filter((y) => y.time + 60 <= x.at).at(-1), after = b.filter((y) => y.time + 60 > x.at);
  const first = before && x.at - before.time <= 360 ? before.close : after[0]?.open ?? null, top = peakBar(after), rel = (p: number | null | undefined) => (cur != null && p ? cur / p - 1 : null);
  const hi = top && (cur == null || top.high >= cur) ? top.high : cur;
  return { ...x, first, now: cur, ch: rel(first), spans: SPANS.map((n) => rel(closeBefore(b, now, n))), open: rel(b[0]?.open), hi, hiAt: top && hi === top.high ? top.time : hi != null ? now : null };
}
