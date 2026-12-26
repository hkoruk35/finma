/**
 * FORMASYON KİTABI (saf) — kullanıcının iki PDF'inden (spyedu/: "0DTE Operasyon El Kitabı" ve "12 Formasyon 960 Örnek", 2026-12-26).
 * Kitaptaki 12 formasyonun TANIMI burada ölçülebilir kurala çevrildi. PDF'deki 960 grafik yapay çizimdir (kendi kapağında yazar),
 * onlardan istatistik ÇIKARILMADI; başarı oranları gerçek SPY geçmişinden gelir (experience.ts).
 * Yalnız KAPANMIŞ 5m mumlarla çalışır; 15m yön de kapanmış 15m mumdan okunur (kitap böl. 03).
 */
import { atr, bucketAggregate, ema, nyParts, sessionVwap, type Bar } from "./core";

export const FORMS = {
  TREND: "Trend devamı", PB8: "EMA8 geri çekilme", PB20: "EMA20 geri çekilme", RECLAIM: "VWAP geri alma", REJECT: "VWAP reddi",
  ORB: "Açılış aralığı kırılımı", RETEST: "Kırılım retesti", SWEEP: "Seviye süpürme", FAILED: "Başarısız kırılım", DOUBLE: "İkili dip/tepe",
  ENGULF: "Yutan mum", EXPAND: "Momentum patlaması",
} as const;
export type FormId = keyof typeof FORMS;
export const FORM_IDS = Object.keys(FORMS) as FormId[];

export interface SetupCtx {
  /** kapanmış 15m yön: +1 / −1 / 0 (kararsız) */ bias15: number;
  /** kitabın 0–8 rejim puanı (VWAP, EMA, yapı, hacim); yönlü okunur */ regime: Record<1 | -1, number>;
  /** aynı saatin önceki günlerine göre hacim */ rvol: number | null;
  body: number; /** kapanışın mumdaki yeri 0 dip … 1 tepe */ loc: number;
  /** EMA20'ye uzaklık (ATR) */ ext: number; atr: number; px: number; minutes: number; /** kapanış anı */ t: number;
}
export interface SetupHit { form: FormId; d: 1 | -1 }

const sgn = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);

/** bars: kapanmış normal seans 5m mumları (en az 2 gün, RVOL için ~10 gün) */
export function readSetups(bars: Bar[]): { ctx: SetupCtx; hits: SetupHit[] } | null {
  const b = bars.at(-1);
  if (!b || bars.length < 60) return null;
  const day = nyParts(b.time).ymd, w = bars.slice(-240), n = w.length - 1, now = nyParts(b.time);
  let s = n; while (s > 0 && nyParts(w[s - 1].time).ymd === day) s--;
  const T = w.slice(s), k = T.length - 1;
  if (k < 2 || !s) return null;
  const c = w.map((x) => x.close), E8 = ema(c, 8) as number[], E20 = ema(c, 20) as number[], A = atr(w, 14).at(-1) as number, V = sessionVwap(T) as number[], v = V[k];
  if (!(A > 0) || v == null) return null;
  const rng = Math.max(1e-6, b.high - b.low), body = Math.abs(b.close - b.open) / rng, loc = (b.close - b.low) / rng, p = w[n - 1];
  // RVOL: aynı dakikanın önceki günleri
  const same: number[] = [];
  for (let i = bars.length - 2; i >= 0 && same.length < 10; i--) if (bars[i].time < T[0].time && nyParts(bars[i].time).minutes === now.minutes) same.push(bars[i].volume);
  const av = same.length ? same.reduce((x, y) => x + y, 0) / same.length : 0, rvol = av > 0 ? b.volume / av : null;
  // önceki gün
  const pd = nyParts(w[s - 1].time).ymd, P = w.slice(0, s).filter((x) => nyParts(x.time).ymd === pd), pdh = Math.max(...P.map((x) => x.high)), pdl = Math.min(...P.map((x) => x.low));
  const orh = Math.max(...T.slice(0, 3).map((x) => x.high)), orl = Math.min(...T.slice(0, 3).map((x) => x.low));
  // 15m yön (kapanmış)
  const m15 = bucketAggregate(w, 15).filter((x) => x.time + 900 <= b.time + 300), c15 = m15.map((x) => x.close), a8 = ema(c15, 8).at(-1) as number, a20 = ema(c15, 20).at(-1) as number, l15 = c15.at(-1) as number;
  const bias15 = l15 > v && a8 > a20 ? 1 : l15 < v && a8 < a20 ? -1 : 0;
  // kitap böl. 04 puanı
  const last = T.slice(-12), lv = V.slice(-12);
  const crosses = last.reduce((q, x, i) => q + (i && sgn(x.close - lv[i]) !== sgn(last[i - 1].close - lv[i - 1]) ? 1 : 0), 0);
  const regime = (d: 1 | -1) => {
    const side = (b.close - v) * d > 0, gap = (E8[n] - E20[n]) * d, slope = (E20[n] - E20[n - 3]) * d;
    const hh = (Math.max(...w.slice(-6).map((x) => x.high)) - Math.max(...w.slice(-12, -6).map((x) => x.high))) * d > 0, hl = (Math.min(...w.slice(-6).map((x) => x.low)) - Math.min(...w.slice(-12, -6).map((x) => x.low))) * d > 0;
    return (side ? (crosses === 0 ? 2 : crosses <= 2 ? 1 : 0) : 0) + (gap > 0.25 * A && slope > 0 ? 2 : gap > 0 ? 1 : 0) + (hh && hl ? 2 : hh || hl ? 1 : 0) + (rvol == null ? 1 : rvol >= 1.2 ? 2 : rvol >= 0.8 ? 1 : 0);
  };
  const ctx: SetupCtx = { bias15, regime: { 1: regime(1), [-1]: regime(-1) } as SetupCtx["regime"], rvol, body, loc, ext: (b.close - E20[n]) / A, atr: A, px: b.close, minutes: now.minutes + 5, t: b.time + 300 };
  const hits: SetupHit[] = [];
  for (const d of [1, -1] as const) {
    const hi = (x: Bar) => (d === 1 ? x.high : -x.low), lo = (x: Bar) => (d === 1 ? x.low : -x.high), cl = (x: Bar) => x.close * d, op = (x: Bar) => x.open * d;
    const e8 = (i: number) => E8[i] * d, e20 = (i: number) => E20[i] * d, vw = v * d, green = cl(b) > op(b), brk = cl(b) > hi(p), top = d === 1 ? loc : 1 - loc;
    const trend = e8(n) - e20(n) >= 0.1 * A && e20(n) > e20(n - 3) && cl(b) > vw;
    const add = (form: FormId, ok: boolean) => { if (ok) hits.push({ form, d }); };
    const ix = [n - 2, n - 1, n], impulse = Math.max(...w.slice(-12, -1).map(hi)) - Math.min(...ix.map((i) => lo(w[i]))) >= A;
    add("TREND", trend && green && [n, n - 1, n - 2, n - 3].every((i) => cl(w[i]) > e8(i)) && Math.min(...ix.map((i) => lo(w[i]))) > Math.min(...[n - 3, n - 4, n - 5].map((i) => lo(w[i]))));
    const t20 = ix.some((i) => lo(w[i]) <= e20(i) + 0.1 * A);
    add("PB8", trend && green && brk && impulse && !t20 && ix.some((i) => lo(w[i]) <= e8(i) + 0.05 * A));
    add("PB20", trend && green && impulse && t20 && ix.every((i) => cl(w[i]) > e20(i) - 0.3 * A) && cl(b) > e8(n));
    const sd = T.map((x, i) => sgn((x.close - V[i]) * d));
    add("RECLAIM", k >= 7 && sd[k] > 0 && sd[k - 1] > 0 && sd[k - 2] <= 0 && sd.slice(k - 7, k - 1).filter((q) => q < 0).length >= 4 && green);
    add("REJECT", k >= 7 && sd.slice(k - 5).every((q) => q > 0) && Math.min(lo(b) - vw, lo(p) - V[k - 1] * d) <= 0.15 * A && green && brk);
    const OR = d === 1 ? orh : -orl;
    add("ORB", k >= 3 && now.minutes < 720 && cl(b) > OR && T.slice(3, k).every((x) => cl(x) <= OR) && body >= 0.5 && (rvol ?? 0) >= 1.2);
    if (n >= 34) {
      const lvl = Math.max(...w.slice(n - 32, n - 8).map(hi)), since = w.slice(n - 8, n), f = since.findIndex((x) => cl(x) > lvl + 0.1 * A);
      add("RETEST", f >= 0 && f < 7 && since.slice(f + 1).concat(b).some((x) => lo(x) <= lvl + 0.2 * A) && since.slice(f + 1).every((x) => cl(x) > lvl - 0.2 * A) && green && brk && cl(b) > lvl);
    }
    // karşı taraftaki seviyeler (dip süpürme → CALL)
    const swing = k >= 8 ? Math.min(...T.slice(0, k - 1).map(lo)) : null, under = [d === 1 ? pdl : -pdh, k >= 5 ? (d === 1 ? orl : -orh) : null, swing].filter((x): x is number => x != null);
    const L2 = Math.min(lo(b), lo(p));
    add("SWEEP", green && brk && under.some((q) => L2 < q - 0.05 * A && cl(b) > q && cl(p) > q - 0.3 * A));
    add("FAILED", green && body >= 0.5 && under.slice(0, 2).some((q) => cl(b) > q + 0.1 * A && w.slice(n - 4, n).some((x) => x.time >= T[0].time && cl(x) < q - 0.1 * A) && T.slice(0, Math.max(0, k - 4)).some((x) => cl(x) > q)));
    if (k >= 8) {
      let ok = false;
      const q = T.slice(Math.max(0, k - 24)), m = q.length - 1;
      for (let j = m - 1; j >= m - 4 && j > 4 && !ok; j--) for (let i = j - 4; i >= Math.max(0, j - 18) && !ok; i--) {
        const neck = Math.max(...q.slice(i + 1, j).map(hi)), base = Math.min(...q.slice(i, m + 1).map(lo));
        ok = Math.abs(lo(q[i]) - lo(q[j])) <= 0.3 * A && Math.min(lo(q[i]), lo(q[j])) <= base + 0.05 * A && neck - Math.max(lo(q[i]), lo(q[j])) >= A && cl(b) > neck && cl(p) <= neck;
      }
      add("DOUBLE", ok);
    }
    const near = [v, E20[n], pdh, pdl, orh, orl].some((q) => lo(b) <= q * d + 0.3 * A && lo(b) >= q * d - 0.6 * A);
    add("ENGULF", green && cl(p) < op(p) && cl(b) > op(p) && op(b) <= cl(p) + 0.05 * A && near && (rvol ?? 1) >= 1);
    const q6 = w.slice(n - 6, n);
    add("EXPAND", Math.max(...q6.map((x) => x.high)) - Math.min(...q6.map((x) => x.low)) <= 2 * A && rng >= 1.3 * A && body >= 0.6 && green && top >= 0.75 && (rvol ?? 0) >= 1.2);
  }
  return { ctx, hits };
}
