/**
 * BOGA ŞEF — karar kuralları (saf). v3.98 KULLANICI KURALI (2026-12-29): motorun kaydı, Şef, Boga simülasyonu, Sandbox ve Gerçek Hesap AYNI kuralla yürür.
 *  ALIŞ: motorun tetiği esastır, onay İŞLEMİ ENGELLEMEZ. Dört onaya bakılır (1m mum, 15m yön, VIX, önünde güçlü direnç/destek yok):
 *   en az 2'si uygunsa hemen alınır, değilse en çok 3 dk uygun an beklenir ve her durumda alınır. Hepsi tek seferde alınır.
 *   (Boga simülasyonu v4.05: motor adedi, dört kademede alınır — FOLLOW_CFG.rungs; tek zarar stopu 15m yön dönüşüdür.)
 *  TREND GÜNÜ (v4.06 simülasyon, v4.07 kullanıcı kararıyla Şef, Sandbox ve Gerçek Hesap da; motor işlemin yönünde trend günü derse): kâr koruma yok, sabırla beklenir;
 *   son kontrat hedefsiz, 15m yön dönene kadar taşınır; satış başlasa da dolmayan alış kademesi süre sonunda piyasadan alınır. Tek kontratta normal kural sürer.
 *  SATIŞ: 1 kontrat → +%20. Daha çok kontrat → kademeli: +%20, +%30, +%40, +%50 (artan kontrat yakın hedefe).
 *   KÂR KORUMA (kalanın hepsi satılır): +%5'ten başlayan basamaklar (lock), fiyat korunan kazanca inince beklemeden (v4.04) · 15m trend yokken 1m ters kapanış · 20 dk dolunca 15m trend yoksa ·
 *   dirençte/destekte 2 dk kalınca +%5, 5 dk kalınca +%2.
 *   15m yön dönünce ya da gün sonunda kalanın hepsi kapanır.
 */
import { bucketAggregate, ema, lastNum, nyDateTimeToEpoch, rsi, sessionVwap, isRthBar, type Bar } from "./core";
import type { OptSide } from "./optionPick";
import { zoneAhead, type Level, type Zone } from "./zones";

export const FOLLOW_CFG = {
  /** tek kontratın kâr hedefi */
  sysTp: 0.2,
  /** onay sayısı: 4 onaydan en az bu kadarı uygunsa beklenmez */
  minOk: 2,
  /** karar aralığı (sn) — kullanıcı kuralı */
  checkSec: 30,
  /** onay azsa en çok bu kadar beklenir, sonra yine alınır */
  waitSec: 180,
  /** KADEMELİ ALIŞ (yalnız Boga simülasyonu, v4.05 kullanıcı kararı 2026-12-30): tetik priminin bu kadar altı (0 = alış anında piyasadan); dolmayan kademe
   *  rungSec sonunda piyasadan. Gerçek hesabın kademeleriyle aynı (orderDesk.liveCfg) */
  rungs: [0, 0.04, 0.08, 0.12],
  rungSec: 120,
  /** VIX son ~15 dakikada işleme karşı bu kadar (%) oynadıysa alış durur (CALL'da yükseliş, PUT'ta düşüş) */
  vixPct: 1,
  /** KULLANICI KURALI (2026-12-25): aynı yönde açık işlem varken yenisi önerilmez. true = son kontrat taşınırken de (v3.74); false = yalnız son kontrat taşınırken izin (v3.75, kullanıcı kararı).
   *  Ölçüm (motor adedi, 22 Eki–24 Ara): sınırsız 135 işlem +$33958 · false 110 işlem +$31275 · true 48 işlem +$11636 */
  carryBlocks: false,
  /** birden çok kontratta kademeli satış hedefleri (ortalama alışa göre) */
  targets: [0.2, 0.3, 0.4, 0.5],
  /** "trend onaylıyor" yazısı için okuma payı */
  strong: 0.7,
  /** DİRENÇ: yönün önünde bu kadar ATR5 içinde en az zoneN bağımsız seviye üst üste ise güçlü bölgedir */
  zoneAtr: 0.5,
  zoneN: 2,
  /** bölgenin hemen arkasındaki seviyeler (aralık ≤ chainAtr) de bölgeye katılır, en çok chainMax ATR5 uzağa kadar */
  chainAtr: 0.35,
  chainMax: 1.5,
  /** kırılım sayılması için 1m kapanış bölgeyi bu kadar ATR5 aşmalı (birkaç sentlik sahte kırılım sayılmaz) */
  breakAtr: 0.15,
  /** alıştan sonra güçlü bölgenin önünde bu kadar kalan işlem takılmıştır: kâr stuckPct olunca kapatılır */
  stuckSec: 300,
  stuckPct: 0.02,
  /** KULLANICI DERSİ (2026-12-25, 24 Ara 10:15 CALL 740: +%8 gördü, 740 direncini geçemedi, −%92 bitti): güçlü bölgenin önünde toplam 2 dk kalan
   *  işlem +%5'te kapatılır, +%10 beklenmez. Ölçüm (110 işlem, motor adedi, çoğu model prim): +$31275 → +$31341, birkaç işlem değişti (fark yok sayılır);
   *  her işlemi +%5'te kapatmak +$7975, bölge görür görmez kapatmak +$29710 → yalnız 2 dk şartıyla */
  zoneSec: 120,
  zonePct: 0.05,
  /** KÂR KORUMA (v3.84 basamakları + v3.92 koruması TEK kural oldu, KULLANICI KURALI 2026-12-28: "+%5'ten başlat, çakışmasın, kâr taşıma potansiyeli kalsın"):
   *  [görülen en iyi kazanç, korunan kazanç]. v4.04 KULLANICI KURALI (2026-12-30: "koruma devreye girince tüm pozisyonları kârda kapatsın, trend takibi
   *  beklemesin"): fiyat korunan kazanca indiği anda kalanın hepsi satılır; 10 dk ve 15m trend şartı yok. Kural ölçülmedi. */
  lock: [[0.05, 0.02], [0.1, 0.05], [0.15, 0.1], [0.2, 0.1], [0.3, 0.17], [0.5, 0.3], [0.8, 0.5], [1.2, 0.8]],
  /** 15m yön bozukken ilk basamağı görmüş işlem, 1m mum ters kapanınca beklemeden satılır. maxSec dolunca 15m yön yoksa kapatılır (kâr şartı yok).
   *  Ölçüm (43 gün, 22 Eki–24 Ara, çoğu model prim): 1 kontrat korumasız +$8973 (kazanan %59, artı gün 24)
   *  → +$6407 (%79, 31); motor adedi +$31341 (28) → +$28583 (29). Tepeye bakmadan 10 dk'da satmak +$4847, eski ve yeni kural üst üste +$2032, 5 dk beklemek +$3975, eşikleri tepeye yaklaştırmak +$4690.
   *  Zarara dönmüşken satmak kazananı %50'ye düşürüyor → keep şartı */
  protect: { keep: 0.01, maxSec: 1200 },
} as const;

export interface TfRead { tf: "1m" | "5m" | "15m"; candle: number; ema: number; vwap: number; rsi: number; rsiVal: number | null }
export interface FollowRead { tfs: TfRead[]; vix: number; /** işlem yönünü onaylayan okuma sayısı ve toplam */ yes: number; no: number; total: number; score: number }

const sign = (v: number, eps = 0) => (v > eps ? 1 : v < -eps ? -1 : 0);

function readTf(tf: TfRead["tf"], bars: Bar[], vwap: number | null): TfRead {
  const c = bars.map((b) => b.close), l = bars.at(-1), px = l?.close ?? 0;
  const e8 = lastNum(ema(c, 8)), e20 = lastNum(ema(c, 20)), r = rsi(c, 14), r0 = r.at(-1) ?? null, r1 = r.at(-2) ?? null;
  return {
    tf, candle: l ? sign(l.close - l.open) : 0, vwap: vwap == null ? 0 : sign(px - vwap),
    ema: e8 == null || e20 == null ? 0 : px > e8 && e8 > e20 ? 1 : px < e8 && e8 < e20 ? -1 : 0,
    rsi: r0 == null || r1 == null ? 0 : r0 > 50 && r0 >= r1 ? 1 : r0 < 50 && r0 <= r1 ? -1 : 0, rsiVal: r0 == null ? null : Math.round(r0),
  };
}

/** m1: son mumu oluşan mum olan 1m seri (birkaç gün); vixMove: VIX'in son ~15 dakikadaki değişimi % (yoksa null) */
export function readFollow(m1: Bar[], side: OptSide, vixMove: number | null): FollowRead {
  const d = side === "CALL" ? 1 : -1, rth = m1.slice(-2400).filter(isRthBar).slice(-900), vw = lastNum(sessionVwap(rth));
  const tfs = [readTf("1m", rth.slice(-120), vw), readTf("5m", bucketAggregate(rth, 5), vw), readTf("15m", bucketAggregate(rth, 15), vw)];
  const vix = vixMove == null ? 0 : sign(vixMove, 0.3);
  // VWAP her dilimde aynıdır, bir kez sayılır; VIX ters yönlüdür (düşerse yükselişi onaylar)
  const all = [...tfs.flatMap((t) => [t.candle, t.ema, t.rsi]), tfs[0].vwap, -vix].map((v) => v * d);
  const yes = all.filter((v) => v > 0).length, no = all.filter((v) => v < 0).length, total = all.length - (vixMove == null ? 1 : 0);
  return { tfs, vix, yes, no, total, score: yes / total };
}

/** Alış anı okuması. m15: fiyat, 15m EMA20 ve günün VWAP'ının işlem tarafında mı (motorun 15m yön tanımı, oluşan mumla) · c1: son KAPANAN 1m mumun
 *  işlem yönüne göre rengi (+1 lehte, −1 ters) ve kapanış anı · vix: VIX'in son ~15 dk değişimi % (veri yoksa null) */
export interface EntryRead { m15: boolean | null; c1: { t: number; d: number } | null; vix: number | null }
export function readEntry(m1: Bar[], side: OptSide, now: number, vixMove: number | null): EntryRead {
  const d = side === "CALL" ? 1 : -1, rth = m1.slice(-2400).filter(isRthBar).slice(-900), l = rth.filter((b) => b.time + 60 <= now).at(-1), px = rth.at(-1)?.close ?? null;
  const e20 = lastNum(ema(bucketAggregate(rth, 15).map((b) => b.close), 20)), vw = lastNum(sessionVwap(rth));
  return { m15: px == null || e20 == null || vw == null ? null : (px - e20) * d > 0 && (px - vw) * d > 0, c1: l ? { t: l.time + 60, d: sign(l.close - l.open) * d } : null, vix: vixMove };
}

const vixText = (e: EntryRead | null | undefined) => (e?.vix == null ? "VIX ölçülemedi" : Math.abs(e.vix) < 0.05 ? "VIX yatay" : `VIX ${e.vix > 0 ? "+" : "−"}%${Math.abs(e.vix).toFixed(1).replace(".", ",")}`);
/** alışı durduran sebep; yoksa null. Okuma gelmediyse durdurmaz · rev: dipten/tepeden dönüş alımı (T5_REV) — 15m yönü henüz dönmemiştir, aranmaz */
export function gateOf(e: EntryRead | null | undefined, side: OptSide, rev = false): string | null {
  const why = [e?.m15 === false && !rev ? "15m yön bozuldu" : "", e?.vix != null && e.vix * (side === "CALL" ? 1 : -1) >= FOLLOW_CFG.vixPct ? `${vixText(e)}, işleme karşı` : ""].filter(Boolean);
  return why.length ? why.join(" · ") : null;
}
/** alış anı özeti: "15m yön korunuyor · VIX −%0,4" */


/** brk: 1m mum bunun ötesinde kapanınca bölge kırılmış sayılır */
export interface StrongZone extends Zone { brk: number }
/** Yönün önündeki güçlü direnç (CALL) / destek (PUT); yoksa null. atr5: 5m ATR */
export function strongZone(levels: Level[], px: number, side: OptSide, atr5: number): StrongZone | null {
  const C = FOLLOW_CFG, d = side === "CALL" ? 1 : -1, z = zoneAhead(levels, px, d, C.zoneAtr * atr5, 0);
  if (!z || z.n < C.zoneN) return null;
  const out: StrongZone = { ...z, brk: 0, levels: [...z.levels] };
  for (const l of levels.filter((x) => (x.px - (d > 0 ? z.hi : z.lo)) * d > 0).sort((a, b) => (a.px - b.px) * d)) {
    const top = d > 0 ? out.hi : out.lo;
    if ((l.px - top) * d > C.chainAtr * atr5 || (l.px - px) * d > C.chainMax * atr5) break;
    if (d > 0) out.hi = l.px; else out.lo = l.px;
    out.levels.push(l); out.n++;
  }
  out.brk = Math.round(((d > 0 ? out.hi : out.lo) + d * C.breakAtr * atr5) * 100) / 100;
  return out;
}

export type FollowPhase = "HAZIRLAN" | "KIRILIM" | "BEKLE" | "TUT" | "TAŞI" | "BİTTİ";
export type FollowStep = "HAZIRLAN" | "KIRILIM" | "PAS" | "BEKLE" | "AL" | "TUT" | "KISMİ" | "TAŞI" | "SAT";
/** kademeli alış satırı; at/px dolunca yazılır */
export interface FollowRung { off: number; n: number; limit: number; at: number | null; px: number | null }
/** satış hedefi; at/px satılınca yazılır */
export interface FollowTarget { pct: number; n: number; at: number | null; px: number | null }
export interface FollowEvent { t: number; step: FollowStep; prem: number | null; under: number | null; text: string }
export interface Follow {
  id: string; date: string; side: OptSide; strike: number; expiry: string; occ: string; qty: number;
  /** motor işlem kimliği ve tetik mumunun kapanışı (otomasyon için) */ src?: string; close?: number;
  /** tetik anı (5m mum kapanışı) */ trigAt: number; /** tetik anındaki satıcı fiyatı */ trig: number | null;
  phase: FollowPhase; low: number | null; lowAt: number | null; dip: boolean; prev: number | null;
  /** prem = ortalama alış · n = alınan kontrat */
  buy: { t: number; prem: number; under: number | null; why: string; n: number } | null;
  /** kademeli alış (2+ kontrat) */ rungs?: FollowRung[] | null; /** v4.05: bu işlem kademeli alınır (yalnız Boga simülasyonu) */ ladder?: boolean; /** v4.06 trend günü kuralları; bir kez açılınca işlem bitene kadar kalır */ trend?: boolean;
  /** kısmi ve son satışlar */ sells?: { t: number; prem: number; n: number; why: string }[];
  /** satış hedefleri (ilk satışta kurulur) */ targets?: FollowTarget[] | null;
  hi: number; lo: number;
  /** işlem bitti: prem = ortalama satış */ out: { t: number; prem: number; pct: number; under: number | null; why: string } | null;
  /** tetikte yönün önünde duran güçlü bölge: kırılmadan alınmaz */ zone?: StrongZone | null;
  /** alıştan sonra güçlü bölgenin önünde geçen süre (sn) */ stuck?: number;
  /** alınmadan bırakıldıysa; open: aynı yönde açık işlem vardı, hiç önerilmedi */ pass?: { t: number; why: string; open?: boolean } | null;
  /** son karar anı (30 sn aralık) */ checkAt: number;
  say: string; events: FollowEvent[];
  /** v3.84 yalnız simülasyon (simDesk.ts): bu kazançta hepsi satılır (null = Şef'in kademeleri) */ tp?: number | null;
  /** açık kâr koruma basamakları (FOLLOW_CFG.lock'un ilk sayıları); yok = hepsi, boş = kapalı */ lock?: readonly number[]; /** görülen en iyi kazanç ve anı (kâr koruma için) */ pk?: number; pkAt?: number; /** v4.03: görülen kesin en iyi kazanç · fiyat korunan kazancın altında ilk ne zaman okundu */ top?: number; cutAt?: number | null;
  /** v3.98 emir masalarının izi: aynı alış, bütün kademeler açık. Masanın adedi Şef'inkinden farklı olabilir (hedefleri kendi kâr al emirleri satar);
   *  kâr koruma, süre ve 15m dönüşü satışını masalar buradan okur (deskOut) */ desk?: Follow;
  /** v4.07: aynı izin trend günü kurallı hâli; 2+ kontratlı masalar buna, tek kontratlılar `desk`e bakar */ run?: Follow;
  /** dipten/tepeden dönüş alımı (T5_REV) */ rev?: boolean;
  /** motorun önerdiği adet */ mq?: number; /** elle alındı */ manual?: boolean;
  /** girişteki deneyim notu (experienceStore.ts): yalnız bilgi */ exp?: { v: "İYİ" | "ZAYIF" | "NÖTR" | "YOK"; text: string } | null;
  /** alış anındaki piyasa nabzı (pulseStore.ts): yalnız bilgi */ pulse?: { v: "DESTEKLİYOR" | "KARIŞIK" | "TERS"; text: string } | null;
}

const usd = (v: number) => `$${v.toFixed(2).replace(".", ",")}`;
export const fmtPct = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(Math.round(v * 100))}`;

export const newFollow = (x: Pick<Follow, "id" | "date" | "side" | "strike" | "expiry" | "occ" | "qty" | "trigAt" | "src" | "close" | "rev">): Follow =>
  ({ ...x, trig: null, phase: "BEKLE", low: null, lowAt: null, dip: false, prev: null, buy: null, rungs: null, sells: [], targets: null, hi: 0, lo: 0, out: null, checkAt: 0, say: "", events: [] });

export interface FollowTick { /** alış anı okuması */ entry?: EntryRead | null; t: number; bid: number; ask: number; under: number | null; read: FollowRead | null; /** gün sonu ya da motorun işlemi bitirdiği an */ endAt: number; /** son KAPANAN 1m mumun kapanışı */ c1?: number | null; /** şu an yönün önündeki güçlü bölge */ ahead?: StrongZone | null }


/** Şef alınca açılan masa izi */
export const deskOf = (f: Follow): Follow => ({ ...f, qty: FOLLOW_CFG.targets.length, buy: f.buy && { ...f.buy, n: FOLLOW_CFG.targets.length }, sells: [], targets: splitTargets(FOLLOW_CFG.targets.length), events: [], desk: undefined, run: undefined, trend: undefined });
/** masalarda kalanın satılacağı an ve nedeni; many: masada 2+ kontrat var (trend günü kuralı işler) */
export const deskOut = (f: Follow, many: boolean) => ((many ? f.run : null) ?? f.desk ?? f).out;

/** elde kalan kontrat */
export const heldOf = (f: Follow) => (f.buy?.n ?? 0) - (f.sells ?? []).reduce((a, s) => a + s.n, 0);
/** işlemin toplam sonucu ($): satılanlar + eldekinin o anki satış değeri; fiyat yoksa null */
export function gainOf(f: Follow, bid: number | null | undefined): number | null {
  if (!f.buy) return 0;
  const h = heldOf(f);
  if (h > 0 && !bid) return null;
  return ((f.sells ?? []).reduce((a, s) => a + s.prem * s.n, 0) + h * (bid ?? 0) - f.buy.prem * f.buy.n) * 100;
}
/** bu yönde yeni işlem önerilmesini engelleyen açık işlem */
export const openOn = (items: readonly Follow[], side: OptSide, self?: Follow) => items.find((x) => x !== self && x.side === side && !!x.buy && !x.out && (FOLLOW_CFG.carryBlocks || heldOf(x) > 1 || !x.sells?.length));
/** aynı yönde açık işlem var: alınmadan kapatılır */
export function passOpen(f: Follow, by: Follow, t: number): Follow {
  const why = `Açık ${by.side} ${by.strike} var, yeni ${f.side} alınmaz`;
  f.pass = { t, why, open: true }; f.phase = "BİTTİ"; f.say = why;
  f.events.push({ t, step: "PAS", prem: null, under: null, text: why });
  return f;
}
/** v3.95 KULLANICI KURALI (2026-12-29'dan, 0DTE): 12:00'ye kadar (12:00 dakikası dahil) alış yapmadıysa o gün yeni alış yok */
export const NOON_STOP = { from: "2026-12-29", min: 720, why: "12:00'ye kadar işlem açılmadı, bugün yeni işlem yok" } as const;
export const noonShut = (date: string, boughtAt: readonly number[], now: number): boolean => {
  const end = nyDateTimeToEpoch(date, NOON_STOP.min + 1);
  return date >= NOON_STOP.from && now >= end && !boughtAt.some((t) => t < end);
};
/** Şef bu gün 12:00'ye kadar alış yaptı mı (motorun 12:00 kuralı da buna bakar, chiefNoon.ts) */
export const boughtByNoon = (date: string, items: readonly Follow[]): boolean => items.some((f) => !!f.buy && f.trigAt < nyDateTimeToEpoch(date, NOON_STOP.min + 1));
export function passNoon(f: Follow, t: number): Follow {
  f.pass = { t, why: NOON_STOP.why }; f.phase = "BİTTİ"; f.say = NOON_STOP.why;
  f.events.push({ t, step: "PAS", prem: null, under: null, text: NOON_STOP.why });
  return f;
}
/** n kontratın satış planı: 1 kontrat +%20; daha çoğu +%20…+%50 kademelerine bölünür, artan yakın hedefe. above: yalnız bu kazancın üstündeki hedefler */
export function splitTargets(n: number, above = -1): FollowTarget[] {
  const all = FOLLOW_CFG.targets.filter((pct) => pct > above), use = all.length ? all : FOLLOW_CFG.targets.slice(-1);
  return (n <= 1 ? use.slice(0, 1) : use).map((pct, i, a) => ({ pct, n: Math.floor(n / a.length) + (i < n % a.length ? 1 : 0), at: null, px: null })).filter((x) => x.n > 0);
}

const splitRungs = (n: number, trig: number): FollowRung[] =>
  FOLLOW_CFG.rungs.map((off, i, a) => ({ off, n: Math.floor(n / a.length) + (i < n % a.length ? 1 : 0), limit: Math.round(trig * (1 - off) * 100) / 100, at: null, px: null })).filter((r) => r.n > 0);
const waitingRungs = (f: Follow) => (f.rungs ?? []).filter((r) => r.at == null);
/** trend günü kuralları geçerli mi: tek kontratta ve elle seçilen kâr hedefinde normal kural sürer */
const runs = (f: Follow) => !!f.trend && f.qty > 1 && !f.tp;
/** trend günü kurallarını açar: son kontrat hedefsiz kalır */
export function trendOn(f: Follow): void {
  if (f.trend) return;
  f.trend = true;
  if (f.buy && runs(f)) replan(f, f.pk ?? -1);
}
/** satış başlayınca bekleyen alış kademeleri düşer (trend günü değilse), satış planı alınan adede göre kurulur */
function dropRungs(f: Follow): void {
  if (!f.buy || !waitingRungs(f).length) return;
  f.rungs = (f.rungs ?? []).filter((r) => r.at != null); f.qty = f.buy.n; f.targets = splitTargets(f.qty);
}

const px2 = (v: number) => v.toFixed(2).replace(".", ",");
/** "740,00–740,24 direnci (740 yuvarlak, pivot R2, 1.12 zirvesi)" */
export const zoneText = (z: Zone, side: OptSide) => `${z.hi - z.lo < 0.005 ? px2(z.hi) : `${px2(z.lo)}–${px2(z.hi)}`} ${side === "CALL" ? "direnci" : "desteği"} (${z.levels.map((l) => l.text).slice(0, 4).join(", ")})`;

/** elde kalanın tamamını satar, işlemi bitirir */
export function closeFollow(f: Follow, k: Pick<FollowTick, "t" | "under">, prem: number, why: string): FollowEvent {
  const buy = f.buy as NonNullable<Follow["buy"]>, sells = (f.sells ??= []), n = heldOf(f), part = sells.length > 0;
  sells.push({ t: k.t, prem, n, why });
  const avg = sells.reduce((a, s) => a + s.prem * s.n, 0) / buy.n, pct = avg / buy.prem - 1;
  f.out = { t: k.t, prem: avg, pct, under: k.under, why }; f.phase = "BİTTİ";
  const e: FollowEvent = { t: k.t, step: "SAT", prem, under: k.under, text: `${part ? "Kalan " : ""}${n} kontrat ${usd(prem)} (${fmtPct(prem / buy.prem - 1)}) · ${why}${part ? ` · işlem toplamı ${fmtPct(pct)}` : ""}` };
  f.events.push(e); f.say = e.text;
  return e;
}

/** kâr korumanın şu an koruduğu kazanç; basamağa gelinmediyse null. lock yok = bütün basamaklar */
export function lockAt(lock: readonly number[] | undefined, pk: number | null | undefined): number | null {
  let v: number | null = null;
  for (const [a, b] of FOLLOW_CFG.lock) if ((!lock || lock.includes(a)) && (pk ?? -1) >= a - 1e-9) v = b;
  return v;
}
/** Kâr koruma: tepeyi günceller; fiyat korunan kazanca inince satış nedeni döner. Kârdayken hemen; fiyat bir anda zararı gösteriyorsa bozuk kotasyon
 *  olmadığı sonraki okumada (~3 sn) teyit edilir. Şef ve gerçek hesapta elle alınan pozisyon ortak. */
export function hardCut(x: { pk?: number; top?: number; cutAt?: number | null }, lock: readonly number[] | undefined, g: number, now: number): string | null {
  x.top = Math.max(x.top ?? x.pk ?? g, g);
  const v = lockAt(lock, x.top);
  if (v == null || g > v + 1e-9) { x.cutAt = null; return null; }
  if (g <= 0 && x.cutAt == null) { x.cutAt = now; return null; }
  return g > 0 || now > (x.cutAt ?? now) ? `kâr koruma (en iyi ${fmtPct(x.top)}): +%${Math.round(v * 100)} seviyesine indi` : null;
}
/** ekrandaki "korunan kâr" sözü */
export function lockText(f: Follow): string {
  if (runs(f)) return "trend günü: 15m yön dönene kadar tutulur";
  const v = lockAt(f.lock, f.top ?? f.pk);
  return v == null ? "" : `korunan kâr +%${Math.round(v * 100)}, buraya inerse hepsi satılır`;
}


/** Kâr koruma ve süre sınırı: kalanın hepsi satılır. Okuma yoksa trend bozuldu sayılmaz. */
export function protectSell(f: Follow, k: FollowTick, g: number): string | null {
  if (!f.buy) return null;
  const C = FOLLOW_CFG, P = C.protect, e = k.entry, flat = e?.m15 === false, pk = f.top ?? f.pk ?? g, v = lockAt(f.lock, pk), best = fmtPct(pk);
  if (v != null && g >= P.keep - 1e-9 && flat && e?.c1 && e.c1.t > f.buy.t && e.c1.d < 0) return `kâr koruma (en iyi ${best}): 15m trend yok, 1m mum ters kapandı`;
  if (flat && k.t - f.buy.t >= P.maxSec) return `${P.maxSec / 60} dk doldu, 15m trend yok`;
  const z = f.zone, stuck = f.stuck ?? 0;
  if (z && stuck >= C.stuckSec && g >= C.stuckPct) return `${zoneText(z, f.side)} önünde takıldı, kâra geçince kapatıldı`;
  if (z && stuck >= C.zoneSec && g >= C.zonePct) return `${zoneText(z, f.side)} geçilemedi, +%${Math.round(C.zonePct * 100)}'te kapatıldı`;
  return null;
}

/** ESNEK ONAY: dört okumadan kaçı işlem yönünü destekliyor. Yalnız alış anını en çok waitSec geciktirir, işlemi engellemez. */
export function confirmOf(f: Pick<Follow, "side" | "rev">, e: EntryRead | null | undefined, ahead: StrongZone | null | undefined): { ok: number; text: string } {
  const d = f.side === "CALL" ? 1 : -1, list: [string, boolean][] = [
    ["1m", !!e?.c1 && e.c1.d > 0], ["15m", !!f.rev || e?.m15 === true],
    ["VIX", e?.vix == null || e.vix * d < FOLLOW_CFG.vixPct], [f.side === "CALL" ? "direnç" : "destek", !ahead],
  ];
  const ok = list.filter((x) => x[1]).length;
  return { ok, text: `onay ${ok}/${list.length}: ${list.map(([n, y]) => `${n} ${y ? "✓" : "✗"}`).join(" ")}` };
}

/** kalan kontratın satış planı: seçilmiş tek hedef ya da kademeler */
export const planOf = (f: Follow): FollowTarget[] => (f.tp ? [{ pct: f.tp, n: heldOf(f) || f.qty, at: null, px: null }] : (f.targets ?? splitTargets(f.qty)).filter((x) => x.at == null));

/** Her fiyatta çağrılır. Alış, satış hedefleri ve kâr koruma anında; ekran yazısı ve direnç süresi 30 sn'de bir. f'yi günceller, yeni adım varsa döndürür. */
export function stepFollow(f: Follow, k: FollowTick): FollowEvent | null {
  const C = FOLLOW_CFG;
  const ev = (step: FollowStep, prem: number, text: string) => { const e = { t: k.t, step, prem, under: k.under, text }; f.events.push(e); f.say = text; return e; };
  if (f.phase === "BİTTİ" || f.phase === "HAZIRLAN") return null;

  if (!f.buy) {
    const first = f.trig == null, c = confirmOf(f, k.entry, k.ahead), left = C.waitSec - (k.t - f.trigAt);
    if (first) { f.trig = f.prev = k.ask; f.checkAt = k.t; }
    if (k.ask < (f.low ?? Infinity)) { f.low = k.ask; f.lowAt = k.t; }
    if (k.t >= k.endAt) { f.pass = { t: k.t, why: "Alış olmadan motor işlemi bitirdi" }; f.phase = "BİTTİ"; return ev("PAS", k.ask, f.pass.why); }
    if (c.ok < C.minOk && left > 0) {
      if (first) return ev("BEKLE", k.ask, `Tetik geldi, ${c.text}. Uygun an bekleniyor, en geç ${C.waitSec / 60} dk içinde alınır`);
      f.say = `Prim ${usd(k.ask)} · ${c.text}. En geç ${Math.ceil(left)} sn içinde alınır`;
      return null;
    }
    const why = c.ok >= C.minOk ? c.text : `${C.waitSec / 60} dk doldu, ${c.text}`;
    let n = f.qty;
    if (f.ladder && f.qty > 1) {
      f.rungs = splitRungs(f.qty, f.trig as number); n = 0;
      for (const [i, r] of f.rungs.entries()) if (!i || k.ask <= r.limit) { r.at = k.t; r.px = k.ask; n += r.n; }
    }
    const rest = waitingRungs(f);
    f.buy = { t: k.t, prem: k.ask, under: k.under, why, n };
    f.phase = "TUT"; f.hi = f.lo = k.bid / k.ask - 1; f.pk = f.top = f.hi; f.cutAt = null; f.pkAt = f.checkAt = k.t; f.stuck = 0; f.targets = splitTargets(f.qty);
    if (runs(f)) replan(f, f.hi);
    if (rest.length) return ev("AL", k.ask, `${n} kontrat ${usd(k.ask)} · ${why} · kalan ${f.qty - n}: ${rest.map((x) => `${x.n} × ${usd(x.limit)}`).join(", ")}, ${C.rungSec / 60} dk'da dolmayan piyasadan`);
    return ev("AL", k.ask, `${f.qty} kontrat ${usd(k.ask)} · ${why} · hedef ${planOf(f).map((x) => `${x.n} × ${usd(k.ask * (1 + x.pct))}`).join(", ")}${runs(f) ? ", son kontrat 15m yön dönene kadar" : ""}`);
  }

  const buy = f.buy, sells = (f.sells ??= []), wait = waitingRungs(f);
  if (wait.length && k.t < k.endAt && (runs(f) || k.bid / buy.prem - 1 < planOf(f)[0].pct - 1e-9)) {
    const late = k.t - buy.t >= C.rungSec, fill = wait.filter((r) => late || k.ask <= r.limit);
    if (fill.length) {
      let n = 0, cost = 0;
      for (const r of fill) { r.at = k.t; r.px = k.ask <= r.limit ? r.limit : k.ask; n += r.n; cost += r.px * r.n; }
      buy.prem = (buy.prem * buy.n + cost) / (buy.n + n); buy.n += n;
      f.pk = f.top = k.bid / buy.prem - 1; f.cutAt = null; f.pkAt = k.t; // ortalama değişti, koruma yeniden başlar
      if (runs(f)) replan(f, f.pk);
      return ev("AL", cost / n, `${n} kontrat daha ${usd(cost / n)} · ${late ? `${C.rungSec / 60} dk doldu, piyasadan` : "fiyat kademeye indi"} · ortalama ${usd(buy.prem)}, ${buy.n}/${f.qty} kontrat`);
    }
  }
  const g = k.bid / buy.prem - 1;
  f.hi = Math.max(f.hi, g); f.lo = Math.min(f.lo, g);
  f.top = Math.max(f.top ?? f.pk ?? g, g); // kademeli satış anındaki tepe de sayılır
  if (f.pk == null || g > f.pk + 0.01) { f.pk = g; f.pkAt = k.t; }
  if (wait.length && !runs(f) && g >= planOf(f)[0].pct - 1e-9) dropRungs(f);
  const plan = planOf(f), hit = plan.filter((x) => g >= x.pct - 1e-9), name = (x: FollowTarget) => `+%${Math.round(x.pct * 100)} kâr hedefi`;
  if (hit.length) {
    for (const x of hit) { x.at = k.t; x.px = k.bid; }
    const n = hit.reduce((a, x) => a + x.n, 0), top = hit[hit.length - 1];
    if (n >= heldOf(f)) return closeFollow(f, k, k.bid, name(top));
    sells.push({ t: k.t, prem: k.bid, n, why: name(top) });
    return ev("KISMİ", k.bid, `${n} kontrat ${usd(k.bid)} (${fmtPct(g)}) satıldı · kalan ${heldOf(f)}: ${[...planOf(f).map((x) => `${x.n} × ${usd(buy.prem * (1 + x.pct))}`), ...(runs(f) ? ["son kontrat 15m yön dönene kadar"] : [])].join(", ")}`);
  }
  const guard = runs(f) ? null : hardCut(f, f.lock, g, k.t) ?? protectSell(f, k, g);
  if (guard || k.t >= k.endAt) dropRungs(f);
  if (guard) return closeFollow(f, k, k.bid, guard);
  if (k.t >= k.endAt) return closeFollow(f, k, k.bid, "15m yön döndü ya da gün sonu");
  const past = k.t - f.checkAt;
  if (past >= C.checkSec) {
    const d = f.side === "CALL" ? 1 : -1, r = k.read, safe = lockText(f), next = plan[0];
    if (f.zone && k.c1 != null && (k.c1 - f.zone.brk) * d > 0) f.stuck = 0; // bölge gerçekten kırıldı
    f.stuck = k.ahead ? (f.stuck ?? 0) + Math.min(60, past) : f.stuck ?? 0;
    f.checkAt = k.t;
    if (k.ahead) f.zone = k.ahead;
    f.say = `Tut ${fmtPct(g)}${next ? ` · sıradaki satış ${next.n} × ${usd(buy.prem * (1 + next.pct))} (+%${Math.round(next.pct * 100)})` : ""}${safe ? ` · ${safe}` : ""}${r ? ` · yönü onaylayan ${r.yes}/${r.total}` : ""}`;
  }
  return null;
}

/* ---------------- v3.84 elle işlem (yalnız Boga simülasyonu) ---------------- */
/** satış başladıysa hedefleri elde kalana göre yeniden kurar; geçilmiş hedeflere dönülmez */
function replan(f: Follow, g: number): void {
  f.targets = [...(f.targets ?? []).filter((x) => x.at != null), ...splitTargets(runs(f) ? heldOf(f) - 1 : heldOf(f), g)];
}
export function manualFollow(x: Pick<Follow, "id" | "date" | "side" | "strike" | "expiry" | "occ" | "qty">, k: { t: number; bid: number; ask: number; under: number | null }): Follow {
  const f = newFollow({ ...x, trigAt: k.t }), g = k.bid / k.ask - 1, text = `${x.qty} kontrat ${usd(k.ask)} · elle alındı`;
  return { ...f, manual: true, targets: splitTargets(x.qty), trig: k.ask, low: k.ask, lowAt: k.t, prev: k.ask, phase: "TUT", buy: { t: k.t, prem: k.ask, under: k.under, why: "elle", n: x.qty }, hi: g, lo: g, checkAt: k.t, stuck: 0, say: text, events: [{ t: k.t, step: "AL", prem: k.ask, under: k.under, text }] };
}
export function addFollow(f: Follow, n: number, k: { t: number; bid: number; ask: number; under: number | null }): void {
  const b = f.buy as NonNullable<Follow["buy"]>;
  f.rungs ??= [{ off: 0, n: b.n, limit: b.prem, at: b.t, px: b.prem }];
  f.rungs.push({ off: 0, n, limit: k.ask, at: k.t, px: k.ask });
  b.prem = (b.prem * b.n + k.ask * n) / (b.n + n); b.n += n; f.qty += n;
  const g = k.bid / b.prem - 1;
  f.pk = f.top = g; f.cutAt = null; f.pkAt = k.t; // ortalama değişti, koruma yeniden başlar
  replan(f, g);
  f.say = `${n} kontrat ${usd(k.ask)} · elle eklendi · ortalama ${usd(b.prem)}, elde ${heldOf(f)}`;
  f.events.push({ t: k.t, step: "AL", prem: k.ask, under: k.under, text: f.say });
}
/** yarısını satar (tek kontratta 0 döner); bekleyen alış kademeleri düşer */
export function halfFollow(f: Follow, k: { t: number; bid: number; under: number | null }): number {
  const n = Math.floor(heldOf(f) / 2);
  if (n < 1) return 0;
  const g = k.bid / (f.buy as NonNullable<Follow["buy"]>).prem - 1;
  f.rungs = f.rungs?.filter((r) => r.at != null) ?? null; f.qty = f.buy!.n;
  (f.sells ??= []).push({ t: k.t, prem: k.bid, n, why: "elle, yarısı" });
  replan(f, g);
  f.say = `${n} kontrat ${usd(k.bid)} (${fmtPct(g)}) · elle satıldı, elde ${heldOf(f)}`;
  f.events.push({ t: k.t, step: "KISMİ", prem: k.bid, under: k.under, text: f.say });
  return n;
}
