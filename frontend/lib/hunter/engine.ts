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
 *
 * v3.2 (2026-12-30, KULLANICI: "Engine ile eş zamanlı düzenle, stop sistemini 15m yön yap, girişleri daha agresif yap"):
 *  GİRİŞ: tetik mumu kapanınca HEMEN alınır (v3.1'in ikinci mum teyidi ve "hareket uzamış" süzgeci kalktı); tek şart 15m yönün işleme ters olmaması.
 *  Engine/BOGA Şef alınca Hunter'da açık işlem yoksa aynı kontratı aynı anda alır (regime ENGINE, hedef +%20).
 *  STOP: yalnız 15m yön ters dönünce (kapanan 5m mumda bakılır; Engine'in tanımı: fiyat 15m EMA20 ve VWAP'ın öbür tarafında). −%20 stop, "yanlış giriş" ve
 *  "momentum yok" satışları kalktı. 10 dk dolunca yalnız kârdaysa satılır; ekside ise hedef, kâr koruma ya da 15m yön beklenir. Hedefler ve kâr koruma aynı.
 *  Ölçüm (21 seans, çoğu model prim, 1 kontrat): v3.1 117 işlem $386 → 294 işlem %91 kazanan $1780. Zarar eden azdır ama büyüktür: 15m dönüşünde kontrat
 *  başına en çok −$140, 21 günün 5'i ekside. 10 dk'da ekside de satmak $1152; yalnız 15m yön lehteyken girmek $1534.
 *
 * v3.3 (2026-12-31, KULLANICI: "+%10 aldıktan sonra aynı kontratı geri çekilmeden tekrar alıyor, 1 dolar kârla satıyor; scalp yapsın ama her gördüğüne
 *  atlamasın; EMA, VWAP ve mumla erken girsin, kâr odaklı olsun; hacim beklenirse işlem kaçıyor"): GİRİŞ PLANI (readPlan) eski tetiklerin hepsinin yerine geçti.
 *  İki giriş: DÜZELTME ve DÖNÜŞ; hacim şartı yok. Dönüşten sonra uç kırılmadıkça ters yöne alış yok (Engine ile eş zamanlı alış dahil).
 *  DÖNÜŞ işleminde 15m yön girişte terstir; stop, dönüşün ucu 5m kapanışla kırılınca çalışır (turnBroken).
 *  ÇIKIŞ: kâr koruma ve 10 dk satışı en az +%5'te (önce +%1). Hedef +%20, 15m yön stopu ve gün sonu aynı.
 *  Ölçüm (21 seans, model prim, Engine'siz, 1 kontrat): 138 işlem, 120 kazanan, +$969 (işlem başına $7,0); v3.2 273 işlem +$1924 (işlem başına $7,0).
 *
 * v3.4 (2026-12-31, KULLANICI KURALI: "Hunter scalp sayfası, pozisyon en çok 15 dk açık kalır; kâr hedefi +%10'dan başlar; kâr koruma +%5'te, iki ters 1m
 *  kapanış ya da uzun ve ters formasyonlu tek 1m mumla; trend gününde geç giriyor"; 12:45 PUT 719 iki saat açık kalıp −%77 olmuştu):
 *  ÇIKIŞ: 15 dk dolunca kâr/zarar bakmadan satılır (maxMin). Hedef her girişte +%10. Kâr koruma tek ters mumda değil, turnedBars teyidiyle satar.
 *  GİRİŞ: TREND DEVAMI eklendi (plan.go): trend gününde büyük düzeltme beklemez, 1m EMA20'ye değip dönen mum yeni dip/tepe yapınca alır.
 *  Ölçüm (22 seans, 31 Ara gerçek prim, diğerleri model, 1 kontrat, Engine'siz): v3.3 146 işlem +$1313 · yeni çıkışlar 160 işlem +$308 · trend devamıyla
 *  186 işlem +$419 (komşu ayarlar $339–533). En büyük tek zarar $146 → $85. Hedef +%20 kalsaydı yeni çıkışlarla +$572. Toplam kazanç düşer: kullanıcı kararı.
 *
 * v3.5 (2026-12-31, KULLANICI KURALI: "5m mum kapanışı olmadan ve geri çekilmeden alım yapmaz"): satıştan sonraki HER otomatik alış (Engine ile aynı anda alış
 *  dahil; boşluk oradaydı) rebuyWait'ten geçer: satıştan sonra bir 5m kapanış, aynı yönde ise ayrıca 0,4 ATR geri çekilme. Elle alış serbesttir.
 */

import { atr, bucketAggregate, ema, isRthBar, isTradingDay, nyClock, nyDateTimeToEpoch, nyParts, rthCloseMinOf, sessionVwap, type Bar } from "../spyengine/core";
import type { OptSide } from "../spyengine/optionPick";

export const HUNTER_VERSION = "3.5";
export const HUNTER_VERSION_DATE = "2026-12-31";
export const HSYMS = ["SPY"] as const;
export type HSym = (typeof HSYMS)[number];
export const isHSym = (s: string): s is HSym => (HSYMS as readonly string[]).includes(s);

export const RULES = {
  tpTrend: 0.1, tpNormal: 0.1, holdMin: 10, maxMin: 15, maxLosses: 2, minPrem: 0.5,
  /** KÂR KORUMA: arm gören işlem, ters dönüş kapanışla teyit edilince (turnedBars) kâr ≥ keep iken satılır · long: uzun ters mumun boyu (1m ATR), pin: fitil payı */
  protect: { arm: 0.05, keep: 0.05, long: 1.2, pin: 0.5 },
  /** v3.3 plan (uzaklıklar 5m ATR katı): dönüş mumunun gövdesi ve EMA20'den uzaklığı · düzeltme: bakılan dk, boyu, EMA8'e yakınlığı, son satıştan sonra gereken geri çekilme, tepeden sonra en çok dk ve en çok pay, EMA8'den en çok uzaklık, 1m kırılım gövdesi, iğne mumun boyu (1m ATR) ve payı */
  plan: { tp: 0.1, body: 0.6, far: 2, again: 1.5, look: 90, size: 0.6, near: 1, rebuy: 0.4, fresh: 6, late: 0.6, ext: 1.3, trig: 0.5, pinRng: 0.8, wick: 0.5,
    /** v3.4 trend devamı: son look dk'da 1m EMA20'ye near ATR yaklaşma, önceki n mumun ucunu kıran mum, 1m EMA20'den ve 5m EMA8'den en çok uzaklık */
    go: { look: 8, near: 0.1, n: 3, ext1: 0.8, ext5: 1.5 } },
  /** v3.0: simülasyonda art arda maxLosses zarardan sonra mola (dk); gerçek hesapta otomasyon durur */
  restMin: 15,
  /** takip notu kaç sn'de bir yenilenir */
  checkSec: 30,
  /** ilk giriş 09:32; son giriş kapanıştan 30 dk, zorunlu çıkış 10 dk önce */
  openAfter: 2, lastEntry: 30, eod: 10,
} as const;

export type Dir = 1 | -1 | 0;
export const sideOf = (d: Dir): OptSide | null => (d === 1 ? "CALL" : d === -1 ? "PUT" : null);

/** v3.3'ten beri yalnız EMA20, DÖNÜŞ ve ENGINE işlem açar; diğerleri eski kayıtlarda ve 5m okumasında görülür */
export type Regime = "TREND" | "NORMAL" | "YATAY" | "DÖNÜŞ" | "FORMASYON" | "ENGINE" | "DÜZELTME" | "EMA20";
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
/** v3.3 GİRİŞ PLANI: günde iki tür giriş. 5m yön önce belirlenir, sonra yer beklenir */
export interface Plan { dir: DirRead; trig: Trigger; /** son dönüş: yönü, ucu, anı. Uç kırılmadıkça ters yöne işlem yok */ turn: { d: 1 | -1; ext: number; t: number } | null }
/**
 * last: son kapanan işlem (çıkış anı, o anki SPY, yönü). Hacim aranmaz.
 *  DÜZELTME: 5m EMA8/EMA20 ve VWAP aynı yönde → yeni uç → EMA8'e doğru düzeltme → dönen ilk 1m mum (önceki mumu kırar ya da iğneyle reddeder) → alış.
 *   Aynı yönde yeniden alış için son satıştan sonra yeni bir düzeltme gerekir; EMA8'den uzaklaşmış fiyat kovalanmaz.
 *  DÖNÜŞ: fiyat EMA20'den çok uzakta uç yapar → kapanan 5m mum önceki iki mumu ve EMA8'i geri alır → o yönde alış.
 */
export function readPlan(m1c: Bar[], r: DirRead, now: number, last: { at: number; px: number; d: Dir } | null): Plan {
  const P = RULES.plan, w = m1c.slice(-900), day = todayOf(w, now), z = day.at(-1), y = day.at(-2);
  const wait = (text: string, d: Dir, regime: Regime, turn: Plan["turn"]): Plan => ({ dir: { ...r, d, regime }, trig: { ok: false, text, rvol: null, stopPx: null }, turn });
  if (!z || !y || r.vwap == null || !r.atr5) return wait("ilk mumlar bekleniyor", 0, "YATAY", null);
  const A = r.atr5, m5 = closedOf(to5m(w), 300, now), cl = m5.map((b) => b.close), E8 = ema(cl, 8), E20 = ema(cl, 20), o = day[0].time, n = m5.length - 1;
  const e8 = (i: number) => E8[i] as number, e20 = (i: number) => E20[i] as number;
  // son dönüş
  let turn: Plan["turn"] = null, fresh = false;
  for (let i = 22; i <= n; i++) {
    const b = m5[i];
    if (b.time < o) continue;
    if (turn && (b.close - turn.ext) * turn.d < 0) turn = null;
    for (const d of [1, -1] as const) {
      const lo = (x: Bar) => (d === 1 ? x.low : -x.high), hi = (x: Bar) => (d === 1 ? x.high : -x.low), c = d * b.close, rng = b.high - b.low, seen = m5.slice(0, i + 1).filter((x) => x.time >= o);
      const again: boolean = (turn as Plan["turn"])?.d === d, from: number = again ? (turn as { t: number }).t : o, L = Math.min(...m5.slice(i - 2, i + 1).filter((x) => x.time >= from).map(lo));
      if (!(rng > 0) || (c - d * b.open) / rng < P.body || c <= hi(m5[i - 1]) || c <= hi(m5[i - 2]) || c <= d * e8(i)) continue;
      // ilk dönüş günün ucundan ve EMA20'den uzakta olur; aynı yöndeki ikinci dönüş ucu koruyan yeni dip/tepedir
      if (again ? (d * e20(i) - L) / A < P.again : L > Math.min(...seen.map(lo)) + 1e-9 || (d * e20(i) - L) / A < P.far) continue;
      turn = { d, ext: again ? (turn as { ext: number }).ext : d * L, t: b.time + 300 };
      fresh = i === n;
    }
    if (i < n) fresh = false;
  }
  if (turn && fresh && now - turn.t < 60 && turn.t > (last?.at ?? 0)) {
    const b = m5[n], d = turn.d;
    return { turn, dir: { ...r, d, regime: "DÖNÜŞ", tp: P.tp }, trig: { ok: true, rvol: null, stopPx: turn.ext, text: `trend dönüşü · ${f2(turn.ext)} ${d === 1 ? "dibinden" : "tepesinden"} güçlü 5m mum, kapanış ${f2(b.close)}` } };
  }
  // trend: iki ortalama + VWAP; dönüşten sonra ters yön kapalı
  const E = sgn(e8(n) - e20(n)), V = sgn(z.close - r.vwap), d: Dir = E === V && (e20(n) - e20(n - 3)) * E > 0 ? E : 0;
  if (turn && d !== turn.d) return wait(`trend ${turn.d === 1 ? "yukarı" : "aşağı"} döndü (${f2(turn.ext)}), ${turn.d === 1 ? "PUT" : "CALL"} alınmaz`, turn.d, "DÖNÜŞ", turn);
  if (!d) return wait("EMA8, EMA20 ve VWAP aynı yönü göstermiyor", 0, "YATAY", turn);
  const up = d === 1, ref = e8(n), need = `EMA8 (${f2(ref)}) yakınına ${up ? "geri çekilme" : "düzeltme"} bekleniyor`, hi = (b: Bar) => (up ? -b.low : b.high), lo = (b: Bar) => (up ? -b.high : b.low);
  const wt = (text: string) => wait(text, d, "DÜZELTME", turn);
  // v3.4 trend devamı: trend gününde (hacim dışındaki koşulların hepsi) 1m EMA20'ye değip dönen mum yeni uç yapınca
  const g = P.go, E1 = ema(w.slice(-200).map((b) => b.close), 20), k0 = day.length - 1, sg = up ? -1 : 1, at1 = (i: number) => sg * (E1[E1.length - day.length + i] as number), rz = z.high - z.low;
  if (day.length > 12 && r.regime !== "YATAY" && r.checks.slice(0, 5).every((x) => x.ok) && at1(k0) < at1(k0 - 3)) {
    const touch = day.slice(-1 - g.look).some((b, j, a) => hi(b) >= at1(k0 - a.length + 1 + j) - g.near * A && (!last || b.time >= last.at)), cz = sg * z.close;
    if (touch && rz > 0 && (sg * z.open - cz) / rz >= P.trig && cz < Math.min(...day.slice(-1 - g.n, -1).map(lo)) && at1(k0) - cz <= g.ext1 * A && sg * ref - cz <= g.ext5 * A)
      return { turn, dir: { ...r, d, regime: "DÜZELTME", tp: P.tp }, trig: { ok: true, rvol: null, stopPx: null, text: `trend devamı · 1m EMA20'den ${up ? "yukarı" : "aşağı"} döndü, yeni ${up ? "tepe" : "dip"} ${f2(z.close)}` } };
  }
  // son dakikaların ucu, ondan sonraki düzeltmenin tepesi
  const q = day.slice(-P.look);
  let a = 0; for (let k = 0; k < q.length; k++) if (lo(q[k]) < lo(q[a])) a = k;
  let t = a; for (let k = a; k < q.length; k++) if (hi(q[k]) >= hi(q[t])) t = k;
  const X = lo(q[a]), top = hi(q[t]), e = up ? -ref : ref, c = up ? -z.close : z.close, op = up ? -z.open : z.open;
  if (top - X < P.size * A || e - top > P.near * A) return wt(need);
  // kâr alınan yerden yeniden alınmaz: düzeltme son çıkıştan sonra ve o fiyattan uzakta olmalı
  if (last && (q[t].time < last.at || (last.d === d && top - Math.min(up ? -last.px : last.px, ...q.filter((b) => b.time >= last.at).map(lo)) < P.rebuy * A))) return wt(`son satıştan sonra yeni düzeltme bekleniyor · ${need}`);
  if (now - q[t].time - 60 > P.fresh * 60 || top - c > P.late * (top - X) || e - c > P.ext * A) return wt(`${up ? "dip" : "tepe"} kaçtı · ${need}`);
  const rng = z.high - z.low, body = rng > 0 ? (op - c) / rng : 0, brk = body >= P.trig && c < lo(y), pin = q.length - 1 - t <= 1 && rng >= P.pinRng * (r.atr1 ?? 0) && op > c && (hi(z) - Math.max(op, c)) / rng >= P.wick;
  if (!brk && !pin) return wt(`düzeltme ${f2(Math.abs(top))} seviyesinde, ${up ? "yukarı" : "aşağı"} dönen 1m mum bekleniyor`);
  return { turn, dir: { ...r, d, regime: "DÜZELTME", tp: P.tp }, trig: { ok: true, rvol: null, stopPx: Math.abs(top), text: `${up ? "geri çekilme" : "düzeltme"} bitti · ${f2(Math.abs(top))} ${up ? "dibinden" : "tepesinden"} ${pin ? "reddedildi" : "döndü"} (EMA8 ${f2(ref)})` } };
}

/** v3.5: son satıştan sonra yeniden otomatik alışı bekleten sebep; yoksa null. Ters yönde (dönüş) yalnız 5m kapanış aranır */
export function rebuyWait(m1c: Bar[], d: Dir, atr5: number | null, now: number, last: { at: number; px: number; d: Dir } | null): string | null {
  if (!last || !d) return null;
  if (Math.floor(now / 300) * 300 <= last.at) return "son satıştan sonra 5m mum kapanışı bekleniyor";
  if (d !== last.d) return null;
  let ext = d * last.px, pull = 0; // satıştan sonraki en iyi fiyat ve ondan sonraki en büyük ters gidiş
  for (const b of m1c) if (b.time >= last.at) { pull = Math.max(pull, ext - d * (d === 1 ? b.low : b.high)); ext = Math.max(ext, d * (d === 1 ? b.high : b.low)); }
  return atr5 != null && pull >= RULES.plan.rebuy * atr5 ? null : "son satıştan sonra geri çekilme olmadı";
}

export type ExitWhy = "TP" | "STOP" | "SÜRE" | "MOMENTUM YOK" | "YANLIŞ GİRİŞ" | "KÂR KORUMA" | "GÜN SONU" | "ELLE" | "15M YÖN" | "ENGINE";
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
/** bu süreden sonra kârdaysa satılır (dk) */
export const holdOf = (t: Pick<HTrade, "regime">) => (void t, RULES.holdMin);
export const tpPx = (t: Pick<HTrade, "entry" | "tp">) => Math.ceil(t.entry * (1 + tpOf(t)) * 100 - 1e-6) / 100;
const pct = (v: number) => `${v < 0 ? "−" : "+"}%${Math.abs(v * 100).toFixed(0)}`;

/** v3.4 kâr koruma teyidi: alıştan sonra art arda 2 ters 1m kapanış, ya da uzun ve dönüş formasyonlu (önceki mumu yutan ya da fitille reddeden) tek ters 1m mum */
export function turnedBars(t: Pick<HTrade, "side" | "at" | "atr1">, m1c: Bar[]): boolean {
  const d = DIR(t.side), b = m1c.at(-1), a = m1c.at(-2), P = RULES.protect, opp = (x: Bar) => x.time + 60 > t.at && (x.close - x.open) * d < 0;
  if (!b || !a || !opp(b)) return false;
  if (opp(a)) return true;
  const rng = b.high - b.low, eats = d === 1 ? b.close < Math.min(a.open, a.close) && b.open >= Math.max(a.open, a.close) - 0.1 * rng : b.close > Math.max(a.open, a.close) && b.open <= Math.min(a.open, a.close) + 0.1 * rng;
  const wick = d === 1 ? b.high - b.open : b.open - b.low;
  return rng > 0 && rng >= P.long * t.atr1 && (eats || wick / rng >= P.pin);
}

/** DÖNÜŞ işleminde 15m yön girişte zaten terstir: 15m stopu ancak dönüşün ucu 5m kapanışla kırılınca çalışır. Diğer işlemlerde hep çalışır */
export const turnBroken = (t: Pick<HTrade, "side" | "regime" | "stopPx">, close5: number) => t.regime !== "DÖNÜŞ" || t.stopPx == null || (close5 - t.stopPx) * DIR(t.side) < 0;

/** Her fiyat okumasında: hedef, kâr koruma, 15m yön (rev: alıştan sonra kapanan 5m mumda 15m yön işlemin tersine döndü), gün sonu; 10 dk dolunca +%5 ve üstündeyse, 15 dk dolunca kâr/zarar bakmadan */
export function tickExit(t: HTrade, bid: number, under: number | null, now: number, turned = false, rev = false): { why: ExitWhy; text: string; px: number } | null {
  t.hi = Math.max(t.hi, bid); t.lo = Math.min(t.lo, bid);
  const d = DIR(t.side), way = under == null ? null : (under - t.under) * d, gain = pctOf(t, bid), late = now - t.at >= holdOf(t) * 60;
  if (way != null && way > t.best + 1e-6) { t.best = way; t.bestAt = now; }
  // hedef limit satıştır: hedef fiyattan dolar
  if (bid >= tpPx(t)) return { why: "TP", px: tpPx(t), text: `hedef ${pct(tpOf(t))}` };
  if (turned && pctOf(t, t.hi) >= RULES.protect.arm - 1e-9 && gain >= RULES.protect.keep) return { why: "KÂR KORUMA", px: bid, text: `en iyi ${pct(pctOf(t, t.hi))}, 1m mumlar ters döndü, ${pct(gain)} ile satıldı` };
  if (rev) return { why: "15M YÖN", px: bid, text: `15m yön ${d === 1 ? "aşağı" : "yukarı"} döndü` };
  const ymd = nyParts(now).ymd;
  if (now >= nyDateTimeToEpoch(ymd, rthCloseMinOf(ymd) - RULES.eod)) return { why: "GÜN SONU", px: bid, text: "gün sonu kapanışı" };
  if (now - t.at >= RULES.maxMin * 60) return { why: "SÜRE", px: bid, text: `${RULES.maxMin} dk doldu, ${pct(gain)} ile satıldı` };
  if (late && gain >= RULES.protect.keep) return { why: "SÜRE", px: bid, text: `${holdOf(t)} dk doldu, ${pct(gain)} ile satıldı` };
  if (now - Math.max(t.at, t.seen) < RULES.checkSec) return null;
  t.seen = now;
  t.note = `${pct(gain)}, tepe ${pct(pctOf(t, t.hi))}${late ? " · +%5 olunca ya da ${RULES.maxMin}. dakikada satılır" : ""}`;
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
  return { n: c.length, win, tp: byWhy.TP?.n ?? 0, stop: (byWhy.STOP?.n ?? 0) + (byWhy["15M YÖN"]?.n ?? 0), net, gross, avgPct: avg((t) => pctOf(t, t.out!.px)), pf: minus > 0 ? plus / minus : null, avgMin: avg((t) => (t.out!.at - t.at) / 60), maxDd: dd, byWhy };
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
