/**
 * SONRAKİ MUM TAHMİNİ (hacim + mum yapısı · yalnız gösterim, karar vermez).
 * Son kapanan 5m mumun özellikleri (yön · göreli hacim · şekil · VWAP'ın üstü/altı) geçmişte aynı olan mumlar bulunur;
 * onların ardından gelen 3 mumun medyan hareketi (ATR birimi) tahmin mumu olarak çizilir. İsabet ileriye dönük ölçülür:
 * her örnek yalnız kendisinden ÖNCEKİ mumlarla tahmin edilir (son %40 dilim). 2026-12-22 ölçümü (SPY 60 gün): %52,3 — yazı-turaya yakın.
 */
import { nyParts, type Bar } from "./core";

export interface NextCandles {
  /** tahmin mumları (hacim 0) */
  ghost: Bar[];
  /** her adımda yükseliş olasılığı (%) */
  upPct: number[];
  samples: number;
  /** bu mumun tarifi */
  what: string;
  /** ileriye dönük ölçülen 1. mum yön isabeti (%) ve deneme sayısı */
  hitPct: number | null;
  tested: number;
}

const H = 3, MIN_N = 40, STEP = 300;
const SHAPE: Record<string, string> = { "eng+": "yutan boğa", "eng-": "yutan ayı", ham: "alt fitilli", star: "üst fitilli", doji: "doji", big: "dolu gövde", n: "normal gövde" };

interface Row { day: string; key: [number, number, string, number]; atr: number }

function rowsOf(b: Bar[]): (Row | null)[] {
  let pv = 0, vv = 0, day = "", atr = 0, volSum = 0;
  return b.map((x, i) => {
    const d = nyParts(x.time).ymd;
    if (d !== day) { day = d; pv = 0; vv = 0; }
    const v = x.volume || 0;
    pv += ((x.high + x.low + x.close) / 3) * v; vv += v;
    atr = atr === 0 ? x.high - x.low : (atr * 13) / 14 + (x.high - x.low) / 14;
    const avg = i >= 20 ? volSum / 20 : 0;
    volSum += v - (i >= 20 ? b[i - 20].volume || 0 : 0);
    if (i < 20) return null;
    const rv = avg > 0 ? v / avg : 1;
    const rng = Math.max(x.high - x.low, 1e-9), body = x.close - x.open, p = b[i - 1];
    const upW = (x.high - Math.max(x.open, x.close)) / rng, dnW = (Math.min(x.open, x.close) - x.low) / rng;
    const shape = body > 0 && p.close < p.open && x.close >= p.open && x.open <= p.close ? "eng+"
      : body < 0 && p.close > p.open && x.close <= p.open && x.open >= p.close ? "eng-"
      : dnW > 0.55 ? "ham" : upW > 0.55 ? "star" : Math.abs(body) / rng < 0.15 ? "doji" : Math.abs(body) / rng > 0.7 ? "big" : "n";
    return { day: d, atr, key: [body > 0 ? 1 : -1, rv < 0.8 ? 0 : rv < 1.5 ? 1 : 2, shape, x.close > (vv > 0 ? pv / vv : x.close) ? 1 : -1] };
  });
}

/** i'den önce, sonuçları i'den önce bitmiş aynı yapıdaki mumlar (yeterli değilse koşul gevşetilir: VWAP, sonra şekil) */
function analogs(rows: (Row | null)[], i: number): number[] {
  const me = rows[i]!;
  let out: number[] = [];
  for (const depth of [4, 3, 2]) {
    out = [];
    for (let j = 20; j < i - H; j++) {
      const r = rows[j]!;
      let same = true;
      for (let k = 0; k < depth; k++) if (r.key[k] !== me.key[k]) { same = false; break; }
      if (same && rows[j + H]!.day === r.day) out.push(j);
    }
    if (out.length >= MIN_N) break;
  }
  return out;
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] ?? 0; };

/** `bars`: çok günlü, KAPANMIŞ RTH 5m mumlar (eskiden yeniye) */
export function nextCandles(bars: Bar[]): NextCandles | null {
  const b = bars.slice(-4700);
  if (b.length < 200) return null;
  const rows = rowsOf(b);
  const i = b.length - 1;
  const an = analogs(rows, i);
  if (an.length < MIN_N) return null;
  const me = rows[i]!;

  let hit = 0, tested = 0;
  for (let t = Math.floor(b.length * 0.6); t < b.length - 1; t++) {
    if (rows[t + 1]!.day !== rows[t]!.day) continue;
    const a = analogs(rows, t);
    if (a.length < MIN_N) continue;
    const p = a.filter((j) => b[j + 1].close > b[j].close).length / a.length;
    const act = b[t + 1].close - b[t].close;
    if (act === 0 || p === 0.5) continue;
    if ((p > 0.5) === act > 0) hit++;
    tested++;
  }

  const ghost: Bar[] = [], upPct: number[] = [];
  let prev = b[i].close;
  const last = nyParts(b[i].time);
  for (let h = 1; h <= H; h++) {
    const time = b[i].time + h * STEP;
    const np = nyParts(time);
    if (np.ymd !== last.ymd || np.minutes >= 16 * 60) break;
    const up = an.filter((j) => b[j + h].close > b[j + h - 1].close).length / an.length;
    const dir = up >= 0.5 ? 1 : -1;
    // çoğunluk yönündeki örneklerin medyan gövdesi; fitiller tüm örneklerin medyanı
    const body = median(an.map((j) => (b[j + h].close - b[j + h].open) / rows[j]!.atr).filter((v) => v * dir > 0).map(Math.abs)) * me.atr * dir;
    const wickUp = median(an.map((j) => (b[j + h].high - Math.max(b[j + h].open, b[j + h].close)) / rows[j]!.atr)) * me.atr;
    const wickDn = median(an.map((j) => (Math.min(b[j + h].open, b[j + h].close) - b[j + h].low) / rows[j]!.atr)) * me.atr;
    const close = prev + body;
    ghost.push({ time, open: prev, close, high: Math.max(prev, close) + wickUp, low: Math.min(prev, close) - wickDn, volume: 0 });
    upPct.push(Math.round(up * 100));
    prev = close;
  }
  const [d, v, s, w] = me.key;
  return {
    ghost, upPct, samples: an.length,
    what: `${d > 0 ? "yeşil" : "kırmızı"} · ${v === 0 ? "düşük" : v === 1 ? "normal" : "yüksek"} hacim · ${SHAPE[s]} · VWAP ${w > 0 ? "üstü" : "altı"}`,
    hitPct: tested ? Math.round((hit / tested) * 1000) / 10 : null, tested,
  };
}
