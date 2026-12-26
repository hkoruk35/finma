/**
 * ŞEFLERİN DENEYİMİ (saf). Formasyon kitabındaki (playbook.ts) her kurulumun gerçek SPY'daki sonucunu biriktirir ve yeni bir girişte
 * "bunu daha önce kaç kez gördüm, kaçı tuttu" sorusunu yanıtlar. Sonuç ölçüsü: 5m kapanıştan sonra 60 dk içinde fiyat işlem yönünde
 * 1 ATR mi gitti, ters yönde 1 ATR mi (+1 / −1; ikisi de olmazsa 60. dakikadaki yer). Aynı mumda ikisi de görülürse kötüsü sayılır.
 */
import { nyParts, type Bar } from "./core";
import { FORM_IDS, readSetups, type FormId, type SetupCtx, type SetupHit } from "./playbook";

/** bir kurulumun tek örneği: [formasyon, 15m aynı yönde mi, sonuç] */
export type Sample = [FormId, 0 | 1, number];
export interface Cell { n: number; win: number; sum: number }
export type Experience = Record<string, Cell>;
export const cellKey = (f: FormId, same: 0 | 1) => `${f}|${same}`;
/** az örnek sıfıra çekilir: ortalama = toplam / (n + SHRINK) */
export const SHRINK = 50;
/** hüküm için en az örnek ve sınır (ATR) */
export const MIN_N = 60;
export const BAD = -0.04;
export const GOOD = 0.04;

export function outcome(after: Bar[], px: number, d: 1 | -1, a: number, day: string): number {
  let g = 0;
  for (const b of after.slice(0, 12)) {
    if (nyParts(b.time).ymd !== day) break;
    if ((d === 1 ? px - b.low : b.high - px) >= a) return -1;
    if ((d === 1 ? b.high - px : px - b.low) >= a) return 1;
    g = ((b.close - px) * d) / a;
  }
  return g;
}

/** i. mumdaki örnekler (sonucu 60 dk sonrasına bakar: yalnız geçmiş için) */
export function samplesAt(bars: Bar[], i: number): Sample[] {
  const r = readSetups(bars.slice(Math.max(0, i - 800), i + 1));
  if (!r?.hits.length) return [];
  const day = nyParts(bars[i].time).ymd, after = bars.slice(i + 1, i + 13);
  return r.hits.map((h): Sample => [h.form, r.ctx.bias15 === h.d ? 1 : 0, Math.round(outcome(after, r.ctx.px, h.d, r.ctx.atr, day) * 100) / 100]);
}

export function addSamples(x: Experience, s: Sample[]): Experience {
  for (const [f, same, r] of s) {
    const c = (x[cellKey(f, same)] ??= { n: 0, win: 0, sum: 0 });
    c.n++;
    c.sum += r;
    if (r > 0) c.win++;
  }
  return x;
}

export interface Judge {
  /** ATR beklentisi: işlem yönündeki formasyonların ortalaması */ score: number | null;
  verdict: "İYİ" | "ZAYIF" | "NÖTR" | "YOK";
  forms: { form: FormId; n: number; win: number; avg: number }[];
}

export function judge(x: Experience, r: { ctx: SetupCtx; hits: SetupHit[] } | null, d: 1 | -1): Judge {
  const same = r?.ctx.bias15 === d ? 1 : 0;
  const forms = (r?.hits ?? []).filter((h) => h.d === d).map((h) => {
    const c = x[cellKey(h.form, same)] ?? { n: 0, win: 0, sum: 0 };
    return { form: h.form, n: c.n, win: c.win, avg: c.sum / (c.n + SHRINK) };
  });
  const ok = forms.filter((f) => f.n >= MIN_N);
  if (!ok.length) return { score: null, verdict: "YOK", forms };
  const score = ok.reduce((a, f) => a + f.avg, 0) / ok.length;
  return { score, verdict: score <= BAD ? "ZAYIF" : score >= GOOD ? "İYİ" : "NÖTR", forms };
}

export const emptyExperience = (): Experience =>
  Object.fromEntries(FORM_IDS.flatMap((f) => ([0, 1] as const).map((s) => [cellKey(f, s), { n: 0, win: 0, sum: 0 }])));
