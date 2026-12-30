/**
 * HUNTER (2026-12-24, kullanıcı talebi) — hızlı scalp avcısının SAF kuralları (SPY · QQQ · IWM). Veri çekmez, kayıt tutmaz, emir göndermez.
 * SPY Engine'den (tracker.ts) tamamen bağımsızdır; yalnız ortak gösterge fonksiyonlarını kullanır.
 *
 * v1.4 (kullanıcı tarifi, SPY + ATM): 5m grafik yönü ve günün tarzını, 1m grafik girişi, opsiyon primi çıkışı belirler.
 *  1. Rejim    : TREND (altı koşulun hepsi) hedef +%20 · NORMAL hedef +%10 · YATAY yalnız VWAP dönüşü (v2.6). Yalnız kapanmış 5m mumlar.
 *  2. Giriş    : kapanan 1m mum: EMA8/EMA20 ve VWAP yönünde, güçlü gövde, hacim, önceki mumun ucunu kapanışla kırma.
 *                12:00 sonrası hacim ≥ 1,5× ve son 5 dk momentumu (v2.5, pmPush).
 *  3. Kontrat  : ATM, prim ≥ $0,50. Bugünün vadesi ucuzsa bir sonraki vadenin ATM'si. Yalnız SPY.
 *  4. Çıkış    : hedef / −%20 / en çok 10 dk (v2.6); +%5 sonrası kâr koruma; 30 saniyede bir yanlış giriş ve momentum kontrolü.
 *  5. Fren     : kapanıştan sonra bir 1m mum kapanışı beklenir; art arda 2 zararda otomasyon durur (elle al/sat açık kalır).
 * Ölçüm 1–24 Ara (18 seans, SPY + ATM, model prim): 71 işlem, %62 kazanan, +$316; önceki kural −$515.
 *
 * v2.0 (2026-12-25, kullanıcı): yalnız SPY · işlem sayısı hedefi/sınırı yok · taşıma yok · art arda 2 zararda OTOMASYON durur
 *  (3 stopta gün bitirme kalktı) · çıkıştan sonra 5m yerine 1m kapanış beklenir · normal günde VWAP teması/seviye şartı kalktı.
 *  Ölçüm (18 seans, ATM, model prim, 2 zarar freniyle): v1.4 65 işlem $203 → 97 işlem $334 (%66); ilk 9 gün −$19, son 9 gün +$353.
 *  Reddedilen: +%10'da güçlüyse +%20'ye taşıma ($258 → $115), stop −%15/−%10, 15m+VIX kapısı. Kararları "Hızlı Şef" anlatır (chief.ts).
 *
 * v2.2 (2026-12-26, kullanıcı: "yön değişimini ve hızlanmayı mum ve hacimle yakala, fake yeme"): DÖNÜŞ girişi (readTurn). EMA/VWAP yönüne bakmaz:
 *  sert gidiş → uç → ilk tepki → ucu koruyan geri çekilme → tepkinin tepesini kıran güçlü ve hacimli 1m mum. Hedef +%20, en çok 10 dk.
 *  Ölçüm (18 seans, model prim, 2 zarar freniyle): 97 işlem $334 → 120 işlem $545 (dönüşler 22 işlem $218); ilk 9 gün −$19 → $74, son 9 gün $353 → $471.
 *  Dönüşler tek başına 26 seansta, temkinli mum yolu ve +%10 hedefle: 57 işlem, %70, +$223; 17 komşu ayarın hepsi artıda. Fren olmadan katkı küçük ($393 → $434).
 *  Reddedilen (tek başına zararda): uçtaki ilk ters mum, iğne, seviye süpürme, hacimli hızlanma mumu, EMA20/VWAP geri alma, sahte kırılım; 5m karşılıkları da
 *  207 seansta zararda. +%30/+%50 beklemek ve 15–20 dk taşımak da kazancı düşürdü.
 *
 * v2.5 (2026-12-28, kullanıcı: "12'den sonra momentum şartı olmalı, hacimsiz işlem açılmamalı, 0DTE hızla değer kaybeder"): 12:00 sonrası her otomatik girişte
 *  (dönüş dahil) son 5 dk toplam hacmi bu saatin normalinin ≥ 1,2 katı ve fiyat işlem yönünde ≥ 1 ATR (5 dk) gitmiş olmalı (pmPush). Tek mumluk hacim yetmez.
 *  Ölçüm (18 seans, model prim, 2 zarar freniyle): 12:00 sonrası 33 işlem $22 → 6 işlem $40; toplam 120 işlem $545 → 93 işlem $564. Kazanç farkı küçük, asıl etki
 *  işlem elemek; komşu ayarlar $484–546. 12:00 sonrası hiç işlem açmamak $523.
 *
 * v2.6 (2026-12-28, kullanıcı: "+%5 ve üzeri kâr momentum kaybında korunsun, en çok 10 dk, yatay sabahlarda VWAP etrafındaki hareketlerden de kâr alınsın"):
 *  KÂR KORUMA: +%5 gören işlemde kapanan 1m mum ters renkteyse kârdayken satılır. SÜRE 5 → 10 dk.
 *  VWAP DÖNÜŞÜ (readVwap): 09:40–12:00, son 30 dk'da VWAP en az 3 kez kesilmişse, güçlü ve hacimli 1m mum VWAP'ı geri alınca o yönde, hedef +%10.
 *  Ölçüm (18 seans, model prim, 2 zarar freniyle): 93 işlem %70 $564 → koruma + 10 dk 95 işlem %74 $495 → VWAP dönüşüyle 105 işlem %75 $576, artı gün 11 → 13/18. VWAP dönüşü 10 işlem
 *  (%90, $81): örnek küçük; komşu ayarlar toplamı $412–537. Reddedilen: VWAP'a geri çekilme, uçtan VWAP'a dönüş, 5 mum kırılımı (hepsi zararda), kârı tepenin
 *  %40–70'ine düşünce satmak ($55–296: 0DTE priminin sıradan oynaması satıyor).
 *
 * v2.9 (2026-12-29, kullanıcı: "geç aldı erken sattı; 5m mumun ilk 2-3 dakikası terse gider, orada stop patlattı"; 10:55 736P 0,61 → 0,51, bir dakika sonra 0,67):
 *  ÇIKIŞ: 5m mumun ilk 3 dakikasında "yanlış giriş" ve "momentum yok" satışı yapılmaz; hedef, −%20 stop, kâr koruma ve süre aynen çalışır.
 *  GİRİŞ: tetik 5m mumun başında gelir ve son 5 dk'da işlem yönünde ≥ 0,8 ATR gidilmişse (chased) hemen alınmaz: prim %8 ucuzlarsa alınır; 3. dakikaya kadar
 *  ucuzlamazsa fiyat hâlâ tetik yönündeyse o an alınır, değilse vazgeçilir.
 *  Ölçüm (20 seans, model prim, 28–29 Ara gerçek prim): $424 → çıkışla $482 → girişle birlikte $509. Her tetikte geri çekilme beklemek $152–291: reddedildi.
 *
 * v3.0 (2026-12-29, KULLANICI: "Hunter fırsat avcısı olmalı; 09:30–15:30 mum formasyonu ve kurulumlarla işlem açsın, 12 kuralı Hunter'da geçerli değil, gereksiz bariyer var"):
 *  KALKANLAR: 12:00'de günü kapatma (v2.8), 12:00 sonrası hacim + momentum şartı (v2.5), VWAP dönüşünün 12:00 sınırı. Art arda 2 zararda gün bitmez:
 *  simülasyonda 15 dk mola verilir, gerçek hesapta otomasyon eskisi gibi durur.
 *  EKLENEN: FORMASYON (readForm) — 5m mum kapanışında EMA8/EMA20 geri çekilme, VWAP geri alma/reddi, açılış aralığı kırılımı, başarısız kırılım, ikili dip/tepe,
 *  momentum patlaması; hacim aynı saatin normalinin ≥ 0,8 katı, 5m yön ters değil, hedef +%20. Bakış sırası: 1m trend/normal tetik → dönüş → VWAP dönüşü → formasyon.
 *  Ölçüm (20 seans, model prim, 28–29 Ara gerçek prim): v2.9 114 işlem $509 → engeller kalkınca 235 işlem $429 → 8 formasyonla 369 işlem $263 (kazanan %63). İşlem sayısı
 *  üçe katlanır, işlem başına kazanç düşer. 12 formasyonun hepsi −$409; trend devamı, retest, yutan mum ve süpürme zarar yazdığı için girişte kullanılmaz.
 *
 * v3.1 (2026-12-30, KULLANICI: "yanlış yerden teyitsiz işlem alıyor; doğru yerden giriş yapıp en az +%5 kâr almak"; 09:53 PUT günün dibine 13 sent kala, 09:56 CALL 70
 *  sentlik tepkinin tepesinde alınmıştı): TETİK ARTIK ALIŞ DEĞİL, KURULUM (Setup, stepSetup). Alış: 6 dk içinde İKİNCİ güçlü 1m mum aynı yönde önceki mumun ucunu
 *  kırınca (TEYİT) ve fiyat uzamamışsa (1m EMA20'ye ≤ 1,2 ATR, son 5 dk ≤ 1,1 ATR; 5 dk ATR). Tetik mumunun ters ucu kapanışla kırılırsa kurulum düşer.
 *  "Yanlış giriş" seviyesi: tetikten sonraki en ters uç. v2.9'daki prim %8 ucuzlasın beklemesi kalktı. Hedefler, stop, kâr koruma aynı.
 *  Ölçüm (21 seans, model prim, 28–30 Ara gerçek prim): v3.0 371 işlem %63 $230 → 117 işlem %70 $386; iki yarı ve bütün komşu ayarlar artıda.
 *  Reddedilen: +%5 görünce +%0–2 taban (primin sıradan oynaması satıyor), hepsini +%5'te satmak, tetikte yalnız uzama süzgeci (−$82), derin geri çekilme şartı
 *  (66 işlem $134: iyi işlemleri kaçırıyor).
 */

import { atr, bucketAggregate, ema, isRthBar, isTradingDay, nyClock, nyDateTimeToEpoch, nyParts, rthCloseMinOf, sessionVwap, type Bar } from "../spyengine/core";
import { FORMS, readSetups, type FormId } from "../spyengine/playbook";
import type { OptSide } from "../spyengine/optionPick";

export const HUNTER_VERSION = "3.1";
export const HUNTER_VERSION_DATE = "2026-12-30";
export const HSYMS = ["SPY"] as const;
export type HSym = (typeof HSYMS)[number];
export const isHSym = (s: string): s is HSym => (HSYMS as readonly string[]).includes(s);

export const RULES = {
  tpTrend: 0.2, tpNormal: 0.1, sl: 0.2, holdMin: 10, maxLosses: 2, minPrem: 0.5,
  /** 1m tetik: gövde/aralık, aralık (ATR katı), hacim (son 20 muma göre) */
  body: 0.5, rng: 0.8, volTrend: 1, volNormal: 1.2,
  /** DÖNÜŞ: hedef, süre, bayatlama · uç en çok `back` mum önce · gidiş ve tepki boyu (ATR katı) · geri çekilme tepkinin en az bu payını korur */
  turn: { tp: 0.2, holdMin: 10, staleSec: 180, back: 12, leg: 4, react: 1.2, keep: 0.15, body: 0.5, loc: 0.65, vol: 1.2 },
  /** v2.6 KÂR KORUMA: arm gören işlem, kapanan 1m mum ters renkteyse kâr ≥ keep iken satılır */
  protect: { arm: 0.05, keep: 0.01 },
  /** v2.6 VWAP DÖNÜŞÜ (yatay sabah): saat aralığı (ET dk), son `look` dk'da en az `cross` VWAP kesişimi, tetik mumunun gövdesi, kapanış yeri, hacmi (bu saatin normaline göre) */
  vwap: { tp: 0.1, from: 580, to: 930, look: 30, cross: 3, body: 0.5, loc: 0.6, vol: 1.2 },
  /** v3.0 FORMASYON (5m mum kapanışı): hedef ve en az hacim (aynı saatin önceki günlerine göre) */
  form: { tp: 0.2, vol: 0.8, set: ["PB8", "PB20", "RECLAIM", "REJECT", "ORB", "FAILED", "DOUBLE", "EXPAND"] as readonly FormId[] },
  /** v3.0: simülasyonda art arda maxLosses zarardan sonra mola (dk); gerçek hesapta otomasyon durur */
  restMin: 15,
  /** çıkış kontrolü: kaç sn'de bir; ekside iken kaç sn yeni uç yoksa momentum bitmiş sayılır */
  checkSec: 30, staleSec: 90,
  /** v2.9: 5m mumun ilk `calm` saniyesi ters tepkiye bırakılır */
  calm: 180,
  /** v3.1 TEYİT: kurulum ömrü (dk) · teyit mumunun gövdesi · 1m EMA20'ye en çok uzaklık ve son 5 dk'da en çok yol (5 dk ATR katı) */
  confirm: { min: 6, body: 0.5, ext: 1.2, run: 1.1 },
  /** ilk giriş 09:32; son giriş kapanıştan 30 dk, zorunlu çıkış 10 dk önce */
  openAfter: 2, lastEntry: 30, eod: 10,
} as const;

export type Dir = 1 | -1 | 0;
export const sideOf = (d: Dir): OptSide | null => (d === 1 ? "CALL" : d === -1 ? "PUT" : null);

/** DÖNÜŞ: 5m okumasından bağımsız, mum ve hacimle yön değişimi (readTurn) */
export type Regime = "TREND" | "NORMAL" | "YATAY" | "DÖNÜŞ" | "FORMASYON";
export interface DirRead {
  /** işlem aranan yön (yatayda ya da EMA ile VWAP çelişince 0) */
  d: Dir; regime: Regime; tp: number;
  vwap: number | null; px: number | null; atr1: number | null; atr5: number | null;
  /** son 5m EMA8×EMA20 kesişimi (mum kapanış anı): bilgi */
  cross: { t: number; d: 1 | -1; ago: number } | null;
  checks: { text: string; ok: boolean }[];
}

/** Kapanmış mumlar: 1m serisinden (uzatılmış seans dahil) `now` anına kadar */
export const closedOf = (b: Bar[], step: number, now: number) => { let n = b.length; while (n > 0 && b[n - 1].time + step > now) n--; return n === b.length ? b : b.slice(0, n); };
export const to5m = (m1: Bar[]) => bucketAggregate(m1, 5);

const f2 = (v: number | null) => (v == null ? "—" : v.toFixed(2).replace(".", ","));

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const sgn = (v: number): Dir => (v > 0 ? 1 : v < 0 ? -1 : 0);
const todayOf = (m1c: Bar[], now: number) => { const o = nyDateTimeToEpoch(nyParts(now).ymd, 570); return m1c.filter((b) => b.time >= o && isRthBar(b)); };

/** 5m okuması. m1c: önceki günler + bugün (kapanmış 1m). */
export function readDir(m1c: Bar[], now: number): DirRead {
  const w = m1c.slice(-900), day = todayOf(w, now), atr1 = atr(w.slice(-60), 14).at(-1) ?? null;
  const m5 = closedOf(to5m(w), 300, now), cl = m5.map((b) => b.close), E8 = ema(cl, 8), E20 = ema(cl, 20), n = m5.length - 1;
  const r5 = closedOf(to5m(m1c.filter(isRthBar).slice(-600)), 300, now), atr5 = atr(r5.slice(-40), 14).at(-1) ?? null;
  const vw = sessionVwap(day), vwap = vw.at(-1) ?? null, px = day.at(-1)?.close ?? null;
  const none = (text: string): DirRead => ({ d: 0, regime: "YATAY", tp: 0, vwap, px, atr1, atr5, cross: null, checks: [{ text, ok: false }] });
  if (n < 25 || day.length < RULES.openAfter || vwap == null || px == null || !atr5) return none("ilk 5m mum bekleniyor");
  const e8 = (i: number) => E8[i] as number, e20 = (i: number) => E20[i] as number, o = day[0].time;
  const t5 = r5.filter((b) => b.time >= o), off = m5.length - t5.length;
  let cross: DirRead["cross"] = null;
  for (let i = n; i > off; i--) if (e8(i) > e20(i) !== e8(i - 1) > e20(i - 1)) { cross = { t: m5[i].time + 300, d: e8(i) > e20(i) ? 1 : -1, ago: n - i }; break; }
  // son bir saatte VWAP ve EMA kesişim sayısı, iki ortalamanın arası
  const vAt = (b: Bar) => vw[Math.min(vw.length - 1, Math.round((b.time + 300 - o) / 60) - 1)] as number, from = Math.max(0, t5.length - 12);
  let xV = 0, xE = 0;
  for (let k = from; k < t5.length; k++) {
    const q = k + off;
    if (k > from && t5[k].close > vAt(t5[k]) !== t5[k - 1].close > vAt(t5[k - 1])) xV++;
    if (e8(q) > e20(q) !== e8(q - 1) > e20(q - 1)) xE++;
  }
  const gap = Math.abs(e8(n) - e20(n)) / atr5, V = sgn(px - vwap), E = sgn(e8(n) - e20(n)), s8 = sgn(e8(n) - e8(n - 1)), s20 = sgn(e20(n) - e20(n - 1));
  const dir: Dir = E === V ? E : 0, up = dir === 1, last6 = m5.slice(-6), last8 = r5.slice(-8);
  const vUp = mean(last8.filter((b) => b.close > b.open).map((b) => b.volume || 0)), vDn = mean(last8.filter((b) => b.close < b.open).map((b) => b.volume || 0));
  const two = dir !== 0 && t5.length >= 2 && [n, n - 1].every((q) => (m5[q].close - e8(q)) * dir > 0 && (m5[q].close - m5[q].open) * dir >= 0);
  const hold = dir !== 0 && last6.every((b, k) => (b.close - e20(n - last6.length + 1 + k)) * dir >= 0);
  const vol = dir !== 0 && (vUp && vDn ? sgn(vUp - vDn) : vUp ? 1 : vDn ? -1 : 0) === dir;
  const checks = [
    { text: `fiyat VWAP ${V >= 0 ? "üstünde" : "altında"} (${f2(vwap)})`, ok: dir !== 0 },
    { text: `5m EMA8, EMA20 ${E >= 0 ? "üstünde" : "altında"}`, ok: dir !== 0 },
    { text: "iki EMA da aynı yöne eğimli", ok: dir !== 0 && s8 === dir && s20 === dir },
    { text: "son iki 5m kapanış yönü destekliyor", ok: two },
    { text: "geri çekilmede EMA20 korundu", ok: hold },
    { text: `${up ? "yükseliş" : "düşüş"} mumlarında hacim daha yüksek`, ok: vol },
  ];
  const flat = xE >= 2 ? "EMA8 ile EMA20 dolanmış" : xV >= 4 ? "VWAP sürekli kesiliyor" : gap < 0.1 ? "EMA8 ile EMA20 iç içe" : null;
  const regime: Regime = checks.every((c) => c.ok) ? "TREND" : flat ? "YATAY" : "NORMAL";
  if (regime === "YATAY") checks.unshift({ text: `yatay: ${flat}`, ok: false });
  return { d: regime === "YATAY" ? 0 : dir, regime, tp: regime === "TREND" ? RULES.tpTrend : RULES.tpNormal, vwap, px, atr1, atr5, cross, checks };
}

export interface Trigger { ok: boolean; text: string; rvol: number | null; /** tetik mumunun ters ucu: burası aşılırsa giriş yanlıştı */ stopPx: number | null }
/** Son kapanan 1m mum tetik mi. Eksik olan ilk koşul yazıyla döner. */
export function readTrigger(m1c: Bar[], r: DirRead, now: number): Trigger {
  const d = r.d, rth = m1c.filter(isRthBar).slice(-600), day = todayOf(m1c.slice(-900), now), b = day.at(-1), p = rth.at(-2);
  const no = (text: string, rvol: number | null = null): Trigger => ({ ok: false, text, rvol, stopPx: null });
  if (!d) return no(r.regime === "YATAY" ? "yatay piyasa: işlem aranmıyor" : "EMA ve VWAP aynı yönü göstermiyor");
  if (!b || !p || day.length < 2 || r.vwap == null || !r.atr1 || !r.atr5) return no("1m mum bekleniyor");
  const c1 = m1c.slice(-150).map((x) => x.close), e8 = ema(c1, 8).at(-1) ?? null, e20 = ema(c1, 20).at(-1) ?? null, above = d === 1;
  const av = mean(rth.slice(-21, -1).map((x) => x.volume || 0)), rv = av > 0 ? (b.volume || 0) / av : 0, rvol = Math.round(rv * 10) / 10;
  if (e8 == null || e20 == null || sgn(e8 - e20) !== d) return no(`1m EMA8, EMA20'nin ${above ? "üstüne" : "altına"} geçmeli`, rvol);
  if (d === 1 ? b.close <= p.high : b.close >= p.low) return no(`${f2(d === 1 ? p.high : p.low)} ${above ? "üstünde" : "altında"} 1m kapanış bekleniyor`, rvol);
  const rng = b.high - b.low;
  if (!(rng > 0) || ((b.close - b.open) * d) / rng < RULES.body || rng / r.atr1 < RULES.rng) return no("güçlü gövdeli 1m mum bekleniyor", rvol);
  const need = r.regime === "TREND" ? RULES.volTrend : RULES.volNormal;
  if (rv < need) return no(`hacim ${f2(rv)}×, en az ${f2(need)}× gerekli`, rvol);
  const how = "önceki mum kırıldı";
  return { ok: true, rvol, stopPx: d === 1 ? b.low : b.high, text: `${r.regime === "TREND" ? "trend" : "normal gün"} · ${how} · hacim ${f2(rv)}×` };
}

/** bu dakikanın önceki 5 seanstaki ortalama hacmi (±2 dk) */
function volNorm(rth: Bar[], time: number): number {
  const w = rth.slice(-2800), ymd = nyParts(time).ymd, mins = nyParts(time).minutes, prev = [...new Set(w.map((b) => nyParts(b.time).ymd))].filter((x) => x < ymd).slice(-5);
  const at = new Map(w.map((b) => [b.time, b.volume || 0] as const));
  return mean(prev.map((y) => mean([-2, -1, 0, 1, 2].map((k) => at.get(nyDateTimeToEpoch(y, mins + k))).filter((v): v is number => v != null))).filter((v) => v > 0));
}

/** Yön değişimi: yalnız mum ve hacim. İlk ters muma atlamaz (sahte dönüşlerin çoğu orada), ikinci dip/tepe tutunca ve tepki ucu hacimle kırılınca girer. */
export function readTurn(m1c: Bar[], r: DirRead, now: number): { dir: DirRead; trig: Trigger } | null {
  const T = RULES.turn, day = todayOf(m1c.slice(-900), now), i = day.length - 1, z = day[i];
  if (i < 5) return null;
  const rth = m1c.filter(isRthBar), a = mean(rth.slice(-14).map((b) => b.high - b.low)), rng = z.high - z.low;
  if (!(a > 0) || !(rng > 0)) return null;
  for (const d of [1, -1] as const) {
    const lo = (b: Bar) => (d === 1 ? b.low : -b.high), hi = (b: Bar) => (d === 1 ? b.high : -b.low), cl = d * z.close;
    if (((z.close - z.open) * d) / rng < T.body || (cl - lo(z)) / rng < T.loc) continue;
    // uç: son 15 mumun en ucu, en az 3 en çok `back` mum önce
    let j = i;
    for (let k = i; k >= Math.max(0, i - 15); k--) if (lo(day[k]) < lo(day[j])) j = k;
    if (i - j < 3 || i - j > T.back) continue;
    const L = lo(day[j]), top = Math.max(...day.slice(Math.max(0, j - 25), j + 1).map(hi));
    if ((top - L) / a < T.leg) continue;
    // ilk tepkinin ucu, sonra geri çekilme
    let q = j + 1;
    for (let k = j + 1; k < i; k++) if (hi(day[k]) > hi(day[q])) q = k;
    if (q >= i - 1) continue;
    const pk = hi(day[q]), pull = Math.min(...day.slice(q + 1, i).map(lo));
    if (pk - L <= T.react * a || pull <= L + T.keep * (pk - L) || cl <= pk || d * day[i - 1].close > pk) continue;
    // hacim: önceki 5 seansın aynı saatine göre (±2 dk)
    const base = volNorm(rth, z.time), rv = base > 0 ? (z.volume || 0) / base : 0;
    if (rv < T.vol) continue;
    const ext = Math.abs(L);
    return {
      dir: { ...r, d, regime: "DÖNÜŞ", tp: T.tp },
      trig: { ok: true, rvol: Math.round(rv * 10) / 10, stopPx: d === 1 ? z.low : z.high, text: `dönüş · ${f2(ext)} ${d === 1 ? "dibi tuttu" : "tepesi tuttu"}, ${f2(Math.abs(pk))} hacimle kırıldı (${f2(rv)}×)` },
    };
  }
  return null;
}

/** VWAP DÖNÜŞÜ: VWAP'ın sürekli kesildiği sabahta, 1m mum VWAP'ı güçlü gövde ve hacimle geri alınca o yönde. Trend/normal tetik yoksa bakılır. */
export function readVwap(m1c: Bar[], r: DirRead, now: number): { dir: DirRead; trig: Trigger } | null {
  const W = RULES.vwap, day = todayOf(m1c.slice(-900), now), i = day.length - 1, z = day[i];
  if (i < 10) return null;
  const m = nyParts(z.time).minutes + 1, rng = z.high - z.low;
  if (m < W.from || m > W.to || !(rng > 0)) return null;
  const vw = sessionVwap(day) as number[], up = (k: number) => day[k].close > vw[k];
  let n = 0;
  for (let k = Math.max(1, i - W.look); k <= i; k++) if (up(k) !== up(k - 1)) n++;
  const d = sgn(z.close - vw[i]);
  if (!d || n < W.cross || (day[i - 1].close - vw[i - 1]) * d > 0) return null;
  if (((z.close - z.open) * d) / rng < W.body || (d === 1 ? z.close - z.low : z.high - z.close) / rng < W.loc) return null;
  const base = volNorm(m1c.filter(isRthBar), z.time), rv = base > 0 ? (z.volume || 0) / base : 0;
  if (rv < W.vol) return null;
  return {
    dir: { ...r, d, regime: "YATAY", tp: W.tp },
    trig: { ok: true, rvol: Math.round(rv * 10) / 10, stopPx: d === 1 ? z.low : z.high, text: `VWAP dönüşü · ${f2(vw[i])} ${d === 1 ? "üstüne" : "altına"} hacimle geçti (${f2(rv)}×)` },
  };
}

/** FORMASYON: kapanan 5m mumda RULES.form.set kurulumlarından biri (playbook.ts) oluştuysa o yönde. Ters yönde de kurulum varsa ya da 5m yön tersiyse alınmaz. */
export function readForm(m1c: Bar[], r: DirRead, now: number): { dir: DirRead; trig: Trigger } | null {
  const at = Math.floor(now / 60) * 60; // sunucu, mumun kapanışından birkaç saniye sonra bakar
  if (at % 300) return null;
  const F = RULES.form, rth = m1c.filter(isRthBar), s = readSetups(closedOf(to5m(rth), 300, now)), z = rth.slice(-5);
  if (!s || s.ctx.t !== at) return null;
  const hits = s.hits.filter((h) => F.set.includes(h.form)), d = hits[0]?.d, c = s.ctx;
  if (!d || r.d === -d || hits.some((h) => h.d !== d) || (c.rvol ?? 0) < F.vol) return null;
  return {
    dir: { ...r, d, regime: "FORMASYON", tp: F.tp },
    trig: { ok: true, rvol: c.rvol == null ? null : Math.round(c.rvol * 10) / 10, stopPx: d === 1 ? Math.min(...z.map((b) => b.low)) : Math.max(...z.map((b) => b.high)), text: `5m formasyon: ${hits.map((h) => FORMS[h.form]).join(" + ")} · hacim ${f2(c.rvol)}×` },
  };
}

/** v3.1 KURULUM: tetik geldi, teyit mumu bekleniyor. sig: tetik mumunun kapanış anı · inv: burası kapanışla geçilirse kurulum düşer */
export interface Setup { dir: DirRead; trig: Trigger; sig: number; atr5: number; inv: number; note: string }
const askFor = (d: Dir, z: Bar) => `${f2(d === 1 ? z.high : z.low)} ${d === 1 ? "üstünde" : "altında"} güçlü 1m kapanışla teyit bekleniyor`;
export function newSetup(dir: DirRead, trig: Trigger, z: Bar, sig: number): Setup | null {
  if (!dir.d || !dir.atr5) return null;
  return { dir, trig, sig, atr5: dir.atr5, inv: dir.d === 1 ? z.low : z.high, note: askFor(dir.d, z) };
}
/** Kurulumu tetikten sonraki kapanmış 1m mumlarla yürütür. buy: şu kapanışta alınır · drop: kurulum düştü · ikisi de yoksa beklenir */
export function stepSetup(s: Setup, m1c: Bar[], now: number): { buy?: { dir: DirRead; trig: Trigger }; drop?: string } {
  const C = RULES.confirm, d = s.dir.d, up = d === 1, w = m1c.slice(-300), n = w.length - 1, z = w[n], p = w[n - 1], after = w.filter((b) => b.time >= s.sig);
  if (after.some((b) => (b.close - s.inv) * d < 0)) return { drop: `fiyat ${f2(s.inv)} ${up ? "altında" : "üstünde"} kapandı, tetik bozuldu` };
  if (Math.floor(now / 60) * 60 - s.sig > C.min * 60) return { drop: `${C.min} dk içinde teyit gelmedi` };
  if (!after.length || !p) return {};
  const rng = z.high - z.low;
  if (!(rng > 0) || ((z.close - z.open) * d) / rng < C.body || (z.close - (up ? p.high : p.low)) * d <= 0) { s.note = askFor(d, z); return {}; }
  const e20 = ema(w.map((b) => b.close), 20).at(-1) ?? z.close, far = w.length > 5 ? w[n - 5].close : z.close;
  if (((z.close - e20) * d) / s.atr5 > C.ext || ((z.close - far) * d) / s.atr5 > C.run) return { drop: "teyit geldi ama hareket uzamış, geç giriş alınmaz" };
  const ends = after.map((b) => (up ? b.low : b.high)), stopPx = up ? Math.min(...ends) : Math.max(...ends);
  return { buy: { dir: s.dir, trig: { ...s.trig, stopPx, text: `${s.trig.text} · teyit ${f2(z.close)}` } } };
}

export type ExitWhy = "TP" | "STOP" | "SÜRE" | "MOMENTUM YOK" | "YANLIŞ GİRİŞ" | "KÂR KORUMA" | "GÜN SONU" | "ELLE";
export interface HTrade {
  id: string; sym: HSym; side: OptSide; strike: number; expiry: string; occ: string; qty: number;
  /** sim = canlı Tradier fiyatıyla sanal · live = gerçek hesap */
  mode: "sim" | "live";
  /** tetik mumunun kapanışı ve alış anı (sn) */
  sig: number; at: number; entry: number; under: number; atr1: number;
  /** tetik anındaki kotasyon */
  bid0: number; ask0: number;
  rvol: number | null; why: string;
  /** v1.4: günün tarzı, hedef oranı ve yanlış giriş seviyesi (önceki kurallarla açılan kayıtta yok) */
  regime?: Regime; tp?: number; stopPx?: number | null;
  /** lehte en iyi / en kötü satış fiyatı, dayanağın en iyi yolu ve anı */
  hi: number; lo: number; best: number; bestAt?: number;
  /** son 30 sn kontrolünün anı ve takip notu */
  seen: number; note: string; /** girişteki deneyim notu: yalnız bilgi */ exp?: { v: "İYİ" | "ZAYIF" | "NÖTR" | "YOK"; text: string } | null;
  /** alış anındaki piyasa nabzı (pulseStore.ts): yalnız bilgi */ pulse?: { v: "DESTEKLİYOR" | "KARIŞIK" | "TERS"; text: string } | null;
  out?: { at: number; px: number; why: ExitWhy; under: number; text: string } | null;
  /** v2.3: "yarısını kapat" ile ayrılan parça; asıl işlemin kimliği (art arda zarar ve test sayısında ayrı işlem sayılmaz) */ part?: string;
}

export const DIR = (s: OptSide) => (s === "CALL" ? 1 : -1);
export const pctOf = (t: Pick<HTrade, "entry">, px: number) => px / t.entry - 1;
export const tpOf = (t: Pick<HTrade, "tp">) => t.tp ?? RULES.tpTrend;
/** en çok taşıma (dk) */
export const holdOf = (t: Pick<HTrade, "regime">) => (t.regime === "DÖNÜŞ" ? RULES.turn.holdMin : RULES.holdMin);
export const tpPx = (t: Pick<HTrade, "entry" | "tp">) => Math.ceil(t.entry * (1 + tpOf(t)) * 100 - 1e-6) / 100;
export const slPx = (entry: number) => Math.max(0.01, Math.floor(entry * (1 - RULES.sl) * 100 + 1e-6) / 100);
const pct = (v: number) => `${v < 0 ? "−" : "+"}%${Math.abs(v * 100).toFixed(0)}`;

/** m1c'nin son kapanan mumu alıştan sonra kapandı ve işlemin tersi renkte mi (v2.6 kâr koruma) */
export const turnedBar = (t: Pick<HTrade, "side" | "at">, b: Bar | undefined) => !!b && b.time + 60 > t.at && (b.close - b.open) * DIR(t.side) < 0;

/** Her fiyat okumasında: hedef, stop, kâr koruma, gün sonu, süre; 30 saniyede bir yanlış giriş ve momentum kontrolü */
export function tickExit(t: HTrade, bid: number, under: number | null, now: number, turned = false): { why: ExitWhy; text: string; px: number } | null {
  t.hi = Math.max(t.hi, bid); t.lo = Math.min(t.lo, bid);
  const d = DIR(t.side), way = under == null ? null : (under - t.under) * d, gain = pctOf(t, bid);
  if (way != null && way > t.best + 1e-6) { t.best = way; t.bestAt = now; }
  // hedef limit satıştır: hedef fiyattan dolar · stop piyasadan: o anki alıcı fiyatı
  if (bid >= tpPx(t)) return { why: "TP", px: tpPx(t), text: `hedef ${pct(tpOf(t))}` };
  if (bid <= slPx(t.entry)) return { why: "STOP", px: bid, text: "stop −%20" };
  if (turned && pctOf(t, t.hi) >= RULES.protect.arm - 1e-9 && gain >= RULES.protect.keep) return { why: "KÂR KORUMA", px: bid, text: `en iyi ${pct(pctOf(t, t.hi))}, 1m mum ters kapandı, ${pct(gain)} ile satıldı` };
  const ymd = nyParts(now).ymd;
  if (now >= nyDateTimeToEpoch(ymd, rthCloseMinOf(ymd) - RULES.eod)) return { why: "GÜN SONU", px: bid, text: "gün sonu kapanışı" };
  if (now - t.at >= holdOf(t) * 60) return { why: "SÜRE", px: bid, text: `${holdOf(t)} dk doldu` };
  if (now - Math.max(t.at, t.seen) < RULES.checkSec) return null;
  t.seen = now;
  if (now % 300 < RULES.calm) { t.note = `5m mumun ilk ${RULES.calm / 60} dakikası, ters tepkide satılmaz (${pct(gain)}, tepe ${pct(pctOf(t, t.hi))})`; return null; }
  if (under != null && t.stopPx != null && (under - t.stopPx) * d < 0) return { why: "YANLIŞ GİRİŞ", px: bid, text: `fiyat tetik mumunun ${d === 1 ? "dibinin altına indi" : "tepesinin üstüne çıktı"} (${f2(t.stopPx)})` };
  const stale = now - (t.bestAt ?? t.at);
  if (gain <= 0 && stale >= (t.regime === "DÖNÜŞ" ? RULES.turn.staleSec : RULES.staleSec)) return { why: "MOMENTUM YOK", px: bid, text: `${Math.round(stale)} sn'dir yeni uç yok, işlem ekside` };
  t.note = stale >= RULES.checkSec ? `yavaşladı: ${Math.round(stale)} sn'dir yeni uç yok (${pct(gain)})` : `momentum sürüyor (${pct(gain)}, tepe ${pct(pctOf(t, t.hi))})`;
  return null;
}

/** ── Kayıt özeti ve rapor ── */
export interface Stat { n: number; win: number; tp: number; stop: number; net: number; gross: number; avgPct: number; pf: number | null; avgMin: number; maxDd: number; byWhy: Record<string, { n: number; net: number }> }
export const usdOf = (t: HTrade) => (t.out ? (t.out.px - t.entry) * 100 * t.qty : 0);
export function statOf(ts: HTrade[], fee: number): Stat {
  const c = ts.filter((t) => t.out).sort((a, b) => a.out!.at - b.out!.at);
  let net = 0, gross = 0, plus = 0, minus = 0, top = 0, dd = 0, win = 0;
  const byWhy: Stat["byWhy"] = {};
  for (const t of c) {
    const g = usdOf(t), v = g - fee * 2 * t.qty;
    gross += g; net += v; if (v > 0) { win++; plus += v; } else minus -= v;
    top = Math.max(top, net); dd = Math.max(dd, top - net);
    const w = (byWhy[t.out!.why] ??= { n: 0, net: 0 }); w.n++; w.net += v;
  }
  const avg = (f: (t: HTrade) => number) => (c.length ? c.reduce((a, t) => a + f(t), 0) / c.length : 0);
  return { n: c.length, win, tp: byWhy.TP?.n ?? 0, stop: byWhy.STOP?.n ?? 0, net, gross, avgPct: avg((t) => pctOf(t, t.out!.px)), pf: minus > 0 ? plus / minus : null, avgMin: avg((t) => (t.out!.at - t.at) / 60), maxDd: dd, byWhy };
}

/** art arda zarar (masraf dahil): kârlı kapanış sayacı sıfırlar */
export function lossStreak(ts: HTrade[], fee: number): number {
  let k = 0;
  for (const t of ts.filter((x) => x.out && !x.part).sort((a, b) => a.out!.at - b.out!.at)) k = usdOf(t) - fee * 2 * t.qty < 0 ? k + 1 : 0;
  return k;
}

/** v3.0 mola: art arda her maxLosses zarardan sonra bu ana kadar otomatik giriş yok (simülasyon); mola yoksa null */
export function restUntil(ts: HTrade[], fee: number, since: number, now: number): number | null {
  const own = ts.filter((t) => t.out && !t.part && t.out.at >= since), k = lossStreak(own, fee);
  if (!k || k % RULES.maxLosses) return null;
  const end = Math.max(...own.map((t) => t.out!.at)) + RULES.restMin * 60;
  return now < end ? end : null;
}

/** Şimdi otomatik giriş açık mı (yön/tetik dışındaki frenler) */
export function gateOf(day: HTrade[], now: number): string | null {
  const p = nyParts(now), close = rthCloseMinOf(p.ymd);
  if (!isTradingDay(p.ymd) || p.minutes < 570 || p.minutes >= close) return "seans kapalı";
  if (p.minutes < 570 + RULES.openAfter) return "ilk 1m mumlar bekleniyor";
  if (p.minutes >= close - RULES.lastEntry) return "son giriş saati geçti";
  if (day.some((t) => !t.out)) return "açık işlem var";
  const last = Math.max(0, ...day.filter((t) => t.out).map((t) => t.out!.at)), free = Math.ceil(last / 60) * 60;
  return now < free ? `${nyClock(free)} 1m kapanışı bekleniyor` : null;
}
