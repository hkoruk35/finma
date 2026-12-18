/**
 * v3.19 (2026-12-02, kullanıcı talebi) — "4H · HAFTALIK" teknik analiz motoru (saf, izomorfik; tüm motorlar).
 *
 * Her zaman dilimi (4h · günlük · haftalık) için:
 *  · Göstergeler: EMA20/50/200 · SMA30 (Weinstein) · Bollinger + Keltner sıkışma · RSI · MACD · ADX · Supertrend (10,3) ·
 *    Ichimoku (9/26/52) · CMF · OBV · MFI · RVOL · çapalı VWAP (ana dip ve ana tepeden) · hacim profili (POC/VAH/VAL).
 *  · Piyasa yapısı: ATR zigzag salınımları, HH/HL/LH/LL etiketleri, BOS (yapı kırılımı) / CHoCH (karakter değişimi).
 *  · Formasyonlar: ikili/üçlü tepe-dip · OBO / ters OBO · yükselen/alçalan/simetrik üçgen · yükselen/düşen takoz ·
 *    yükselen/düşen kanal · yatay bant · genişleyen formasyon · boğa/ayı bayrağı. Durum: oluşuyor / teyitli / bozuldu,
 *    tetik (boyun/çizgi), ölçülü hedef, iptal.
 *  · Dönüş işaretleri: RSI/MACD uyumsuzlukları (klasik + gizli) · mum formasyonları · TD Sequential 9 sayımı ·
 *    aşırı uzama (BB dışı + RSI) · birleşik dönüş bölgeleri (S/R + Fibonacci + pivot + AVWAP + EMA200 + POC kümesi).
 *  · Setuplar: kırılım/kırılım aşağı · trend geri çekilmesi · sıkışma · formasyon kırılımı · dönüş adayı · altın/ölüm kesişimi ·
 *    52 hafta zirve kırılımı.
 * Hiçbiri işlem tetiği değildir — 0DTE/haftalık tetik yalnız Takip Sistemi'nden.
 */

import { computeSeries, type Dir, type Series } from "./techAnalysis";
import { nyDateTimeToEpoch, nyParts, rthCloseMinOf, type Bar } from "./core";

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
const hiOf = (b: Bar[], a: number, z: number) => { let m = -Infinity; for (let i = Math.max(0, a); i <= z; i++) m = Math.max(m, b[i].high); return m; };
const loOf = (b: Bar[], a: number, z: number) => { let m = Infinity; for (let i = Math.max(0, a); i <= z; i++) m = Math.min(m, b[i].low); return m; };

export type TfKey = "4h" | "1d" | "1w";
export const TF_NAME: Record<TfKey, string> = { "4h": "4 saat", "1d": "günlük", "1w": "haftalık" };

// ── genişletilmiş seri ───────────────────────────────────────────

export interface HtfSeries extends Series {
  ema200: number[];
  sma30: (number | null)[];
  st: number[];
  stDir: Dir[];
  tenkan: (number | null)[];
  kijun: (number | null)[];
  /** bulut — i. mumun ALTINDAKİ (26 mum önce hesaplanmış) değer; dizi uzunluğu bars + 26 (gelecek bulut) */
  spanA: (number | null)[];
  spanB: (number | null)[];
  avwapLo: (number | null)[];
  avwapHi: (number | null)[];
}

function donchMid(b: Bar[], i: number, p: number): number | null {
  if (i < p - 1) return null;
  return (hiOf(b, i - p + 1, i) + loOf(b, i - p + 1, i)) / 2;
}

function supertrend(b: Bar[], atr: number[], p = 3): { st: number[]; dir: Dir[] } {
  const st: number[] = [], dir: Dir[] = [];
  let fu = 0, fl = 0, d: Dir = 1;
  b.forEach((x, i) => {
    const m = (x.high + x.low) / 2;
    const bu = m + p * atr[i], bl = m - p * atr[i];
    if (i === 0) { fu = bu; fl = bl; }
    else {
      fu = bu < fu || b[i - 1].close > fu ? bu : fu;
      fl = bl > fl || b[i - 1].close < fl ? bl : fl;
    }
    if (d === 1 && x.close < fl) d = -1;
    else if (d === -1 && x.close > fu) d = 1;
    dir.push(d);
    st.push(d === 1 ? fl : fu);
  });
  return { st, dir };
}

function anchoredVwap(b: Bar[], from: number): (number | null)[] {
  let pv = 0, vv = 0;
  return b.map((x, i) => {
    if (i < from) return null;
    const v = x.volume || 1;
    pv += ((x.high + x.low + x.close) / 3) * v; vv += v;
    return pv / vv;
  });
}

function extend(bars: Bar[], win: number): { hiI: number; loI: number } {
  const n = bars.length, a = Math.max(0, n - win);
  let hiI = a, loI = a;
  for (let i = a; i < n; i++) { if (bars[i].high >= bars[hiI].high) hiI = i; if (bars[i].low <= bars[loI].low) loI = i; }
  return { hiI, loI };
}

export function htfSeries(bars: Bar[], majorWin: number): HtfSeries {
  const s = computeSeries(bars);
  const c = bars.map((b) => b.close);
  const { st, dir } = supertrend(bars, s.atr);
  const tenkan = bars.map((_, i) => donchMid(bars, i, 9));
  const kijun = bars.map((_, i) => donchMid(bars, i, 26));
  const rawA = bars.map((_, i) => (tenkan[i] != null && kijun[i] != null ? ((tenkan[i] as number) + (kijun[i] as number)) / 2 : null));
  const rawB = bars.map((_, i) => donchMid(bars, i, 52));
  const spanA: (number | null)[] = [], spanB: (number | null)[] = [];
  for (let i = 0; i < bars.length + 26; i++) { spanA.push(i >= 26 ? rawA[i - 26] ?? null : null); spanB.push(i >= 26 ? rawB[i - 26] ?? null : null); }
  const { hiI, loI } = extend(bars, majorWin);
  return {
    ...s, ema200: emaArr(c, 200), sma30: smaArr(c, 30), st, stDir: dir, tenkan, kijun, spanA, spanB,
    avwapLo: anchoredVwap(bars, loI), avwapHi: anchoredVwap(bars, hiI),
  };
}

// ── zigzag + piyasa yapısı ───────────────────────────────────────

export interface Pivot { i: number; price: number; hi: boolean; tag: "HH" | "LH" | "HL" | "LL" | "H" | "L"; tentative?: boolean; rsi: number; macd: number }

export function zigzag(b: Bar[], s: Series, mult: number): Pivot[] {
  const out: Pivot[] = [];
  if (b.length < 5) return out;
  let dir = 0, hiI = 0, loI = 0;
  const push = (i: number, hi: boolean, tentative = false) => out.push({ i, price: hi ? b[i].high : b[i].low, hi, tag: hi ? "H" : "L", tentative, rsi: s.rsi[i], macd: s.macdHist[i] });
  for (let i = 1; i < b.length; i++) {
    const th = mult * (s.atr[i] || 0.01);
    if (dir === 0) {
      if (b[i].high >= b[hiI].high) hiI = i;
      if (b[i].low <= b[loI].low) loI = i;
      if (b[hiI].high - b[loI].low >= th) {
        if (loI < hiI) { push(loI, false); dir = 1; } else { push(hiI, true); dir = -1; }
      }
    } else if (dir === 1) {
      if (b[i].high >= b[hiI].high) hiI = i;
      else if (b[hiI].high - b[i].low >= th) { push(hiI, true); dir = -1; loI = i; }
    } else {
      if (b[i].low <= b[loI].low) loI = i;
      else if (b[i].high - b[loI].low >= th) { push(loI, false); dir = 1; hiI = i; }
    }
  }
  if (dir === 1 && (!out.length || hiI > out[out.length - 1].i)) push(hiI, true, true);
  if (dir === -1 && (!out.length || loI > out[out.length - 1].i)) push(loI, false, true);
  let lastH: Pivot | null = null, lastL: Pivot | null = null;
  for (const p of out) {
    if (p.hi) { p.tag = lastH ? (p.price > lastH.price ? "HH" : "LH") : "H"; lastH = p; }
    else { p.tag = lastL ? (p.price > lastL.price ? "HL" : "LL") : "L"; lastL = p; }
  }
  return out;
}

export interface Structure {
  trend: Dir;
  word: string;
  event: { kind: "BOS" | "CHoCH"; dir: Dir; level: number; i: number } | null;
  lastHigh: Pivot | null;
  lastLow: Pivot | null;
  text: string;
}

function structureOf(b: Bar[], piv: Pivot[]): Structure {
  const conf = piv.filter((p) => !p.tentative);
  const hs = conf.filter((p) => p.hi), ls = conf.filter((p) => !p.hi);
  const h1 = hs[hs.length - 1] ?? null, h0 = hs[hs.length - 2] ?? null, l1 = ls[ls.length - 1] ?? null, l0 = ls[ls.length - 2] ?? null;
  let trend: Dir = 0;
  if (h1 && h0 && l1 && l0) {
    if (h1.price > h0.price && l1.price > l0.price) trend = 1;
    else if (h1.price < h0.price && l1.price < l0.price) trend = -1;
  }
  // son pivot sonrası kapanışla yapı kırılımı
  let event: Structure["event"] = null;
  const startI = Math.max(h1?.i ?? 0, l1?.i ?? 0) + 1;
  for (let i = startI; i < b.length; i++) {
    if (h1 && b[i].close > h1.price && !event) event = { kind: trend < 0 ? "CHoCH" : "BOS", dir: 1, level: h1.price, i };
    if (l1 && b[i].close < l1.price && !event) event = { kind: trend > 0 ? "CHoCH" : "BOS", dir: -1, level: l1.price, i };
  }
  const word = trend > 0 ? "YÜKSELEN YAPI (HH + HL)" : trend < 0 ? "DÜŞEN YAPI (LH + LL)" : "KARARSIZ / YATAY YAPI";
  const bits: string[] = [word];
  if (event) bits.push(`${event.kind === "CHoCH" ? "CHoCH — karakter değişimi" : "BOS — yapı kırılımı"} ${event.dir > 0 ? "▲" : "▼"} ${event.level.toFixed(2)}`);
  if (trend > 0 && l1) bits.push(`yükselen yapı ${l1.price.toFixed(2)} (son HL) altı kapanışta bozulur`);
  if (trend < 0 && h1) bits.push(`düşen yapı ${h1.price.toFixed(2)} (son LH) üstü kapanışta bozulur`);
  if (!trend && h1 && l1) bits.push(`bant ${l1.price.toFixed(2)} – ${h1.price.toFixed(2)}; kapanışla çıkılan yön yeni yapıyı başlatır`);
  return { trend, word, event, lastHigh: h1, lastLow: l1, text: bits.join(" · ") };
}

// ── formasyonlar ─────────────────────────────────────────────────

export type PatternKey =
  | "DTOP" | "DBOT" | "TTOP" | "TBOT" | "HS" | "IHS" | "ASC_TRI" | "DESC_TRI" | "SYM_TRI" | "RISE_WEDGE" | "FALL_WEDGE"
  | "CH_UP" | "CH_DN" | "RANGE" | "BROADEN" | "BULL_FLAG" | "BEAR_FLAG";

export interface Pattern {
  key: PatternKey;
  name: string;
  dir: Dir;
  status: "OLUŞUYOR" | "TEYİTLİ" | "BOZULDU";
  trigger: number;
  target: number;
  invalid: number;
  text: string;
  /** çizim: nokta dizileri (mum indeksi, fiyat) */
  lines: { pts: [number, number][]; kind: "shape" | "neck" | "upper" | "lower" }[];
  start: number;
  quality: number;
}

function fitLine(pts: Pivot[]): { m: number; c: number; err: number } {
  const n = pts.length;
  const mx = pts.reduce((a, p) => a + p.i, 0) / n, my = pts.reduce((a, p) => a + p.price, 0) / n;
  let num = 0, den = 0;
  for (const p of pts) { num += (p.i - mx) * (p.price - my); den += (p.i - mx) ** 2; }
  const m = den ? num / den : 0;
  const c = my - m * mx;
  const err = Math.max(...pts.map((p) => Math.abs(p.price - (m * p.i + c))));
  return { m, c, err };
}

function statusOf(dir: Dir, price: number, trigger: number, invalid: number): Pattern["status"] {
  if (dir > 0) return price > trigger ? "TEYİTLİ" : price < invalid ? "BOZULDU" : "OLUŞUYOR";
  if (dir < 0) return price < trigger ? "TEYİTLİ" : price > invalid ? "BOZULDU" : "OLUŞUYOR";
  return "OLUŞUYOR";
}

function findPatterns(b: Bar[], s: Series, piv: Pivot[], tf: string): Pattern[] {
  const out: Pattern[] = [];
  const n = b.length, last = n - 1, price = b[last].close;
  const atr = s.atr[last] || 0.01;
  const tol = 0.75 * atr;
  const P = piv.slice(-9);
  const recent = (p: Pivot) => last - p.i <= 40;
  // ikili / üçlü tepe-dip, OBO
  for (let k = P.length - 1; k >= 2; k--) {
    const a = P[k - 2], m = P[k - 1], c = P[k];
    if (k < P.length - 2) break;
    if (!recent(c) || c.i - a.i < 5) continue;
    if (a.hi && c.hi && !m.hi && Math.abs(a.price - c.price) <= tol && Math.min(a.price, c.price) - m.price >= 2 * atr) {
      const top = Math.max(a.price, c.price), h = top - m.price;
      // üçlü tepe?
      const z = P[k - 4], y = P[k - 3];
      if (z && y && z.hi && !y.hi && Math.abs(z.price - top) <= tol) {
        const neck = Math.min(y.price, m.price);
        out.push({ key: "TTOP", name: "Üçlü tepe", dir: -1, status: statusOf(-1, price, neck, top + 0.3 * atr), trigger: r2(neck), target: r2(neck - h), invalid: r2(top + 0.3 * atr),
          text: `${tf}: üç tepe ${top.toFixed(2)} civarında — boyun ${neck.toFixed(2)} altı kapanış teyit, ölçülü hedef ${(neck - h).toFixed(2)}`,
          lines: [{ pts: [[z.i, z.price], [y.i, y.price], [a.i, a.price], [m.i, m.price], [c.i, c.price]], kind: "shape" }, { pts: [[z.i, neck], [last, neck]], kind: "neck" }], start: z.i, quality: 3 });
      } else {
        out.push({ key: "DTOP", name: "İkili tepe", dir: -1, status: statusOf(-1, price, m.price, top + 0.3 * atr), trigger: r2(m.price), target: r2(m.price - h), invalid: r2(top + 0.3 * atr),
          text: `${tf}: ${a.price.toFixed(2)} ve ${c.price.toFixed(2)} eşit tepeler${c.tentative ? " (ikinci tepe henüz teyitsiz)" : ""} — boyun ${m.price.toFixed(2)} altı kapanış teyit, hedef ${(m.price - h).toFixed(2)}${c.rsi < a.rsi - 2 ? "; ikinci tepede RSI daha düşük (uyumsuzluk destekliyor)" : ""}`,
          lines: [{ pts: [[a.i, a.price], [m.i, m.price], [c.i, c.price]], kind: "shape" }, { pts: [[m.i, m.price], [last, m.price]], kind: "neck" }], start: a.i, quality: c.tentative ? 1 : 2 });
      }
      break;
    }
    if (!a.hi && !c.hi && m.hi && Math.abs(a.price - c.price) <= tol && m.price - Math.max(a.price, c.price) >= 2 * atr) {
      const bot = Math.min(a.price, c.price), h = m.price - bot;
      const z = P[k - 4], y = P[k - 3];
      if (z && y && !z.hi && y.hi && Math.abs(z.price - bot) <= tol) {
        const neck = Math.max(y.price, m.price);
        out.push({ key: "TBOT", name: "Üçlü dip", dir: 1, status: statusOf(1, price, neck, bot - 0.3 * atr), trigger: r2(neck), target: r2(neck + h), invalid: r2(bot - 0.3 * atr),
          text: `${tf}: üç dip ${bot.toFixed(2)} civarında — boyun ${neck.toFixed(2)} üstü kapanış teyit, ölçülü hedef ${(neck + h).toFixed(2)}`,
          lines: [{ pts: [[z.i, z.price], [y.i, y.price], [a.i, a.price], [m.i, m.price], [c.i, c.price]], kind: "shape" }, { pts: [[z.i, neck], [last, neck]], kind: "neck" }], start: z.i, quality: 3 });
      } else {
        out.push({ key: "DBOT", name: "İkili dip", dir: 1, status: statusOf(1, price, m.price, bot - 0.3 * atr), trigger: r2(m.price), target: r2(m.price + h), invalid: r2(bot - 0.3 * atr),
          text: `${tf}: ${a.price.toFixed(2)} ve ${c.price.toFixed(2)} eşit dipler${c.tentative ? " (ikinci dip henüz teyitsiz)" : ""} — boyun ${m.price.toFixed(2)} üstü kapanış teyit, hedef ${(m.price + h).toFixed(2)}${c.rsi > a.rsi + 2 ? "; ikinci dipte RSI daha yüksek (uyumsuzluk destekliyor)" : ""}`,
          lines: [{ pts: [[a.i, a.price], [m.i, m.price], [c.i, c.price]], kind: "shape" }, { pts: [[m.i, m.price], [last, m.price]], kind: "neck" }], start: a.i, quality: c.tentative ? 1 : 2 });
      }
      break;
    }
  }
  // OBO / ters OBO: 5 pivot
  for (let k = P.length - 1; k >= 4; k--) {
    const [ls, n1, hd, n2, rs] = P.slice(k - 4, k + 1);
    if (k < P.length - 2) break;
    if (!recent(rs)) continue;
    const neckAt = (i: number) => n1.price + ((n2.price - n1.price) * (i - n1.i)) / Math.max(1, n2.i - n1.i);
    if (ls.hi && hd.hi && rs.hi && hd.price > ls.price + tol && hd.price > rs.price + tol && Math.abs(ls.price - rs.price) <= Math.max(1.5 * tol, 0.35 * (hd.price - neckAt(hd.i)))) {
      const h = hd.price - neckAt(hd.i), nk = neckAt(last);
      out.push({ key: "HS", name: "Omuz-baş-omuz (OBO)", dir: -1, status: statusOf(-1, price, nk, rs.price + 0.3 * atr), trigger: r2(nk), target: r2(nk - h), invalid: r2(rs.price + 0.3 * atr),
        text: `${tf}: sol omuz ${ls.price.toFixed(2)} · baş ${hd.price.toFixed(2)} · sağ omuz ${rs.price.toFixed(2)}${rs.tentative ? " (sağ omuz oluşuyor)" : ""} — boyun çizgisi şu an ${nk.toFixed(2)}; altı kapanış teyit, hedef ${(nk - h).toFixed(2)}`,
        lines: [{ pts: [[ls.i, ls.price], [n1.i, n1.price], [hd.i, hd.price], [n2.i, n2.price], [rs.i, rs.price]], kind: "shape" }, { pts: [[n1.i, n1.price], [last, nk]], kind: "neck" }], start: ls.i, quality: 3 });
      break;
    }
    if (!ls.hi && !hd.hi && !rs.hi && hd.price < ls.price - tol && hd.price < rs.price - tol && Math.abs(ls.price - rs.price) <= Math.max(1.5 * tol, 0.35 * (neckAt(hd.i) - hd.price))) {
      const h = neckAt(hd.i) - hd.price, nk = neckAt(last);
      out.push({ key: "IHS", name: "Ters omuz-baş-omuz (TOBO)", dir: 1, status: statusOf(1, price, nk, rs.price - 0.3 * atr), trigger: r2(nk), target: r2(nk + h), invalid: r2(rs.price - 0.3 * atr),
        text: `${tf}: sol omuz ${ls.price.toFixed(2)} · baş ${hd.price.toFixed(2)} · sağ omuz ${rs.price.toFixed(2)}${rs.tentative ? " (sağ omuz oluşuyor)" : ""} — boyun çizgisi şu an ${nk.toFixed(2)}; üstü kapanış teyit, hedef ${(nk + h).toFixed(2)}`,
        lines: [{ pts: [[ls.i, ls.price], [n1.i, n1.price], [hd.i, hd.price], [n2.i, n2.price], [rs.i, rs.price]], kind: "shape" }, { pts: [[n1.i, n1.price], [last, nk]], kind: "neck" }], start: ls.i, quality: 3 });
      break;
    }
  }
  // trend çizgisi formasyonları: son 2–3 tepe ve 2–3 dip
  const conf = piv.filter((p) => !p.tentative);
  const H = conf.filter((p) => p.hi).slice(-3), L = conf.filter((p) => !p.hi).slice(-3);
  if (H.length >= 2 && L.length >= 2) {
    const start = Math.min(H[0].i, L[0].i);
    if (last - start >= 12 && last - Math.max(H[H.length - 1].i, L[L.length - 1].i) <= 30) {
      const up = fitLine(H), lo = fitLine(L);
      const span = 20;
      const su = (up.m * span) / atr, sl = (lo.m * span) / atr;
      const fitOk = up.err <= 1.2 * atr && lo.err <= 1.2 * atr;
      const uNow = up.m * last + up.c, lNow = lo.m * last + lo.c;
      const hStart = (up.m * start + up.c) - (lo.m * start + lo.c);
      if (fitOk && uNow > lNow && hStart > 1.5 * atr) {
        const flat = (v: number) => Math.abs(v) < 0.6;
        let key: PatternKey | null = null, name = "", dir: Dir = 0;
        const conv = su - sl < -0.4, par = Math.abs(su - sl) <= 0.4, div = su - sl > 0.6;
        if (flat(su) && sl > 0.6) { key = "ASC_TRI"; name = "Yükselen üçgen"; dir = 1; }
        else if (su < -0.6 && flat(sl)) { key = "DESC_TRI"; name = "Alçalan üçgen"; dir = -1; }
        else if (su < -0.6 && sl > 0.6) { key = "SYM_TRI"; name = "Simetrik üçgen"; dir = 0; }
        else if (su > 0.6 && sl > 0.6 && conv) { key = "RISE_WEDGE"; name = "Yükselen takoz"; dir = -1; }
        else if (su < -0.6 && sl < -0.6 && conv) { key = "FALL_WEDGE"; name = "Düşen takoz"; dir = 1; }
        else if (su > 0.6 && sl > 0.6 && par) { key = "CH_UP"; name = "Yükselen kanal"; dir = 1; }
        else if (su < -0.6 && sl < -0.6 && par) { key = "CH_DN"; name = "Düşen kanal"; dir = -1; }
        else if (flat(su) && flat(sl)) { key = "RANGE"; name = "Yatay bant (dikdörtgen)"; dir = 0; }
        else if (div && su > 0 && sl < 0) { key = "BROADEN"; name = "Genişleyen formasyon (megafon)"; dir = 0; }
        if (key) {
          const h = Math.max(uNow - lNow, hStart);
          const brokeUp = price > uNow + 0.15 * atr, brokeDn = price < lNow - 0.15 * atr;
          const bdir: Dir = brokeUp ? 1 : brokeDn ? -1 : dir;
          const isChannel = key === "CH_UP" || key === "CH_DN";
          const trig = bdir >= 0 ? uNow : lNow;
          const tgt = isChannel ? (bdir >= 0 ? (brokeUp ? uNow + h : uNow) : (brokeDn ? lNow - h : lNow)) : bdir >= 0 ? uNow + hStart : lNow - hStart;
          const inv = bdir >= 0 ? lNow : uNow;
          const status: Pattern["status"] = brokeUp ? (dir < 0 ? "BOZULDU" : "TEYİTLİ") : brokeDn ? (dir > 0 ? "BOZULDU" : "TEYİTLİ") : "OLUŞUYOR";
          const bias = dir > 0 ? "yukarı kırılım beklentili" : dir < 0 ? "aşağı kırılım beklentili" : "yön kırılımla belli olur";
          const where = isChannel
            ? `kanal ${lNow.toFixed(2)} – ${uNow.toFixed(2)}; ${key === "CH_UP" ? "alt bant alım, üst bant kâr al bölgesi" : "üst bant satış, alt bant kâr al bölgesi"}`
            : `üst çizgi ${uNow.toFixed(2)} · alt çizgi ${lNow.toFixed(2)}`;
          out.push({ key, name, dir: bdir, status, trigger: r2(trig), target: r2(tgt), invalid: r2(inv),
            text: `${tf}: ${name} (${bias}) — ${where}${brokeUp ? " · ÜST ÇİZGİ KIRILDI" : brokeDn ? " · ALT ÇİZGİ KIRILDI" : ""}; ölçülü hedef ${tgt.toFixed(2)}`,
            lines: [{ pts: [[H[0].i, up.m * H[0].i + up.c], [last, uNow]], kind: "upper" }, { pts: [[L[0].i, lo.m * L[0].i + lo.c], [last, lNow]], kind: "lower" }],
            start, quality: Math.min(H.length, L.length) >= 3 ? 3 : 2 });
        }
      }
    }
  }
  // bayraklar
  for (const d of [1, -1] as Dir[]) {
    const from = Math.max(0, last - 16);
    let e = from;
    for (let i = from; i <= last - 3; i++) if (d > 0 ? b[i].high >= b[e].high : b[i].low <= b[e].low) e = i;
    if (last - e < 3 || last - e > 14) continue;
    let st = e;
    for (let i = Math.max(0, e - 10); i <= e; i++) if (d > 0 ? b[i].low <= b[st].low : b[i].high >= b[st].high) st = i;
    const pole = d > 0 ? b[e].high - b[st].low : b[st].high - b[e].low;
    const aE = s.atr[e] || atr;
    if (pole < 4 * aE || e - st > 10) continue;
    const cHi = hiOf(b, e + 1, last), cLo = loOf(b, e + 1, last);
    const ok = d > 0 ? cHi <= b[e].high + 0.2 * aE && cLo >= b[e].high - 0.5 * pole : cLo >= b[e].low - 0.2 * aE && cHi <= b[e].low + 0.5 * pole;
    if (!ok || cHi - cLo > 0.5 * pole) continue;
    const trig = d > 0 ? cHi : cLo, inv = d > 0 ? cLo : cHi;
    const tgt = trig + d * pole;
    out.push({ key: d > 0 ? "BULL_FLAG" : "BEAR_FLAG", name: d > 0 ? "Boğa bayrağı" : "Ayı bayrağı", dir: d, status: statusOf(d, price, trig, inv), trigger: r2(trig), target: r2(tgt), invalid: r2(inv),
      text: `${tf}: ${pole.toFixed(2)} puanlık direk (${e - st + 1} mum) ardından ${last - e} mumluk dar konsolidasyon — ${trig.toFixed(2)} ${d > 0 ? "üstü" : "altı"} kapanış devam teyidi, hedef ${tgt.toFixed(2)} (direk boyu)`,
      lines: [{ pts: [[st, d > 0 ? b[st].low : b[st].high], [e, d > 0 ? b[e].high : b[e].low]], kind: "shape" }, { pts: [[e, cHi], [last, cHi]], kind: "upper" }, { pts: [[e, cLo], [last, cLo]], kind: "lower" }],
      start: st, quality: 2 });
  }
  // ölçülü hedef en fazla tetiğin ±%35'i (uzun direkli bayraklarda uçuk hedef çıkmasın)
  for (const p of out) p.target = r2(Math.min(p.trigger * 1.35, Math.max(p.trigger * 0.65, p.target)));
  // hedefe ulaşmış (tamamlanmış) formasyonlar artık setup değildir
  const done = (p: Pattern) => p.status === "TEYİTLİ" && (p.dir > 0 ? price >= p.target : p.dir < 0 ? price <= p.target : false);
  return out.filter((p) => !done(p)).sort((u, v) => v.quality - u.quality || v.start - u.start);
}

// ── dönüş işaretleri ─────────────────────────────────────────────

export interface Signal { kind: string; dir: Dir; i: number; text: string; strong?: boolean; pts?: [[number, number], [number, number]]; ind?: "rsi" }

function candleSignals(b: Bar[], s: Series): Signal[] {
  const out: Signal[] = [];
  const n = b.length;
  const look = Math.min(3, n - 3);
  for (let i = n - look; i < n; i++) {
    const x = b[i], p = b[i - 1], q = b[i - 2];
    const rng = x.high - x.low || 1e-9, body = Math.abs(x.close - x.open);
    const upW = x.high - Math.max(x.open, x.close), dnW = Math.min(x.open, x.close) - x.low;
    const pBody = Math.abs(p.close - p.open);
    const downCtx = x.close < s.ema20[i] || b[i - 3]?.close > p.close;
    const upCtx = x.close > s.ema20[i] || b[i - 3]?.close < p.close;
    const atr = s.atr[i] || rng;
    const add = (kind: string, dir: Dir, text: string, strong = false) => out.push({ kind, dir, i, text, strong });
    if (dnW >= 2 * body && upW <= 0.35 * rng && rng >= 0.6 * atr && downCtx) add("Çekiç", 1, "düşüş sonrası uzun alt fitil — alıcı dipte karşıladı", s.rvol[i] != null && (s.rvol[i] as number) >= 1.3);
    else if (upW >= 2 * body && dnW <= 0.35 * rng && rng >= 0.6 * atr && upCtx) add("Kayan yıldız", -1, "yükseliş sonrası uzun üst fitil — satıcı tepede karşıladı", s.rvol[i] != null && (s.rvol[i] as number) >= 1.3);
    else if (upW >= 2 * body && dnW <= 0.35 * rng && downCtx) add("Ters çekiç", 1, "düşüş sonrası üst fitil — alıcı denemesi, teyit mumu gerekir");
    else if (dnW >= 2 * body && upW <= 0.35 * rng && upCtx) add("Asılı adam", -1, "yükseliş sonrası uzun alt fitil — teyit mumu gerekir");
    if (body <= 0.1 * rng && rng >= 0.5 * atr) add("Doji", 0, "kararsızlık — trend sonrası dönüş uyarısı, sonraki mum yönü belirler");
    if (x.close > x.open && p.close < p.open && x.close >= p.open && x.open <= p.close && body > pBody) add("Yutan boğa", 1, "kırmızı mumu tamamen yutan yeşil mum", downCtx);
    if (x.close < x.open && p.close > p.open && x.close <= p.open && x.open >= p.close && body > pBody) add("Yutan ayı", -1, "yeşil mumu tamamen yutan kırmızı mum", upCtx);
    if (x.high < p.high && x.low > p.low) add("İç mum", 0, `önceki mumun içinde — sıkışma; ${p.high.toFixed(2)} üstü / ${p.low.toFixed(2)} altı kırılım yön verir`);
    else if (x.close > x.open && p.close < p.open && x.close < p.open && x.open > p.close && pBody > 1.5 * body) add("Boğa harami", 1, "büyük kırmızı mumun içinde küçük yeşil — satış yavaşladı");
    else if (x.close < x.open && p.close > p.open && x.close > p.open && x.open < p.close && pBody > 1.5 * body) add("Ayı harami", -1, "büyük yeşil mumun içinde küçük kırmızı — alış yavaşladı");
    if (x.high > p.high && x.low < p.low && body >= 0.6 * rng) add("Dış mum", x.close > x.open ? 1 : -1, `önceki mumu her iki yönde aşıp ${x.close > x.open ? "yukarı" : "aşağı"} kapattı`);
    const qBody = Math.abs(q.close - q.open);
    if (q.close < q.open && qBody >= 0.6 * atr && pBody <= 0.35 * qBody && x.close > x.open && x.close > (q.open + q.close) / 2) add("Sabah yıldızı", 1, "3 mumlu dip dönüşü (büyük kırmızı · küçük gövde · güçlü yeşil)", true);
    if (q.close > q.open && qBody >= 0.6 * atr && pBody <= 0.35 * qBody && x.close < x.open && x.close < (q.open + q.close) / 2) add("Akşam yıldızı", -1, "3 mumlu tepe dönüşü (büyük yeşil · küçük gövde · güçlü kırmızı)", true);
    if (p.close < p.open && x.close > x.open && x.open < p.close && x.close > (p.open + p.close) / 2 && x.close < p.open) add("Delen mum", 1, "kırmızı mumun yarısının üstünde kapanış");
    if (p.close > p.open && x.close < x.open && x.open > p.close && x.close < (p.open + p.close) / 2 && x.close > p.open) add("Kara bulut", -1, "yeşil mumun yarısının altında kapanış");
    if ([q, p, x].every((m, k) => m.close > m.open && Math.abs(m.close - m.open) >= 0.5 * atr && (k === 0 || m.close > [q, p, x][k - 1].close))) add("Üç beyaz asker", 1, "art arda 3 güçlü yeşil — momentum", true);
    if ([q, p, x].every((m, k) => m.close < m.open && Math.abs(m.close - m.open) >= 0.5 * atr && (k === 0 || m.close < [q, p, x][k - 1].close))) add("Üç kara karga", -1, "art arda 3 güçlü kırmızı — momentum", true);
    if (body >= 0.9 * rng && rng >= 1.2 * atr) add(x.close > x.open ? "Marubozu ▲" : "Marubozu ▼", x.close > x.open ? 1 : -1, "fitilsiz tam gövde — tek taraflı kontrol");
  }
  return out;
}

function divergences(piv: Pivot[], tf: string): Signal[] {
  const out: Signal[] = [];
  const hs = piv.filter((p) => p.hi).slice(-2), ls = piv.filter((p) => !p.hi).slice(-2);
  if (hs.length === 2) {
    const [a, c] = hs;
    const pend = c.tentative ? " (son tepe teyitsiz)" : "";
    if (c.price > a.price && c.rsi < a.rsi - 2) out.push({ kind: "Negatif uyumsuzluk (RSI)", dir: -1, i: c.i, strong: !c.tentative, text: `${tf}: fiyat daha yüksek tepe, RSI ${a.rsi.toFixed(0)} → ${c.rsi.toFixed(0)} düşük${pend} — yükseliş momentum kaybediyor`, pts: [[a.i, a.price], [c.i, c.price]], ind: "rsi" });
    else if (c.price < a.price && c.rsi > a.rsi + 2) out.push({ kind: "Gizli negatif uyumsuzluk", dir: -1, i: c.i, text: `${tf}: fiyat daha düşük tepe, RSI daha yüksek${pend} — düşüş trendinin devam işareti`, pts: [[a.i, a.price], [c.i, c.price]], ind: "rsi" });
    if (c.price > a.price && c.macd < a.macd && a.macd > 0) out.push({ kind: "MACD negatif uyumsuzluk", dir: -1, i: c.i, text: `${tf}: yeni tepede MACD histogramı daha zayıf${pend}` });
  }
  if (ls.length === 2) {
    const [a, c] = ls;
    const pend = c.tentative ? " (son dip teyitsiz)" : "";
    if (c.price < a.price && c.rsi > a.rsi + 2) out.push({ kind: "Pozitif uyumsuzluk (RSI)", dir: 1, i: c.i, strong: !c.tentative, text: `${tf}: fiyat daha düşük dip, RSI ${a.rsi.toFixed(0)} → ${c.rsi.toFixed(0)} yüksek${pend} — düşüş momentum kaybediyor`, pts: [[a.i, a.price], [c.i, c.price]], ind: "rsi" });
    else if (c.price > a.price && c.rsi < a.rsi - 2) out.push({ kind: "Gizli pozitif uyumsuzluk", dir: 1, i: c.i, text: `${tf}: fiyat daha yüksek dip, RSI daha düşük${pend} — yükseliş trendinin devam işareti`, pts: [[a.i, a.price], [c.i, c.price]], ind: "rsi" });
    if (c.price < a.price && c.macd > a.macd && a.macd < 0) out.push({ kind: "MACD pozitif uyumsuzluk", dir: 1, i: c.i, text: `${tf}: yeni dipte MACD histogramı daha güçlü${pend}` });
  }
  return out;
}

/** TD Sequential setup sayımı (kapanış, 4 mum önceki kapanışa göre) */
function tdCount(b: Bar[]): { n: number; dir: Dir } {
  let buy = 0, sell = 0;
  for (let i = 4; i < b.length; i++) {
    if (b[i].close > b[i - 4].close) { sell++; buy = 0; } else if (b[i].close < b[i - 4].close) { buy++; sell = 0; } else { buy = 0; sell = 0; }
  }
  return sell ? { n: sell, dir: -1 } : buy ? { n: buy, dir: 1 } : { n: 0, dir: 0 };
}

// ── seviyeler ────────────────────────────────────────────────────

export interface Level { price: number; kind: "R" | "S"; src: string[]; score: number; dist: number }
export interface Fib { from: number; to: number; fromI: number; toI: number; up: boolean; levels: { r: number; price: number }[] }
export interface Profile { poc: number; vah: number; val: number; bins: { p: number; v: number }[] }

function volumeProfile(b: Bar[], from: number): Profile | null {
  const xs = b.slice(from);
  if (xs.length < 10) return null;
  const hi = Math.max(...xs.map((x) => x.high)), lo = Math.min(...xs.map((x) => x.low));
  const N = 36, step = (hi - lo) / N || 1;
  const bins = Array.from({ length: N }, (_, k) => ({ p: lo + (k + 0.5) * step, v: 0 }));
  for (const x of xs) {
    const a = Math.max(0, Math.floor((x.low - lo) / step)), z = Math.min(N - 1, Math.floor((x.high - lo) / step));
    const share = (x.volume || 0) / (z - a + 1);
    for (let k = a; k <= z; k++) bins[k].v += share;
  }
  let pi = 0;
  bins.forEach((bn, k) => { if (bn.v > bins[pi].v) pi = k; });
  const tot = bins.reduce((u, bn) => u + bn.v, 0);
  let a = pi, z = pi, acc = bins[pi].v;
  while (acc < 0.7 * tot && (a > 0 || z < N - 1)) {
    const va = a > 0 ? bins[a - 1].v : -1, vz = z < N - 1 ? bins[z + 1].v : -1;
    if (va >= vz) { a--; acc += va; } else { z++; acc += vz; }
  }
  return { poc: r2(bins[pi].p), vah: r2(bins[z].p + step / 2), val: r2(bins[a].p - step / 2), bins };
}

function fibOf(b: Bar[], win: number): Fib | null {
  const { hiI, loI } = extend(b, win);
  if (hiI === loI) return null;
  const up = loI < hiI;
  const hi = b[hiI].high, lo = b[loI].low, d = hi - lo;
  const rs = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618];
  return {
    from: up ? lo : hi, to: up ? hi : lo, fromI: up ? loI : hiI, toI: up ? hiI : loI, up,
    levels: rs.map((r) => ({ r, price: r2(up ? hi - r * d : lo + r * d) })),
  };
}

function classicPivots(H: number, L: number, C: number): { key: string; price: number }[] {
  const P = (H + L + C) / 3;
  return [
    { key: "P", price: P }, { key: "R1", price: 2 * P - L }, { key: "S1", price: 2 * P - H },
    { key: "R2", price: P + (H - L) }, { key: "S2", price: P - (H - L) }, { key: "R3", price: H + 2 * (P - L) }, { key: "S3", price: L - 2 * (H - P) },
  ];
}

// ── zaman dilimi okuması ─────────────────────────────────────────

export interface Setup { key: string; title: string; dir: Dir; strength: "GÜÇLÜ" | "ORTA" | "ZAYIF"; trigger: number | null; target: number | null; stop: number | null; rr: number | null; text: string }

export interface TfRead {
  tf: TfKey;
  name: string;
  s: HtfSeries;
  price: number;
  atr: number;
  forming: boolean;
  /** v3.50: yön sözü son KAPANMIŞ mumdan, histerezisle (eşik çevresinde gidip gelmez); `live` oluşan mumun ham okuması */
  verdict: { dir: Dir; score: number; word: string; strength: string; reasons: string[]; live?: { score: number; word: string; dir: Dir } };
  pivots: Pivot[];
  structure: Structure;
  patterns: Pattern[];
  signals: Signal[];
  td: { n: number; dir: Dir };
  levels: Level[];
  fib: Fib | null;
  profile: Profile | null;
  setups: Setup[];
  ichi: { pos: Dir; tk: Dir; text: string };
  stage: { n: 1 | 2 | 3 | 4; text: string } | null;
  pos52: { hi: number; lo: number; pct: number } | null;
  chips: { label: string; value: string; tone: "bull" | "bear" | "neutral" | "warn"; hint: string }[];
}

export interface ExtLevel { price: number; label: string }

/** v3.50: son günlük / haftalık mum hâlâ oluşuyor mu (günlük: bugünün mumu ve 16:00 öncesi; haftalık: o haftanın Cuma 16:00'ı
 *  geçmedi). Önceden günlük ve haftalık her zaman "oluşuyor" sayılıyordu: piyasa kapalıyken de bitmiş mum oluşan sanılıyordu. */
export function isFormingBar(tf: "1d" | "1w", lastTime: number, now: number): boolean {
  const p = nyParts(lastTime);
  if (tf === "1d") { const q = nyParts(now); return p.ymd === q.ymd && q.minutes < rthCloseMinOf(q.ymd); }
  const d = new Date(`${p.ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 4);
  const fri = d.toISOString().slice(0, 10);
  return now < nyDateTimeToEpoch(fri, rthCloseMinOf(fri));
}

const wordOf = (dir: Dir, strong: boolean) => (dir > 0 ? (strong ? "GÜÇLÜ YÜKSELİŞ" : "YÜKSELİŞ") : dir < 0 ? (strong ? "GÜÇLÜ DÜŞÜŞ" : "DÜŞÜŞ") : "YATAY / KARARSIZ");

/** i. mumun yön puanı — yalnız i'ye kadarki değerlerden (göstergeler nedensel; yapı önek zigzag'ından) */
function scoreAt(bars: Bar[], s: HtfSeries, i: number, structure: Structure): { score: number; reasons: string[] } {
  const price = bars[i].close, rsi = s.rsi[i];
  const reasons: string[] = [];
  let score = 0;
  const add = (v: number, why: string) => { score += v; if (v) reasons.push(`${v > 0 ? "▲" : "▼"} ${why}`); };
  const stack: Dir = s.ema20[i] > s.ema50[i] && s.ema50[i] > s.ema200[i] ? 1 : s.ema20[i] < s.ema50[i] && s.ema50[i] < s.ema200[i] ? -1 : 0;
  add(2 * stack, stack > 0 ? "EMA20 > EMA50 > EMA200" : "EMA20 < EMA50 < EMA200");
  add(price > s.ema200[i] ? 1 : -1, price > s.ema200[i] ? "fiyat EMA200 üstünde" : "fiyat EMA200 altında");
  add(2 * structure.trend, structure.trend > 0 ? "yükselen tepe/dip yapısı" : "düşen tepe/dip yapısı");
  const mh = s.macdHist[i], mhp = s.macdHist[i - 1];
  add(mh > 0 && mh >= mhp ? 1 : mh < 0 && mh <= mhp ? -1 : 0, mh > 0 ? "MACD pozitif, artıyor" : "MACD negatif, azalıyor");
  add(rsi > 55 ? 1 : rsi < 45 ? -1 : 0, `RSI ${rsi.toFixed(0)}`);
  add(s.stDir[i], s.stDir[i] > 0 ? "Supertrend yukarı" : "Supertrend aşağı");
  const sa = s.spanA[i], sb = s.spanB[i];
  const ipos: Dir = sa == null || sb == null ? 0 : price > Math.max(sa, sb) ? 1 : price < Math.min(sa, sb) ? -1 : 0;
  add(ipos, ipos > 0 ? "Ichimoku bulut üstü" : "Ichimoku bulut altı");
  const cmf = s.cmf[i] ?? 0;
  add(cmf > 0.05 ? 1 : cmf < -0.05 ? -1 : 0, cmf > 0 ? `para girişi (CMF ${cmf.toFixed(2)})` : `para çıkışı (CMF ${cmf.toFixed(2)})`);
  const obvSl = s.obv[i] - s.obv[Math.max(0, i - 10)];
  add(obvSl > 0 ? 1 : obvSl < 0 ? -1 : 0, obvSl > 0 ? "OBV yükseliyor" : "OBV düşüyor");
  return { score, reasons };
}

/** v3.50 kararlı yön: son STABLE_N kapanmış mumun puanı histerezisle yürütülür — yöne ±4 ile girilir, puan ters yönde 1'e
 *  (ya da öteye) inmeden çıkılmaz; GÜÇLÜ 8'de başlar, 6'nın altında biter. Durum saklanmaz: her yüklemede aynı mumlardan
 *  aynı sonuç çıkar. Ölçüm (SPY/QQQ/IWM, 240 4h · 120 gün · 104 hafta): ifade değişimi ~yarıya iner, isabet aynı ya da iyi. */
const STABLE_N = 40;
function stableAt(bars: Bar[], s: HtfSeries, zz: number, endI: number): { dir: Dir; strong: boolean } {
  let dir: Dir = 0, strong = false;
  for (let k = Math.max(41, endI - STABLE_N + 1); k <= endI; k++) {
    const pre = bars.slice(0, k + 1);
    const sc = scoreAt(pre, s, k, structureOf(pre, zigzag(pre, s, zz))).score;
    if (dir === 0 || dir * sc <= 1) dir = sc >= 4 ? 1 : sc <= -4 ? -1 : 0;
    strong = dir !== 0 && dir * sc >= (strong ? 6 : 8);
  }
  return { dir, strong };
}

const CFG: Record<TfKey, { zz: number; major: number; frac: number; levelAtr: number; name: string }> = {
  "4h": { zz: 2.2, major: 120, frac: 3, levelAtr: 7, name: "4 saat" },
  "1d": { zz: 2.5, major: 160, frac: 3, levelAtr: 6, name: "günlük" },
  "1w": { zz: 1.8, major: 104, frac: 2, levelAtr: 4, name: "haftalık" },
};

export function readTf(bars: Bar[], tf: TfKey, ext: ExtLevel[] = [], forming = true): TfRead | null {
  if (bars.length < 40) return null;
  const C = CFG[tf];
  const s = htfSeries(bars, C.major);
  const i = bars.length - 1;
  const b = bars[i];
  const price = b.close;
  const atr = s.atr[i] || 0.01;
  const pivots = zigzag(bars, s, C.zz);
  const structure = structureOf(bars, pivots);
  const patterns = findPatterns(bars, s, pivots, C.name);
  const signals = [...divergences(pivots, C.name), ...candleSignals(bars, s)];
  const td = tdCount(bars);
  if (td.n >= 8) signals.push({ kind: `TD Sequential ${Math.min(td.n, 9)}${td.n >= 9 ? "" : " (9'a 1 mum)"}`, dir: td.dir, i, strong: td.n === 9, text: `${td.dir < 0 ? "art arda yükselen" : "art arda düşen"} ${td.n} kapanış — ${td.n >= 9 ? "tükenme bölgesi, kısa vadeli dönüş/duraklama olasılığı yüksek" : "tükenmeye yaklaşıyor"}` });
  const up = s.bbUp[i], lo = s.bbLo[i], rsi = s.rsi[i];
  if (up != null && lo != null && ((price > up && rsi >= 70) || (price < lo && rsi <= 30))) {
    signals.push({ kind: price > up ? "Aşırı alım" : "Aşırı satım", dir: price > up ? -1 : 1, i, text: `fiyat Bollinger ${price > up ? "üst" : "alt"} bandının dışında, RSI ${rsi.toFixed(0)} — ortalamaya dönüş riski` });
  }
  // Ichimoku
  const sa = s.spanA[i], sb = s.spanB[i];
  const cTop = sa != null && sb != null ? Math.max(sa, sb) : null, cBot = sa != null && sb != null ? Math.min(sa, sb) : null;
  const ipos: Dir = cTop == null ? 0 : price > cTop ? 1 : price < (cBot as number) ? -1 : 0;
  const tk: Dir = s.tenkan[i] != null && s.kijun[i] != null ? ((s.tenkan[i] as number) > (s.kijun[i] as number) ? 1 : (s.tenkan[i] as number) < (s.kijun[i] as number) ? -1 : 0) : 0;
  const fA = s.spanA[i + 26], fB = s.spanB[i + 26];
  const ichi = { pos: ipos, tk, text: `${ipos > 0 ? "bulutun üstünde" : ipos < 0 ? "bulutun altında" : "bulutun içinde"} · Tenkan ${tk > 0 ? ">" : tk < 0 ? "<" : "="} Kijun${fA != null && fB != null ? ` · gelecek bulut ${fA >= fB ? "yeşil" : "kırmızı"}` : ""}` };
  // Weinstein evresi (yalnız haftalık; SMA30)
  let stage: TfRead["stage"] = null;
  if (tf === "1w" && s.sma30[i] != null && s.sma30[i - 4] != null) {
    const m = s.sma30[i] as number, slope = (m - (s.sma30[i - 4] as number)) / m;
    const prior = s.sma30[i - 20] != null ? m - (s.sma30[i - 20] as number) : 0;
    const n: 1 | 2 | 3 | 4 = slope > 0.004 && price > m ? 2 : slope < -0.004 && price < m ? 4 : prior > 0 ? 3 : 1;
    stage = { n, text: n === 2 ? "Evre 2 — yükseliş (30 hafta ortalaması yükseliyor, fiyat üstünde): uzun vadeli alım evresi" : n === 4 ? "Evre 4 — düşüş (30 hafta ortalaması düşüyor, fiyat altında): uzun pozisyondan kaçın" : n === 3 ? "Evre 3 — tepe oluşumu (yükseliş sonrası ortalama yataylaştı): dağıtım riski" : "Evre 1 — taban oluşumu (düşüş sonrası ortalama yataylaştı): birikim, evre 2 kırılımını bekle" };
  }
  // 52 hafta konumu
  const nb = tf === "1w" ? 52 : tf === "1d" ? 252 : 0;
  const pos52 = nb && bars.length > nb ? (() => { const h = hiOf(bars, i - nb + 1, i), l = loOf(bars, i - nb + 1, i); return { hi: h, lo: l, pct: ((price - l) / (h - l || 1)) * 100 }; })() : null;
  // yön puanı (oluşan mum dahil, canlı) + kararlı yön sözü (kapanmış mumlardan, histerezisle)
  const stack: Dir = s.ema20[i] > s.ema50[i] && s.ema50[i] > s.ema200[i] ? 1 : s.ema20[i] < s.ema50[i] && s.ema50[i] < s.ema200[i] ? -1 : 0;
  const mh = s.macdHist[i], mhp = s.macdHist[i - 1];
  const cmf = s.cmf[i] ?? 0;
  const obvSl = s.obv[i] - s.obv[Math.max(0, i - 10)];
  const adx = s.adx[i];
  const liveSc = scoreAt(bars, s, i, structure);
  const closedI = forming ? i - 1 : i;
  const st = stableAt(bars, s, C.zz, closedI);
  const closedSc = closedI === i ? liveSc : scoreAt(bars.slice(0, closedI + 1), s, closedI, structureOf(bars.slice(0, closedI + 1), zigzag(bars.slice(0, closedI + 1), s, C.zz)));
  const dir = st.dir, score = closedSc.score;
  const word = wordOf(st.dir, st.strong);
  const reasons = [...closedSc.reasons];
  const liveDir: Dir = liveSc.score >= 4 ? 1 : liveSc.score <= -4 ? -1 : 0;
  const live = forming ? { score: liveSc.score, word: wordOf(liveDir, Math.abs(liveSc.score) >= 8), dir: liveDir } : undefined;
  if (live && live.dir !== dir) reasons.unshift(`◆ oluşan mum ${live.word.toLocaleLowerCase("tr")} gösteriyor (puan ${live.score}) — yön sözü mum kapanınca güncellenir`);
  const strength = adx >= 25 ? `güçlü trend (ADX ${adx.toFixed(0)})` : adx >= 18 ? `orta trend (ADX ${adx.toFixed(0)})` : `zayıf/yatay (ADX ${adx.toFixed(0)})`;
  // seviyeler: fraktal salınımlar + fib + profil + AVWAP + EMA200 + pivotlar + dış
  const fib = fibOf(bars, C.major);
  const profile = volumeProfile(bars, Math.max(0, bars.length - C.major));
  const raw: { p: number; src: string; w: number }[] = [];
  const F = C.frac;
  for (let k = F; k < bars.length - F; k++) {
    let isH = true, isL = true;
    for (let j = 1; j <= F; j++) { if (bars[k].high < bars[k - j].high || bars[k].high < bars[k + j].high) isH = false; if (bars[k].low > bars[k - j].low || bars[k].low > bars[k + j].low) isL = false; }
    if (isH) raw.push({ p: bars[k].high, src: "tepe", w: 1 });
    if (isL) raw.push({ p: bars[k].low, src: "dip", w: 1 });
  }
  if (fib) for (const l of fib.levels) if (l.r > 0 && l.r < 1) raw.push({ p: l.price, src: `Fib ${(l.r * 100).toFixed(1).replace(".0", "")}`, w: l.r === 0.618 || l.r === 0.5 ? 1.5 : 1 });
  if (fib) for (const l of fib.levels) if (l.r > 1) raw.push({ p: l.price, src: `Fib ${l.r}`, w: 1 });
  if (profile) { raw.push({ p: profile.poc, src: "POC", w: 2 }); raw.push({ p: profile.vah, src: "VAH", w: 1 }); raw.push({ p: profile.val, src: "VAL", w: 1 }); }
  if (s.avwapLo[i] != null) raw.push({ p: s.avwapLo[i] as number, src: "AVWAP dip", w: 1.5 });
  if (s.avwapHi[i] != null) raw.push({ p: s.avwapHi[i] as number, src: "AVWAP tepe", w: 1.5 });
  raw.push({ p: s.ema200[i], src: "EMA200", w: 2 });
  raw.push({ p: s.ema50[i], src: "EMA50", w: 1 });
  if (pos52) { raw.push({ p: pos52.hi, src: "52h zirve", w: 2 }); raw.push({ p: pos52.lo, src: "52h dip", w: 2 }); }
  for (const e of ext) if (Number.isFinite(e.price)) raw.push({ p: e.price, src: e.label, w: 1.5 });
  const near = raw.filter((x) => Math.abs(x.p - price) <= C.levelAtr * atr).sort((u, v) => u.p - v.p);
  const cl: { p: number; w: number; src: string[]; n: number }[] = [];
  for (const x of near) {
    const lastC = cl[cl.length - 1];
    if (lastC && Math.abs(x.p - lastC.p / lastC.n) <= 0.35 * atr) { lastC.p += x.p; lastC.n++; lastC.w += x.w; if (!lastC.src.includes(x.src)) lastC.src.push(x.src); }
    else cl.push({ p: x.p, w: x.w, src: [x.src], n: 1 });
  }
  const levels: Level[] = cl.map((k) => {
    const p = k.p / k.n;
    const src = k.src.map((t) => (t === "tepe" || t === "dip" ? `${t} ×${near.filter((z) => z.src === t && Math.abs(z.p - p) <= 0.35 * atr).length}` : t));
    return { price: r2(p), kind: (p >= price ? "R" : "S") as "R" | "S", src, score: Math.round(k.w * 10) / 10, dist: ((p - price) / price) * 100 };
  });
  const pickLv = (k: "R" | "S") => levels.filter((l) => l.kind === k && Math.abs(l.price - price) >= 0.1 * atr).sort((u, v) => Math.abs(u.price - price) - Math.abs(v.price - price)).slice(0, 6);
  const R = pickLv("R"), S = pickLv("S");
  // setuplar
  const setups: Setup[] = [];
  const grade = (n: number): Setup["strength"] => (n >= 3 ? "GÜÇLÜ" : n >= 2 ? "ORTA" : "ZAYIF");
  const rr = (d: Dir, t: number | null, tg: number | null, st: number | null) => (t != null && tg != null && st != null && Math.abs(t - st) > 1e-6 ? Math.round((Math.abs(tg - t) / Math.abs(t - st)) * 10) / 10 : null);
  const strongR = R.find((l) => l.score >= 2) ?? R[0], strongS = S.find((l) => l.score >= 2) ?? S[0];
  const rv = s.rvol[i];
  if (strongR && strongR.price - price <= 2 * atr) {
    const next = R.find((l) => l.price > strongR.price + 1.5 * atr);
    const why = [dir > 0, structure.trend > 0, cmf > 0, s.squeeze[i]].filter(Boolean).length;
    const t = strongR.price, tg = next?.price ?? r2(t + 2 * atr), st = r2(t - 0.75 * atr);
    setups.push({ key: "BRK_UP", title: "Direnç kırılımı ▲", dir: 1, strength: grade(why), trigger: t, target: tg, stop: st, rr: rr(1, t, tg, st), text: `${C.name} kapanış ${t.toFixed(2)} (${strongR.src.join(" + ")}) üstünde → hedef ${tg.toFixed(2)}; kapanış geri altına dönerse sahte kırılım` });
  }
  if (strongS && price - strongS.price <= 2 * atr) {
    const next = S.find((l) => l.price < strongS.price - 1.5 * atr);
    const why = [dir < 0, structure.trend < 0, cmf < 0, s.squeeze[i]].filter(Boolean).length;
    const t = strongS.price, tg = next?.price ?? r2(t - 2 * atr), st = r2(t + 0.75 * atr);
    setups.push({ key: "BRK_DN", title: "Destek kırılımı ▼", dir: -1, strength: grade(why), trigger: t, target: tg, stop: st, rr: rr(-1, t, tg, st), text: `${C.name} kapanış ${t.toFixed(2)} (${strongS.src.join(" + ")}) altında → hedef ${tg.toFixed(2)}; destek tutarsa (uzun alt fitil) dönüş alımı adayı` });
  }
  if (stack !== 0 && structure.trend === stack) {
    const line = Math.abs(price - s.ema20[i]) <= Math.abs(price - s.ema50[i]) ? { p: s.ema20[i], n: "EMA20" } : { p: s.ema50[i], n: "EMA50" };
    if (Math.abs(price - line.p) <= 1 * atr) {
      const sw = stack > 0 ? structure.lastLow?.price ?? line.p - 1.5 * atr : structure.lastHigh?.price ?? line.p + 1.5 * atr;
      const tg = stack > 0 ? structure.lastHigh?.price ?? price + 2 * atr : structure.lastLow?.price ?? price - 2 * atr;
      setups.push({ key: "PULLBACK", title: `Trend geri çekilmesi ${stack > 0 ? "▲" : "▼"}`, dir: stack, strength: grade(1 + (adx >= 20 ? 1 : 0) + (cmf * stack > 0 ? 1 : 0)), trigger: r2(line.p), target: r2(tg), stop: r2(sw), rr: rr(stack, line.p, tg, sw),
        text: `${stack > 0 ? "yükselen" : "düşen"} trendde fiyat ${line.n}'ye (${line.p.toFixed(2)}) çekildi — ${stack > 0 ? "dönüş mumu (çekiç / yutan boğa)" : "dönüş mumu (kayan yıldız / yutan ayı)"} ile trend yönünde giriş, ${sw.toFixed(2)} ${stack > 0 ? "altı" : "üstü"} iptal` });
    }
  }
  let sqz = 0;
  for (let k = i; k >= 0 && s.squeeze[k]; k--) sqz++;
  if (sqz >= 3) {
    const md: Dir = mh > 0 ? 1 : mh < 0 ? -1 : 0;
    setups.push({ key: "SQZ", title: `Sıkışma (${sqz} mum)${md > 0 ? " → ▲" : md < 0 ? " → ▼" : ""}`, dir: md, strength: sqz >= 8 ? "GÜÇLÜ" : "ORTA", trigger: r2(md >= 0 ? (up ?? price) : (lo ?? price)), target: r2(price + (md >= 0 ? 3 : -3) * atr), stop: r2(s.bbMid[i] ?? price), rr: null,
      text: `Bollinger ${sqz} mumdur Keltner içinde — ${C.name} volatilite patlaması yakın; bant ${md >= 0 ? "üstü" : "altı"} kapanış yön verir (momentum ${md > 0 ? "pozitif" : md < 0 ? "negatif" : "nötr"})` });
  }
  for (const p of patterns.filter((x) => x.status !== "BOZULDU").slice(0, 2)) {
    if (p.dir === 0) continue;
    setups.push({ key: `PAT_${p.key}`, title: `${p.name} ${p.status === "TEYİTLİ" ? "kırıldı" : "kırılımı"} ${p.dir > 0 ? "▲" : "▼"}`, dir: p.dir, strength: p.status === "TEYİTLİ" ? "GÜÇLÜ" : p.quality >= 3 ? "ORTA" : "ZAYIF", trigger: p.trigger, target: p.target, stop: p.invalid, rr: rr(p.dir, p.trigger, p.target, p.invalid), text: p.text });
  }
  const revSig = signals.filter((x) => x.dir !== 0 && bars.length - 1 - x.i <= 3);
  for (const d of [1, -1] as Dir[]) {
    const sigs = revSig.filter((x) => x.dir === d);
    const lv = d > 0 ? S[0] : R[0];
    const atLevel = lv && Math.abs(price - lv.price) <= 0.8 * atr;
    if (sigs.length >= 2 || (sigs.length >= 1 && atLevel)) {
      const stp = d > 0 ? loOf(bars, i - 3, i) - 0.2 * atr : hiOf(bars, i - 3, i) + 0.2 * atr;
      const tg = d > 0 ? R.find((l) => l.price - price >= 1.5 * atr)?.price ?? price + 2 * atr : S.find((l) => price - l.price >= 1.5 * atr)?.price ?? price - 2 * atr;
      setups.push({ key: `REV${d}`, title: `Dönüş adayı ${d > 0 ? "▲ (dip)" : "▼ (tepe)"}`, dir: d, strength: grade(sigs.length + (atLevel ? 1 : 0)), trigger: r2(d > 0 ? b.high : b.low), target: r2(tg), stop: r2(stp), rr: rr(d, d > 0 ? b.high : b.low, tg, stp),
        text: `${sigs.map((x) => x.kind).join(" + ")}${atLevel ? ` · ${lv.price.toFixed(2)} (${lv.src.join(" + ")}) seviyesinde` : ""} — son mumun ${d > 0 ? "tepesi üstü" : "dibi altı"} kapanış dönüşü teyit eder` });
    }
  }
  for (let k = Math.max(1, i - 8); k <= i; k++) {
    const a0 = s.ema50[k - 1] - s.ema200[k - 1], a1 = s.ema50[k] - s.ema200[k];
    if (bars.length > 220 && a0 <= 0 && a1 > 0) setups.push({ key: "GOLDEN", title: "Altın kesişim ▲", dir: 1, strength: "ORTA", trigger: null, target: null, stop: r2(s.ema200[i]), rr: null, text: `${C.name} EMA50, EMA200'ü ${i - k} mum önce yukarı kesti — orta/uzun vadeli trend dönüşü; EMA200 (${s.ema200[i].toFixed(2)}) üstünde kaldıkça geçerli` });
    if (bars.length > 220 && a0 >= 0 && a1 < 0) setups.push({ key: "DEATH", title: "Ölüm kesişimi ▼", dir: -1, strength: "ORTA", trigger: null, target: null, stop: r2(s.ema200[i]), rr: null, text: `${C.name} EMA50, EMA200'ü ${i - k} mum önce aşağı kesti — trend zayıflıyor; EMA200 (${s.ema200[i].toFixed(2)}) altında kaldıkça geçerli` });
  }
  if (pos52 && pos52.pct >= 97) setups.push({ key: "HI52", title: "52 hafta zirvesi bölgesi ▲", dir: 1, strength: dir > 0 ? "GÜÇLÜ" : "ORTA", trigger: r2(pos52.hi), target: r2(pos52.hi + 2 * atr), stop: r2(pos52.hi - 1.5 * atr), rr: null, text: `fiyat 52 haftalık aralığın %${pos52.pct.toFixed(0)} diliminde — üzerinde arz yok (keşif bölgesi); hacimli kapanış ${pos52.hi.toFixed(2)} üstü devam` });
  if (pos52 && pos52.pct <= 3) setups.push({ key: "LO52", title: "52 hafta dibi bölgesi ▼", dir: -1, strength: dir < 0 ? "GÜÇLÜ" : "ORTA", trigger: r2(pos52.lo), target: r2(pos52.lo - 2 * atr), stop: r2(pos52.lo + 1.5 * atr), rr: null, text: `fiyat 52 haftalık dibin yakınında — kırılırsa destek yok; tutunma + pozitif uyumsuzluk dönüş adayı` });
  const tone = (v: number, pos = 0, neg = 0): "bull" | "bear" | "neutral" => (v > pos ? "bull" : v < neg ? "bear" : "neutral");
  const chips: TfRead["chips"] = [
    { label: "EMA20/50/200", value: stack > 0 ? "yukarı dizili" : stack < 0 ? "aşağı dizili" : "karışık", tone: stack > 0 ? "bull" : stack < 0 ? "bear" : "neutral", hint: `${s.ema20[i].toFixed(2)} / ${s.ema50[i].toFixed(2)} / ${s.ema200[i].toFixed(2)}` },
    { label: "RSI14", value: rsi.toFixed(0), tone: tone(rsi, 55, 45), hint: rsi >= 70 ? "aşırı alım" : rsi <= 30 ? "aşırı satım" : "nötr 45–55" },
    { label: "MACD", value: mh.toFixed(2), tone: tone(mh), hint: mh >= mhp ? "histogram artıyor" : "histogram azalıyor" },
    { label: "ADX", value: adx.toFixed(0), tone: adx >= 25 ? "warn" : "neutral", hint: `+DI ${s.pdi[i].toFixed(0)} / −DI ${s.mdi[i].toFixed(0)}` },
    { label: "Supertrend", value: `${s.stDir[i] > 0 ? "▲" : "▼"} ${s.st[i].toFixed(2)}`, tone: s.stDir[i] > 0 ? "bull" : "bear", hint: "ATR(10)×3 iz stop — kapanış ters tarafa geçerse yön değişir" },
    { label: "Ichimoku", value: ipos > 0 ? "bulut üstü" : ipos < 0 ? "bulut altı" : "bulut içi", tone: ipos > 0 ? "bull" : ipos < 0 ? "bear" : "warn", hint: ichi.text },
    { label: "CMF20", value: cmf.toFixed(2), tone: tone(cmf, 0.05, -0.05), hint: "Chaikin para akışı — kurumsal giriş/çıkış" },
    { label: "MFI14", value: s.mfi[i] != null ? (s.mfi[i] as number).toFixed(0) : "—", tone: tone((s.mfi[i] ?? 50) - 50, 5, -5), hint: "hacimli RSI" },
    { label: "OBV 10", value: obvSl >= 0 ? "▲" : "▼", tone: tone(obvSl), hint: "hacim dengesi eğimi" },
    { label: "Bollinger", value: up != null && lo != null ? `${lo.toFixed(2)}–${up.toFixed(2)}` : "—", tone: sqz ? "warn" : "neutral", hint: sqz ? `SIKIŞMA ${sqz} mum` : "bant" },
    { label: "ATR14", value: `${atr.toFixed(2)} (%${((atr / price) * 100).toFixed(1)})`, tone: "neutral", hint: `${C.name} ortalama mum aralığı` },
    ...(rv != null ? [{ label: "RVOL", value: `×${rv.toFixed(2)}`, tone: (rv >= 1.5 ? "warn" : "neutral") as "warn" | "neutral", hint: `son mum hacmi / 20 mum ortalaması${forming ? " (oluşan mum — eksik)" : ""}` }] : []),
    ...(s.avwapLo[i] != null ? [{ label: "AVWAP dip", value: (s.avwapLo[i] as number).toFixed(2), tone: tone(price - (s.avwapLo[i] as number)), hint: "ana dipten çapalı VWAP — alıcıların ortalama maliyeti" }] : []),
    ...(s.avwapHi[i] != null ? [{ label: "AVWAP tepe", value: (s.avwapHi[i] as number).toFixed(2), tone: tone(price - (s.avwapHi[i] as number)), hint: "ana tepeden çapalı VWAP — tepeden alanların maliyeti" }] : []),
    ...(td.n >= 6 ? [{ label: "TD", value: `${td.dir < 0 ? "satış" : "alış"} ${td.n}`, tone: "warn" as const, hint: "TD Sequential — 9 tükenme" }] : []),
  ];
  return {
    tf, name: C.name, s, price, atr, forming,
    verdict: { dir, score, word, strength, reasons, ...(live ? { live } : {}) },
    pivots, structure, patterns, signals: signals.sort((u, v) => v.i - u.i), td, levels: [...R, ...S], fib, profile, setups, ichi, stage, pos52, chips,
  };
}

// ── vade özeti + birleşik dönüş bölgeleri ────────────────────────

export interface Horizon { key: "short" | "mid" | "long"; title: string; tf: string; dir: Dir; word: string; score: number; points: string[]; up: number | null; dn: number | null }

export function horizons(h4: TfRead | null, d1: TfRead | null, w1: TfRead | null): Horizon[] {
  const out: Horizon[] = [];
  const mk = (key: Horizon["key"], title: string, r: TfRead | null, extra: string[]): void => {
    if (!r) return;
    const R = r.levels.filter((l) => l.kind === "R").sort((a, b) => a.price - b.price)[0];
    const S = r.levels.filter((l) => l.kind === "S").sort((a, b) => b.price - a.price)[0];
    out.push({ key, title, tf: r.name, dir: r.verdict.dir, word: r.verdict.word, score: r.verdict.score,
      points: [r.structure.word, r.verdict.strength, ...extra, ...r.patterns.filter((p) => p.status !== "BOZULDU").slice(0, 1).map((p) => `${p.name} (${p.status.toLocaleLowerCase("tr")})`)],
      up: R?.price ?? null, dn: S?.price ?? null });
  };
  mk("short", "Kısa vade · günler–2 hafta", h4, h4 ? [`Supertrend ${h4.s.stDir[h4.s.stDir.length - 1] > 0 ? "▲" : "▼"}`, `Ichimoku ${h4.ichi.pos > 0 ? "bulut üstü" : h4.ichi.pos < 0 ? "bulut altı" : "bulut içi"}`] : []);
  mk("mid", "Orta vade · haftalar–3 ay", d1, d1 ? (() => { const i = d1.s.bars.length - 1; return [`fiyat EMA50 ${d1.price >= d1.s.ema50[i] ? "üstü" : "altı"} · EMA200 ${d1.price >= d1.s.ema200[i] ? "üstü" : "altı"}`, ...(d1.pos52 ? [`52h aralığın %${d1.pos52.pct.toFixed(0)}'i`] : [])]; })() : []);
  mk("long", "Uzun vade · aylar–yıllar", w1, w1 ? [...(w1.stage ? [w1.stage.text.split(" — ")[0] + " (Weinstein)"] : []), ...(w1.pos52 ? [`52 hafta aralığının %${w1.pos52.pct.toFixed(0)}'i`] : [])] : []);
  return out;
}

export interface Zone { lo: number; hi: number; mid: number; kind: "R" | "S"; score: number; src: string[]; dist: number }

/** Birden çok zaman diliminin seviyelerinin 0,5 ATR(4h) içinde kümelendiği yerler — en olası dönüş noktaları */
export function confluence(reads: (TfRead | null)[], price: number): Zone[] {
  const r4 = reads.find((r) => r?.tf === "4h") ?? reads.find(Boolean);
  if (!r4) return [];
  const band = 0.6 * r4.atr;
  const all = reads.flatMap((r) => (r ? r.levels.map((l) => ({ p: l.price, w: l.score * (r.tf === "1w" ? 1.5 : r.tf === "1d" ? 1.25 : 1), src: l.src.map((x) => `${r.tf} ${x}`) })) : [])).sort((a, b) => a.p - b.p);
  const out: Zone[] = [];
  let cur: { lo: number; hi: number; w: number; src: string[]; sp: number; n: number } | null = null;
  for (const x of all) {
    if (cur && x.p - cur.lo <= band) { cur.hi = x.p; cur.w += x.w; cur.sp += x.p; cur.n++; for (const t of x.src) if (!cur.src.includes(t)) cur.src.push(t); }
    else { if (cur) out.push({ lo: r2(cur.lo), hi: r2(cur.hi), mid: r2(cur.sp / cur.n), kind: cur.sp / cur.n >= price ? "R" : "S", score: Math.round(cur.w * 10) / 10, src: cur.src, dist: ((cur.sp / cur.n - price) / price) * 100 }); cur = { lo: x.p, hi: x.p, w: x.w, src: [...x.src], sp: x.p, n: 1 }; }
  }
  if (cur) out.push({ lo: r2(cur.lo), hi: r2(cur.hi), mid: r2(cur.sp / cur.n), kind: cur.sp / cur.n >= price ? "R" : "S", score: Math.round(cur.w * 10) / 10, src: cur.src, dist: ((cur.sp / cur.n - price) / price) * 100 });
  const tfs = (z: Zone) => new Set(z.src.map((s) => s.split(" ")[0])).size;
  return out.filter((z) => z.src.length >= 2 && (tfs(z) >= 2 || z.score >= 4)).sort((a, b) => b.score - a.score).slice(0, 10).sort((a, b) => b.mid - a.mid);
}

/** önceki hafta / önceki ay klasik pivotları (dış seviye olarak) */
export function periodPivots(d1: Bar[]): ExtLevel[] {
  if (d1.length < 30) return [];
  const last = d1[d1.length - 1];
  const wk = (t: number) => { const p = nyParts(t); const d = new Date(`${p.ymd}T12:00:00Z`); const day = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - day); return d.toISOString().slice(0, 10); };
  const mo = (t: number) => nyParts(t).ymd.slice(0, 7);
  const prevOf = (key: (t: number) => string) => {
    const cur = key(last.time);
    let k: string | null = null, H = -Infinity, L = Infinity, C = 0;
    for (let i = d1.length - 1; i >= 0; i--) {
      const kk = key(d1[i].time);
      if (kk === cur) continue;
      if (k == null) { k = kk; C = d1[i].close; }
      if (kk !== k) break;
      H = Math.max(H, d1[i].high); L = Math.min(L, d1[i].low);
    }
    return k ? { H, L, C } : null;
  };
  const out: ExtLevel[] = [];
  const w = prevOf(wk), m = prevOf(mo);
  if (w) for (const p of classicPivots(w.H, w.L, w.C).filter((x) => ["P", "R1", "S1", "R2", "S2"].includes(x.key))) out.push({ price: r2(p.price), label: `haftalık ${p.key}` });
  if (m) for (const p of classicPivots(m.H, m.L, m.C).filter((x) => ["P", "R1", "S1", "R2", "S2"].includes(x.key))) out.push({ price: r2(p.price), label: `aylık ${p.key}` });
  if (w) { out.push({ price: r2(w.H), label: "geçen hafta tepe" }); out.push({ price: r2(w.L), label: "geçen hafta dip" }); }
  return out;
}
