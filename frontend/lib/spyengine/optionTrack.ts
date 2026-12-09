/**
 * v3.20 (2026-12-03, kullanıcı talebi) — OPSİYON TAKİBİ: alım önerisi (prim kovalanmaz) · +%20 TP kapanış uyarısı · yön değişene
 * kadar takip · Greeks ile TP hedef tahmini · arşiv kaydı (saf, izomorfik — sunucu ve istemci aynı sonucu üretir).
 *
 * Kullanıcının örneği (2 Ara SPY 740C 0DTE): 09:40 kapanış 1,12 → 09:45 tetik mumu 2,02 → 09:55 tepe 2,46 → 10:35 dip 0,48.
 * "Prim en düşükken al" ÖLÇÜLDÜ (2026-12-03, 1m mumlarla 17–21 seans, ATM model primi, TP +%20 / motor stopu):
 *   tetik kapanışında al → SPY toplam +%582 · QQQ +%786 · IWM +%361 · NVDA +%189 (TP oranı SPY %80, QQQ %89)
 *   tetikten sonra 0,25R geri çekilmede limit (prim ~%26–36 ucuz) → SPY +%103 · QQQ +%538 · IWM +%61 · NVDA +%182:
 *   dolmayan işlemler (fiyat geri çekilmeden gidenler) neredeyse hep kazanan; geri çekilip dolanlar daha çok kaybeden.
 *   0,1R limit ve "tetik mumu primi ≥ +%30/50/80 sıçradıysa dip bekle" koşulu da tetikte alımın gerisinde kaldı.
 * → Alım TETİK mumunun kapanışında, o anki primle (limit = tetik primi). En düşük ulaşılabilir prim budur: erken uyarıda emir hazır
 *   tutulur, tetikte gönderilir. Prim limitin %10'undan fazla üstündeyse KOVALAMA uyarısı (OPT_CHASE_PCT).
 *
 * Prim modeli (v3.22, 2026-12-07 — "her baktığımda değişmesin"): Black-Scholes (optionPick.bs), offset yok, IV = GÜNÜN SABİT IV'Sİ
 * (dayIvOf: seans açılışından ÖNCEKİ son 390 RTH 5m mumunun gerçekleşen oynaklığı × 1,1 — sunucuda bir kez hesaplanıp arşivde
 * saklanır, sayfa sunucudan okur). Kontrat modelPick ile işlemden türetilir (zincir/yerel kayıt yok) → aynı işlem her yerde, her
 * zaman aynı strike/prim; aynı kontrat aynı anda her satırda aynı fiyat. Biten kayıt sunucuda dondurulur (optArchiveStore). Mum içi en
 * yüksek / en düşük prim dayanağın o mumdaki ucundan (delta tek yönlü). 1m mum varsa sıra 1m'den. Opsiyon mumu değil MODEL primidir.
 *
 * Takip (her mumda, yalnız kapanmış mumlar):
 *  · TP: alış primi × (1 + OPT_TP_PCT) — prim değerse "TP +%20 KAPAT"
 *  · STOP YOK (v3.22, kullanıcı kuralı 2026-12-07: "aktif bir SL sistemi yok"): opsiyon takibi motorun dayanak stopunda kapanmaz.
 *    stopPrem yalnız bilgi (motor stopunda primin değeri); `stop` olayı yazılmaz.
 *  · takip TP sonrası da sürer (tepe ve dip primi ölçülür): 15m yön ters dönünce (motor side15) ya da 15:55'te biter
 *  · sonuç: takip bitmeden prim +%20'ye değdiyse +%20 · değmediyse takip sonundaki prim
 */

import { isRthBar, nyClock, nyDateTimeToEpoch, nyParts, type Bar } from "./core";
import { bs, pickContract, realizedVol, yearsToExpiry, type OptSide } from "./optionPick";
import type { LadderExpiry } from "./optionFetch";
import type { TrackCfg, TrackStep, TrackTrade } from "./tracker";

/** +%20 TP (kullanıcı kuralı) */
export const OPT_TP_PCT = 0.2;
/** kovalama sınırı: canlı prim alış limitinin bu kadar üstündeyse alma, limite dönmesini bekle */
export const OPT_CHASE_PCT = 0.1;
/** takip sonu (dk, NY) */
const TRACK_END_MIN = 15 * 60 + 55;

export interface OptPick {
  strike: number;
  expiry: string;
  /** seçimdeki IV (yıllık ondalık) */
  iv: number;
  /** zincir ortası − model (seçim anında); prim taşımada sabit */
  offset: number;
  label: string;
  dte: number;
  src: "zincir" | "model";
}

export interface OptEvent { t: number; clock: string; prem: number; under: number }
export type OptStatus = "AÇIK" | "TP ALINDI" | "STOP" | "KAPANDI";

/** kayıt şeması/model sürümü — 1: zincir offset'li (hatalı, 3–7 Ara) · 2: günün sabit IV'si (motor stopunda STOP) · 3: STOP yok · 4: kaynak (by) — sayfa kaydı asıl */
export const OPT_REC_V = 4;

export interface OptRec {
  v: 4;
  /** `${tarih}|${işlem kimliği}` */
  id: string;
  date: string;
  sym: string;
  tradeId: string;
  tag: string;
  side: OptSide;
  dte: number;
  strike: number;
  expiry: string;
  label: string;
  iv: number;
  offset: number;
  src: "zincir" | "model";
  /** alım önerisi: TETİK mumunun kapanışı (limit = bu prim) */
  buy: OptEvent;
  /** kovalama sınırı (limit × 1,10) */
  chaseMax: number;
  tpPrem: number;
  tp: OptEvent | null;
  stopUnder: number;
  stopPrem: number;
  stop: OptEvent | null;
  /** alımdan sonra görülen en yüksek / en düşük prim */
  peak: (OptEvent & { pct: number }) | null;
  low: (OptEvent & { pct: number }) | null;
  /** takip sonu: yön değişti / seans sonu */
  end: (OptEvent & { reason: string; pct: number }) | null;
  status: OptStatus;
  /** kaynak: "page" = canlı sayfanın motor işlemi (asıl kayıt) · "server" = sunucuda Yahoo 5m ile yeniden oynatma (sayfa verisi olmayan gün) */
  by?: "page" | "server";
  /** sonuç (alış primine göre) — takip içinde TP: +0,20 · yoksa takip sonu primi; açıkken null */
  resultPct: number | null;
  updatedAt: number;
}

export const premAt = (side: OptSide, pick: Pick<OptPick, "strike" | "expiry" | "iv" | "offset">, S: number, t: number) =>
  Math.max(0.01, bs(side, S, pick.strike, yearsToExpiry(pick.expiry, t), pick.iv).price + pick.offset);

const r2 = (v: number) => Math.round(v * 100) / 100;
const ev = (t: number, prem: number, under: number): OptEvent => ({ t, clock: nyClock(t), prem: r2(prem), under: r2(under) });

/** seçim anındaki zincir/model priminden piyasa farkı (offset) */
export function offsetOf(side: OptSide, strike: number, expiry: string, iv: number, prem: number, S: number, t: number): number {
  return r2(prem - bs(side, S, strike, yearsToExpiry(expiry, t), iv).price);
}

/** günün sabit IV'si: seans açılışından (09:30 ET) önceki son 390 RTH 5m kapanışının gerçekleşen oynaklığı × 1,1 (yeterli veri yoksa null) */
export function dayIvOf(m5: Bar[], date: string): number | null {
  const open = nyDateTimeToEpoch(date, 9 * 60 + 30);
  const rv = realizedVol(m5.filter((b) => b.time < open && isRthBar(b)));
  return rv != null && rv > 0.03 ? Math.round(rv * 1.1 * 1000) / 1000 : null;
}

/** işlemin vadesi (gün): motorun verdiği dte · yoksa günlük vadeli motorda 0DTE · haftalıkta merdivenin ilk pozitif vadesi */
export const tradeDte = (t: TrackTrade, cfg: TrackCfg) => t.dte ?? (cfg.optLabel === "0DTE" ? 0 : cfg.dteLadder.find((d) => d > 0) ?? 7);

/** deterministik kontrat: tetik anında (giriş mumu kapanışı) Δ hedefine en yakın strike, günün sabit IV'siyle (zincirsiz) */
export function modelPick(t: TrackTrade, cfg: TrackCfg, date: string, iv: number): OptPick {
  const dte = tradeDte(t, cfg);
  // haftalık vadeli (hisse) motorlar: vade = tarih + dte'den sonraki ilk Cuma (hisse opsiyonları Cuma biter)
  let expiry: LadderExpiry | null = null;
  if (cfg.optLabel !== "0DTE" && dte > 0) {
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + dte);
    while (d.getUTCDay() !== 5) d.setUTCDate(d.getUTCDate() + 1);
    const ymd = d.toISOString().slice(0, 10);
    expiry = { target: dte, expiry: ymd, dte: Math.round((Date.parse(`${ymd}T12:00:00Z`) - Date.parse(`${date}T12:00:00Z`)) / 86400000), calls: [], puts: [] };
  }
  const p = pickContract({
    side: t.side as OptSide, spot: t.entry, entry: t.entry, stop: t.stop0, target: t.entry + (t.side === "CALL" ? 1 : -1) * t.rPts,
    nowSec: t.entryTime + 300, rv: iv / 1.1, strikeStep: cfg.strikeStep, dte: expiry?.dte ?? dte, expiry,
  }, date);
  const b = p.best;
  return {
    strike: b?.strike ?? Math.round(t.entry / cfg.strikeStep) * cfg.strikeStep, expiry: p.expiry ?? date, iv, offset: 0,
    label: b?.label ?? "ATM", dte, src: "model",
  };
}

export function trackOption(p: {
  date: string;
  sym: string;
  trade: TrackTrade;
  pick: OptPick;
  /** motorun bugünkü kapanmış 5m adımları (OHLC + 15m yönü) */
  steps: TrackStep[];
  /** 1m mumlar (varsa mum içi sıra bunlardan) */
  fine?: Bar[];
  nowSec: number;
  by?: "page" | "server";
}): OptRec {
  const { trade, pick } = p;
  const side = trade.side as OptSide;
  const d = side === "CALL" ? 1 : -1;
  const pr = (S: number, t: number) => premAt(side, pick, S, t);
  const buyT = trade.entryTime + 300;
  const buy = ev(buyT, pr(trade.entry, buyT), trade.entry);
  const stopUnder = trade.stop0;
  const tpPrem = r2(buy.prem * (1 + OPT_TP_PCT));
  const stopPrem = r2(pr(stopUnder, buyT));

  let tp: OptEvent | null = null;
  const stop: OptEvent | null = null;
  let peak: OptRec["peak"] = null, low: OptRec["low"] = null, end: OptRec["end"] = null;

  const fineBy = new Map<number, Bar[]>();
  for (const f of p.fine ?? []) {
    if (f.time < buyT || f.time + 60 > p.nowSec) continue;
    const k = f.time - (f.time % 300);
    (fineBy.get(k) ?? fineBy.set(k, []).get(k)!).push(f);
  }
  const pct = (v: number) => v / buy.prem - 1;
  const bars = p.steps.filter((s) => !s.pre && s.t >= buyT && s.t + 300 <= p.nowSec);
  for (const b of bars) {
    const tc = b.t + 300;
    const pClose = pr(b.price, tc);
    const fs = fineBy.get(b.t);
    const subs = fs && fs.length >= 3
      ? fs.sort((a, c) => a.time - c.time).map((f) => ({ t: f.time, len: 60, high: f.high, low: f.low }))
      : [{ t: b.t, len: 300, high: b.high, low: b.low }];
    for (const x of subs) {
      const tm = x.t + x.len / 2;
      const fav = d > 0 ? x.high : x.low, adv = d > 0 ? x.low : x.high;
      const pFav = pr(fav, tm), pAdv = pr(adv, tm);
      if (!tp && pFav >= tpPrem) tp = ev(tm, tpPrem, fav);
      if (!peak || pFav > peak.prem) peak = { ...ev(tm, pFav, fav), pct: pct(pFav) };
      if (!low || pAdv < low.prem) low = { ...ev(tm, pAdv, adv), pct: pct(pAdv) };
    }
    if (b.side15 === -d) { end = { ...ev(tc, pClose, b.price), reason: `15m yön ${d > 0 ? "aşağı" : "yukarı"} döndü`, pct: pct(pClose) }; break; }
    if (b.min + 5 >= TRACK_END_MIN || (pick.dte === 0 && nyParts(tc).minutes >= 16 * 60)) { end = { ...ev(tc, pClose, b.price), reason: "seans sonu", pct: pct(pClose) }; break; }
  }

  let status: OptStatus = "AÇIK";
  let resultPct: number | null = null;
  if (tp) { status = "TP ALINDI"; resultPct = OPT_TP_PCT; }
  else if (end) { status = "KAPANDI"; resultPct = end.pct; }
  const rp = (v: number) => Math.round(v * 1000) / 1000;

  return {
    v: 4, id: `${p.date}|${trade.id}`, date: p.date, sym: p.sym, tradeId: trade.id, tag: trade.tag, side, dte: pick.dte,
    strike: pick.strike, expiry: pick.expiry, label: pick.label, iv: Math.round(pick.iv * 1000) / 1000, offset: pick.offset, src: pick.src,
    buy, chaseMax: r2(buy.prem * (1 + OPT_CHASE_PCT)), tpPrem, tp, stopUnder: r2(stopUnder), stopPrem, stop,
    peak: peak ? { ...peak, pct: rp(peak.pct) } : null, low: low ? { ...low, pct: rp(low.pct) } : null,
    end: end ? { ...end, pct: rp(end.pct) } : null, status, resultPct: resultPct != null ? rp(resultPct) : null, by: p.by ?? "page", updatedAt: p.nowSec,
  };
}

export interface TpEstimate { key: string; label: string; under: number; prem: number; pct: number; note?: string }

/**
 * Greeks + dayanak fiyatıyla TP hedef tahmini: alış primine göre
 *  · +%20 TP için dayanağın gitmesi gereken fiyat (15 dk sonra, zaman kaybı dahil — BS'den ters çözüm)
 *  · motor hedefleri (+1R / H2) 30 dk sonra
 *  · seansın kalanında 1σ beklenen hareket (gerçekleşen oynaklık) — "olası tepe"
 *  · fiyat yerinde sayarsa 30 dk sonra (theta)
 */
export function tpEstimates(p: {
  side: OptSide; pick: Pick<OptPick, "strike" | "expiry" | "iv" | "offset">; buyPrem: number; spot: number; nowSec: number;
  h1: number; h2: number | null; rv: number | null;
}): TpEstimate[] {
  const d = p.side === "CALL" ? 1 : -1;
  const pr = (S: number, t: number) => premAt(p.side, p.pick, S, t);
  const out: TpEstimate[] = [];
  // v3.26: seans dışında (açılış öncesi) süreler 09:30'dan sayılır — önceden 1σ "seansın kalanı" gece saatlerini de katıp +%391 gibi
  // şişik tepe veriyordu (00:46 ET örneği)
  const nm0 = nyParts(p.nowSec).minutes;
  const t0 = nm0 < 570 ? p.nowSec + (570 - nm0) * 60 : p.nowSec;
  const mk = (key: string, label: string, S: number, t: number, note?: string) => {
    const v = pr(S, t);
    out.push({ key, label, under: r2(S), prem: r2(v), pct: v / p.buyPrem - 1, note });
  };
  // +%20 için gereken dayanak (ikiye bölme, 15 dk sonra)
  const goal = p.buyPrem * (1 + OPT_TP_PCT);
  const t15 = t0 + 900;
  let lo = p.spot, hi = p.spot * (1 + d * 0.1);
  if (pr(hi, t15) >= goal) {
    for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if (pr(m, t15) >= goal) hi = m; else lo = m; }
    out.push({ key: "tp20", label: `+%${Math.round(OPT_TP_PCT * 100)} TP`, under: r2(hi), prem: r2(goal), pct: OPT_TP_PCT, note: "15 dk içinde" });
  }
  mk("h1", "+1R hedefi", p.h1, t0 + 1800, "30 dk içinde");
  if (p.h2 != null) mk("h2", "H2 (+2R) hedefi", p.h2, t0 + 2700, "45 dk içinde");
  const remMin = Math.max(0, 16 * 60 - Math.max(nm0, 570));
  if (p.rv != null && p.rv > 0.03 && remMin >= 15) {
    const em = p.spot * p.rv * Math.sqrt(remMin / (252 * 390));
    mk("em", "Olağan en iyi (1σ)", p.spot + d * em, t0 + (remMin * 60) / 2, `seansın kalanında ±${em.toFixed(2)} (RV %${Math.round(p.rv * 100)}) — tavan değil, sık görülen hareket`);
  }
  mk("theta", "Yerinde sayarsa", p.spot, t0 + 1800, "30 dk sonra (zaman kaybı)");
  return out;
}

export interface OptArchiveSummary { n: number; done: number; tp: number; stop: number; avgPct: number | null; avgPeak: number | null; avgLow: number | null }

export function summarizeOpt(recs: OptRec[]): OptArchiveSummary {
  const done = recs.filter((r) => r.resultPct != null);
  const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, x) => a + x, 0) / xs.length) * 1000) / 1000 : null);
  return {
    n: recs.length, done: done.length, tp: recs.filter((r) => r.status === "TP ALINDI").length, stop: recs.filter((r) => r.status === "STOP").length,
    avgPct: avg(done.map((r) => r.resultPct as number)), avgPeak: avg(recs.filter((r) => r.peak).map((r) => r.peak!.pct)),
    avgLow: avg(recs.filter((r) => r.low).map((r) => r.low!.pct)),
  };
}
