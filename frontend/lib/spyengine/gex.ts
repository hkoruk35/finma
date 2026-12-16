/**
 * SPY gamma kaydı: canlı opsiyon zincirinden (Tradier; 2026-12-16 öncesi kayıtlar Cboe) model tabanlı GEX özeti (saf, DOM/ağ yok).
 *
 * YALNIZ GÖZLEM: tracker.ts kararlarına girmez. Sayılar dealer'ların call'da uzun, put'ta kısa olduğu varsayımına
 * dayanır; zincir gerçek işlem tarafını vermez. Açık pozisyon önceki güne aittir, gün içi 0DTE akışını göstermez.
 * Aynı veride vade kapsamı net GEX işaretini değiştirebildiği için her kapsam ayrı saklanır.
 *   ownM = IV ile Black-Scholes gamma'sı · cboeM = yalnız eski Cboe kayıtlarında (Cboe'nin kendi gamma alanı).
 * KAYNAK DEĞİŞİMİ: Cboe döneminde IV Cboe'nindi ve ATM IV 45 günden uzun vadeleri de içeriyordu; iki dönem karşılaştırılırken dikkat.
 * Birim: fiyatta %1 hareket başına milyon dolar gamma; call +, put −.
 */

import { nyDateTimeToEpoch, r2 } from "./core";
import type { LadderQuote } from "./optionFetch";
import { impliedVol, midOf, yearsToExpiry } from "./optionPick";

export interface GexScope {
  /** hesaba giren kontrat */
  n: number;
  /** yalnız 2026-12-16 öncesi Cboe kayıtlarında */
  cboeM?: number;
  ownM: number;
  /** kendi gamma'mızla spot ±%5 içinde net GEX'in işaret değiştirdiği, spota en yakın fiyat */
  flip: number | null;
  /** spot üstünde en büyük call gamma strike'ı / spot altında en büyük put gamma strike'ı */
  callWall: number | null;
  putWall: number | null;
  /** mutlak gamma'sı en büyük strike'lar: [strike, milyon $] */
  top: [number, number][];
}

export interface GexRead {
  /** okuma anı (unix sn) */
  at: number;
  /** kaynak ve veri zamanı ("Tradier canlı 13:05 ET"; eski kayıtlarda yalnız Cboe zaman damgası) */
  source: string;
  spot: number;
  atmIv: number | null;
  quality: { contracts: number; oiPos: number; ivOk: number };
  /** ilk vadenin açık pozisyonu ve kayıtlı hacmi */
  firstExpiry: string | null;
  firstOi: number;
  firstVolume: number;
  d0: GexScope | null;
  d7: GexScope | null;
  d45: GexScope | null;
}

interface Row { k: number; oi: number; vol: number; iv: number; cp: 1 | -1; t: number; exp: string }

const YEAR_SEC = 365 * 86400;
const RATE = 0.04;
const MIN_T = 900 / YEAR_SEC;
const IV_OK = (iv: number) => iv > 0.03 && iv < 3;
const pdf = (x: number) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);

function bsGamma(s: number, k: number, t: number, iv: number): number {
  const d1 = (Math.log(s / k) + (RATE + (iv * iv) / 2) * t) / (iv * Math.sqrt(t));
  return pdf(d1) / (s * iv * Math.sqrt(t));
}

/** %1 hareket başına dolar gamma (işaretli) */
const dollars = (r: Row, gamma: number, s: number) => r.cp * gamma * r.oi * 100 * s * s * 0.01;
const netAt = (rows: Row[], s: number) => rows.reduce((a, r) => a + dollars(r, bsGamma(s, r.k, r.t, r.iv), s), 0);
const millions = (v: number) => Math.round(v / 1e6);

function flipOf(rows: Row[], spot: number): number | null {
  const step = 0.25;
  let prevS = spot * 0.95;
  let prev = netAt(rows, prevS);
  const found: number[] = [];
  for (let s = prevS + step; s <= spot * 1.05; s += step) {
    const v = netAt(rows, s);
    if (prev !== 0 && Math.sign(v) !== Math.sign(prev)) found.push(r2((prevS + s) / 2));
    prev = v;
    prevS = s;
  }
  return found.sort((a, b) => Math.abs(a - spot) - Math.abs(b - spot))[0] ?? null;
}

function scopeOf(rows: Row[], spot: number): GexScope | null {
  if (!rows.length) return null;
  const byStrike = new Map<number, number>();
  const callBy = new Map<number, number>();
  const putBy = new Map<number, number>();
  let own = 0;
  for (const r of rows) {
    const v = dollars(r, bsGamma(spot, r.k, r.t, r.iv), spot);
    own += v;
    byStrike.set(r.k, (byStrike.get(r.k) ?? 0) + v);
    const side = r.cp > 0 ? callBy : putBy;
    side.set(r.k, (side.get(r.k) ?? 0) + Math.abs(v));
  }
  const best = (m: Map<number, number>, ok: (k: number) => boolean) =>
    [...m.entries()].filter(([k]) => ok(k)).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    n: rows.length,
    ownM: millions(own),
    flip: flipOf(rows, spot),
    callWall: best(callBy, (k) => k >= spot),
    putWall: best(putBy, (k) => k <= spot),
    top: [...byStrike.entries()].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 5).map(([k, v]) => [k, millions(v)]),
  };
}

export interface GexExpiry { expiry: string; /** zincirdeki en yeni kotasyonun anı */ quotedSec: number; calls: LadderQuote[]; puts: LadderQuote[] }
export interface GexChain { spot: number; source: string; expiries: GexExpiry[] }

/**
 * Vadenin strike → IV eşlemesi, canlı alış/satış ortasından.
 * Dayanak fiyatı spot yerine call−put paritesinden alınır (ATM'ye en yakın 5 strike'ın medyanı): kotasyonlarla aynı ana
 * aittir ve temettüyü içerir. Her strike'ta para dışı tarafın IV'si kullanılır (para içi primde IV gürültülüdür).
 */
function ivByStrike(e: GexExpiry, spot: number): Map<number, number> {
  const t = yearsToExpiry(e.expiry, e.quotedSec);
  const calls = new Map(e.calls.map((q) => [q.strike, midOf(q)]));
  const puts = new Map(e.puts.map((q) => [q.strike, midOf(q)]));
  const parity = [...calls.entries()]
    .flatMap(([k, c]) => { const p = puts.get(k); return c != null && p != null ? [{ k, s: k + c - p }] : []; })
    .sort((a, b) => Math.abs(a.k - spot) - Math.abs(b.k - spot)).slice(0, 5).map((x) => x.s).sort((a, b) => a - b);
  const out = new Map<number, number>();
  if (!parity.length) return out;
  const s = parity[Math.floor(parity.length / 2)];
  for (const k of new Set([...calls.keys(), ...puts.keys()])) {
    const side = k >= s ? "CALL" : "PUT";
    const mid = (side === "CALL" ? calls : puts).get(k);
    const iv = mid != null ? impliedVol(side, mid, s, k, t) : null;
    if (iv != null) out.set(k, iv);
  }
  return out;
}

/** Zincir → özet. Zincir geçersizse ya da ilk vadede/genelde yeterli canlı kotasyon yoksa null (kayıt yazılmaz, yeniden denenir). */
export function computeGex(chain: GexChain, nowSec: number): GexRead | null {
  const { spot } = chain;
  if (!Number.isFinite(spot) || spot <= 0) return null;

  const rows: Row[] = [];
  for (const e of chain.expiries) {
    const expiry = nyDateTimeToEpoch(e.expiry, 16 * 60);
    if (expiry <= nowSec) continue;
    const ivs = ivByStrike(e, spot);
    const t = Math.max((expiry - nowSec) / YEAR_SEC, MIN_T);
    for (const [quotes, cp] of [[e.calls, 1], [e.puts, -1]] as const) {
      for (const q of quotes) rows.push({ k: q.strike, oi: q.openInterest, vol: q.volume, iv: ivs.get(q.strike) ?? 0, cp, t, exp: e.expiry });
    }
  }
  const near = rows.filter((r) => Math.abs(r.k / spot - 1) < 0.1);
  if (!near.length) return null;

  const firstExpiry = near.map((r) => r.exp).sort()[0] ?? null;
  const first = near.filter((r) => r.exp === firstExpiry);
  const atm = near.filter((r) => Math.abs(r.k - spot) < 3 && IV_OK(r.iv) && r.t * 365 > 5);
  const valid = near.filter((r) => r.oi > 0 && IV_OK(r.iv));
  // açılış öncesi/sonrası kotasyon boşsa eksik zincirle kayıt yazma
  if (valid.length < near.filter((r) => r.oi > 0).length * 0.4 || !valid.some((r) => r.exp === firstExpiry)) return null;
  const within = (days: number) => valid.filter((r) => r.t * 365 <= days);

  return {
    at: nowSec,
    source: chain.source,
    spot: r2(spot),
    atmIv: atm.length ? Math.round((atm.reduce((a, r) => a + r.iv, 0) / atm.length) * 1000) / 1000 : null,
    quality: { contracts: near.length, oiPos: near.filter((r) => r.oi > 0).length, ivOk: near.filter((r) => IV_OK(r.iv)).length },
    firstExpiry,
    firstOi: first.reduce((a, r) => a + r.oi, 0),
    firstVolume: first.reduce((a, r) => a + r.vol, 0),
    d0: scopeOf(valid.filter((r) => r.exp === firstExpiry), spot),
    d7: scopeOf(within(7), spot),
    d45: scopeOf(within(45), spot),
  };
}
