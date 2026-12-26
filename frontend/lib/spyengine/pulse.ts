/**
 * PİYASA NABZI (saf) — iki şefin ortak bilgi akışı: büyük endeksler, SPY'ı taşıyan büyük şirketler ve VIX (kullanıcı talebi 2026-12-26).
 * Her sembol için gün içi değişim (dünkü kapanışa göre) ve son 15 dakikanın değişimi okunur; işlem yönüne göre tek söz söylenir.
 */
export const PULSE_INDEX = ["QQQ", "IWM", "DIA"] as const;
export const PULSE_MEGA = ["NVDA", "AAPL", "MSFT", "AMZN", "GOOGL", "META", "AVGO", "TSLA"] as const;
export const PULSE_SYMS = ["SPY", ...PULSE_INDEX, ...PULSE_MEGA, "VIX"] as const;
/** bu kadardan küçük 15 dk değişim yatay sayılır (%) */
const FLAT = 0.05;
const FLAT_VIX = 0.3;

export interface PulseItem { px: number; /** dünkü kapanışa göre % */ day: number | null; /** son ~15 dakika % */ m15: number | null }
export type PulseWord = "DESTEKLİYOR" | "KARIŞIK" | "TERS";
export interface PulseRead { word: PulseWord; score: number; text: string }

const dir = (v: number | null | undefined, eps: number) => (v == null ? null : v > eps ? 1 : v < -eps ? -1 : 0);
const p1 = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(v).toFixed(1).replace(".", ",")}`;

/** d: işlem yönü. Yeterli veri yoksa null */
export function readPulse(q: Partial<Record<string, PulseItem>>, d: 1 | -1): PulseRead | null {
  const votes = (syms: readonly string[]) => syms.map((s) => dir(q[s]?.m15, FLAT)).filter((v): v is 1 | 0 | -1 => v != null);
  const ix = votes(PULSE_INDEX), mg = votes(PULSE_MEGA), vix = q.VIX, vd = dir(vix?.m15, FLAT_VIX);
  if (ix.length < 2 || mg.length < 5) return null;
  const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const score = (0.3 * avg(ix) + 0.5 * avg(mg) - 0.2 * (vd ?? 0)) * d, up = d === 1 ? "yukarı" : "aşağı", n = (a: number[]) => a.filter((v) => v === d).length;
  return {
    score, word: score >= 0.3 ? "DESTEKLİYOR" : score <= -0.3 ? "TERS" : "KARIŞIK",
    text: `Son 15 dk: endeksler ${n(ix)}/${ix.length} ${up}, büyük şirketler ${n(mg)}/${mg.length} ${up}${vix ? `, VIX ${vix.px.toFixed(2).replace(".", ",")}${vix.m15 == null ? "" : ` (${p1(vix.m15)})`}` : ""}`,
  };
}
