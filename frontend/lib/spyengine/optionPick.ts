/**
 * v3.17 (2026-12-02, kullanıcı talebi) — KONTRAT SEÇİMİ ve STRIKE BAZLI KONTRAT TAKİBİ (saf, izomorfik).
 *
 * Her vade (0 · 3 · 7 · 14 · 21 · 30 DTE) için OTM5 → ITM2 arası strike'lar Black-Scholes Greeks'iyle değerlendirilir
 * (IV: zincir IV'si; Yahoo seans dışında bozuk verirse alış/satış ortasından ters hesap; o da yoksa gerçekleşen oynaklık × 1,1).
 * Fiyat motorun giriş / stop / +1R seviyelerine taşınınca primin ne olacağı hesaplanır (hedefte % · stopta % · oran).
 * EN UYGUN STRIKE = DELTA HEDEFİNE en yakın, pahalı olmayan, spread ≤ %12 kontrat: 0DTE Δ 0,50 (ATM/ITM1) · 1–10 gün Δ 0,55 ·
 *   11+ gün Δ 0,60 (eşitlikte hedef/stop prim oranı yüksek olan). Kısa vadede gamma, uzun vadede theta/vega dengesi için.
 * PAHALI uyarısı: IV / gerçekleşen oynaklık ≥ 1,25 (≥ 1,5 çok pahalı) · strike IV'si ATM IV'sinin ≥ 1,2 katı (skew) · spread > %10 ·
 *   (1+ DTE) günlük zaman kaybı > %12.
 * "Ne kadar ucuza alınırsa kâr o kadar geniş": limit alım = fiyat girişten stopa doğru %25 geri çekilirken primin değeri.
 * Bu modül karar vermez — yön/giriş yalnız Takip Sistemi'nden (tracker.ts).
 */

import { isTradingDay, nyDateTimeToEpoch, rthCloseMinOf } from "./core";
import type { LadderExpiry, LadderQuote } from "./optionFetch";

export type OptSide = "CALL" | "PUT";

function ncdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
const npdf = (x: number) => 0.3989422804 * Math.exp((-x * x) / 2);

export interface Greeks { price: number; delta: number; gamma: number; thetaDay: number; vega: number }

/** Black-Scholes (r ≈ 0). T yıl (takvim, 365 gün) · sigma yıllık ondalık. thetaDay = 1 takvim günü kayıp ($/hisse), vega = IV +1 puan */
export function bs(side: OptSide, S: number, K: number, T: number, sigma: number): Greeks {
  const call = side === "CALL";
  if (T <= 1e-7 || sigma <= 0) {
    const iv = Math.max(0, call ? S - K : K - S);
    return { price: iv, delta: iv > 0 ? (call ? 1 : -1) : 0, gamma: 0, thetaDay: 0, vega: 0 };
  }
  const v = sigma * Math.sqrt(T);
  const d1 = Math.log(S / K) / v + v / 2, d2 = d1 - v;
  const price = call ? S * ncdf(d1) - K * ncdf(d2) : K * ncdf(-d2) - S * ncdf(-d1);
  return {
    price: Math.max(0, price),
    delta: call ? ncdf(d1) : ncdf(d1) - 1,
    gamma: npdf(d1) / (S * v),
    thetaDay: -(S * npdf(d1) * sigma) / (2 * Math.sqrt(T)) / 365,
    vega: (S * npdf(d1) * Math.sqrt(T)) / 100,
  };
}

/** Gerçekleşen oynaklık (yıllık): son en çok `bars` adet 5m RTH kapanışının log getirileri (gece boşlukları hariç) */
export function realizedVol(m5: { time: number; close: number }[], bars = 390): number | null {
  const xs = m5.slice(-bars - 1);
  const r: number[] = [];
  for (let i = 1; i < xs.length; i++) {
    if (xs[i].time - xs[i - 1].time > 600) continue;
    if (xs[i - 1].close > 0 && xs[i].close > 0) r.push(Math.log(xs[i].close / xs[i - 1].close));
  }
  if (r.length < 30) return null;
  const m = r.reduce((a, x) => a + x, 0) / r.length;
  const sd = Math.sqrt(r.reduce((a, x) => a + (x - m) ** 2, 0) / (r.length - 1));
  return sd * Math.sqrt(78 * 252);
}

/** Vadenin kapanışına (16:00 ET; v3.51: erken kapanış günü 13:00) kalan süre, yıl (takvim) */
export function yearsToExpiry(expiry: string, nowSec: number): number {
  const end = nyDateTimeToEpoch(expiry, rthCloseMinOf(expiry));
  return Math.max(60, end - nowSec) / (365 * 86400);
}

const validIv = (v: number | null | undefined) => (v != null && v > 0.03 && v < 5 ? v : null);
/** canlı orta fiyat: yalnız geçerli alış/satıştan (son işlem fiyatı eski olabilir — prim taşımada kullanılmaz) */
export const midOf = (q: LadderQuote | undefined | null): number | null =>
  !q ? null : q.bid != null && q.ask != null && q.bid > 0 && q.ask > 0 && q.ask >= q.bid ? (q.bid + q.ask) / 2 : null;

/** orta fiyattan IV (ikiye bölme) — Yahoo IV'si bozukken */
export function impliedVol(side: OptSide, price: number, S: number, K: number, T: number): number | null {
  const intrinsic = Math.max(0, side === "CALL" ? S - K : K - S);
  if (!(price > intrinsic + 0.005) || T <= 0) return null;
  let lo = 0.01, hi = 4;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (bs(side, S, K, T, mid).price > price) hi = mid; else lo = mid;
  }
  const v = (lo + hi) / 2;
  return v > 0.02 && v < 3.9 ? v : null;
}

/** vade için delta hedefi */
export const targetDelta = (dte: number) => (dte <= 0 ? 0.5 : dte <= 10 ? 0.55 : 0.6);

export interface StrikeRow {
  strike: number;
  /** ITM2 · ITM1 · ATM · OTM1 … OTM5 */
  label: string;
  /** girişteki tahmini prim ($/hisse) — zincir ortası, giriş fiyatına Greeks'le taşınmış */
  prem: number;
  /** canlı zincir ortası (şimdiki fiyatta) */
  mid: number | null;
  bid: number | null;
  ask: number | null;
  spreadPct: number | null;
  iv: number;
  ivSrc: "zincir" | "model";
  delta: number;
  gamma: number;
  thetaDay: number;
  vega: number;
  premTarget: number;
  premStop: number;
  gainPct: number;
  lossPct: number;
  rr: number;
  /** pahalılık uyarıları (boşsa uygun) */
  expensive: string[];
  /** çok pahalı (IV/RV ≥ 1,5) */
  tooExpensive: boolean;
}

export interface PickResult {
  dte: number;
  target: number;
  expiry: string | null;
  rows: StrikeRow[];
  best: StrikeRow | null;
  why: string;
  /** limit alım: fiyat girişten stopa doğru %25 geri çekilirken primin değeri */
  limit: { under: number; prem: number; gainPct: number; lossPct: number } | null;
  /** IV / gerçekleşen oynaklık (ATM) */
  ivRv: number | null;
  live: boolean;
}

export interface PickInput {
  side: OptSide;
  /** şimdiki dayanak fiyatı (zincir ortası bu fiyatta) */
  spot: number;
  entry: number;
  stop: number;
  target: number;
  nowSec: number;
  /** tutma süresi varsayımı (sn) — hedefe/stopa ulaşma anındaki zaman kaybı */
  holdSec?: number;
  rv: number | null;
  strikeStep: number;
  dte: number;
  expiry: LadderExpiry | null;
}

/** Yahoo zinciri gelmezse vade tarihi: bugünden itibaren ≥ dte takvim günü sonraki ilk iş günü */
export function syntheticExpiry(todayYmd: string, dte: number): string {
  const d = new Date(`${todayYmd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dte);
  while (!isTradingDay(d.toISOString().slice(0, 10))) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function pickContract(inp: PickInput, todayYmd: string): PickResult {
  const { side, spot, entry, stop, target, nowSec, rv } = inp;
  const sgn = side === "CALL" ? 1 : -1;
  const expiry = inp.expiry?.expiry ?? syntheticExpiry(todayYmd, inp.dte);
  const T = yearsToExpiry(expiry, nowSec);
  const hold = inp.holdSec ?? 30 * 60;
  const T2 = Math.max(60 / (365 * 86400), T - hold / (365 * 86400));
  const quotes = inp.expiry ? (side === "CALL" ? inp.expiry.calls : inp.expiry.puts) : [];
  const byK = new Map(quotes.map((q) => [q.strike, q]));
  // strike dizisi: zincir varsa zincirin strike'ları, yoksa adım
  let ks = [...new Set(quotes.map((q) => q.strike))].filter((k) => k > 0).sort((a, b) => a - b);
  if (ks.length < 8) {
    const a = Math.round(entry / inp.strikeStep) * inp.strikeStep;
    ks = Array.from({ length: 21 }, (_, j) => +(a + (j - 10) * inp.strikeStep).toFixed(2));
  }
  let atmI = 0;
  ks.forEach((k, j) => { if (Math.abs(k - entry) < Math.abs(ks[atmI] - entry)) atmI = j; });
  const atmQ = byK.get(ks[atmI]);
  const ivOf = (q: LadderQuote | undefined, K: number): number | null => {
    const v = validIv(q?.iv);
    if (v != null) return v;
    const m = midOf(q);
    return m != null ? impliedVol(side, m, spot, K, T) : null;
  };
  const atmIv = ivOf(atmQ, ks[atmI]);
  const fallbackIv = rv != null && rv > 0.03 ? rv * 1.1 : 0.2;
  const rows: StrikeRow[] = [];
  for (let off = -2; off <= 5; off++) {
    // CALL: ITM = düşük strike · PUT: ITM = yüksek strike
    const j = atmI + sgn * off;
    if (j < 0 || j >= ks.length) continue;
    const K = ks[j];
    const q = byK.get(K);
    const chainIv = ivOf(q, K);
    const iv = chainIv ?? atmIv ?? fallbackIv;
    const gNow = bs(side, spot, K, T, iv);
    const mid = midOf(q);
    // piyasa farkı (model ↔ zincir) korunarak fiyat taşınır
    const offset = mid != null ? mid - gNow.price : 0;
    const at = (S: number, t: number) => Math.max(0.01, bs(side, S, K, t, iv).price + offset);
    const gE = bs(side, entry, K, T, iv);
    const prem = Math.max(0.01, gE.price + offset);
    const premTarget = at(target, T2);
    const premStop = at(stop, T2);
    const gainPct = premTarget / prem - 1;
    const lossPct = 1 - premStop / prem;
    const spreadPct = q && q.bid != null && q.ask != null && q.bid > 0 && q.ask > 0 ? (q.ask - q.bid) / ((q.ask + q.bid) / 2) : null;
    const expensive: string[] = [];
    let tooExpensive = false;
    if (rv != null && rv > 0.03) {
      const ratio = iv / rv;
      if (ratio >= 1.5) { expensive.push(`çok pahalı: IV %${Math.round(iv * 100)} = gerçekleşen oynaklığın ${ratio.toFixed(1)} katı`); tooExpensive = true; }
      else if (ratio >= 1.25) expensive.push(`pahalı: IV %${Math.round(iv * 100)} = gerçekleşen oynaklığın ${ratio.toFixed(1)} katı`);
    }
    if (chainIv != null && atmIv != null && chainIv / atmIv >= 1.2) expensive.push(`skew: strike IV'si ATM'nin ${(chainIv / atmIv).toFixed(2)} katı`);
    if (spreadPct != null && spreadPct > 0.1) expensive.push(`geniş spread %${Math.round(spreadPct * 100)}`);
    if (inp.dte >= 1 && prem > 0 && -gE.thetaDay / prem > 0.12) expensive.push(`zaman kaybı günlük %${Math.round((-gE.thetaDay / prem) * 100)}`);
    rows.push({
      strike: K, label: off < 0 ? `ITM${-off}` : off === 0 ? "ATM" : `OTM${off}`,
      prem: +prem.toFixed(2), mid: mid != null ? +mid.toFixed(2) : null, bid: q?.bid ?? null, ask: q?.ask ?? null,
      spreadPct, iv, ivSrc: chainIv != null || atmIv != null ? "zincir" : "model",
      delta: gE.delta, gamma: gE.gamma, thetaDay: gE.thetaDay, vega: gE.vega,
      premTarget: +premTarget.toFixed(2), premStop: +premStop.toFixed(2), gainPct, lossPct,
      rr: lossPct > 0.001 ? gainPct / lossPct : gainPct > 0 ? 99 : 0, expensive, tooExpensive,
    });
  }
  const tD = targetDelta(inp.dte);
  const dist = (r: StrikeRow) => Math.abs(Math.abs(r.delta) - tD) - (r.rr > 0 ? Math.min(0.02, r.rr * 0.005) : 0);
  const okRows = rows.filter((r) => (r.spreadPct == null || r.spreadPct <= 0.12) && !r.tooExpensive);
  let best: StrikeRow | null = okRows.length ? okRows.reduce((a, r) => (dist(r) < dist(a) ? r : a)) : null;
  const tDt = tD.toFixed(2).replace(".", ",");
  let why: string;
  if (best) why = `Δ hedefi ${tDt}'e en yakın uygun kontrat (Δ ${Math.abs(best.delta).toFixed(2).replace(".", ",")})${best.expensive.length ? " — uyarıları oku" : ""}`;
  else {
    best = rows.length ? rows.reduce((a, r) => (dist(r) < dist(a) ? r : a)) : null;
    why = best ? `uygun kontrat yok (hepsi pahalı / geniş spread) — Δ ${tDt}'e en yakın gösterildi, DİKKAT` : "kontrat hesaplanamadı";
  }
  let limit: PickResult["limit"] = null;
  if (best) {
    const under = entry - sgn * 0.25 * Math.abs(entry - stop);
    const K = best.strike;
    const q = byK.get(K);
    const iv = best.iv;
    const mid = midOf(q);
    const offset = mid != null ? mid - bs(side, spot, K, T, iv).price : 0;
    const lp = Math.max(0.01, bs(side, under, K, T, iv).price + offset);
    limit = { under: +under.toFixed(2), prem: +lp.toFixed(2), gainPct: best.premTarget / lp - 1, lossPct: 1 - best.premStop / lp };
  }
  return {
    dte: inp.dte, target: inp.expiry?.target ?? inp.dte, expiry, rows, best, why, limit,
    ivRv: rv != null && rv > 0.03 && (atmIv ?? null) != null ? (atmIv as number) / rv : null,
    live: !!inp.expiry && quotes.length > 0,
  };
}

/** Strike bazlı kontrat takibi: seçilen kontratın şimdiki primi (canlı zincir ortası; yoksa model) ve stop/hedef primleri */
export function contractNow(p: {
  side: OptSide; strike: number; expiry: string; entryPrem: number; iv: number; spot: number; nowSec: number;
  stop: number; target: number; quote?: LadderQuote | null;
}): { now: number; src: "zincir" | "model"; pnlPct: number; premStop: number; premTarget: number } {
  const T = yearsToExpiry(p.expiry, p.nowSec);
  const model = bs(p.side, p.spot, p.strike, T, p.iv).price;
  const mid = midOf(p.quote ?? null);
  const now = mid ?? model;
  const offset = mid != null ? mid - model : 0;
  const at = (S: number) => Math.max(0.01, bs(p.side, S, p.strike, T, p.iv).price + offset);
  return { now: +now.toFixed(2), src: mid != null ? "zincir" : "model", pnlPct: now / p.entryPrem - 1, premStop: +at(p.stop).toFixed(2), premTarget: +at(p.target).toFixed(2) };
}
