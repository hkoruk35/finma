/**
 * 2026-12-11 (kullanıcı kararı) — 3DTE ADAYLARI (saf, izomorfik). v3.27 "Gece Gözlemi"nin (her saatte hem CALL hem PUT) yerine.
 * Kullanıcı: "benim tek istediğim öğle saat 2'den sonra saat 4'e kadar 3DTE adaylarını tespit edip takip ve arşive alacak."
 *
 *  · ADAY = Takip Sisteminin KENDİ TETİĞİ (tracker.ts · trackerRead, sembolün motor kuralları), giriş kapanışı 14:00–15:55 ET.
 *    Motorun "son giriş 15:00" kuralı YALNIZ bu kayıt için 15:55'e uzatılır (motorun kendi işlemleri değişmez).
 *  · KONTRAT: tetik yönünde TEK kontrat (CALL ya da PUT) · zincirdeki ilk ≥ 3 takvim günü vadesi · Yahoo IV'sinden hesaplanan delta
 *    hedefe (optionPick.targetDelta, ≤10 gün 0,55) en yakın, alış/satışı olan strike. Fiyat yalnız GERÇEK ZİNCİR: giriş = ask, çıkış = bid.
 *  · TAKİP: seans içi 5 dk bid/ask yolu · SL YOK (motorun opsiyon takip kuralı) · bid ≥ giriş ask × 1,2 → TP ALINDI ·
 *    değmezse vade günü 15:55'teki bid → VADE SONU. Biten kayıt arşive yazılır ve donar.
 */

import { closeShiftOf, nyDateTimeToEpoch, nyParts, rthCloseMinOf } from "./core";

export const ON_SYMS = ["SPY", "QQQ", "IWM"] as const;
export type OnSym = (typeof ON_SYMS)[number];
export const isOnSym = (s: string): s is OnSym => (ON_SYMS as readonly string[]).includes(s);
/** aday penceresi: tetik (giriş kapanışı) 14:00 ≤ saat ≤ 15:55 ET */
export const ON_FROM = 14 * 60;
export const ON_TO = 15 * 60 + 55;
/** v3.51: erken kapanış günü (13:00) pencere ve vade sonu kapanışla birlikte 3 saat öne alınır (11:00–12:55) */
export const onFromOf = (ymd: string) => ON_FROM - closeShiftOf(ymd);
export const onToOf = (ymd: string) => ON_TO - closeShiftOf(ymd);
export const ON_TP = 0.2;
/** seçim kuralı: zincirdeki ilk ≥ ON_DTE takvim günü vadesi */
export const ON_DTE = 3;
/** tetik ile kayıt arasında en fazla (sn) — daha geç fark edilen tetiğin fiyatı giriş anına ait olmaz → kontrat yazılmaz */
export const ON_MAX_LAG = 15 * 60;

export type OnSide = "CALL" | "PUT";
export const hmOf = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export interface OnContract {
  strike: number; expiry: string; dte: number;
  bid: number; ask: number;
  /** Yahoo impliedVolatility (ondalık) */
  iv: number | null;
  /** Yahoo IV'sinden hesaplanan delta (Black-Scholes) — bilgi */
  delta: number | null;
  volume: number | null; oi: number | null;
}
export interface OnCand {
  /** `${tarih}|${sembol}|${motor işlem id}` */
  id: string;
  sym: OnSym; date: string;
  tradeId: string; tag: string; side: OnSide;
  /** tetik mumunun kapanışı (sn) ve saati */
  sigT: number; sigClock: string;
  /** tetikteki dayanak fiyatı */
  under: number;
  /** girişteki gerekçe (motor) */
  why: string | null;
  /** kaydın alındığı an (zincir zamanı) ve dayanak */
  t: number; spot: number | null;
  contract: OnContract | null;
  /** kontrat yazılamadıysa neden ("veri yok" vb.) */
  err?: string;
}
/** yol noktası: [zaman, bid, ask] */
export type PathPt = [number, number | null, number | null];

export type OnStatus = "TAKİPTE" | "TP ALINDI" | "VADE SONU" | "ÖLÇÜLMEZ";
export interface OnEval {
  status: OnStatus;
  /** +%20'ye ilk değdiği nokta */
  tp: { t: number; pct: number } | null;
  /** sonuç: TP ise +%20 noktası, vade sonu ise son bid getirisi */
  result: number | null;
  /** son yol noktası (bid getirisi) */
  now: { t: number; pct: number | null } | null;
  max: number | null; min: number | null;
  done: boolean;
}

const pctOf = (c: OnContract, bid: number | null) => (bid != null && bid > 0 ? bid / c.ask - 1 : null);

export function evalCand(c: OnCand, path: PathPt[], nowSec: number, tp = ON_TP): OnEval {
  const k = c.contract;
  if (!k) return { status: "ÖLÇÜLMEZ", tp: null, result: null, now: null, max: null, min: null, done: true };
  const expEnd = nyDateTimeToEpoch(k.expiry, onToOf(k.expiry));
  const pts = path.filter((p) => p[0] > c.t && p[0] <= expEnd + 300);
  const xs = pts.map((p) => pctOf(k, p[1])).filter((v): v is number => v != null);
  const last = pts[pts.length - 1];
  const out: OnEval = {
    status: "TAKİPTE", tp: null, result: null, now: last ? { t: last[0], pct: pctOf(k, last[1]) } : null,
    max: xs.length ? Math.max(...xs) : null, min: xs.length ? Math.min(...xs) : null, done: false,
  };
  for (const p of pts) {
    const v = pctOf(k, p[1]);
    if (v != null && v >= tp) { out.tp = { t: p[0], pct: v }; break; }
  }
  if (out.tp) return { ...out, status: "TP ALINDI", result: out.tp.pct, done: true };
  const expired = nowSec > nyDateTimeToEpoch(k.expiry, rthCloseMinOf(k.expiry)) + 600
    || pts.some((p) => nyParts(p[0]).ymd === k.expiry && nyParts(p[0]).minutes >= onToOf(k.expiry));
  if (expired) {
    const fin = [...pts].reverse().find((p) => p[1] != null && p[1] > 0);
    return { ...out, status: "VADE SONU", result: fin ? pctOf(k, fin[1]) : null, done: true };
  }
  return out;
}

export interface OnSummary {
  /** biten (ölçülebilen) kayıt */
  n: number;
  tp: number;
  /** TP oranı */
  tpRate: number | null;
  /** ortalama sonuç (TP = +%20 noktası, vade sonu = son bid) */
  avg: number | null;
  /** CALL / PUT kırılımı */
  call: { n: number; tp: number }; put: { n: number; tp: number };
}

export function summarize(rows: { cand: OnCand; ev: OnEval }[]): OnSummary {
  const ok = rows.filter((r) => r.ev.done && r.ev.status !== "ÖLÇÜLMEZ");
  const res = ok.map((r) => r.ev.result).filter((v): v is number => v != null);
  const side = (s: OnSide) => {
    const xs = ok.filter((r) => r.cand.side === s);
    return { n: xs.length, tp: xs.filter((r) => r.ev.status === "TP ALINDI").length };
  };
  const tp = ok.filter((r) => r.ev.status === "TP ALINDI").length;
  return {
    n: ok.length, tp, tpRate: ok.length ? tp / ok.length : null,
    avg: res.length ? res.reduce((a, x) => a + x, 0) / res.length : null,
    call: side("CALL"), put: side("PUT"),
  };
}
