/**
 * SPY OPSİYON — LİMİT ALIŞ FİYATI (saf; 2026-12-30, kullanıcı talebi: "opsiyon ve SPY hareketlerinden en uygun limit alım fiyatlarını 1m ve 5m mum takibine göre
 * erken uyarıda hesapla"). Yalnız gösterim: emir göndermez, SPY Engine'i ve Şef'i etkilemez.
 *
 * Fikir: fiyat yönünde giderken arada 1m EMA8'e (kısa nefes) ya da 5m EMA8'e (derin nefes) geri çekilir. SPY o seviyeye gelince kontratın
 * SATIŞ fiyatının ne olacağı, şu anki satış fiyatından okunan oynaklıkla (IV) hesaplanır → limit fiyatı budur.
 * Ölçüm (28–30 Ara, gerçek OTM2 primi, trend yönünde 62 an, sonra 20 dk'da önce +%20 mi −%20 mi): tetikte piyasa 62 alış 11/50 · 1m limit 42 alış 13/29 ·
 *  5m limit 34 alış 6/27. 1m limit daha iyi ama güçlü harekette fiyat gelmez (kaçan 20'nin 9'u +%20 yaptı). Üç günlük örnek.
 * Seviyeler yalnız KAPANMIŞ mumlardan gelir: limit dakika içinde oynamaz.
 */
import { atr, bucketAggregate, ema, isRthBar, lastNum, sessionVwap, nyParts, type Bar } from "../spyengine/core";
import { bs, impliedVol, yearsToExpiry, type OptSide } from "../spyengine/optionPick";

export const LIMIT = {
  /** çekilme en az bu kadar ATR olmalı; EMA8 daha yakınsa ya da fiyat zaten geçtiyse bu kadar geri çekilme beklenir */
  min1: 0.5, min5: 0.4,
  /** çekilme en çok bu kadar 5m ATR: daha uzağı beklenmez */
  max5: 0.8,
};

export interface LimitRung { tf: "1m" | "5m"; /** SPY'ın gelmesi beklenen yer */ spy: number; /** o an kontratın satış fiyatı */ px: number; /** şimdiki satıştan ne kadar ucuz (oran) */ off: number }
export interface LimitRead {
  /** 5m ve 1m yön: +1 bu kontratın lehine, −1 aleyhine, 0 karışık */
  d5: number; d1: number; ask: number; rungs: LimitRung[];
}

const dirOf = (b: Bar[]) => { const c = b.map((x) => x.close), e8 = lastNum(ema(c, 8)), e20 = lastNum(ema(c, 20)), p = c.at(-1); return p == null || e8 == null || e20 == null ? 0 : p > e8 && e8 > e20 ? 1 : p < e8 && e8 < e20 ? -1 : 0; };

/** SPY tarafı: yön ve beklenen çekilme yerleri (dakikada bir değişir). m1: birkaç günün 1m mumları · now: şu an (sn) */
export interface PullRead { d5: number; d1: number; /** VWAP'ın üstünde +1, altında −1 */ vw: number; up: [number, number]; dn: [number, number] }
export function readPull(m1: Bar[], now: number): PullRead | null {
  const rth = m1.filter((b) => isRthBar(b) && b.time + 60 <= now).slice(-1200), l = rth.at(-1);
  if (!l || rth.length < 120) return null;
  const m5 = bucketAggregate(rth, 5).filter((b) => b.time + 300 <= l.time + 60), a1 = lastNum(atr(rth.slice(-120), 14)), a5 = lastNum(atr(m5, 14));
  const e1 = lastNum(ema(rth.map((b) => b.close), 8)), e5 = lastNum(ema(m5.map((b) => b.close), 8));
  if (!a1 || !a5 || e1 == null || e5 == null) return null;
  const day = nyParts(l.time).ymd, vw = lastNum(sessionVwap(rth.filter((b) => nyParts(b.time).ymd === day))), px = l.close;
  // yöne göre çekilme (puan): EMA8'e uzaklık, alt ve üst sınırla; 5m olanı 1m olandan en az 0,2 ATR5 derindir
  const pull = (d: number): [number, number] => {
    const p1 = Math.min(Math.max((px - e1) * d, LIMIT.min1 * a1), LIMIT.max5 * a5 * 0.6), p5 = Math.min(Math.max((px - e5) * d, LIMIT.min5 * a5, p1 + 0.2 * a5), LIMIT.max5 * a5);
    return [px - d * p1, px - d * Math.max(p5, p1)];
  };
  return { d5: dirOf(m5), d1: dirOf(rth), vw: vw == null ? 0 : px > vw ? 1 : px < vw ? -1 : 0, up: pull(1), dn: pull(-1) };
}

/** Kontratın limit fiyatları; satış fiyatı ya da oynaklık okunamıyorsa null */
export function readLimit(p: PullRead | null, side: OptSide, strike: number, expiry: string, spot: number | null, ask: number | null | undefined, now: number): LimitRead | null {
  if (!p || spot == null || !ask || ask < 0.03) return null;
  const T = yearsToExpiry(expiry, now), iv = impliedVol(side, ask, spot, strike, T), d = side === "CALL" ? 1 : -1;
  if (iv == null) return null;
  const rungs = (d > 0 ? p.up : p.dn).map((spy, i): LimitRung => {
    // fiyat beklenen yere geldiyse ya da geçtiyse limit şimdiki satış fiyatıdır
    const px = (spot - spy) * d <= 0 ? ask : Math.max(0.01, Math.min(ask, Math.round(bs(side, spy, strike, T, iv).price * 100) / 100));
    return { tf: i ? "5m" : "1m", spy, px, off: 1 - px / ask };
  });
  return { d5: p.d5 * d, d1: p.d1 * d, ask, rungs };
}
