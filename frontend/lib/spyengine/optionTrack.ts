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
 * v3.40 (2026-12-16, kullanıcı talebi: "son tetik 1m'de daha hassas") — 1m ALIM: 5m TETİK yönü verir, emir tetik priminin %12
 *   altına LİMİT konur; 3 dakikada dolmazsa 3. dakikanın kapanışında piyasadan alınır (işlem KAÇIRILMAZ — yukarıdaki eski ölçümde
 *   zarar, dolmayan işlemlerin atlanmasından geliyordu). ÖLÇÜM (18 seans 1m, gerçek prime ayarlı IV, 194 işlem SPY+QQQ+IWM, +%20 TP):
 *   toplam −%1454 → −%182, TP isabeti %70 → %77; üç sembolde, dönemin iki yarısında ve 12:00 öncesi/sonrasında iyileşti; %8–15 ve
 *   2–4 dk komşu ayarların hepsi tetikte alıştan iyi. "1m yeşil mum dönüşünü bekle" daha zayıf/tutarsız kaldı → kullanılmadı.
 *   Yalnız ölçülen motorlarda (OPT_LIMIT_SYMS) ve 0DTE'de, OPT_LIMIT_FROM gününden itibaren; önceki kayıtlar değişmez.
 * v3.40 — GERÇEK PRİM: SPY kayıtları Tradier'ın 1m opsiyon işlem fiyatlarıyla yeniden hesaplanır (applyReal, src "tradier"); model primi
 *   gerçeğin belirgin altındaydı (16 Ara 11:50 693C: model 0,93 · gerçek 1,60). Diğer semboller ve eski günler model kalır.
 *
 * v3.42 (2026-12-16, KULLANICI KURALI: "yüzde 20 TP kuralı devam ediyor, diğerleri sadece panelde canlı yönlendirme") — ÇIKIŞ ÖNERİSİ:
 *   aşağıdaki süre/sıkışma kuralı kaydı KAPATMAZ ve sonucu DEĞİŞTİRMEZ; `cut` = önerinin verildiği an (bilgi). Sonuç: +%20 ya da takip sonu.
 *   Öneri kuralı (v3.41'de bir akşam kayıt kuralıydı, hiç işlem kapatmadı), prim +%20'ye değmediyse:
 *   · SPY — SÜRE: alıştan sonraki 20. dakikada çık (sıkışma yalnız uyarı).
 *   · QQQ/IWM (OPT_SMART_SYMS) — SIKIŞMA: son 12 dakikanın dayanak bandı 1,1 × 5m ATR'den darsa o dakikanın kapanışında çık (en erken
 *     12. dk). SÜRE: 20. dakikada son kapanmış 5m mum EMA8'in işlem tarafında değilse çık; lehteyse her 5m kapanışında yeniden
 *     bakılır, en geç 40. dakikada çıkılır.
 *   ÖLÇÜM (194 işlem, 18 seans 1m, alış v3.40 kuralıyla, işlem başına ort.; sona taşıma → düz 20 dk → akıllı çıkış):
 *     SPY +0,8 → +3,5 → +3,6 · QQQ +0,4 → +2,7 → +6,4 · IWM −3,9 → +4,2 → +6,4. SPY'de akıllı çıkış fayda etmedi (12:00 öncesi
 *     +2,4 → +0,6) ve 16 Ara 693C'yi (gerçek prim) 12:03'te −%8,5 ile kapatırdı; +%20 12:04'te geldi → SPY düz 20 dk. Komşu
 *   ayarlar (10–15 dk, 1,0–1,2 ATR) benzer. Denenip ÖNERİ YAPILMAYANLAR: +%10 görüp geri verince çık (+1,3…+2,0), 5m EMA8
 *   kapanışında çık (+1,6), ters 5m gövde (+0,7), 15m ters kapanış (+2,4), 10 dk süre (+1,5), prim stopu. "+%10–20 arasında takıldı,
 *   al" fark yaratmıyor (−0,1) → panelde seçenek olarak gösterilir (holdRead).
 *   OPT_CUT_FROM gününden itibaren, yalnız 0DTE SPY/QQQ/IWM; önceki kayıtlar değişmez.
 *
 * v3.52 (2026-12-18, KULLANICI KURALI: "3 dk'da limit dolmazsa 1m/5m/15m kontrol yapıp alsın, düşene giriş yapmasın · taşıdığı işlem
 *   +%30'a ulaşmadan yeni işlem açmasın") — iki kural, OPT_CHECK_FROM gününden, usesLimit motorlarında (0DTE SPY/QQQ/IWM):
 *   · 3. DAKİKA TEYİDİ (entryCheck): limit 3 dakikada dolmadıysa piyasadan almadan önce, 3. dakikanın kapanışında üç şart:
 *     son 1m mum işlem yönüne ters kapanmamış · fiyat oluşan 5m mumun (tetikten sonraki) açılışının · ve oluşan 15m mumun açılışının
 *     işlem tarafında (eşit dahil). Biri tutmazsa ALINMAZ (`skip`), kayıt arşive yazılmaz. Limit dolumu hiç değişmez (geri çekilme alımı).
 *   · TAŞIMA KAPISI (carryGate): takipte (bitmemiş ya da limit bekleyen) bir kontrat +%30'a değmeden yeni tetikte kontrat açılmaz.
 *     KAPALI (OPT_CARRY_FROM = null) — kullanıcı kararı bekliyor, aşağıdaki ölçüm iki dönemde ters çıktı.
 *   ÖLÇÜM A (194 işlem, 19 Kas–15 Ara 1m, 16 Ara motoru, IV gerçek prime ayarlı ×1,9, +%20 TP, toplam %):
 *     şimdiki (3. dk piyasa) −182, TP %77 · + 3. dk teyidi +332, TP %81 (atlanan 52 işlem piyasadan alınsaydı −514) ·
 *     + taşıma kapısı +520, TP %82 (engellenen 28 işlem −188). Teyit üç sembolde ve dönemin iki yarısında iyileşti (ilk yarı −30 → +123,
 *     ikinci −152 → +208). 15m şartı 1m+5m'ye bir şey eklemedi (aynı sonuç), kullanıcı istediği için durur.
 *     "Geçmezse 5. dakikaya kadar her dakika yeniden bak" daha kötü (−75) → kullanılmadı. Kapı +%20'de +371, +%40'ta +602.
 *   ÖLÇÜM B (92 işlem, 10–17 Ara, ŞİMDİKİ motor, aynı IV ayarı): şimdiki +421 · teyit +565 (SPY 221 → 282, QQQ 5 → 43, IWM 194 → 241) ·
 *     + kapı +325 — kapının engellediği 12 işlemin 12'si +%20 almış (v3.46 yeni 15m kapanış kuralından sonra taşıma üstüne gelen
 *     tetikler trend devamı). Teyit iki ölçümde de kârlı → açık; kapı kapalı.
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

import { isRthBar, nyClock, nyDateTimeToEpoch, nyParts, rthCloseMinOf, type Bar } from "./core";
import { bs, impliedVol, pickContract, realizedVol, yearsToExpiry, type OptSide } from "./optionPick";
import type { LadderExpiry } from "./optionFetch";
import type { TrackCfg, TrackStep, TrackTrade } from "./tracker";

/** +%20 TP (kullanıcı kuralı) */
export const OPT_TP_PCT = 0.2;
/** kovalama sınırı: canlı prim alış limitinin bu kadar üstündeyse alma, limite dönmesini bekle */
export const OPT_CHASE_PCT = 0.1;
/** bilgi amaçlı ek kâr seviyeleri — kaydedilir, başarı ölçütü +%20 kalır */
export const OPT_TP_MORE = [0.3, 0.4, 0.5] as const;
/** 1m alım: tetik priminin bu kadar altına limit · bu kadar dakika · dolmazsa piyasadan */
export const OPT_LIMIT_PCT = 0.12;
export const OPT_LIMIT_MIN = 3;
export const OPT_LIMIT_FROM = "2026-12-17";
export const OPT_LIMIT_SYMS: ReadonlySet<string> = new Set(["SPY", "QQQ", "IWM"]);
/**
 * v3.60 (2026-12-22, KULLANICI KARARI: "tetikte al") — SPY'da limit/3 dk bekleme ve 3. dakika teyidi YOK: alış tetik anında, o anki primle.
 *   Kural 17 Ara'da başlayınca 20 işlemin 16'sı 3 dk geç alınmıştı; 17–22 Ara SPY kayıtları da tetik alışıyla yeniden hesaplandı.
 *   ÖLÇÜM: gerçek 20 işlem iki yolda da ort. +%15,2 (19'u +%20) · model 221 işlem (SPY+QQQ+IWM) tetikte −%8,2, limit −%2,3, limit+teyit +%4,1.
 */
export const OPT_TRIGGER_SYMS: ReadonlySet<string> = new Set(["SPY"]);
export const usesLimit = (sym: string, date: string, dte: number) => dte === 0 && OPT_LIMIT_SYMS.has(sym) && !OPT_TRIGGER_SYMS.has(sym) && date >= OPT_LIMIT_FROM;
/** v3.52: 3. dakika teyidi (kayıtlarda bu günden) */
export const OPT_CHECK_FROM = "2026-12-21";
export const usesCheck = (sym: string, date: string, dte: number) => usesLimit(sym, date, dte) && date >= OPT_CHECK_FROM;
/** v3.52 taşıma kapısı: kâr eşiği · başlangıç günü — null = KAPALI (kullanıcı kararı bekliyor, ölçüm B'de zararlı) */
export const OPT_CARRY_PCT = 0.3;
export const OPT_CARRY_FROM = null as string | null;
export const usesCarry = (sym: string, date: string, dte: number) => OPT_CARRY_FROM != null && usesLimit(sym, date, dte) && date >= OPT_CARRY_FROM;
/** çıkış ÖNERİSİ (kaydı kapatmaz): süre sınırı · yön lehteyse en geç · sıkışma penceresi (dk) ve bandı (× 5m ATR) */
export const OPT_CUT_MIN = 20;
export const OPT_CUT_MAX = 40;
export const OPT_SMART_SYMS: ReadonlySet<string> = new Set(["QQQ", "IWM"]);
/** en geç çıkış anı (unix sn) */
export const cutCapOf = (r: { sym: string; cutAt?: number }) => (r.cutAt ?? 0) + (OPT_SMART_SYMS.has(r.sym) ? (OPT_CUT_MAX - OPT_CUT_MIN) * 60 : 0);
export const OPT_SQ_MIN = 12;
export const OPT_SQ_ATR = 1.1;
export const OPT_CUT_FROM = "2026-12-17";
export const usesCut = (sym: string, date: string, dte: number) => dte === 0 && OPT_LIMIT_SYMS.has(sym) && date >= OPT_CUT_FROM;
/** gerçek (Tradier) prim kaynağı olan motorlar — KULLANICI KURALI 2026-12-16: yalnız SPY (tradier.ts ile aynı) */
export const usesRealPrem = (sym: string) => sym === "SPY";
export const limitOf = (prem: number) => Math.max(0.01, Math.round(prem * (1 - OPT_LIMIT_PCT) * 100) / 100);
/** takip sonu (dk, NY): kapanıştan 5 dk önce — 15:55 (v3.51: erken kapanış günü 12:55) */
const trackEndMin = (date: string) => rthCloseMinOf(date) - 5;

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
export type CutWhy = "sıkışma" | "süre";

/** kayıt şeması/model sürümü — 1: zincir offset'li (hatalı, 3–7 Ara) · 2: günün sabit IV'si (motor stopunda STOP) · 3: STOP yok · 4: kaynak (by) — sayfa kaydı asıl */
export const OPT_REC_V = 4;

export interface OptRec {
  /** v3.98 Şef'in satışları (withChief) · carry: takip sonuna kadar taşınsaydı */ chief?: { n: number; sells: { t: number; clock: string; prem: number; n: number; why: string }[]; carry: number | null };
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
  /** "tradier" = gerçek 1m opsiyon fiyatı */
  src: "zincir" | "model" | "tradier";
  /** alış: limit dolumu / 3. dakikada piyasa (v3.40) ya da tetik mumunun kapanışı (önceki kayıtlar) */
  buy: OptEvent;
  /** v3.40: tetik anındaki prim · konan limit · alış biçimi */
  trig?: OptEvent;
  limit?: number;
  fill?: "limit" | "piyasa";
  /** emir bekliyor (limit dolmadı, 3 dk geçmedi) — arşive yazılmaz */
  pending?: boolean;
  /** v4.10 (withChief): tetik geldi, Şef henüz almadı */
  wait?: boolean;
  /** v3.52: ALINMADI — 3. dakika teyidi geçmedi ya da taşıma kapısı (an ve neden) — arşive yazılmaz */
  skip?: (OptEvent & { why: string; by: "teyit" | "kapı" }) | null;
  /** +%30 / +%40 / +%50'ye ilk değiş (v3.40; eski kayıtlarda yok → zirveden okunur: tpHit) */
  tps?: Record<"30" | "40" | "50", OptEvent | null>;
  /** çıkış önerisi (bilgi): 20. dakika (unix sn) · önerinin verildiği an ve nedeni */
  cutAt?: number;
  cut?: (OptEvent & { pct: number; why: CutWhy }) | null;
  /** çıkış önerisinin girdisi: alıştan sonraki kapanmış 5m mumlar [başlangıç, kapanış, EMA8, ATR5] */
  m5x?: [number, number, number, number][];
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
  /** sonuç (alış primine göre) — takip içinde TP: +0,20 · süre sınırında kapanış primi · yoksa takip sonu primi; açıkken null */
  resultPct: number | null;
  /** kullanıcı kararıyla elle düzeltilen sonuç (v3.78): sistemin asıl sonucu burada saklanır */
  fix?: { at: string; note: string; orig: { end: OptRec["end"]; cut?: OptRec["cut"]; cutAt?: number; resultPct: number | null } };
  updatedAt: number;
}

export const premAt = (side: OptSide, pick: Pick<OptPick, "strike" | "expiry" | "iv" | "offset">, S: number, t: number) =>
  Math.max(0.01, bs(side, S, pick.strike, yearsToExpiry(pick.expiry, t), pick.iv).price + pick.offset);

const f2s = (v: number) => v.toFixed(2).replace(".", ",");
const sPct = (v: number) => `${v < 0 ? "−" : "+"}%${Math.abs(Math.round(v * 100))}`;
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

/** prim yolunun bir parçası (1m; 1m yoksa 5m): lehte/aleyhte uç ve kapanış primi + dayanak */
interface PremSub { t: number; len: number; fav: number; adv: number; close: number; ufav: number; uadv: number; uclose: number; /** dayanak fiyatı biliniyor */ u: boolean }
type RecBase = Omit<OptRec, "buy" | "trig" | "limit" | "fill" | "pending" | "chaseMax" | "tpPrem" | "tp" | "tps" | "cutAt" | "cut" | "m5x" | "peak" | "low" | "end" | "status" | "resultPct" | "stopPrem" | "stop">;

/** `te` anında bilinen son kapanmış 5m mum; mum henüz gelmediyse "wait" (90 sn'den uzun süre gelmezse eldeki sonuncu) */
function m5xAt(m5x: OptRec["m5x"], te: number, nowSec: number): [number, number, number, number] | "wait" | null {
  const k = te - (te % 300) - 300;
  const last = (m5x ?? []).filter((b) => b[0] <= k).at(-1) ?? null;
  return (!last || last[0] < k) && nowSec - (k + 300) < 90 ? "wait" : last;
}
const favM5 = (side: OptSide, b: [number, number, number, number] | null) => !!b && (side === "CALL" ? b[1] > b[2] : b[1] < b[2]);

/** dayanak 1m mumu (açılış/kapanış) — mum başlangıcına göre */
export type U1 = (t: number) => { open: number; close: number } | undefined;
export interface EntryCheck { ok: boolean; why: string; facts: { k: string; ok: boolean }[] }
/**
 * v3.52 3. DAKİKA TEYİDİ: limit dolmadığında piyasadan almadan önce. `t0` = tetik anı (5m kapanışı), `last` = son kapanmış 1m mumun
 * başlangıcı. Son 1m mum işlem yönüne ters kapanmamış · fiyat oluşan 5m ve 15m mumun açılışının işlem tarafında (eşit dahil). Veri yoksa null.
 */
export function entryCheck(side: OptSide, u1: U1, t0: number, last: number): EntryCheck | null {
  const d = side === "CALL" ? 1 : -1, b = u1(last), o5 = u1(t0 - (t0 % 300))?.open, o15 = u1(t0 - (t0 % 900))?.open;
  if (!b || o5 == null || o15 == null) return null;
  const up = d > 0 ? "yukarı" : "aşağı", dn = d > 0 ? "aşağı" : "yukarı";
  const facts = [
    { k: d * (b.close - b.open) >= 0 ? `1m ${up}` : `1m ${dn} kapandı`, ok: d * (b.close - b.open) >= 0 },
    { k: d * (b.close - o5) >= 0 ? `5m ${up}` : `fiyat 5m açılışının ${d > 0 ? "altında" : "üstünde"}`, ok: d * (b.close - o5) >= 0 },
    { k: d * (b.close - o15) >= 0 ? `15m ${up}` : `fiyat 15m açılışının ${d > 0 ? "altında" : "üstünde"}`, ok: d * (b.close - o15) >= 0 },
  ];
  const bad = facts.filter((f) => !f.ok);
  return { ok: !bad.length, why: bad.map((f) => f.k).join(" · "), facts };
}

/** ALINMADI kaydı: alış ve sonuç alanları boş (yalnız tetik ve neden) */
function asSkip(r: OptRec, skip: NonNullable<OptRec["skip"]>): OptRec {
  const trig = r.trig ?? r.buy;
  const out: OptRec = { ...r, buy: trig, trig, tp: null, tps: { "30": null, "40": null, "50": null }, peak: null, low: null, end: null, status: "AÇIK", resultPct: null, skip };
  delete out.fill; delete out.cut; delete out.cutAt; delete out.m5x; delete out.pending;
  return out;
}

/**
 * v3.52 TAŞIMA KAPISI: tetik anında takipte olan (bitmemiş ya da limit bekleyen) bir kontrat henüz +%30'a değmediyse yeni kontrat
 * açılmaz. Sıra tetik saatine göre; alınmayan kayıt kapıyı tutmaz. Tek motorun tek günü verilir; sıra korunur.
 */
export function carryGate(recs: OptRec[]): OptRec[] {
  const kept: OptRec[] = [], out = new Map<string, OptRec>();
  const tOf = (r: OptRec) => (r.trig ?? r.buy).t;
  for (const r of [...recs].sort((a, b) => tOf(a) - tOf(b))) {
    const t = tOf(r);
    const k = !r.skip && usesCarry(r.sym, r.date, r.dte)
      ? kept.find((x) => (x.pending || !x.end || x.end.t > t) && !(x.tps?.["30"] && x.tps["30"].t <= t)) : undefined;
    if (k) {
      const trig = r.trig ?? r.buy, pk = k.peak && k.peak.t <= t ? k.peak.pct : null;
      out.set(r.id, asSkip(r, { ...trig, by: "kapı", why: `taşınan ${(k.trig ?? k.buy).clock} ${k.side} henüz +%${Math.round(OPT_CARRY_PCT * 100)}'a ulaşmadı${k.pending ? " (limit bekliyor)" : pk != null ? ` (zirve ${sPct(pk)})` : ""}` }));
      continue;
    }
    if (!r.skip) kept.push(r);
    out.set(r.id, r);
  }
  return recs.map((r) => out.get(r.id) ?? r);
}

/** Alışı (limit kuralı ya da tetik) ve kâr/zirve/dip olaylarını prim yolundan çıkarır — model ve gerçek prim için tek hesap. */
/** sayfada bir kez verilen çıkış önerisi — veri sonradan düzeltilse de geri alınmaz */
export interface CutLock { t: number; why: CutWhy }

function buildRec(base: RecBase, p: { trig: OptEvent; subs: PremSub[]; end: { t: number; reason: string; prem: number; under: number } | null; stopPrem: number; useLimit: boolean; useCut: boolean; m5x: NonNullable<OptRec["m5x"]>; lock?: CutLock | null; /** v3.52 3. dakika teyidi (dayanak 1m) */ u1?: U1 | null }): OptRec {
  const { trig, subs } = p;
  let buy = trig, from = 0, fill: OptRec["fill"], limit: number | undefined, pending = false, skip: OptRec["skip"] = null;
  // limit yalnız 1m yol varken uygulanabilir (5m mumda sıra bilinmez)
  if (p.useLimit && (!subs.length || subs[0].len === 60)) {
    limit = limitOf(trig.prem);
    const until = trig.t + OPT_LIMIT_MIN * 60;
    pending = true;
    for (let i = 0; i < subs.length; i++) {
      const x = subs[i];
      if (x.adv <= limit && x.t < until) { buy = ev(x.t + x.len / 2, limit, x.uadv); fill = "limit"; }
      else if (x.t + x.len >= until) {
        // v3.52: piyasadan almadan önce 3. dakika teyidi (veri yoksa eski kural: piyasadan)
        const c = p.u1 ? entryCheck(base.side, p.u1, trig.t, x.t) : null;
        if (c && !c.ok) skip = { ...ev(x.t + x.len, x.close, x.uclose), why: c.why, by: "teyit" };
        buy = ev(x.t + x.len, x.close, x.uclose); fill = "piyasa";
      }
      else continue;
      pending = false;
      from = i + 1; // dolduğu dakikanın devamı sayılmaz (sıra bilinmiyor)
      break;
    }
  }
  if (skip) {
    return asSkip({
      ...base, buy: trig, trig, chaseMax: r2(trig.prem * (1 + OPT_CHASE_PCT)), tpPrem: r2(trig.prem * (1 + OPT_TP_PCT)), tp: null, stopPrem: p.stopPrem, stop: null,
      peak: null, low: null, end: null, status: "AÇIK", resultPct: null, ...(limit != null ? { limit } : {}),
    }, skip);
  }
  const pct = (v: number) => v / buy.prem - 1;
  const tpPrem = r2(buy.prem * (1 + OPT_TP_PCT));
  let tp: OptEvent | null = null, peak: OptRec["peak"] = null, low: OptRec["low"] = null;
  const tps: NonNullable<OptRec["tps"]> = { "30": null, "40": null, "50": null };
  // dolduğu dakikanın sonundan sayılır
  const cutAt = p.useCut && !pending ? Math.ceil(buy.t / 60) * 60 + OPT_CUT_MIN * 60 : undefined;
  let cut: OptRec["cut"] = null, wait = false;
  const held: PremSub[] = [];
  const whyCut = (x: PremSub): CutWhy | null => {
    if (cutAt == null) return null;
    const te = x.t + x.len, m = (te - cutAt) / 60 + OPT_CUT_MIN;
    if (p.lock) return te >= p.lock.t ? p.lock.why : null;
    if (te >= cutCapOf({ sym: base.sym, cutAt })) return "süre";
    if (!OPT_SMART_SYMS.has(base.sym) || m < Math.min(OPT_SQ_MIN, OPT_CUT_MIN)) return null;
    const c = m5xAt(p.m5x, te, base.updatedAt);
    if (c === "wait") { wait = true; return null; }
    const w = held.slice(-OPT_SQ_MIN);
    if (c && w.length === OPT_SQ_MIN && w.every((y) => y.u && y.len === 60)) {
      const band = Math.max(...w.map((y) => Math.max(y.ufav, y.uadv))) - Math.min(...w.map((y) => Math.min(y.ufav, y.uadv)));
      if (band < OPT_SQ_ATR * c[3]) return "sıkışma";
    }
    return m >= OPT_CUT_MIN && !favM5(base.side, c) ? "süre" : null;
  };
  if (!pending) for (const x of subs.slice(from)) {
    const tm = x.t + x.len / 2;
    if (x.fav >= tpPrem) tp ??= ev(tm, tpPrem, x.ufav);
    for (const q of OPT_TP_MORE) {
      const k = String(Math.round(q * 100)) as keyof typeof tps, v = r2(buy.prem * (1 + q));
      if (!tps[k] && x.fav >= v) tps[k] = ev(tm, v, x.ufav);
    }
    if (!peak || x.fav > peak.prem) peak = { ...ev(tm, x.fav, x.ufav), pct: pct(x.fav) };
    if (!low || x.adv < low.prem) low = { ...ev(tm, x.adv, x.uadv), pct: pct(x.adv) };
    held.push(x);
    // aynı dakikada TP de geldiyse TP sayılır; takip sonu (15m dönüş) sınırla aynı ana denk gelirse takip sonu geçerli
    if (cutAt != null && !tp && !cut && !wait && !(p.end && p.end.t <= x.t + x.len)) {
      const why = whyCut(x);
      if (why) cut = { ...ev(x.t + x.len, x.close, x.uclose), pct: pct(x.close), why };
    }
  }
  const rp = (v: number) => Math.round(v * 1000) / 1000;
  if (cut) cut.pct = rp(cut.pct);
  const end = p.end && !pending ? { ...ev(p.end.t, p.end.prem, p.end.under), reason: p.end.reason, pct: rp(pct(p.end.prem)) } : null;
  let status: OptStatus = "AÇIK";
  let resultPct: number | null = null;
  if (tp) { status = "TP ALINDI"; resultPct = OPT_TP_PCT; }
  else if (end) { status = "KAPANDI"; resultPct = end.pct; }
  return {
    ...base, buy, chaseMax: r2(buy.prem * (1 + OPT_CHASE_PCT)), tpPrem, tp, stopPrem: p.stopPrem, stop: null,
    peak: peak ? { ...peak, pct: rp(peak.pct) } : null, low: low ? { ...low, pct: rp(low.pct) } : null,
    end, status, resultPct, trig, tps, ...(limit != null ? { limit } : {}), ...(fill ? { fill } : {}), ...(cutAt != null ? { cutAt, cut, m5x: p.m5x } : {}), ...(pending ? { pending } : {}),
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
  lock?: CutLock | null;
  /** v4.05 Boga simülasyonu: dönüş alımında da sabit fiyat stopu yok, yalnız 15m yön dönünce biter */ only15?: boolean;
}): OptRec {
  const { trade, pick } = p;
  const side = trade.side as OptSide;
  const d = side === "CALL" ? 1 : -1;
  const pr = (S: number, t: number) => premAt(side, pick, S, t);
  const buyT = trade.entryTime + 300;
  const useLimit = usesLimit(p.sym, p.date, pick.dte);

  const fineBy = new Map<number, Bar[]>();
  for (const f of p.fine ?? []) {
    if (f.time < buyT || f.time + 60 > p.nowSec) continue;
    const k = f.time - (f.time % 300);
    (fineBy.get(k) ?? fineBy.set(k, []).get(k)!).push(f);
  }
  const mk = (t: number, len: number, h: number, l: number, c: number): PremSub => {
    const tm = t + len / 2, fav = d > 0 ? h : l, adv = d > 0 ? l : h;
    return { t, len, fav: pr(fav, tm), adv: pr(adv, tm), close: pr(c, t + len), ufav: fav, uadv: adv, uclose: c, u: true };
  };
  const fineSubs = (k: number) => (fineBy.get(k) ?? []).sort((a, c) => a.time - c.time).map((f) => mk(f.time, 60, f.high, f.low, f.close));
  const subs: PremSub[] = [];
  let end: { t: number; reason: string; prem: number; under: number } | null = null;
  const bars = p.steps.filter((s) => !s.pre && s.t >= buyT && s.t + 300 <= p.nowSec);
  // T5_REV 15m yönü dönmeden girer: yön lehte dönene kadar bitiş = 5m kapanış stopun ötesinde
  let turned = trade.tag !== "T5_REV";
  for (const b of bars) {
    const tc = b.t + 300;
    if (b.side15 === d) turned = true;
    const fs = fineSubs(b.t);
    subs.push(...(fs.length >= 3 ? fs : [mk(b.t, 300, b.high, b.low, b.price)]));
    if (!turned && !p.only15 && d * (b.price - trade.stop0) <= 0) { end = { t: tc, reason: `dönüş bozuldu, ${trade.stop0.toFixed(2)} kırıldı`, prem: pr(b.price, tc), under: b.price }; break; }
    if (turned && b.side15 === -d) { end = { t: tc, reason: `15m yön ${d > 0 ? "aşağı" : "yukarı"} döndü`, prem: pr(b.price, tc), under: b.price }; break; }
    if (b.min + 5 >= trackEndMin(p.date) || (pick.dte === 0 && nyParts(tc).minutes >= rthCloseMinOf(p.date))) { end = { t: tc, reason: "seans sonu", prem: pr(b.price, tc), under: b.price }; break; }
  }
  // limit beklenirken ilk 5m mumun kapanması beklenmez: kapanmış 1m'ler hemen sayılır
  if (useLimit && !bars.length) subs.push(...fineSubs(buyT));

  const base: RecBase = {
    v: 4, id: `${p.date}|${trade.id}`, date: p.date, sym: p.sym, tradeId: trade.id, tag: trade.tag, side, dte: pick.dte,
    strike: pick.strike, expiry: pick.expiry, label: pick.label, iv: Math.round(pick.iv * 1000) / 1000, offset: pick.offset, src: pick.src,
    stopUnder: r2(trade.stop0), by: p.by ?? "page", updatedAt: p.nowSec,
  };
  const u1m = usesCheck(p.sym, p.date, pick.dte) && p.fine?.length ? new Map(p.fine.filter((f) => f.time + 60 <= p.nowSec).map((f) => [f.time, f])) : null;
  return buildRec(base, { trig: ev(buyT, pr(trade.entry, buyT), trade.entry), subs, end, stopPrem: r2(pr(trade.stop0, buyT)), useLimit, useCut: usesCut(p.sym, p.date, pick.dte), lock: p.lock,
    u1: u1m ? (t) => u1m.get(t) : null,
    m5x: p.steps.filter((s) => !s.pre && s.t >= trade.entryTime && s.t <= buyT + 3000 && s.t + 300 <= p.nowSec && s.ema8 != null && s.atr5 != null).map((s) => [s.t, s.price, s.ema8 as number, s.atr5 as number]),
  });
}

/** gerçek 1m opsiyon mumu: [t, o, h, l, c, hacim] (unix sn, mum başlangıcı) */
export type PremBar = [number, number, number, number, number, number];

/**
 * Model kaydını gerçek 1m opsiyon fiyatlarıyla yeniden hesaplar (yön, kontrat, tetik anı ve takip sonu motordan aynen kalır).
 * Tetik primi = tetikten önceki son 1m kapanış. Tetik ya da takip sonu civarında gerçek fiyat yoksa null → model kaydı kalır.
 */
export function applyReal(rec: OptRec, bars: PremBar[], nowSec: number, under?: Map<number, Bar>, lock?: CutLock | null): OptRec | null {
  const t0 = (rec.trig ?? rec.buy).t, S0 = (rec.trig ?? rec.buy).under;
  const prev = bars.filter((b) => b[0] < t0).at(-1);
  if (!prev || t0 - prev[0] > 300) return null;
  const endT = rec.end?.t ?? Infinity;
  const up = rec.side === "CALL";
  const subs: PremSub[] = [];
  for (const [t, , h, l, c] of bars) {
    if (t < t0 || t >= endT || t + 60 > nowSec) continue;
    const u = under?.get(t);
    subs.push({ t, len: 60, fav: h, adv: l, close: c, ufav: u ? (up ? u.high : u.low) : S0, uadv: u ? (up ? u.low : u.high) : S0, uclose: u?.close ?? S0, u: !!u });
  }
  const last = subs.at(-1);
  if (rec.end && (!last || endT - last.t > 600)) return null;
  const T0 = yearsToExpiry(rec.expiry, t0);
  const iv = impliedVol(rec.side, prev[4], S0, rec.strike, T0) ?? rec.iv;
  // eski olay alanları taşınmaz
  const { v, id, date, sym, tradeId, tag, side, dte, strike, expiry, label, stopUnder, by } = rec;
  return buildRec(
    { v, id, date, sym, tradeId, tag, side, dte, strike, expiry, label, iv: rec.iv, offset: 0, src: "tradier", stopUnder, by, updatedAt: nowSec },
    {
      trig: ev(t0, prev[4], S0), subs,
      end: rec.end ? { t: rec.end.t, reason: rec.end.reason, prem: last!.close, under: rec.end.under } : null,
      stopPrem: r2(bs(side, stopUnder, strike, T0, iv).price), useLimit: usesLimit(sym, date, dte), useCut: usesCut(sym, date, dte), m5x: rec.m5x ?? [], lock,
      u1: usesCheck(sym, date, dte) && under?.size ? (t) => { const u = under.get(t); return u && u.time + 60 <= nowSec ? u : undefined; } : null,
    },
  );
}

/** şu an çıkış önerisi var mı (öneri 5 dk ekranda kalır; sonrası normal yönlendirme) */
export const CUT_SHOW_SEC = 300;
export function cutDue(r: OptRec, nowSec: number): CutWhy | null {
  if (r.cutAt == null || r.tp || r.end) return null;
  if (r.cut) return nowSec < r.cut.t + CUT_SHOW_SEC ? r.cut.why : null;
  const cap = cutCapOf(r);
  if (nowSec >= cap) return nowSec < cap + CUT_SHOW_SEC ? "süre" : null;
  if (nowSec < r.cutAt) return null;
  const c = m5xAt(r.m5x, nowSec, nowSec);
  return c !== "wait" && !favM5(r.side, c) ? "süre" : null;
}

export interface HoldRead {
  state: "ÇIKIŞ ÖNERİSİ" | "SIKIŞIYOR" | "KÂRI ALABİLİRSİN" | "ZAYIFLADI" | "SÜRE UZADI" | "DEVAM";
  tone: "exit" | "warn" | "good" | "info";
  text: string;
  /** sıradaki karar anı (unix sn) */
  next: number;
  facts: { k: string; v: string; ok: boolean | null }[];
}

/**
 * Açık 0DTE kontratın canlı yönlendirmesi: 5m/15m mumların kapanış ve canlı hâli + son dakikaların bandı + primin zirveye uzaklığı.
 * Hepsi yönlendirmedir: kaydı ve sonucu değiştirmez, emir göndermez. ÇIKIŞ ÖNERİSİ ölçülmüş iki kuraldan gelir (cutDue).
 */
export function holdRead(p: { r: OptRec; prem: number | null; spot: number | null; m1: Bar[]; m5: Bar[]; nowSec: number }): HoldRead | null {
  const { r, nowSec, spot } = p;
  if (r.cutAt == null || r.tp || r.end) return null;
  const d = r.side === "CALL" ? 1 : -1;
  const from = r.cutAt - OPT_CUT_MIN * 60, heldMin = (nowSec - from) / 60;
  const last = (r.m5x ?? []).at(-1) ?? null;
  const gain = p.prem != null ? p.prem / r.buy.prem - 1 : null;
  const facts: HoldRead["facts"] = [];
  const closeOk = last ? favM5(r.side, last) : null;
  if (last) facts.push({ k: `5m kapanış ${nyClock(last[0] + 300)}`, v: `EMA8 ${last[1] >= last[2] ? "üstü" : "altı"}`, ok: closeOk });
  const liveOk = last && spot != null ? d * (spot - last[2]) > 0 : null;
  if (last && spot != null) facts.push({ k: "5m canlı", v: `EMA8 ${spot >= last[2] ? "üstü" : "altı"}`, ok: liveOk });
  // 15m mum: oluşan ve son kapanan (açılışına göre yön)
  const c15 = nowSec - (nowSec % 900);
  const open15 = p.m5.find((b) => b.time === c15)?.open ?? p.m1.find((b) => b.time === c15)?.open ?? null;
  const ok15 = open15 != null && spot != null && spot !== open15 ? d * (spot - open15) > 0 : null;
  const done15 = p.m5.filter((b) => b.time >= c15 - 900 && b.time < c15);
  if (done15.length === 3) {
    const o = done15[0].open, c = done15[2].close;
    facts.push({ k: `15m kapanış ${nyClock(c15)}`, v: c > o ? "yukarı" : c < o ? "aşağı" : "yatay", ok: c === o ? null : d * (c - o) > 0 });
  }
  if (open15 != null && spot != null) facts.push({ k: "15m canlı", v: spot > open15 ? "yukarı" : spot < open15 ? "aşağı" : "yatay", ok: ok15 });
  // sıkışma: son 12 dakikanın bandı (12 dk dolmadıysa eldeki)
  const w = p.m1.filter((b) => b.time >= from && b.time + 60 <= nowSec).slice(-OPT_SQ_MIN);
  const lim = last ? OPT_SQ_ATR * last[3] : null;
  const band = w.length >= 5 ? Math.max(...w.map((b) => b.high)) - Math.min(...w.map((b) => b.low)) : null;
  const tight = band != null && lim != null && band < lim;
  if (band != null && lim != null) facts.push({ k: `${w.length} dk bandı`, v: `${f2s(band)} / sınır ${f2s(lim)}`, ok: w.length < 8 ? null : !tight });
  const since = r.peak ? Math.max(0, Math.floor((nowSec - r.peak.t) / 60)) : null;
  if (r.peak && since != null) facts.push({ k: "Prim zirvesi", v: `${sPct(r.peak.pct)}, ${since} dk önce`, ok: r.peak.pct >= 0.1 ? since < 3 : null });

  const cap = cutCapOf(r), smart = OPT_SMART_SYMS.has(r.sym);
  /** öneri verildi ya da süresi geçti: bundan sonra yalnız 5m kapanışları izlenir */
  const past = !!r.cut || nowSec >= cap;
  const next5 = nowSec - (nowSec % 300) + 300;
  const next = past ? next5 : nowSec < r.cutAt ? r.cutAt : Math.min(cap, next5);
  const mk = (state: HoldRead["state"], tone: HoldRead["tone"], text: string): HoldRead => ({ state, tone, text, next, facts });
  const why = cutDue(r, nowSec);
  const tpTxt = `+%${Math.round(OPT_TP_PCT * 100)}`;
  if (why === "sıkışma") return mk("ÇIKIŞ ÖNERİSİ", "exit", `Fiyat ${OPT_SQ_MIN} dakikadır dar bantta sıkıştı. Çıkmayı düşün; karar senin.`);
  if (why) return mk("ÇIKIŞ ÖNERİSİ", "exit", nowSec >= cap ? `${smart ? OPT_CUT_MAX : OPT_CUT_MIN} dakikada ${tpTxt} gelmedi. Çıkmayı düşün; karar senin.` : `${OPT_CUT_MIN} dakika doldu ve son 5m kapanış yönü desteklemiyor. Çıkmayı düşün; karar senin.`);
  if (gain != null && gain >= 0.1 && heldMin >= 10 && since != null && since >= 3) return mk("KÂRI ALABİLİRSİN", "warn", `Kâr ${sPct(gain)} civarında takıldı, ${since} dakikadır yeni zirve yok. İstersen kârı al ya da stopu alışa çek.`);
  if (tight && w.length >= 8) return mk("SIKIŞIYOR", "warn", "Fiyat dar bantta, prim zamanla eriyor.");
  if (closeOk === false || (liveOk === false && ok15 === false)) return mk("ZAYIFLADI", "warn", past ? "Momentum işlem yönünde değil ve önerilen süre geçti." : `Momentum işlem yönünde değil. ${nyClock(next)}'ye kadar ${tpTxt} gelmezse çıkış önerisi gelir.`);
  if (past) return mk("SÜRE UZADI", "info", "Önerilen süre geçti ama yön hâlâ işlemle uyumlu.");
  if (nowSec >= r.cutAt) return mk("SÜRE UZADI", "good", `Son 5m kapanış yönü destekliyor. En geç ${nyClock(cap)}'de çıkış önerisi gelir.`);
  return mk("DEVAM", closeOk ? "good" : "info", "Yön işlemle uyumlu.");
}

/** kayıt bu kâr seviyesine (0,2 · 0,3 · 0,4 · 0,5) değdi mi; eski kayıtlarda saat bilinmez (zirveden) */
export function tpHit(r: OptRec, q: number): { clock: string | null } | null {
  if (q === OPT_TP_PCT) return r.tp ? { clock: r.tp.clock } : null;
  const e = r.tps?.[String(Math.round(q * 100)) as "30" | "40" | "50"];
  if (r.tps) return e ? { clock: e.clock } : null;
  return r.peak && r.peak.pct >= q ? { clock: null } : null;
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
  // +%20 / 30 / 40 / 50 için gereken dayanak (ikiye bölme, 15 dk sonra)
  const t15 = t0 + 900;
  for (const q of [OPT_TP_PCT, ...OPT_TP_MORE]) {
    const goal = p.buyPrem * (1 + q), n = Math.round(q * 100);
    let lo = p.spot, hi = p.spot * (1 + d * 0.1);
    if (pr(hi, t15) < goal) continue;
    for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if (pr(m, t15) >= goal) hi = m; else lo = m; }
    out.push({ key: `tp${n}`, label: `+%${n} TP`, under: r2(hi), prem: r2(goal), pct: q, note: "15 dk içinde" });
  }
  mk("h1", "+1R hedefi", p.h1, t0 + 1800, "30 dk içinde");
  if (p.h2 != null) mk("h2", "H2 (+2R) hedefi", p.h2, t0 + 2700, "45 dk içinde");
  const remMin = Math.max(0, rthCloseMinOf(nyParts(p.nowSec).ymd) - Math.max(nm0, 570));
  if (p.rv != null && p.rv > 0.03 && remMin >= 15) {
    const em = p.spot * p.rv * Math.sqrt(remMin / (252 * 390));
    mk("em", "Olağan en iyi (1σ)", p.spot + d * em, t0 + (remMin * 60) / 2, `seansın kalanında ±${em.toFixed(2)} (RV %${Math.round(p.rv * 100)}) — tavan değil, sık görülen hareket`);
  }
  mk("theta", "Yerinde sayarsa", p.spot, t0 + 1800, "30 dk sonra (zaman kaybı)");
  return out;
}

/* ---------------- v3.98 motor kaydı = Şef (SPY) ---------------- */
/** KULLANICI KURALI (2026-12-29): SPY'de motorun opsiyon kaydı Şef'in alış ve satışlarıyla aynıdır. Arşivdeki ham kayıt (zirve, +%30/40/50) değişmez, bu yalnız okurken eklenir. */
export const OPT_CHIEF_FROM = "2026-12-30";
/** v4.10 KULLANICI KURALI (2026-12-30): bu günden sonra Şef'in almadığı işlem motorun opsiyon kaydında da alınmış görünmez; Şef karar verene kadar "bekliyor"dur */
export const OPT_CHIEF_ONLY_FROM = "2026-12-31";
/** Şef'in hiç görmediği tetik: canlıda yoktu, veri sonradan düzelince motor geriye dönük buldu. v4.11'den beri tabloda gösterilmez */
export const CHIEF_NONE = "Şef bu tetikte işlem açmadı";
/** Şef tetiği en geç bu kadar sn içinde görür (followStore LATE_SEC + okuma payı) */
const CHIEF_SEE_SEC = 90;
export interface ChiefFill { side: OptSide; trigAt: number; manual?: boolean; buy: { t: number; prem: number; under: number | null; n: number } | null; sells?: { t: number; prem: number; n: number; why: string }[]; out: { t: number; prem: number; pct: number; under: number | null; why: string } | null; pass?: { t: number; why: string } | null }
/** items null: Şef'in kaydı henüz okunmadı */
export function withChief(r: OptRec, items: readonly ChiefFill[] | null, now = Math.floor(Date.now() / 1000)): OptRec {
  const t0 = (r.trig ?? r.buy).t, S0 = (r.trig ?? r.buy).under;
  if (r.sym !== "SPY" || r.date < OPT_CHIEF_FROM) return r;
  const only = r.date >= OPT_CHIEF_ONLY_FROM, wait = (): OptRec => (only ? { ...r, wait: true } : r);
  const f = items?.find((x) => !x.manual && x.side === r.side && x.trigAt === t0);
  if (!f) return !only || !items || now - t0 < CHIEF_SEE_SEC ? wait() : asSkip(r, { ...ev(t0, r.buy.prem, S0), why: CHIEF_NONE, by: "kapı" });
  if (f.pass) return asSkip(r, { ...ev(f.pass.t, r.buy.prem, S0), why: f.pass.why, by: "kapı" });
  if (!f.buy) return wait();
  const b = f.buy, rp = (v: number) => Math.round(v * 1000) / 1000, re = <T extends OptEvent & { pct: number }>(e: T | null) => (e ? { ...e, pct: rp(e.prem / b.prem - 1) } : null);
  const sells = (f.sells ?? []).map((s) => ({ t: s.t, clock: nyClock(s.t), prem: s.prem, n: s.n, why: s.why }));
  const first = sells.find((s) => s.prem >= b.prem * (1 + OPT_TP_PCT) - 0.005), pct = f.out ? rp(f.out.pct) : null;
  const tp = f.out && first ? { t: first.t, clock: first.clock, prem: first.prem, under: S0 } : null;
  return {
    ...r, buy: ev(b.t, b.prem, b.under ?? S0), fill: undefined, tpPrem: r2(b.prem * (1 + OPT_TP_PCT)), tp, peak: re(r.peak), low: re(r.low), cut: null, cutAt: undefined,
    end: f.out ? { ...ev(f.out.t, f.out.prem, f.out.under ?? S0), reason: f.out.why, pct: pct as number } : null,
    status: !f.out ? "AÇIK" : tp ? "TP ALINDI" : "KAPANDI", resultPct: pct, chief: { n: b.n, sells, carry: r.end?.pct ?? null },
  };
}
/** kaydın sonucu: Şef'li kayıtta kademelerin ortalaması; diğerlerinde +%20 ya da takip sonu. Açıksa null */
export const resultOf = (r: OptRec): number | null => (r.chief ? r.resultPct : r.tp ? OPT_TP_PCT : r.end?.pct ?? null);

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
