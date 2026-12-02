/**
 * v3.17 (2026-12-02, kullanıcı talebi) — TEKNİK ANALİZ sekmesi hesapları (saf, izomorfik).
 *
 * 5m ve 15m için ayrı: EMA8/20/50 · seans VWAP · Bollinger (20, 2) + bant genişliği yüzdeliği · Keltner (20, 1,5 ATR) ile
 * SIKIŞMA (BB Keltner içinde) · RSI14 · MACD (12/26/9) · ADX14 · hacim (RVOL = hacim / son 20 mum ort.) ·
 * akıllı para göstergeleri: CMF20 (para akışı), OBV eğimi ve fiyat–OBV uyumsuzluğu, MFI14, emilim (yüksek hacim + dar mum).
 * Destek/direnç: fraktal salınım tepe/dipleri (2+2) kümelenir (0,3 ATR), dokunuş sayısı güç; dışarıdan gelen seviyeler (pivot, POC…) eklenir.
 * Senaryolar: KIRILIM (direnç/destek üstü/altı hacimli kapanış) · SIKIŞMA PATLAMASI · GERİ ÇEKİLME (trendde EMA20/VWAP) · AŞIRI UZAMA.
 * Yön görüşü puanla (EMA dizilimi, VWAP, MACD, CMF, OBV, RSI; ADX güç). Bu bölüm İŞLEM TETİĞİ VERMEZ — tetik yalnız Takip Sistemi'nde.
 */

import { nyParts, type Bar } from "./core";

export type Dir = 1 | -1 | 0;
const r2 = (n: number) => Math.round(n * 100) / 100;

function emaArr(xs: number[], p: number): number[] {
  const k = 2 / (p + 1);
  const out: number[] = [];
  xs.forEach((x, i) => out.push(i === 0 ? x : out[i - 1] + k * (x - out[i - 1])));
  return out;
}
function smaArr(xs: number[], p: number): (number | null)[] {
  let s = 0;
  return xs.map((x, i) => { s += x; if (i >= p) s -= xs[i - p]; return i >= p - 1 ? s / p : null; });
}
function stdArr(xs: number[], p: number, mean: (number | null)[]): (number | null)[] {
  return xs.map((_, i) => {
    const m = mean[i];
    if (m == null) return null;
    let v = 0;
    for (let k = i - p + 1; k <= i; k++) v += (xs[k] - m) ** 2;
    return Math.sqrt(v / p);
  });
}
function wilder(xs: number[], p: number): number[] {
  const out: number[] = [];
  xs.forEach((x, i) => out.push(i === 0 ? x : i < p ? (out[i - 1] * i + x) / (i + 1) : (out[i - 1] * (p - 1) + x) / p));
  return out;
}

export interface Series {
  bars: Bar[];
  ema8: number[];
  ema20: number[];
  ema50: number[];
  vwap: number[];
  bbMid: (number | null)[];
  bbUp: (number | null)[];
  bbLo: (number | null)[];
  kcUp: (number | null)[];
  kcLo: (number | null)[];
  squeeze: boolean[];
  atr: number[];
  rsi: number[];
  macdHist: number[];
  adx: number[];
  pdi: number[];
  mdi: number[];
  obv: number[];
  cmf: (number | null)[];
  mfi: (number | null)[];
  rvol: (number | null)[];
}

export function computeSeries(bars: Bar[]): Series {
  const c = bars.map((b) => b.close);
  // seans VWAP (her NY gününde sıfırlanır)
  const vwap: number[] = [];
  let day = "", pv = 0, vv = 0;
  bars.forEach((b) => {
    const d = nyParts(b.time).ymd;
    if (d !== day) { day = d; pv = 0; vv = 0; }
    const v = b.volume || 0;
    pv += ((b.high + b.low + b.close) / 3) * v; vv += v;
    vwap.push(vv > 0 ? pv / vv : b.close);
  });
  const bbMid = smaArr(c, 20);
  const sd = stdArr(c, 20, bbMid);
  const tr = bars.map((b, i) => (i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close))));
  const atr = wilder(tr, 14);
  const e20 = emaArr(c, 20);
  const bbUp = bbMid.map((m, i) => (m == null || sd[i] == null ? null : m + 2 * (sd[i] as number)));
  const bbLo = bbMid.map((m, i) => (m == null || sd[i] == null ? null : m - 2 * (sd[i] as number)));
  const kcUp = e20.map((m, i) => (i < 19 ? null : m + 1.5 * atr[i]));
  const kcLo = e20.map((m, i) => (i < 19 ? null : m - 1.5 * atr[i]));
  const squeeze = bars.map((_, i) => bbUp[i] != null && kcUp[i] != null && (bbUp[i] as number) < (kcUp[i] as number) && (bbLo[i] as number) > (kcLo[i] as number));
  // RSI14 (Wilder)
  const up = c.map((x, i) => (i ? Math.max(0, x - c[i - 1]) : 0)), dn = c.map((x, i) => (i ? Math.max(0, c[i - 1] - x) : 0));
  const au = wilder(up, 14), ad = wilder(dn, 14);
  const rsi = au.map((u, i) => (ad[i] === 0 ? 100 : 100 - 100 / (1 + u / ad[i])));
  const e26 = emaArr(c, 26);
  const macd = emaArr(c, 12).map((x, i) => x - e26[i]);
  const sig = emaArr(macd, 9);
  const macdHist = macd.map((x, i) => x - sig[i]);
  // ADX14
  const pdm = bars.map((b, i) => { if (!i) return 0; const u = b.high - bars[i - 1].high, d = bars[i - 1].low - b.low; return u > d && u > 0 ? u : 0; });
  const mdm = bars.map((b, i) => { if (!i) return 0; const u = b.high - bars[i - 1].high, d = bars[i - 1].low - b.low; return d > u && d > 0 ? d : 0; });
  const sp = wilder(pdm, 14), sm = wilder(mdm, 14);
  const pdi = sp.map((x, i) => (atr[i] > 0 ? (100 * x) / atr[i] : 0)), mdi = sm.map((x, i) => (atr[i] > 0 ? (100 * x) / atr[i] : 0));
  const dx = pdi.map((p, i) => (p + mdi[i] > 0 ? (100 * Math.abs(p - mdi[i])) / (p + mdi[i]) : 0));
  const adx = wilder(dx, 14);
  // OBV · CMF20 · MFI14 · RVOL20
  const obv: number[] = [];
  bars.forEach((b, i) => obv.push(i === 0 ? 0 : obv[i - 1] + (b.close > bars[i - 1].close ? b.volume || 0 : b.close < bars[i - 1].close ? -(b.volume || 0) : 0)));
  const mfv = bars.map((b) => (b.high > b.low ? (((b.close - b.low) - (b.high - b.close)) / (b.high - b.low)) * (b.volume || 0) : 0));
  const cmf = bars.map((_, i) => {
    if (i < 19) return null;
    let a = 0, v = 0;
    for (let k = i - 19; k <= i; k++) { a += mfv[k]; v += bars[k].volume || 0; }
    return v > 0 ? a / v : null;
  });
  const tp = bars.map((b) => (b.high + b.low + b.close) / 3);
  const mfi = bars.map((_, i) => {
    if (i < 14) return null;
    let pos = 0, neg = 0;
    for (let k = i - 13; k <= i; k++) { const f = tp[k] * (bars[k].volume || 0); if (tp[k] > tp[k - 1]) pos += f; else if (tp[k] < tp[k - 1]) neg += f; }
    return neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
  });
  const vAvg = smaArr(bars.map((b) => b.volume || 0), 20);
  const rvol = bars.map((b, i) => (i > 0 && vAvg[i - 1] ? (b.volume || 0) / (vAvg[i - 1] as number) : null));
  return {
    bars, ema8: emaArr(c, 8), ema20: e20, ema50: emaArr(c, 50), vwap, bbMid, bbUp, bbLo, kcUp, kcLo, squeeze, atr, rsi, macdHist, adx, pdi, mdi, obv, cmf, mfi, rvol,
  };
}

export interface SRLevel { price: number; kind: "R" | "S"; touches: number; label: string; ext?: boolean }
export interface Scenario {
  key: "BREAKOUT" | "BREAKDOWN" | "SQUEEZE" | "PULLBACK" | "EXTENDED";
  dir: Dir;
  title: string;
  strength: "GÜÇLÜ" | "ORTA" | "ZAYIF";
  trigger: number | null;
  target: number | null;
  invalid: number | null;
  text: string;
  reasons: string[];
}
export interface TechRead {
  tf: string;
  s: Series;
  last: number;
  price: number;
  verdict: { dir: Dir; score: number; word: string; strength: string; reasons: string[] };
  levels: SRLevel[];
  scenarios: Scenario[];
  ind: { label: string; value: string; tone: "bull" | "bear" | "neutral" | "warn"; hint: string }[];
  squeezeBars: number;
  bbWidthPct: number | null;
  smart: { dir: Dir; text: string };
}

/** fraktal salınım tepe/dipleri → kümelenmiş destek/direnç */
function srLevels(s: Series, price: number, ext: { price: number; label: string }[]): SRLevel[] {
  const b = s.bars;
  const atr = s.atr[s.atr.length - 1] || 0.5;
  const piv: { p: number; hi: boolean }[] = [];
  for (let i = 2; i < b.length - 2; i++) {
    if (b[i].high >= Math.max(b[i - 1].high, b[i - 2].high, b[i + 1].high, b[i + 2].high)) piv.push({ p: b[i].high, hi: true });
    if (b[i].low <= Math.min(b[i - 1].low, b[i - 2].low, b[i + 1].low, b[i + 2].low)) piv.push({ p: b[i].low, hi: false });
  }
  const cl: { p: number; n: number }[] = [];
  for (const x of piv.sort((u, v) => u.p - v.p)) {
    const last = cl[cl.length - 1];
    if (last && Math.abs(x.p - last.p / last.n) <= 0.3 * atr) { last.p += x.p; last.n++; }
    else cl.push({ p: x.p, n: 1 });
  }
  const out: SRLevel[] = cl.map((k) => {
    const p = k.p / k.n;
    return { price: r2(p), kind: p >= price ? "R" : "S", touches: k.n, label: `salınım ${k.n}×` } as SRLevel;
  });
  for (const e of ext) if (Number.isFinite(e.price)) out.push({ price: r2(e.price), kind: e.price >= price ? "R" : "S", touches: 2, label: e.label, ext: true });
  const near = out.filter((l) => Math.abs(l.price - price) <= 4 * atr);
  // her yönde en yakın/en güçlü 4 seviye
  const pick = (k: "R" | "S") => near.filter((l) => l.kind === k).sort((u, v) => Math.abs(u.price - price) - Math.abs(v.price - price)).slice(0, 4);
  return [...pick("R"), ...pick("S")];
}

export function techRead(bars: Bar[], tf: string, ext: { price: number; label: string }[] = []): TechRead | null {
  if (bars.length < 30) return null;
  const s = computeSeries(bars);
  const i = bars.length - 1;
  const b = bars[i];
  const price = b.close;
  const atr = s.atr[i] || 0.01;
  const reasons: string[] = [];
  let score = 0;
  const add = (v: number, why: string) => { score += v; if (v) reasons.push(`${v > 0 ? "▲" : "▼"} ${why}`); };
  const stack: Dir = s.ema8[i] > s.ema20[i] && s.ema20[i] > s.ema50[i] ? 1 : s.ema8[i] < s.ema20[i] && s.ema20[i] < s.ema50[i] ? -1 : 0;
  add(2 * stack, stack > 0 ? "EMA8 > EMA20 > EMA50 (trend dizilimi)" : "EMA8 < EMA20 < EMA50 (trend dizilimi)");
  add(price > s.vwap[i] ? 1 : price < s.vwap[i] ? -1 : 0, price > s.vwap[i] ? "fiyat VWAP üstünde" : "fiyat VWAP altında");
  const mh = s.macdHist[i], mhp = s.macdHist[i - 1];
  add(mh > 0 && mh >= mhp ? 1 : mh < 0 && mh <= mhp ? -1 : 0, mh > 0 ? "MACD histogramı pozitif ve artıyor" : "MACD histogramı negatif ve azalıyor");
  const cmf = s.cmf[i] ?? 0;
  add(cmf > 0.05 ? 1 : cmf < -0.05 ? -1 : 0, cmf > 0 ? `para girişi (CMF ${cmf.toFixed(2)})` : `para çıkışı (CMF ${cmf.toFixed(2)})`);
  const obvSl = s.obv[i] - s.obv[Math.max(0, i - 10)];
  const pxSl = price - bars[Math.max(0, i - 10)].close;
  add(obvSl > 0 && pxSl >= 0 ? 1 : obvSl < 0 && pxSl <= 0 ? -1 : 0, obvSl > 0 ? "OBV yükseliyor (hacim alıcıda)" : "OBV düşüyor (hacim satıcıda)");
  const rsi = s.rsi[i];
  add(rsi > 55 ? 1 : rsi < 45 ? -1 : 0, `RSI ${rsi.toFixed(0)}`);
  const adx = s.adx[i];
  const dir: Dir = score >= 3 ? 1 : score <= -3 ? -1 : 0;
  const strength = adx >= 25 ? "güçlü trend (ADX " + adx.toFixed(0) + ")" : adx >= 18 ? "orta trend (ADX " + adx.toFixed(0) + ")" : "zayıf/yatay (ADX " + adx.toFixed(0) + ")";
  // akıllı para: CMF + OBV uyumsuzluğu + emilim
  let smartDir: Dir = cmf > 0.05 && obvSl > 0 ? 1 : cmf < -0.05 && obvSl < 0 ? -1 : 0;
  const smartBits: string[] = [];
  const hi20 = Math.max(...bars.slice(i - 20, i).map((x) => x.high)), lo20 = Math.min(...bars.slice(i - 20, i).map((x) => x.low));
  const obv20hi = Math.max(...s.obv.slice(i - 20, i)), obv20lo = Math.min(...s.obv.slice(i - 20, i));
  if (b.high > hi20 && s.obv[i] < obv20hi) { smartBits.push("fiyat yeni tepe, OBV teyit etmiyor (dağıtım uyumsuzluğu)"); smartDir = -1; }
  if (b.low < lo20 && s.obv[i] > obv20lo) { smartBits.push("fiyat yeni dip, OBV teyit etmiyor (toplama uyumsuzluğu)"); smartDir = 1; }
  const rv = s.rvol[i];
  if (rv != null && rv >= 1.8 && b.high - b.low <= 0.6 * atr) smartBits.push(`emilim: yüksek hacim (×${rv.toFixed(1)}) dar mum — ${b.close >= (b.high + b.low) / 2 ? "alıcı satışı karşılıyor" : "satıcı alımı karşılıyor"}`);
  if (!smartBits.length) smartBits.push(smartDir > 0 ? "CMF ve OBV birlikte alıcı yönünde" : smartDir < 0 ? "CMF ve OBV birlikte satıcı yönünde" : "para akışı net değil");
  // sıkışma
  let sqz = 0;
  for (let k = i; k >= 0 && s.squeeze[k]; k--) sqz++;
  const widths = s.bbUp.map((u, k) => (u != null && s.bbMid[k] ? ((u - (s.bbLo[k] as number)) / (s.bbMid[k] as number)) * 100 : null)).filter((x): x is number => x != null);
  const wNow = widths[widths.length - 1] ?? null;
  const wRank = wNow != null && widths.length > 20 ? (widths.slice(-120).filter((w) => w < wNow).length / Math.min(120, widths.length)) * 100 : null;
  const levels = srLevels(s, price, ext);
  const R = levels.filter((l) => l.kind === "R").sort((u, v) => u.price - v.price);
  const S = levels.filter((l) => l.kind === "S").sort((u, v) => v.price - u.price);
  const r1 = R.find((l) => l.price - price >= 0.1 * atr) ?? null, s1 = S.find((l) => price - l.price >= 0.1 * atr) ?? null;
  const r2l = r1 ? R.find((l) => l.price > r1.price + 0.3 * atr) ?? null : null;
  const s2l = s1 ? S.find((l) => l.price < s1.price - 0.3 * atr) ?? null : null;
  const volUp = rv != null && rv >= 1.2;
  const scen: Scenario[] = [];
  const grade = (n: number): Scenario["strength"] => (n >= 3 ? "GÜÇLÜ" : n >= 2 ? "ORTA" : "ZAYIF");
  if (r1 && r1.price - price <= 1.5 * atr) {
    const why = [dir > 0 && "yön görüşü yukarı", sqz > 0 && "sıkışma var", volUp && "hacim artıyor", cmf > 0 && "para girişi"].filter(Boolean) as string[];
    scen.push({ key: "BREAKOUT", dir: 1, title: "Kırılım ▲", strength: grade(why.length), trigger: r1.price, target: r2l?.price ?? r2(r1.price + 1.5 * atr), invalid: r2(r1.price - 0.5 * atr),
      text: `${tf} kapanış ${r1.price.toFixed(2)} (${r1.label}) üstünde, hacimli (RVOL ≥ 1,5) → hedef ${(r2l?.price ?? r1.price + 1.5 * atr).toFixed(2)}; geri ${r1.price.toFixed(2)} altına dönüş = sahte kırılım`, reasons: why });
  }
  if (s1 && price - s1.price <= 1.5 * atr) {
    const why = [dir < 0 && "yön görüşü aşağı", sqz > 0 && "sıkışma var", volUp && "hacim artıyor", cmf < 0 && "para çıkışı"].filter(Boolean) as string[];
    scen.push({ key: "BREAKDOWN", dir: -1, title: "Kırılım ▼", strength: grade(why.length), trigger: s1.price, target: s2l?.price ?? r2(s1.price - 1.5 * atr), invalid: r2(s1.price + 0.5 * atr),
      text: `${tf} kapanış ${s1.price.toFixed(2)} (${s1.label}) altında, hacimli (RVOL ≥ 1,5) → hedef ${(s2l?.price ?? s1.price - 1.5 * atr).toFixed(2)}; geri ${s1.price.toFixed(2)} üstüne dönüş = sahte kırılım`, reasons: why });
  }
  if (sqz >= 3 || (wRank != null && wRank <= 15)) {
    const md: Dir = mh > 0 && mh >= mhp ? 1 : mh < 0 && mh <= mhp ? -1 : dir;
    scen.push({ key: "SQUEEZE", dir: md, title: `Sıkışma${md > 0 ? " → ▲" : md < 0 ? " → ▼" : ""}`, strength: sqz >= 6 ? "GÜÇLÜ" : sqz >= 3 ? "ORTA" : "ZAYIF",
      trigger: md >= 0 ? r2(s.bbUp[i] ?? price) : r2(s.bbLo[i] ?? price), target: md >= 0 ? r2(price + 2 * atr) : r2(price - 2 * atr), invalid: r2(s.bbMid[i] ?? price),
      text: `Bollinger ${sqz ? `${sqz} mumdur Keltner içinde` : `genişliği son 120 mumun %${Math.round(wRank ?? 0)} diliminde`} — enerji birikiyor. Patlama yönü momentumla (MACD ${mh >= 0 ? "pozitif" : "negatif"}); bant ${md >= 0 ? "üstü" : "altı"} hacimli kapanış tetik, orta bant iptal`,
      reasons: [`BB genişliği %${wNow != null ? wNow.toFixed(2) : "—"}`, `ADX ${adx.toFixed(0)}`] });
  }
  if (stack !== 0 && adx >= 18) {
    const d = stack;
    const lineE = s.ema20[i], lineV = s.vwap[i];
    const near = Math.min(Math.abs(price - lineE), Math.abs(price - lineV));
    const holds = d > 0 ? price >= Math.min(lineE, lineV) - 0.3 * atr : price <= Math.max(lineE, lineV) + 0.3 * atr;
    if (near <= 0.6 * atr && holds) {
      const sw = d > 0 ? Math.min(...bars.slice(i - 6, i + 1).map((x) => x.low)) : Math.max(...bars.slice(i - 6, i + 1).map((x) => x.high));
      const tgt = d > 0 ? Math.max(...bars.slice(i - 20, i + 1).map((x) => x.high)) : Math.min(...bars.slice(i - 20, i + 1).map((x) => x.low));
      scen.push({ key: "PULLBACK", dir: d, title: `Geri çekilme ${d > 0 ? "▲" : "▼"}`, strength: grade(1 + (cmf * d > 0 ? 1 : 0) + (adx >= 25 ? 1 : 0)),
        trigger: r2(d > 0 ? Math.max(lineE, lineV) : Math.min(lineE, lineV)), target: r2(tgt), invalid: r2(sw - d * 0.1 * atr),
        text: `trend ${d > 0 ? "yukarı" : "aşağı"} (EMA dizilimi, ${strength}); fiyat EMA20/VWAP'a geri çekildi — ${d > 0 ? "yeşil" : "kırmızı"} dönüş mumu + hacimle trend yönünde devam, hedef ${tgt.toFixed(2)} (son ${d > 0 ? "tepe" : "dip"}), ${sw.toFixed(2)} ${d > 0 ? "altı" : "üstü"} iptal`,
        reasons: [`EMA20 ${lineE.toFixed(2)} · VWAP ${lineV.toFixed(2)}`] });
    }
  }
  const up = s.bbUp[i], lo = s.bbLo[i];
  if (up != null && lo != null && ((price > up && rsi >= 70) || (price < lo && rsi <= 30))) {
    const d: Dir = price > up ? -1 : 1;
    scen.push({ key: "EXTENDED", dir: d, title: `Aşırı uzama ${price > up ? "(tepe)" : "(dip)"}`, strength: "ZAYIF", trigger: r2(price > up ? up : lo), target: r2(s.bbMid[i] ?? price), invalid: r2(price + -d * 0.75 * atr),
      text: `fiyat Bollinger ${price > up ? "üst" : "alt"} bandının dışında, RSI ${rsi.toFixed(0)} — trend gününde sürebilir; bant içine dönüş kapanışı orta banda (${(s.bbMid[i] ?? price).toFixed(2)}) geri dönüş riskini artırır. Kovalama.`, reasons: [] });
  }
  const tone = (v: number, pos = 0, neg = 0): "bull" | "bear" | "neutral" => (v > pos ? "bull" : v < neg ? "bear" : "neutral");
  const ind: TechRead["ind"] = [
    { label: "VWAP", value: `${s.vwap[i].toFixed(2)} (${price >= s.vwap[i] ? "+" : "−"}${Math.abs(price - s.vwap[i]).toFixed(2)})`, tone: tone(price - s.vwap[i]), hint: "seans hacim ağırlıklı ortalama — kurumsal maliyet" },
    { label: "EMA8/20/50", value: stack > 0 ? "yukarı dizili" : stack < 0 ? "aşağı dizili" : "karışık", tone: stack > 0 ? "bull" : stack < 0 ? "bear" : "neutral", hint: `${s.ema8[i].toFixed(2)} / ${s.ema20[i].toFixed(2)} / ${s.ema50[i].toFixed(2)}` },
    { label: "Bollinger", value: up != null && lo != null ? `${lo.toFixed(2)}–${up.toFixed(2)}` : "—", tone: sqz ? "warn" : "neutral", hint: `genişlik %${wNow != null ? wNow.toFixed(2) : "—"}${wRank != null ? ` · yüzdelik %${Math.round(wRank)}` : ""}${sqz ? ` · SIKIŞMA ${sqz} mum` : ""}` },
    { label: "RSI14", value: rsi.toFixed(0), tone: tone(rsi, 55, 45), hint: rsi >= 70 ? "aşırı alım" : rsi <= 30 ? "aşırı satım" : "nötr bölge 45–55" },
    { label: "MACD hist", value: mh.toFixed(3), tone: tone(mh), hint: mh >= mhp ? "artıyor" : "azalıyor" },
    { label: "ADX14", value: adx.toFixed(0), tone: adx >= 25 ? "warn" : "neutral", hint: `+DI ${s.pdi[i].toFixed(0)} / −DI ${s.mdi[i].toFixed(0)}` },
    { label: "CMF20", value: cmf.toFixed(2), tone: tone(cmf, 0.05, -0.05), hint: "Chaikin para akışı — akıllı para girişi/çıkışı" },
    { label: "MFI14", value: s.mfi[i] != null ? (s.mfi[i] as number).toFixed(0) : "—", tone: tone((s.mfi[i] ?? 50) - 50, 5, -5), hint: "hacimli RSI" },
    { label: "OBV 10 mum", value: obvSl >= 0 ? "▲" : "▼", tone: tone(obvSl), hint: "hacim dengesi eğimi" },
    { label: "RVOL", value: rv != null ? `×${rv.toFixed(2)}` : "—", tone: rv != null && rv >= 1.5 ? "warn" : "neutral", hint: "son mum hacmi / son 20 mum ortalaması" },
  ];
  return {
    tf, s, last: i, price,
    verdict: { dir, score, word: dir > 0 ? "YUKARI" : dir < 0 ? "AŞAĞI" : "YATAY / KARARSIZ", strength, reasons },
    levels, scenarios: scen, ind, squeezeBars: sqz, bbWidthPct: wNow, smart: { dir: smartDir, text: smartBits.join(" · ") },
  };
}
