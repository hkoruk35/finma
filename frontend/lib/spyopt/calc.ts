/** SPY OPSİYON sayfası: OTM2 CALL ve PUT primlerinin hesapları (saf; istemci + sunucu). Karar üretmez, emir vermez. */
import { ema, isRthBar, nextTradingDay, nyDateTimeToEpoch, nyParts, isTradingDay, rthCloseMinOf, sessionVwap, type Bar } from "../spyengine/core";
import type { EngineMarkInput } from "../spyengine/engineMarks";
import { LATE_STOP, NOON_STOP, type Follow } from "../spyengine/follow";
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
/** SPY Engine'in o günkü işlem, uyarı ve +%20 kayıtları: grafik işaretlerinin girdisi (engineMarks.ts) */
export type EngineDay = Pick<EngineMarkInput, "alerts" | "trades" | "log" | "tps" | "turns"> & { date: string };
/** v2 (2026-12-30): sayfanın tamamı — BOGA Şef'in önerileri, alış/satışları, adımları ve SPY Engine işaretleri de kayıtta durur */
export interface DayDoc { v: 1 | 2; date: string; spy: OptBar[]; legs: DayLeg[]; savedAt: number; follow?: Follow[]; engine?: EngineDay }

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

/** Bugün SPY Engine'in önerdiği kontrat (2026-12-30, kullanıcı kararı: sayfa yalnız önerilenleri izler; önerilmeyen yön hiç görünmez) */
export interface Pick1 { occ: string; side: OptSide; strike: number; expiry: string; /** ilk öneri anı */ at: number; /** önerilen adet */ qty: number; trades: Follow[] }
/** en yeni öneri başta; warn: henüz tetik vermemiş erken uyarı. Aynı yönde açık işlem ya da 12:00 kuralı yüzünden hiç önerilmeyenler sayılmaz */
export function picksOf(items: readonly Follow[], warn?: { occ: string; side: OptSide; strike: number; expiry: string; bar: number; qty: number } | null): Pick1[] {
  const m = new Map<string, Pick1>();
  for (const f of items) {
    if (f.pass?.open || f.pass?.why === NOON_STOP.why || f.pass?.why === LATE_STOP.why) continue;
    const p = m.get(f.occ);
    if (p) { p.trades.push(f); p.qty = f.qty; } else m.set(f.occ, { occ: f.occ, side: f.side, strike: f.strike, expiry: f.expiry, at: f.trigAt, qty: f.qty, trades: [f] });
  }
  if (warn && !m.has(warn.occ)) m.set(warn.occ, { occ: warn.occ, side: warn.side, strike: warn.strike, expiry: warn.expiry, at: warn.bar + 300, qty: warn.qty, trades: [] });
  const last = (p: Pick1) => p.trades.at(-1)?.trigAt ?? p.at;
  return [...m.values()].sort((a, b) => last(b) - last(a));
}
/** Önerilen kontratın 1 ve 2 strike uzağı (2026-12-31, kullanıcı talebi): yalnız takip ve arşiv, Engine ve Şef ATM ile çalışır */
export const otmOf = (p: Pick<Pick1, "occ" | "side" | "strike">) => ([1, 2] as const).map((otm) => { const strike = strikeOf(p.side, p.strike, otm); return { otm, strike, occ: p.occ.slice(0, -8) + String(Math.round(strike * 1000)).padStart(8, "0") }; });
/** önerilenlerin OTM1 / OTM2 kontratları; kendisi de önerilmiş olanlar ve tekrarlar çıkar */
export const otmOccs = (picks: readonly Pick1[]): string[] => [...new Set(picks.flatMap(otmOf).map((x) => x.occ))].filter((o) => !picks.some((p) => p.occ === o));
/** bir andaki prim: o dakikanın mumundan (ilk yarı açılış, ikinci yarı kapanış); işlem yoksa en çok 5 dk önceki kapanış */
export function premAt(b: Bar[], t: number): number | null {
  const m = Math.floor(t / 60) * 60;
  for (let i = b.length - 1; i >= 0; i--) if (b[i].time <= m) return b[i].time === m && t - m < 30 ? b[i].open : m - b[i].time <= 300 ? b[i].close : null;
  return null;
}
export interface FillRow { t: number; buy: boolean; n: number; px: number; /** satışta ortalama alışa göre kazanç */ pct: number | null; why: string }
/** bir işlemin alış ve satışları, saat sırasıyla */
export function fillsOf(f: Follow): FillRow[] {
  if (!f.buy) return [];
  const r = (f.rungs ?? []).filter((x) => x.at != null && x.px != null), avg = f.buy.prem;
  return [...(r.length ? r.map((x) => ({ t: x.at as number, n: x.n, px: x.px as number })) : [{ t: f.buy.t, n: f.buy.n, px: avg }]).map((x) => ({ ...x, buy: true, pct: null, why: "" })),
    ...(f.sells ?? []).map((x) => ({ t: x.t, buy: false, n: x.n, px: x.prem, pct: x.prem / avg - 1, why: x.why }))].sort((a, b) => a.t - b.t);
}
