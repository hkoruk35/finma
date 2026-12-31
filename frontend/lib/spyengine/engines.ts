/**
 * Takip Sistemi motorları — tek kayıt (SPY · QQQ · IWM · IBIT · GLD · DRAM · SPX · NVDA · AAPL · TSLA · AMZN + hub hisseleri).
 *
 * Yedi sayfa birebir aynı tasarım ve aynı saf motorla (lib/spyengine/tracker.ts · trackerRead) çalışır; ayrışan yalnız
 * veri ucu, sayfa adresi, renk ve sembol başına Takip ayarı (TRACK_CFG + o sembole ölçülmüş küçük farklar).
 * SPY = TRACK_CFG (45 seansta kalibre, dokunulmaz) · QQQ = lib/qqqengine/config.ts · diğerleri aşağıda (ölçüm notlarıyla).
 * Sayfa (TrackerEnginePage), sunucu günlüğü (trackerStore) ve motor geçiş çubuğu buradan okur.
 */

import { TRACK_ROOM_FROM } from "./dayStyle";
import { TRACK_CFG, TRACK_LOG_VERSION, TRACK_VERSION, TRACK_VERSION_DATE, NON_SPY_RULES, type TrackCfg } from "./tracker";
import { QQQ_TRACK_CFG, QQQ_TRACK_LOG_VERSION, QQQ_TRACK_VERSION } from "../qqqengine/config";

/** 2026-11-11: öncelik/ikinci liste hisseleri de motor oldu (HUB_STOCKS) — ölçülmemiş genel hisse ayarıyla, sayfa /admin/stockengine/{SEMBOL}. */
export const HUB_STOCKS = ["AMD", "META", "PLTR", "COIN", "HOOD", "AVGO", "MU", "MSFT", "GOOGL", "NFLX", "ORCL", "TSM", "INTC", "SMCI", "MSTR", "SOFI", "JPM", "XOM"] as const;
/** 2026-12-10 (kullanıcı talebi): ana takip 7 endeks/ETF — SPY · QQQ · IWM · IBIT · GLD · DRAM · SPX (adminHub INDEX_ENGINES) */
export const ENGINE_SYMBOLS = ["SPY", "QQQ", "IWM", "IBIT", "GLD", "DRAM", "SPX", "NVDA", "AAPL", "TSLA", "AMZN", ...HUB_STOCKS] as const;
export type EngineSymbol = (typeof ENGINE_SYMBOLS)[number];

export const isEngineSymbol = (v: string): v is EngineSymbol => (ENGINE_SYMBOLS as readonly string[]).includes(v);

export interface EngineDef {
  symbol: EngineSymbol;
  name: string;
  /** sayfa adresi */
  page: string;
  /** canlı akış + opsiyon seviyeleri uçları */
  stream: string;
  optlevels: string;
  /** SPY'a özgü ES açılış tahmini / kalibre kapanış bandı (diğerlerinde yok — uydurma yok) */
  openForecast: string | null;
  closeForecast: string | null;
  riskKey: string;
  /** geçiş çubuğu rengi */
  cls: string;
  cfg: TrackCfg;
  /** sunucu günlüğü sürümü — değişince o sembolün geriye dönük kayıtları yeniden üretilir */
  version: string;
  /** sayfanın en üstünde gösterilen sürüm etiketi ve yayın tarihi (YYYY-AA-GG) */
  versionLabel: string;
  versionDate: string;
  /** opsiyon önerisi: vade etiketi (endeks ETF'lerinde her gün vade var; hisselerde en yakın haftalık) */
  expiry: string;
  /** sayfada gösterilen sembole özel not (ölçüm sonucu / dikkat) */
  note: string;
}

/** kayıt sürümü = motor sürümü + sembol + TRACK_CFG'den farkların kısa parmak izi (ayar değişince geriye dönük kayıtlar yenilenir) */
/** yalnız ileri tarihten (…From) itibaren çalışan ayarlar geçmiş günleri değiştirmez → kayıt sürümüne girmez (arşiv yeniden üretilmez) */
const FUTURE_ONLY_KEYS = new Set(["noonByChief", "pmWeakMode", "pmWeakOpenAtr5", "pmWeakFrom", "pmWeakTrendExempt", "m30Release", "pmAlign", "v333From", "indecMode", "indecFlatBars", "indecFlatAtr5", "indecFrom", "pmRvolStrict", "pmRvolStrictFrom", "gapSweepRelease", "gapSweepSlopeBars", "gapSweepFrom", "reentry15", "reentrySide", "reentryImpulse", "reentryFrom", "roomRule", "roomFrom", "gapReleaseMin", "gapReleaseFrom", "gapVolBreak", "revEntry", "revUntil", "revMoveAtr5", "revFrom", "revRvol", "revVolRel", "revConfirm", "revWaitBars", "farVwapAtr5", "farRvol", "farBars", "farUntil", "farFrom", "noonStopFrom", "pmStrongRvol", "pmStrongImpulse", "pmStrongFrom"]);

function versionOf(sym: string, cfg: TrackCfg): string {
  const diff = JSON.stringify(Object.keys(cfg).filter((k) => !FUTURE_ONLY_KEYS.has(k)).filter((k) => JSON.stringify(cfg[k as keyof TrackCfg]) !== JSON.stringify(TRACK_CFG[k as keyof TrackCfg])).sort().map((k) => [k, cfg[k as keyof TrackCfg]]));
  let h = 0;
  for (let i = 0; i < diff.length; i++) h = (h * 31 + diff.charCodeAt(i)) >>> 0;
  return `${TRACK_LOG_VERSION}-${sym.toLowerCase()}-${h.toString(36)}`;
}

const LEGACY_PAGES = new Set(["IWM", "IBIT", "GLD", "DRAM", "SPX", "NVDA", "AAPL", "TSLA", "AMZN"]);
const stock = (s: string) => ({
  page: LEGACY_PAGES.has(s) ? `/admin/${s.toLowerCase()}engine/v1` : `/admin/stockengine/${s}`,
  stream: `/api/admin/engine/${s}`,
  optlevels: `/api/admin/engine/${s}/optlevels`,
  openForecast: null,
  closeForecast: null,
  riskKey: `${s.toLowerCase()}engine_risk_usd`,
});

/**
 * Hisseye özel ayarlar — her biri TRACK_CFG + o sembolün 5m verisinde ölçülmüş birkaç fark
 * (scripts/backtest_engines.ts; 45 seans 2026-08-14 → 2026-10-16, üç 15'er günlük dönem, seçim ölçütü en kötü dönem, sonra toplam).
 * Seçim aynı 45 günde yapıldı — görülmemiş dönem yok. Kontrat önerisi: endeks ETF'lerinde 0DTE / 1 $ adım, hisselerde
 * en yakın haftalık vade / 2,5 $ adım.
 */
/** v3.17: EMA8 × VWAP girişi haftalık vadeli hisselerde kapalı (NVDA 45 seans 22,5 → 21,4R); erken uyarısı açık */
const WEEKLY = { optLabel: "haftalık", strikeStep: 2.5, x8Entry: false };
/** SPY'a özel kurallar (yalnız SPY 5m verisinde ölçüldü): stop sonrası ters yön kilidi + VWAP testeresinde küçük pozisyon / 1R'de tam çıkış + 0,75R sonrası 2 ters mumda erken çıkış — diğer sembollerde kapalı */
export const SPY_ONLY_OFF = NON_SPY_RULES;
/** IWM — küçük şirket endeksi, VWAP etrafında sık salınır: 15m yön teyidi VWAP'tan en az 0,3 ATR15 uzakta kapanmalı.
 *  SPY kuralları 147 işlem +9,9R (−1,4 / −5,5 / +16,9) → 139 işlem %54 +12,3R (−0,4 / −1,2 / +13,9); 0,2–0,3 arası sağlam. */
/**
 * v3.32 (2026-12-11, kullanıcı talebi: "12:00'den sonra zararlı işlemler azalsın, genel sistemi bozmadan") — 12:00 SONRASI ZAYIF GİRİŞ YOK,
 * yalnız 7 endeks/ETF motorunda, 2026-12-14'ten itibaren (arşiv değişmez). Zayıf = 1 saatlik trend işlem yönünde değil VEYA fiyat bugünkü
 * açılıştan işlem yönünde 3 ATR5'ten az ilerlemiş. Ölçüm (7 motor, 45 seans, motor baştan oynatıldı, opsiyon +%20 / önerilen kontrat):
 * 1469 → 1352 işlem · TP %84,4 → %85,3 · TP'siz 229 → 199 · zararlı 205 → 175 · sonuç +194,6k → +207,8k $ (iki yarıda da artış:
 * 52,9k → 61,5k · 141,7k → 146,3k) · 12:00 sonrası TP %81,4 → %83,4, zararlı 78 → 48. Bedeli: 12:00 sonrası 87 TP'li işlem de kesilir.
 * Motor bazında: SPY/QQQ/IWM/IBIT/SPX artar, GLD −0,7k $, DRAM ≈ aynı. Trend gününü muaf tutmak etkiyi siliyordu (+0,4k) — muafiyet yok.
 * Yumuşak seçenek (kontrat yarıya, işlem kalır) aynı ölçümde +6,2k $; zararlı/TP'siz sayısı değişmez.
 */
const PM_WEAK: Partial<TrackCfg> = { pmWeakMode: "block", pmWeakOpenAtr5: 3, pmWeakFrom: "2026-12-14" };
/** v3.33 (2026-12-11, kullanıcı: "12:10'da açılmamalıydı · 10:15'te CALL takibe alınmalıydı") — YALNIZ SPY/SPX, 2026-12-14'ten itibaren:
 *  (1) 30m ters yön süzgeci, bugün ters yöndeki son işlem STOP olduysa kalkar (11 Ara: 10:00 PUT 10:15'te stop, ardından 703→711 CALL
 *      hareketinin bütün tetikleri "30m ters"e takıldı; süzgeç ancak fiyat 30m EMA20'ye ~710'da değince kalktı, giriş tepeden 12:10'da alındı)
 *  (2) 12:00 sonrası yeni giriş için 30m VE 1s yönü işlem yönünde olmalı (yatay yetmez).
 *  44 seans ölçümü (9 Eki–10 Ara, opsiyon +%20 ölçüsü, model prim): mevcut 212 işlem TP %92 toplam %2517 R 28,6 →
 *  (1) 213 işlem %2537 R 29,0 · (2) 211 işlem %2615 R 29,6 · ikisi 212 işlem TP %93 toplam %2635 R 30,0 (12:00 sonrası 66 → 65 işlem, %398 → %496).
 *  Reddedilen: 30m süzgecini tamamen kaldırmak 223 işlem %2423 R 22,3 · trend gününde kaldırmak R 25,5. */
const V333: Partial<TrackCfg> = { m30Release: "oppStop", pmAlign: true, v333From: "2026-12-14" };
/** v3.34 KARARSIZ TETİK (2026-12-14, kullanıcı kuralı — 14 Ara SPY 10:05 CALL, 3 kontrat, TP'siz −%73: "5m'de EMA8, EMA20 ve VWAP
 *  yatayken, mum formasyonu işlem göstermiyorken ve mum VWAP üstüne kapanıp yön belirsizken işlem açma"). Neden çalışmadı: giriş mumunda
 *  hacim desteği (RVOL 0,85) ve isimli formasyon yoktu; giriş yalnız genel "güçlü alış mumu" sayımıyla (gövde %51, kapanış %72) geçti.
 *  Bu durumu yakalayacak kurallar kapalıydı (chopBlock ve namedVC v3.1'den beri) ya da yalnız sesli uyarıyı susturuyordu (SIKIŞIK,
 *  tightRangeAtr5 — son 6 mum 2,33 ATR5 > 1,8 eşiği, açılış yükselişi aralığı şişirdi). Kural: hacim ve isimli formasyon desteği yokken
 *  VE (önceki 5m kapanış VWAP+EMA20 hizasında değil YA DA EMA8/EMA20/VWAP son 3 mumda ≤ 0,3 ATR5 oynadı) → tetik alınmaz (RED).
 *  Bugün: 10:05 CALL ve yerine gelecek 10:20 CALL (RVOL 0,93, çizgiler yatay) elenir; 10:55/11:35/11:50 PUT'ları aynı. 15 Ara'dan itibaren.
 *  Ölçüm 45 seans (12 Eki–14 Ara; v3.32/v3.33 kuralları tüm günlere uygulanmış temel; opsiyon +%20, model prim, günün sabit IV'si):
 *   SPY 211 → 188 işlem · TP 195 → 178 (%92 → %95) · zararlı 16 → 10 · toplam %2523 → %2655 · $21,2k → $23,3k (yarılar 13,3/7,9 → 13,5/9,8) · R 31,5 → 39,6
 *   QQQ 161 → 157 · zararlı 16 → 14 · %1537 → %1669 · $13,1k → $14,3k · R 25,1 → 24,8
 *   IWM 207 → 198 · zararlı 24 → 20 · %1534 → %1798 · $13,0k → $15,2k · R 33,3 → 35,8
 *   KAPALI (yalnız "hiza yeni" ile ölçüldü, kötüleşti): SPX $143,7k → $125,5k · GLD $4,5k → $4,3k (R 6,8 → 1,1) · DRAM $8,3k → $7,5k · IBIT ≈ aynı.
 *  Reddedilen: koşulsuz (genel güçlü mumla giriş yok) SPY $17,8k · yalnız "hiza yeni" $21,7k · yatay eşiği 0,4 / 0,5 ATR5 $22,0k / $21,1k ·
 *  6 mumluk yataylık $21,5k · taze 15m $20,1k. */
const INDEC: Partial<TrackCfg> = { indecMode: "crossOrFlat", indecFlatBars: 3, indecFlatAtr5: 0.3, indecFrom: "2026-12-15" };
/** v3.35 12:00 SONRASI HACİM TEYİDİ HER GÜN (2026-12-15, kullanıcı: "12:00'den sonra açtığı işlemler sonuca gitmekte zorlanıyor, hacim
 *  şartı zaten var ama işe yaramıyor") — YALNIZ SPY, 2026-12-16'dan. Neden çalışmadı: RVOL ≥ 1,5 şartı net trend gününde uygulanmıyordu;
 *  15 Ara 13:35 (RVOL 1,36) ve 13:45 (RVOL 1,16) PUT'ları bu istisnayla açıldı. Kural: 12:00 sonrası istisnasız RVOL ≥ 1,5.
 *  Bugün geçerli olsaydı 13:20 PUT (RVOL 1,62) kalır, 13:35 ve 13:45 elenirdi.
 *  Ölçüm 44 seans (13 Eki–14 Ara; v3.32–34 kuralları ve 1–10 kontrat tüm günlere uygulanmış temel; opsiyon +%20, model prim):
 *   12:00 sonrası 58 → 37 işlem · TP'siz 4 → 1 (TP %93 → %97) · TP'si 15 dk'dan geç gelen ya da hiç gelmeyen 14 → 6 · $3,3k → $3,2k
 *   Gün toplamı 190 → 169 işlem · TP'siz 10 → 7 · $16,2k → $16,1k · R 36,4 → 33,3 (kazanç artmaz, aynı sonuç daha az işlemle).
 *  Komşu eşikler: 1,2 → 44 işlem, TP'siz 2 · 1,8 → 31 işlem, TP'siz 1, $2,4k. QQQ/IWM'de ölçüldü, açılmadı (istek SPY içindi). */
const PM_VOL: Partial<TrackCfg> = { pmRvolStrict: true, pmRvolStrictFrom: "2026-12-16" };
/** v3.37 GAP SÜPÜRME (2026-12-16, kullanıcı: "gap ana bariyer olmasın, engellerden biri olsun; trend tersine döndüyse ve güçlüyse seviye
 *  zaten süpürülmüştür") — YALNIZ SPY, 2026-12-17'den. 16 Ara: +3,37 yukarı gap, dünkü kapanış 688,53 fitille süpürüldü ama hiçbir 5m
 *  kapanış altına inmedi → 09:45–11:05 arası altı PUT tetiği kapıya takıldı.
 *  Ölçüm 44 seans (14 Eki–15 Ara; v3.32–35 tüm günlere uygulanmış temel; opsiyon +%20, model prim; işlem · TP'siz · $ · R · en derin düşüş):
 *   mevcut kapı 169 · 5 · 17.179 · 33,6 · −5,0 → süpürme + güçlü dönüş 169 · 5 · 17.198 · 33,6 · −5,0 (etki yok denecek kadar az: geçmişte çok seyrek devreye giriyor)
 *   kapı tamamen kalkarsa 176 · 8 · 16.095 · 31,8 · −6,4 · gap'in %75'i geri alınınca 175 · 7 · 16.363 · 32,6 · −6,4 · yalnız güçlü dönüş 176 · 8 · 16.035 · 31,6 (üçü de reddedildi).
 *  Aynı kural: QQQ değişmez · SPX 146,7k → 149,8k $ · IWM 34,1 → 31,4R (kötü) — istek SPY içindi, diğerlerinde açılmadı. */
const GAP_SWEEP: Partial<TrackCfg> = { gapSweepRelease: true, gapSweepFrom: "2026-12-17" };
/** v3.46 YENİ İŞLEM İÇİN YENİ 15m KAPANIŞ (2026-12-17, KULLANICI KARARI: "5m arayla aynı kontrattan tekrar işlem önermesin, yeni 15m mum
 *  kapanışı beklensin, momentum ölçülsün") — YALNIZ SPY, 17 Ara 12:00 ET'den. Önceki tetikten sonra bir 15m mum kapanmalı ve o mum işlem yönünde olmalı.
 *  Bugün: 10:05 CALL'dan 5 dk sonraki 10:10 CALL elenirdi. Ölçüm 44 seans (15 Eki–16 Ara, opsiyon +%20, model prim; işlem · TP'siz · $ · R):
 *   mevcut 166 · 5 · 17.239 · 28,4 → yalnız bekle 158 · 5 · 15.502 · 27,4 → SEÇİLEN (15m yönde) 140 · 4 · 14.783 · 22,7 · öncekinin ötesinde 138 · 4 · 14.553 ·
 *   30 dk itki ≥ 1 136 · 4 · 14.228 · 29,1. Kazancı artırmaz, işlem sayısını azaltır; QQQ 14,9k → 11,5k $, IWM 4,7k → 4,4k $ → o motorlarda açılmadı. */
const REENTRY: Partial<TrackCfg> = { reentry15: "color", reentryFrom: "2026-12-17T12:00" };
/** v3.67 GÜNÜN TARZI + KALAN YOL (2026-12-23, KULLANICI KARARI) — YALNIZ SPY, 24 Ara'dan. Tanım ve gerekçe: dayStyle.ts.
 *  Ölçüm 45 seans (opsiyon +%20, model prim; işlem · TP'siz · $ · R): mevcut 144 · 4 · 15.738 · 29,9 → tarz + kalan yol 145 · 4 · 15.775 · 30,1.
 *  Eşik ×1,5'te sonuç aynı (bıçak sırtı değil), ×2'de 15.126. Yalnız kalan yol (tarz yok) 15.506: 5 Kas ve 10 Ara trend günlerinde iyi girişleri kesiyor.
 *  45 seansta sonucu yalnız 23 Ara değişti → zarar vermediği ölçüldü, kazancı artırdığı kanıtlı DEĞİL. */
const ROOM: Partial<TrackCfg> = { roomRule: true, roomFrom: TRACK_ROOM_FROM };
/** v3.91 GAP 10:30 + HACİMLİ KIRILIM + DÖNÜŞ ALIMI (2026-12-28, KULLANICI KURALI) — YALNIZ SPY, 29 Ara'dan. Neden: 28 Ara'da 09:45 PUT yanlıştı, gün boyu
 *  CALL tetikleri aşağı gap kapısına takıldı. Ölçüm 46 seans (opsiyon +%20, model prim; işlem · TP'siz · $ · R): önceki 147 · 4 · 15.869 · 30,9 →
 *  gap 10:30 151 · 5 · 16.124 · 31,1 → + hacimli kırılım 152 · 6 · 15.315 · 30,4 → + teyitsiz dönüş 172 · 8 · 16.658 · 41,1 →
 *  dönüşe hacim + VWAP/EMA8 teyidi (kullanıcı kuralı) 159 · 7 · 15.940 · 34,4 → + VWAP'tan uzak hacimsiz tetikte 5m teyit (YAYINDAKİ) 157 · 7 · 15.916 · 35,5.
 *  Uzaklık kuralı bütün gün / RVOL < 1 olunca 15.211; hacme bakmadan 9.973 (uzak ama hacimli tetikler en iyi işlemler). Dönüşte RVOL ≥ 1 katı 15.989 ama 28 Ara'yı kaçırır.
 *  Hacimli kırılım tek başına zararlı (−$809, tek işlem farkı); teyitli dönüş 9 işlemde 8 TP — örnek küçük. Teyitsiz ölçümde Dönüş 11:00'e uzatılınca 15.858, hareket ≥ 4 ATR5'te 15.599. */
const REV: Partial<TrackCfg> = { gapReleaseMin: 630, gapVolBreak: true, gapReleaseFrom: "2026-12-29", revEntry: true, revFrom: "2026-12-29", farVwapAtr5: 1, farRvol: 0.8, farUntil: 630, farFrom: "2026-12-29" };
export const IWM_TRACK_CFG: TrackCfg = { ...TRACK_CFG, ...SPY_ONLY_OFF, net15Atr: 0.3, live15: true, live15Exit: true, ...PM_WEAK, ...INDEC };
/** NVDA — sert ve hızlı: çok geniş stoplu (> 2 ATR5) girişler yok, zayıf 15m teyidinde ek 5m onayı beklenmez (geç kalıyordu),
 *  aşırı testere günde (VWAP 8+ kez kesildi) yeni giriş yok. 139 işlem +0,2R (−5,7 / −2,0 / +7,9) → 128 işlem %52 +13,0R (−0,3 / −0,7 / +14,0).
 *  Kesişme sınırı 6'ya inince +3,8R — yalnız aşırı testere süzülür. */
export const NVDA_TRACK_CFG: TrackCfg = { ...TRACK_CFG, ...SPY_ONLY_OFF, ...WEEKLY, maxCrosses: 8, maxStopAtr5: 2, weak15Confirm: false };
/** AAPL — yavaş ve gürültülü: stop dibin/tepenin 0,5 ATR15 ötesinde (gürültüden silkelenmez), ilk hedef 2R.
 *  145 işlem −2,6R (+3,7 / −8,7 / +2,4) → 77 işlem %43 +9,4R (+8,4 / +0,3 / +0,8). Komşu değerlerde kırılgan (h1R 1,5: +2,9R) — kanıt zayıf. */
export const AAPL_TRACK_CFG: TrackCfg = { ...TRACK_CFG, ...SPY_ONLY_OFF, ...WEEKLY, stopBufAtr15: 0.5, h1R: 2, live15: true, live15Exit: true };
/** TSLA — çok oynak, kırılımlar sık geri dönüyor: kırılım-tazeliği girişi yok, stop tamponu 0,3 ATR15, 1R'de tamamı kapanır,
 *  testere günde (VWAP 6+ kez) yeni giriş yok. 135 işlem −21,6R (−8,1 / −11,7 / −1,7) → 68 işlem %50 +0,1R (−0,2 / +1,1 / −0,8).
 *  SPY kurallarının kaybı silindi ama KANIT YOK (≈ başabaş) — varsayılan risk yarıya (100 $) indirildi. */
export const TSLA_TRACK_CFG: TrackCfg = { ...TRACK_CFG, ...SPY_ONLY_OFF, ...WEEKLY, freshBreakBars: 0, stopBufAtr15: 0.3, exitMode: "full", maxCrosses: 6 };
/** AMZN — stop tamponu 0,2 ATR15, kapanış konumu şartı yok (AMZN'de güçlü mumlar ortada kapanabiliyor), testere günde (6+) yeni giriş yok.
 *  161 işlem +1,7R (−0,8 / −14,2 / +16,7) → 132 işlem %58 +22,0R (+2,5 / +2,9 / +16,7); kesişme 4–8 arası +19,6…+22R. */
/** v3.17: red mumu (ters fitil) süzgeci AMZN'de kapalı — 45 seans 17,9 → 15,6R (kapanış konumu şartı zaten yok) */
export const AMZN_TRACK_CFG: TrackCfg = { ...TRACK_CFG, ...SPY_ONLY_OFF, ...WEEKLY, stopBufAtr15: 0.2, entryClosePos: 0, maxCrosses: 6, rejectWickPct: 0 };

/** Genel hisse ayarı — SPY'a özel kurallar kapalı + haftalık vade; HİSSEYE ÖZEL ÖLÇÜM YOK (NVDA/AAPL/TSLA/AMZN gibi kalibre edilmedi). */
export const GENERIC_STOCK_CFG: TrackCfg = { ...TRACK_CFG, ...SPY_ONLY_OFF, ...WEEKLY };

/**
 * 2026-12-10 (kullanıcı talebi: "SPY formatını bu yeni tickerlara uygula") — endeks/ETF motorları IBIT · GLD · DRAM · SPX.
 * SPY ile aynı sayfa, motor ve kurallar; fiyata bağlı puan ayarları SPY fiyatına (~725) oranla ölçeklenir: pxScale (sabit 0,05 eşikleri),
 * stopPad (0,03) ve minStopPts (0,3). Kontrat: v3.31 momentum/hacim puanı (1–10) TÜM günlerde (yeni motor — korunacak eski arşiv yok).
 * Opsiyon vadeleri Yahoo zincirinden (2026-12-10): IBIT / GLD / SPX her gün (0DTE) · DRAM yalnız Pzt/Çrş/Cum → en yakın vade.
 * Strike adımı zincirden: IBIT 0,5 · GLD 1 · DRAM 0,5 · SPX 5. SEMBOLE ÖZEL ÖLÇÜM/KALİBRASYON YOK.
 */
const NEW_SCALE = { sizeScaleFrom: "2000-01-01" };
/** SPX = S&P 500 endeksinin kendisi (SPY × ~10): SPY'a özel kurallar dahil SPY ayarının tamamı · Yahoo ^SPX (core.yahooSym) */
export const SPX_TRACK_CFG: TrackCfg = { ...TRACK_CFG, ...NEW_SCALE, ...PM_WEAK, ...V333, pxScale: 10, stopPad: 0.3, minStopPts: 3, strikeStep: 5 };
/** GLD (~350 $) · IBIT (~28 $) · DRAM (~42 $): SPY'a özel kurallar kapalı (IWM gibi) */
export const GLD_TRACK_CFG: TrackCfg = { ...TRACK_CFG, ...SPY_ONLY_OFF, ...NEW_SCALE, ...PM_WEAK, pxScale: 0.5, stopPad: 0.015, minStopPts: 0.15, strikeStep: 1 };
export const IBIT_TRACK_CFG: TrackCfg = { ...TRACK_CFG, ...SPY_ONLY_OFF, ...NEW_SCALE, ...PM_WEAK, pxScale: 0.04, stopPad: 0.01, minStopPts: 0.012, strikeStep: 0.5 };
export const DRAM_TRACK_CFG: TrackCfg = { ...TRACK_CFG, ...SPY_ONLY_OFF, ...NEW_SCALE, ...PM_WEAK, pxScale: 0.06, stopPad: 0.01, minStopPts: 0.02, strikeStep: 0.5, optLabel: "haftalık", x8Entry: false };
const HUB_META: Record<(typeof HUB_STOCKS)[number], [string, string]> = {
  AMD: ["AMD", "border-red-500/60 bg-red-500/15 text-red-300 hover:bg-red-500/30"],
  META: ["Meta", "border-blue-500/60 bg-blue-500/15 text-blue-300 hover:bg-blue-500/30"],
  PLTR: ["Palantir", "border-zinc-400/60 bg-zinc-400/15 text-zinc-200 hover:bg-zinc-400/30"],
  COIN: ["Coinbase", "border-indigo-500/60 bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/30"],
  HOOD: ["Robinhood", "border-emerald-500/60 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/30"],
  AVGO: ["Broadcom", "border-rose-500/60 bg-rose-500/15 text-rose-300 hover:bg-rose-500/30"],
  MU: ["Micron", "border-cyan-500/60 bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/30"],
  MSFT: ["Microsoft", "border-sky-500/60 bg-sky-500/15 text-sky-300 hover:bg-sky-500/30"],
  GOOGL: ["Alphabet", "border-yellow-500/60 bg-yellow-500/15 text-yellow-300 hover:bg-yellow-500/30"],
  NFLX: ["Netflix", "border-red-600/60 bg-red-600/15 text-red-300 hover:bg-red-600/30"],
  ORCL: ["Oracle", "border-orange-600/60 bg-orange-600/15 text-orange-300 hover:bg-orange-600/30"],
  TSM: ["Taiwan Semi", "border-teal-500/60 bg-teal-500/15 text-teal-300 hover:bg-teal-500/30"],
  INTC: ["Intel", "border-blue-400/60 bg-blue-400/15 text-blue-200 hover:bg-blue-400/30"],
  SMCI: ["Super Micro", "border-green-500/60 bg-green-500/15 text-green-300 hover:bg-green-500/30"],
  MSTR: ["Strategy", "border-amber-600/60 bg-amber-600/15 text-amber-300 hover:bg-amber-600/30"],
  SOFI: ["SoFi", "border-purple-500/60 bg-purple-500/15 text-purple-300 hover:bg-purple-500/30"],
  JPM: ["JPMorgan", "border-slate-500/60 bg-slate-500/15 text-slate-300 hover:bg-slate-500/30"],
  XOM: ["Exxon Mobil", "border-pink-500/60 bg-pink-500/15 text-pink-300 hover:bg-pink-500/30"],
};
const hubEngine = (s: (typeof HUB_STOCKS)[number]): EngineDef => ({
  symbol: s, name: HUB_META[s][0], ...stock(s), cls: HUB_META[s][1], cfg: GENERIC_STOCK_CFG,
  version: versionOf(s, GENERIC_STOCK_CFG), versionLabel: `v${TRACK_VERSION}`, versionDate: TRACK_VERSION_DATE, expiry: "haftalık",
  note: `${s}: genel hisse ayarı (SPY kuralları, SPY'a özel kurallar kapalı) · en yakın haftalık vade · bu hisse için ÖLÇÜM/KALİBRASYON YOK — küçük riskle izleyin.`,
});

export const ENGINES: Record<EngineSymbol, EngineDef> = {
  SPY: {
    symbol: "SPY", name: "S&P 500 ETF", page: "/admin/spyengine/v1",
    stream: "/api/admin/spyengine/v2", optlevels: "/api/admin/spyengine/v2/optlevels",
    openForecast: "/api/admin/spyengine/v2/openforecast", closeForecast: "/api/admin/spyengine/v2/forecast",
    riskKey: "spyengine_risk_usd", cls: "border-amber-500/60 bg-amber-500/15 text-amber-300 hover:bg-amber-500/30",
    cfg: { ...TRACK_CFG, ...PM_WEAK, ...V333, ...INDEC, ...PM_VOL, ...GAP_SWEEP, ...REENTRY, ...ROOM, ...REV, noonByChief: true, pmStrongRvol: 2, pmStrongFrom: "2026-12-31" }, version: TRACK_LOG_VERSION, versionLabel: `v${TRACK_VERSION}`, versionDate: TRACK_VERSION_DATE, expiry: "0DTE", note: "SPY v3.15: kararsız açılış 15m mumunda (gövde < %30) 2×5m teyit · 5m ana zaman dilimi (tüm motorlarda) · 15m teyidi oluşan 15m mumdan (15m kapanışı beklenmez) · v2.18 çekirdeği · gap yönüne ters giriş yok (gap dolunca, 17 Ara'dan seviye süpürülüp dönüş güçlenince, 29 Ara'dan hacimli kırılımda ve 10:30'da kalkar) · 29 Ara'dan 09:45–10:30 dönüş alımı: günün yeni ucundan dönen hacimli yutan 5m mum + VWAP/EMA8'in dönüş tarafında 5m kapanış, 15m ve gap aranmaz · 10:30'a kadar VWAP'tan ≥ 1 ATR5 uzak ve hacimsiz (RVOL < 0,8) tetikte bir 5m teyit daha beklenir · sıçrama kırılımı (RVOL ≥ 1,5, seans öncesi eğilime ters değilse) · ilk hedef 0,5R · 0,45R sonrası 2 ters mumda çıkış · izleyen stop tamponu 0,4 · 12:00 sonrası RVOL ≥ 1,5 (16 Ara'dan trend gününde de) · 12:00 sonrası 3+ VWAP kesişiminde giriş yok.",
  },
  QQQ: {
    symbol: "QQQ", name: "Nasdaq 100 ETF", page: "/admin/qqqengine/v1",
    stream: "/api/admin/qqqengine/v2", optlevels: "/api/admin/qqqengine/v2/optlevels",
    openForecast: null, closeForecast: null,
    riskKey: "qqqengine_risk_usd", cls: "border-sky-500/60 bg-sky-500/15 text-sky-300 hover:bg-sky-500/30",
    cfg: { ...QQQ_TRACK_CFG, ...PM_WEAK, ...INDEC }, version: QQQ_TRACK_LOG_VERSION, versionLabel: `v${QQQ_TRACK_VERSION}`, versionDate: TRACK_VERSION_DATE, expiry: "0DTE", note: "QQQ'nun kendi 5m süzgeçleri: SPY v3.2 kuralları (sıçrama kırılımı, erken çıkış, 12:00 sonrası RVOL şartı) + RVOL ≥ 0,85 · testere günde giriş yok · QQQ oynaklığı için gevşek stop (tampon 0,2 ATR15, asgari 0,65 ATR5).",
  },
  IWM: { symbol: "IWM", name: "Russell 2000 ETF", ...stock("IWM"), cls: "border-violet-500/60 bg-violet-500/15 text-violet-300 hover:bg-violet-500/30", cfg: IWM_TRACK_CFG, version: versionOf("IWM", IWM_TRACK_CFG), versionLabel: `v${TRACK_VERSION}`, versionDate: TRACK_VERSION_DATE, expiry: "0DTE", note: "IWM v3.13: 15m teyidi oluşan 15m mumdan (gecikmesiz) · 15m yön teyidi VWAP'tan en az 0,3 ATR15 uzakta kapanmalı (VWAP etrafında salınım süzgeci)." },
  NVDA: { symbol: "NVDA", name: "NVIDIA", ...stock("NVDA"), cls: "border-lime-500/60 bg-lime-500/15 text-lime-300 hover:bg-lime-500/30", cfg: NVDA_TRACK_CFG, version: versionOf("NVDA", NVDA_TRACK_CFG), versionLabel: `v${TRACK_VERSION}`, versionDate: TRACK_VERSION_DATE, expiry: "haftalık", note: "NVDA: stop > 2 ATR5 ise giriş yok · zayıf 15m'de ek onay beklenmez · aşırı testere günde (VWAP 8+ kesişme) giriş yok · en yakın haftalık vade." },
  AAPL: { symbol: "AAPL", name: "Apple", ...stock("AAPL"), cls: "border-slate-400/60 bg-slate-400/15 text-slate-200 hover:bg-slate-400/30", cfg: AAPL_TRACK_CFG, version: versionOf("AAPL", AAPL_TRACK_CFG), versionLabel: `v${TRACK_VERSION}`, versionDate: TRACK_VERSION_DATE, expiry: "haftalık", note: "AAPL: stop tamponu 0,5 ATR15 · ilk hedef 2R · en yakın haftalık vade. Ölçüm kanıtı zayıf — küçük riskle izleyin." },
  TSLA: { symbol: "TSLA", name: "Tesla", ...stock("TSLA"), cls: "border-rose-500/60 bg-rose-500/15 text-rose-300 hover:bg-rose-500/30", cfg: TSLA_TRACK_CFG, version: versionOf("TSLA", TSLA_TRACK_CFG), versionLabel: `v${TRACK_VERSION}`, versionDate: TRACK_VERSION_DATE, expiry: "haftalık", note: "TSLA: kırılım-tazeliği girişi yok · 1R'de tamamı kapanır · testere günde giriş yok · varsayılan risk 100 $. 45 seansta ≈ başabaş — KANITLANMIŞ KENAR YOK." },
  IBIT: { symbol: "IBIT", name: "iShares Bitcoin ETF", ...stock("IBIT"), cls: "border-orange-400/60 bg-orange-400/15 text-orange-200 hover:bg-orange-400/30", cfg: IBIT_TRACK_CFG, version: versionOf("IBIT", IBIT_TRACK_CFG), versionLabel: `v${TRACK_VERSION}`, versionDate: TRACK_VERSION_DATE, expiry: "0DTE", note: "IBIT (Bitcoin ETF): SPY formatı, SPY'a özel kurallar kapalı · fiyat ölçeği 0,04 · günlük vade (0DTE), strike adımı 0,5 · kontrat 1–10 momentum/hacim puanı. Ölçüm/kalibrasyon yok — küçük riskle izleyin." },
  GLD: { symbol: "GLD", name: "SPDR Altın ETF", ...stock("GLD"), cls: "border-yellow-400/60 bg-yellow-400/15 text-yellow-200 hover:bg-yellow-400/30", cfg: GLD_TRACK_CFG, version: versionOf("GLD", GLD_TRACK_CFG), versionLabel: `v${TRACK_VERSION}`, versionDate: TRACK_VERSION_DATE, expiry: "0DTE", note: "GLD (altın): SPY formatı, SPY'a özel kurallar kapalı · fiyat ölçeği 0,5 · günlük vade (0DTE), strike adımı 1 · kontrat 1–10 momentum/hacim puanı. Ölçüm/kalibrasyon yok — küçük riskle izleyin." },
  DRAM: { symbol: "DRAM", name: "Roundhill Memory ETF", ...stock("DRAM"), cls: "border-teal-500/60 bg-teal-500/15 text-teal-300 hover:bg-teal-500/30", cfg: DRAM_TRACK_CFG, version: versionOf("DRAM", DRAM_TRACK_CFG), versionLabel: `v${TRACK_VERSION}`, versionDate: TRACK_VERSION_DATE, expiry: "en yakın vade", note: "DRAM (bellek çipleri ETF): SPY formatı, SPY'a özel kurallar kapalı · fiyat ölçeği 0,06 · vadeler yalnız Pzt/Çrş/Cum → en yakın vade, strike adımı 0,5 · kontrat 1–10 momentum/hacim puanı. Ölçüm/kalibrasyon yok — küçük riskle izleyin." },
  SPX: { symbol: "SPX", name: "S&P 500 Endeksi", ...stock("SPX"), cls: "border-fuchsia-500/60 bg-fuchsia-500/15 text-fuchsia-300 hover:bg-fuchsia-500/30", cfg: SPX_TRACK_CFG, version: versionOf("SPX", SPX_TRACK_CFG), versionLabel: `v${TRACK_VERSION}`, versionDate: TRACK_VERSION_DATE, expiry: "0DTE", note: "SPX (S&P 500 endeksi, Yahoo ^SPX): SPY'ın tüm kuralları (SPY'a özel olanlar dahil) · fiyat ölçeği 10 (stop tamponu 0,3 · asgari stop 3 puan) · günlük SPXW vadesi (0DTE), strike adımı 5 · kontrat 1–10 momentum/hacim puanı. Nakit uzlaşmalı, kontrat primi SPY'ın ~10 katı." },
  AMZN: { symbol: "AMZN", name: "Amazon", ...stock("AMZN"), cls: "border-orange-500/60 bg-orange-500/15 text-orange-300 hover:bg-orange-500/30", cfg: AMZN_TRACK_CFG, version: versionOf("AMZN", AMZN_TRACK_CFG), versionLabel: `v${TRACK_VERSION}`, versionDate: TRACK_VERSION_DATE, expiry: "haftalık", note: "AMZN: stop tamponu 0,2 ATR15 · kapanış konumu şartı yok · testere günde (VWAP 6+ kesişme) giriş yok · en yakın haftalık vade." },
  ...(Object.fromEntries(HUB_STOCKS.map((h) => [h, hubEngine(h)])) as Record<(typeof HUB_STOCKS)[number], EngineDef>),
};
