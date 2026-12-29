/**
 * BOGA ŞEF — karar kuralları (saf). KULLANICI TALEBİ (2026-12-24): "bu şef hem karar verecek hem de yönetecek" — uyarıdan kapanışa kadar
 * DİRENÇ (zones.ts): yönün önünde 0,5 ATR5 içinde ≥2 bağımsız seviye varsa tetikte ALINMAZ → KIRILIM beklenir (1m kapanış bölgeyi 0,15 ATR5 aşmalı),
 *   30 dk'da kırılmazsa PAS. Alıştan sonra güçlü bölgenin önünde toplam 5 dk kalan işlem kâra geçer geçmez (+%2) kapatılır.
 *   Ölçüm (144 işlem, model prim): bu kurallarla +$3163, onlarsız +$3121 (IV×1: 2954 / 2945) → toplam kâr AYNI, işlem 144 → 135, gerçek primli 21 işlem +$57.
 *   Prim iki katına çıktıysa kovalanmaz (sınırsız +$3434 ama fark 2 işlemden). Kırılım payı 0–0,35 ATR arasında sonuç aynı; 0,75 ATR'lik geniş bölge zararlı ($2583); her yatayda çıkmak zararlı.
 * tek işlemi izler ve her an TEK sıradaki adımı söyler:
 *   HAZIRLAN → BEKLE → AL (kademeli) → TUT → +%10'dan itibaren KISMEN SAT → son kontratı TAŞI (15m yön dönene kadar) → SAT → BİTTİ
 * v3.70 (2026-12-25, KULLANICI TASARIMI: "kademeli alım ve satım; pozisyonu momentum ve günlük trend sürdüğü müddetçe taşı"):
 *   · ALIŞ TEYİDİ (v3.72, KULLANICI KURALI 2026-12-25: "yeni 5m mum ilk 2-3 dk fitil atabilir; 1m takiple gir, 15m yön korunuyor mu ve VIX'e bak"):
 *     tetikte hemen alınmaz. 1m mum işlem yönünde kapanınca ya da prim %5 gerileyince (fitil) alış başlar, en çok 3 dk beklenir.
 *     Her alışta 15m yön (EMA20 + VWAP) korunmalı, VIX son 15 dk'da işleme karşı ≥%1 oynamamış olmalı; bozuksa alınmaz, 30 dk'da düzelmezse PAS.
 *     Ölçüm (144 tetik, kontrat başı, çoğu model prim): +$4925 → +$4831 (fark −455…+286: toplam aynı), kazanan %74 → %77, artı gün 24 → 28/43, gerçek primli 20 işlem 558 → 628.
 *     Reddedilen: yalnız 1m kapanış beklemek (−$606), 3 dk'da teyit yoksa pas (−$1190), kademeleri açmak (−%8…−%25). 15m ve VIX tetikte zaten çoğu kez uygun (144'te 1 ve 2 ters).
 *   · KADEME: 2+ kontratta dörde bölünür: teyitte, sonra tetik priminin −%4, −%8, −%12 altı; ilk alıştan 2 dk sonra kalan piyasadan. 15m/VIX bozulursa kalan alış durur.
 *     Tek kontratta fitilin dönüşü beklenir. Dirençte ("KIRILIM") tamamı kırılımda alınır.
 *   · SATIŞ (KULLANICI KURALI 2026-12-25): ortalama alışa göre +%10, 20, 30, 40, 50 hedeflerinde kademeli satılır; 1 kontrat hedefsiz taşınır,
 *     motorun 15m yönü ters dönünce ya da gün sonunda satılır (v3.71, kullanıcı kararı: 5m mum stopu son kontratı erken kapatıyordu).
 *     Hedef bekleyen kontratlara da stop konmaz.
 *   · KÂR KORUMA + SÜRE (v3.92): FOLLOW_CFG.protect, protectSell. Tek kontrat da korunur.
 *   Ölçüm ve denenen diğer çıkışlar: hafıza spyengine_v370_scale_carry.
 * Okuma: 1m, 5m, 15m mumlarında aynı anda mum yönü, EMA8/20, VWAP, RSI; ayrıca VIX. Fiyat: gerçek Tradier alış/satışı.
 * ÖLÇÜM (2026-12-24; 22 Eki–24 Ara 142 SPY işlemi, 1 kontrat, model prim, yalnız 19'u gerçek primli): sistem (5 sn gecikmeyle tetikte alış,
 *   +%20) +$2075 · bu kurallar +$3169 (%90 aralık fark −128…+2357); ama Aralık −$390, gerçek primli 19 işlem −$28 → üstünlük KANITLI DEĞİL.
 *   Alıştan sonra +%20 öncesi erken çıkışların hepsi zarar yazdı → ters okumada yalnız DİKKAT yazar, satmaz.
 * Motorun tetiğini, sistem kaydını, arşivi ve emirleri DEĞİŞTİRMEZ; kendi kaydını tutar.
 */
import { bucketAggregate, ema, lastNum, nyDateTimeToEpoch, rsi, sessionVwap, isRthBar, type Bar } from "./core";
import type { OptSide } from "./optionPick";
import { zoneAhead, type Level, type Zone } from "./zones";

export const FOLLOW_CFG = {
  /** v3.98 KULLANICI KURALI (2026-12-29: "Şef engine sistemine uysun, gereksiz onay mekanizması eklemesin"): motor tetik verince ilk canlı fiyattan hepsi alınır,
   *  prim bu kazanca gelince hepsi satılır; gelmezse motorun işlemi bitirdiği an (15m yön dönüşü ya da gün sonu). 1m/15m/VIX/direnç/20 dk kuralları uygulanmaz (stepSys). */
  sysTp: 0.2,
  /** karar aralığı (sn) — kullanıcı kuralı */
  checkSec: 30,
  /** tetikten sonra dönüşü en çok bu kadar bekler, sonra alır (kaçırılan işlem ölçümde en pahalı seçenek) */
  waitSec: 180,
  /** ters fitil sayılması için primin tetik priminden gerilemesi */
  dipPct: 0.05,
  /** fitil gelmeden prim tetiğin bu kadar üstüne çıktıysa beklemez, alır */
  runPct: 0.03,
  /** kaçış da 30 sn'lik kontrolde aranır: anında alış ölçümde sıçramanın tepesinden aldırdı */
  /** kademeli alış: tetik priminin bu kadar altı (0 = tetikte) · dolmayan kademe bu süre sonunda piyasadan */
  rungs: [0, 0.04, 0.08, 0.12],
  rungSec: 120,
  /** VIX son ~15 dakikada işleme karşı bu kadar (%) oynadıysa alış durur (CALL'da yükseliş, PUT'ta düşüş) */
  vixPct: 1,
  /** 15m yön ya da VIX bu süre içinde düzelmezse işlem PAS geçilir */
  gateSec: 1800,
  /** KULLANICI KURALI (2026-12-25): aynı yönde açık işlem varken yenisi önerilmez. true = son kontrat taşınırken de (v3.74); false = yalnız son kontrat taşınırken izin (v3.75, kullanıcı kararı).
   *  Ölçüm (motor adedi, 22 Eki–24 Ara): sınırsız 135 işlem +$33958 · false 110 işlem +$31275 · true 48 işlem +$11636 */
  carryBlocks: false,
  /** satış hedefleri (ortalama alışa göre); son 1 kontrat hedefsiz taşınır */
  targets: [0.1, 0.2, 0.3, 0.4, 0.5],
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
  /** kırılım en çok bu kadar beklenir, gelmezse işlem PAS geçilir */
  breakSec: 1800,
  /** kırılımda prim tetiğin bu kadar üstündeyse kovalamaz, PAS geçer */
  chasePct: 1,
  /** alıştan sonra güçlü bölgenin önünde bu kadar kalan işlem takılmıştır: kâr stuckPct olunca kapatılır */
  stuckSec: 300,
  stuckPct: 0.02,
  /** KULLANICI DERSİ (2026-12-25, 24 Ara 10:15 CALL 740: +%8 gördü, 740 direncini geçemedi, −%92 bitti): güçlü bölgenin önünde toplam 2 dk kalan
   *  işlem +%5'te kapatılır, +%10 beklenmez. Ölçüm (110 işlem, motor adedi, çoğu model prim): +$31275 → +$31341, birkaç işlem değişti (fark yok sayılır);
   *  her işlemi +%5'te kapatmak +$7975, bölge görür görmez kapatmak +$29710 → yalnız 2 dk şartıyla */
  zoneSec: 120,
  zonePct: 0.05,
  /** KÂR KORUMA (v3.84 basamakları + v3.92 koruması TEK kural oldu, KULLANICI KURALI 2026-12-28: "+%5'ten başlat, çakışmasın, kâr taşıma potansiyeli kalsın"):
   *  [görülen en iyi kazanç, korunan kazanç]. idleSec boyunca yeni tepe gelmez VE kazanç basamağın korunan kazancına inerse kârdayken (≥ keep) satılır;
   *  tepeye yakın duran kontrat taşınmaya devam eder. 15m yön sürüyorsa ve birden çok kontrat varsa 1'i taşınır. */
  lock: [[0.05, 0.02], [0.1, 0.04], [0.2, 0.1], [0.3, 0.17], [0.5, 0.3], [0.8, 0.5], [1.2, 0.8]],
  /** 15m yön bozukken ilk basamağı görmüş işlem, 1m mum ters kapanınca beklemeden satılır. maxSec dolunca 15m yön yoksa kapatılır (kâr şartı yok).
   *  Çok kontratlı işlemde taşınan son kontrat hariç: onu 15m yön dönüşü bitirir. Ölçüm (43 gün, 22 Eki–24 Ara, çoğu model prim): 1 kontrat korumasız +$8973 (kazanan %59, artı gün 24)
   *  → +$6407 (%79, 31); motor adedi +$31341 (28) → +$28583 (29). Tepeye bakmadan 10 dk'da satmak +$4847, eski ve yeni kural üst üste +$2032, 5 dk beklemek +$3975, eşikleri tepeye yaklaştırmak +$4690.
   *  Zarara dönmüşken satmak kazananı %50'ye düşürüyor → keep şartı */
  protect: { keep: 0.01, idleSec: 600, maxSec: 1200 },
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
const okText = (e: EntryRead | null | undefined) => `${e?.m15 === false ? "dönüş alımı, 15m beklenmez" : e?.m15 == null ? "15m okunamadı" : "15m yön korunuyor"} · ${vixText(e)}`;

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
  /** v3.98 motorun kuralıyla yürür: tetikte al, +%20'de sat */ sys?: boolean;
  /** motor işlem kimliği ve tetik mumunun kapanışı (otomasyon için) */ src?: string; close?: number;
  /** tetik anı (5m mum kapanışı) */ trigAt: number; /** tetik anındaki satıcı fiyatı */ trig: number | null;
  phase: FollowPhase; low: number | null; lowAt: number | null; dip: boolean; prev: number | null;
  /** prem = ortalama alış · n = alınan kontrat */
  buy: { t: number; prem: number; under: number | null; why: string; n: number } | null;
  /** kademeli alış (2+ kontrat) */ rungs?: FollowRung[] | null;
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
  /** açık kâr koruma basamakları (FOLLOW_CFG.lock'un ilk sayıları); yok = hepsi, boş = kapalı */ lock?: readonly number[]; /** görülen en iyi kazanç ve anı (kâr koruma için) */ pk?: number; pkAt?: number;
  /** v3.92 aynı tetik 1 kontratla tutulsaydı: tepe ve kâr korumanın satış anı/nedeni (elinde 1 kontrat olan masa buna göre satar) */
  solo?: { pk?: number; pkAt?: number; t?: number; why?: string };
  /** v3.92 kâr koruma 1 kontrat bırakıp gerisini sattı (emir masası da aynısını yapar) */ trim?: { t: number; why: string } | null;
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

/** v3.98 KULLANICI KURALI (2026-12-29): trend devamı tetiğinde (T5_TREND) önündeki eski seviyelerin kırılması beklenmez, 1m teyidiyle alınır.
 *  29 Ara 10:55 PUT 736, 24 Ara dibi ve 4 Ara zirvesi yüzünden 30 dk bekletilip kaçırılmıştı. Bölge, alıştan sonraki takılma kuralında (+%5) geçerli kalır. */
export const freeOf = (src: string | null | undefined): boolean => /T5_TREND$/.test(src ?? "");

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
export const openOn = (items: readonly Follow[], side: OptSide, self?: Follow) => items.find((x) => x !== self && x.side === side && !!x.buy && !x.out && (FOLLOW_CFG.carryBlocks || x.phase !== "TAŞI" || heldOf(x) > 1));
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
export const boughtByNoon = (date: string, items: readonly Follow[]): boolean => items.some((f) => !!f.buy && f.buy.t < nyDateTimeToEpoch(date, NOON_STOP.min + 1));
export function passNoon(f: Follow, t: number): Follow {
  f.pass = { t, why: NOON_STOP.why }; f.phase = "BİTTİ"; f.say = NOON_STOP.why;
  f.events.push({ t, step: "PAS", prem: null, under: null, text: NOON_STOP.why });
  return f;
}
/** n kontratı kademelere dağıtır; artan yakın kademeye */
const splitRungs = (n: number, trig: number): FollowRung[] => FOLLOW_CFG.rungs.map((off, i, a) => ({ off, n: Math.floor(n / a.length) + (i < n % a.length ? 1 : 0), limit: Math.round(trig * (1 - off) * 100) / 100, at: null, px: null })).filter((r) => r.n > 0);
/** alınan n kontratın satış planı: 1'i taşınır, kalanı hedeflere dağıtılır; artan yakın hedefe. above: yalnız bu kazancın üstündeki hedefler */
export const splitTargets = (n: number, above = -1): FollowTarget[] => FOLLOW_CFG.targets.filter((pct) => pct > above).map((pct, i, a) => ({ pct, n: Math.floor((n - 1) / a.length) + (i < (n - 1) % a.length ? 1 : 0), at: null, px: null })).filter((x) => x.n > 0);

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
export const lockOf = (f: Follow) => lockAt(f.lock, f.pk);

/** yeni tepe gelmedi ve kazanç basamağın altına indi; kârda değilse satılmaz (Şef kaydı ve gerçek hesapta elle alınan pozisyon ortak) */
export const givesBack = (g: number, floor: number | null, idle: number) => floor != null && g >= FOLLOW_CFG.protect.keep - 1e-9 && g <= floor + 1e-9 && idle >= FOLLOW_CFG.protect.idleSec;

/** Kâr koruma ve süre sınırı (FOLLOW_CFG.lock + protect). keep1: 15m yön sürüyor, 1 kontrat taşınır. Okuma yoksa trend bozuldu sayılmaz. */
function guardRule(x: { at: number; pk: number; pkAt: number; lock?: readonly number[]; many: boolean }, k: FollowTick, g: number): { why: string; keep1: boolean } | null {
  const P = FOLLOW_CFG.protect, e = k.entry, flat = e?.m15 === false, idle = k.t - x.pkAt, v = lockAt(x.lock, x.pk), pk = fmtPct(x.pk);
  if (v != null && g >= P.keep - 1e-9 && flat && e?.c1 && e.c1.t > x.at && e.c1.d < 0) return { why: `kâr koruma (en iyi ${pk}): 15m trend yok, 1m mum ters kapandı`, keep1: false };
  if (givesBack(g, v, idle)) return { why: `kâr koruma (en iyi ${pk}): ${Math.floor(idle / 60)} dk yeni tepe yok, kâr geri veriliyor`, keep1: !flat && x.many };
  return flat && k.t - x.at >= P.maxSec ? { why: `${P.maxSec / 60} dk doldu, 15m trend yok`, keep1: false } : null;
}
export function protectSell(f: Follow, k: FollowTick, g: number): { why: string; keep1: boolean } | null {
  const buy = f.buy;
  if (!buy || (f.phase === "TAŞI" && buy.n > 1 && heldOf(f) <= 1)) return null;
  return guardRule({ at: buy.t, pk: f.pk ?? g, pkAt: f.pkAt ?? k.t, lock: f.lock, many: !f.tp && heldOf(f) > 1 }, k, g);
}
/** Şef çok kontratla izlerken masada 1 kontrat olabilir: aynı kural tek kontrata göre de yürütülür (Follow.solo). İlk kademenin fiyatından sayılır. */
function stepSolo(f: Follow, k: FollowTick): void {
  const buy = f.buy, o = (f.solo ??= {});
  if (!buy || o.why || f.qty <= 1) return;
  const g = k.bid / (f.rungs?.find((r) => r.at != null)?.px ?? buy.prem) - 1;
  if (o.pk == null || g > o.pk + 0.01) { o.pk = g; o.pkAt = k.t; }
  const w = guardRule({ at: buy.t, pk: o.pk, pkAt: o.pkAt ?? k.t, many: false }, k, g);
  if (w) { o.why = w.why; o.t = k.t; }
}

/** v3.98 motorun kuralı: tetikte hepsi alınır, hedefte (f.tp) hepsi satılır. Kâr koruma yalnız simülasyonda elle seçildiyse çalışır. */
function stepSys(f: Follow, k: FollowTick): FollowEvent | null {
  const tp = f.tp ?? FOLLOW_CFG.sysTp;
  if (!f.buy) {
    if (k.t >= k.endAt) { f.pass = { t: k.t, why: "Alış olmadan motor işlemi bitirdi" }; f.phase = "BİTTİ"; f.say = f.pass.why; const e: FollowEvent = { t: k.t, step: "PAS", prem: k.ask, under: k.under, text: f.say }; f.events.push(e); return e; }
    const g0 = k.bid / k.ask - 1;
    f.trig = f.low = f.prev = k.ask; f.lowAt = f.checkAt = k.t; f.phase = "TUT"; f.hi = f.lo = g0;
    f.buy = { t: k.t, prem: k.ask, under: k.under, why: "motor tetiği", n: f.qty };
    f.say = `${f.qty} kontrat ${usd(k.ask)} · motor tetiği · hedef ${usd(k.ask * (1 + tp))} (+%${Math.round(tp * 100)})`;
    const e: FollowEvent = { t: k.t, step: "AL", prem: k.ask, under: k.under, text: f.say };
    f.events.push(e);
    return e;
  }
  const g = k.bid / f.buy.prem - 1;
  f.hi = Math.max(f.hi, g); f.lo = Math.min(f.lo, g);
  if (g >= tp - 1e-9) return closeFollow(f, k, k.bid, `+%${Math.round(tp * 100)} kâr hedefi`);
  if (f.pk == null || g > f.pk + 0.01) { f.pk = g; f.pkAt = k.t; }
  const floor = f.lock?.length ? lockOf(f) : null;
  if (givesBack(g, floor, k.t - (f.pkAt ?? k.t))) return closeFollow(f, k, k.bid, `kâr koruma (en iyi ${fmtPct(f.pk)})`);
  if (k.t >= k.endAt) return closeFollow(f, k, k.bid, "motor işlemi bitirdi (15m yön döndü ya da gün sonu)");
  if (k.t - f.checkAt >= FOLLOW_CFG.checkSec) {
    f.checkAt = k.t;
    f.say = `Tut ${fmtPct(g)} · hedef ${usd(f.buy.prem * (1 + tp))} (+%${Math.round(tp * 100)})${floor != null ? ` · korunan kâr +%${Math.round(floor * 100)}` : ""}`;
  }
  return null;
}

/** Her fiyatta çağrılır. Alış kademeleri, satış hedefleri anında, diğer kararlar 30 sn'de bir verilir. f'yi günceller, yeni adım varsa döndürür. */
export function stepFollow(f: Follow, k: FollowTick): FollowEvent | null {
  const C = FOLLOW_CFG;
  const ev = (step: FollowStep, prem: number, text: string) => { const e = { t: k.t, step, prem, under: k.under, text }; f.events.push(e); f.say = text; return e; };
  if (f.phase === "BİTTİ" || f.phase === "HAZIRLAN") return null;
  if (f.sys) return stepSys(f, k);
  const due = k.t - f.checkAt >= C.checkSec;

  if (f.phase === "KIRILIM" || (f.phase === "BEKLE" && f.trig == null && k.ahead && !freeOf(f.src))) {
    const d = f.side === "CALL" ? 1 : -1, word = d > 0 ? "üstünde" : "altında";
    if (f.trig == null) {
      f.trig = k.ask; f.low = k.ask; f.lowAt = k.t; f.prev = k.ask; f.checkAt = f.trigAt; f.zone = k.ahead as StrongZone; f.phase = "KIRILIM";
      return ev("KIRILIM", k.ask, `Tetik geldi ama fiyat ${zoneText(f.zone, f.side)} önünde. Alma: 1m kapanış ${px2(f.zone.brk)} ${word} olursa alınır`);
    }
    if (k.ask < (f.low ?? Infinity)) { f.low = k.ask; f.lowAt = k.t; }
    if (!due) return null;
    f.checkAt += Math.floor((k.t - f.checkAt) / C.checkSec) * C.checkSec;
    const z = f.zone as StrongZone, e = z.brk, gate = gateOf(k.entry, f.side, f.rev), left = C.breakSec - (k.t - f.trigAt);
    if (k.c1 != null && k.under != null && (k.c1 - e) * d > 0 && (k.under - e) * d > 0) {
      if (k.ask > f.trig * (1 + C.chasePct)) {
        const why = `Bölge kırıldı ama prim ${usd(k.ask)}, tetiktekinin (${usd(f.trig)}) iki katından pahalı: kovalanmadı`;
        f.pass = { t: k.t, why }; f.phase = "BİTTİ"; return ev("PAS", k.ask, why);
      }
      if (gate && left > 0 && k.t < k.endAt) { f.say = `Bölge kırıldı ama alma: ${gate}. Düzelirse alınır (${Math.ceil(left / 60)} dk)`; return null; }
      if (gate) { f.pass = { t: k.t, why: gate }; f.phase = "BİTTİ"; return ev("PAS", k.ask, `${gate}, işlem alınmadı`); }
      f.buy = { t: k.t, prem: k.ask, under: k.under, why: "kırılım", n: f.qty }; f.phase = "TUT"; f.hi = f.lo = k.bid / k.ask - 1; f.stuck = 0;
      return ev("AL", k.ask, `${f.qty} kontrat ${usd(k.ask)} · 1m mum ${px2(e)} ${word} kapandı, bölge kırıldı · ${okText(k.entry)}`);
    }
    if (left <= 0 || k.t >= k.endAt) {
      const why = left <= 0 ? `${px2(e)} ${C.breakSec / 60} dakikada kırılmadı, işlem alınmadı` : "Bölge kırılmadan motor işlemi bitirdi, alınmadı";
      f.pass = { t: k.t, why }; f.phase = "BİTTİ"; return ev("PAS", k.ask, why);
    }
    f.say = `${zoneText(z, f.side)} kırılmadı. 1m kapanış ${px2(e)} ${word} bekleniyor (${Math.ceil(left / 60)} dk)`;
    return null;
  }

  if (f.phase === "BEKLE") {
    const d = f.side === "CALL" ? 1 : -1, green = d > 0 ? "yeşil" : "kırmızı", age = k.t - f.trigAt, gate = gateOf(k.entry, f.side, f.rev);
    if (f.trig == null) {
      f.trig = k.ask; f.low = k.ask; f.lowAt = k.t; f.prev = k.ask; f.checkAt = f.trigAt;
      return ev("BEKLE", k.ask, `Tetik geldi. Hemen alma: 1m ${green} kapanış ya da %${C.dipPct * 100} geri çekilme bekleniyor (en çok ${C.waitSec / 60} dk) · ${gate ?? okText(k.entry)}`);
    }
    if (k.ask < (f.low ?? Infinity)) { f.low = k.ask; f.lowAt = k.t; }
    if (k.t >= k.endAt || (gate && age >= C.gateSec)) {
      const why = k.t >= k.endAt ? "Alış teyidi gelmeden motor işlemi bitirdi, alınmadı" : `${gate}, ${C.gateSec / 60} dakikada düzelmedi, işlem alınmadı`;
      f.pass = { t: k.t, why }; f.phase = "BİTTİ"; return ev("PAS", k.ask, why);
    }
    const c1 = k.entry?.c1, conf = !!c1 && c1.t > f.trigAt && c1.d > 0, back = k.ask <= f.trig * (1 - C.dipPct);
    const hold = () => { f.say = gate ? `Alma: ${gate}. Düzelirse alınır (${Math.max(1, Math.ceil((C.gateSec - age) / 60))} dk)` : `Prim ${usd(k.ask)}. 1m ${green} kapanış ya da geri çekilme bekleniyor · ${okText(k.entry)}`; return null; };
    // engel uzun sürdüyse süre dolmuş sayılmaz: taze 1m teyit ya da geri çekilme gerekir
    const timeUp = age >= C.waitSec && age < C.waitSec + 2 * C.checkSec;
    if (f.qty > 1) {
      if (gate || !(conf || back || timeUp)) return hold();
      f.rungs = splitRungs(f.qty, f.trig);
      let n = 0;
      for (const [i, r] of f.rungs.entries()) if (!i || k.ask <= r.limit) { r.at = k.t; r.px = k.ask; n += r.n; }
      const why = conf ? `1m ${green} kapandı` : back ? `fitilden (${fmtPct(k.ask / f.trig - 1)})` : `${C.waitSec / 60} dk doldu`, rest = f.rungs.filter((r) => r.at == null);
      f.buy = { t: k.t, prem: k.ask, under: k.under, why, n }; f.phase = "TUT"; f.hi = f.lo = k.bid / k.ask - 1; f.checkAt = k.t;
      return ev("AL", k.ask, `${n} kontrat ${usd(k.ask)} · ${why} · ${okText(k.entry)}${rest.length ? `. Kalan ${f.qty - n}: ${rest.map((x) => `${x.n} × ${usd(x.limit)}`).join(", ")}. ${C.rungSec / 60} dk'da dolmayan piyasadan` : ""}`);
    }
    const run = !f.dip && k.ask >= f.trig * (1 + C.runPct);
    if (!due) return null;
    f.checkAt += Math.floor((k.t - f.checkAt) / C.checkSec) * C.checkSec;
    const was = f.dip, turned = was && f.prev != null && k.ask > f.prev;
    if (k.ask <= f.trig * (1 - C.dipPct)) f.dip = true;
    f.prev = k.ask;
    if (gate) return hold();
    if (turned || run || conf && age >= C.waitSec || timeUp) {
      const why = turned ? "dipten döndü" : run ? "fitil gelmedi, fiyat gidiyor" : !timeUp ? `1m ${green} kapandı` : `${C.waitSec / 60} dk doldu`;
      f.buy = { t: k.t, prem: k.ask, under: k.under, why, n: f.qty }; f.phase = "TUT"; f.hi = f.lo = k.bid / k.ask - 1;
      const diff = k.ask / f.trig - 1;
      return ev("AL", k.ask, `${usd(k.ask)} · ${why} · tetik ${usd(f.trig)} (${fmtPct(diff)}), dip ${usd(f.low as number)}`);
    }
    f.say = f.dip ? `Prim ${usd(k.ask)}, tetiğin ${fmtPct(k.ask / f.trig - 1)} altında. Dönüş bekleniyor` : `Prim ${usd(k.ask)}. Ters fitil henüz gelmedi`;
    return null;
  }

  const buy = f.buy as NonNullable<Follow["buy"]>, sells = (f.sells ??= []);
  // bekleyen alış kademeleri: fiyat inince limitten, süre dolunca piyasadan
  const gate = gateOf(k.entry, f.side, f.rev), wait = f.phase === "TUT" ? (f.rungs ?? []).filter((r) => r.at == null) : []; // satış başlayınca alış biter
  if (wait.length && !gate && k.t < k.endAt) {
    const late = k.t - buy.t >= C.rungSec, hit = wait.filter((r) => late || k.ask <= r.limit);
    if (k.ask < (f.low ?? Infinity)) { f.low = k.ask; f.lowAt = k.t; }
    if (hit.length) {
      let n = 0, cost = 0;
      for (const r of hit) { r.at = k.t; r.px = k.ask <= r.limit ? r.limit : k.ask; n += r.n; cost += r.px * r.n; }
      buy.prem = (buy.prem * buy.n + cost) / (buy.n + n); buy.n += n;
      return ev("AL", cost / n, `${n} kontrat daha ${usd(cost / n)} · ${late ? `${C.rungSec / 60} dk doldu, piyasadan` : "fiyat kademeye indi"} · ortalama ${usd(buy.prem)}, ${buy.n}/${f.qty} kontrat`);
    }
  }
  const g = k.bid / buy.prem - 1;
  f.hi = Math.max(f.hi, g); f.lo = Math.min(f.lo, g);
  const sell = (prem: number, why: string) => closeFollow(f, k, prem, why);
  // v3.84 seçilen kâr hedefi: hepsi satılır, Şef'in kademeleri çalışmaz
  if (f.tp && g >= f.tp) return sell(k.bid, `+%${Math.round(f.tp * 100)} kâr hedefi`);
  let safe = "";
  if (f.pk == null || g > f.pk + 0.01) { f.pk = f.pk == null ? f.hi : g; f.pkAt = k.t; }
  const floor = f.phase === "TAŞI" && buy.n > 1 && heldOf(f) <= 1 ? null : lockOf(f);
  if (floor != null) safe = ` · korunan kâr +%${Math.round(floor * 100)}`;
  stepSolo(f, k);
  const guard = protectSell(f, k, g);
  if (guard) {
    if (!guard.keep1) return sell(k.bid, guard.why);
    const n = heldOf(f) - 1;
    sells.push({ t: k.t, prem: k.bid, n, why: "kâr koruma" });
    f.trim = { t: k.t, why: guard.why }; f.phase = "TAŞI"; f.checkAt = k.t;
    f.targets = f.targets?.filter((x) => x.at != null) ?? []; f.rungs = f.rungs?.filter((r) => r.at != null) ?? null;
    return ev("KISMİ", k.bid, `${n} kontrat ${usd(k.bid)} (${fmtPct(g)}) satıldı: ${guard.why}. Son kontrat 15m yön dönene kadar taşınıyor`);
  }

  if (f.phase === "TUT" && !f.tp && g >= C.targets[0]) {
    f.phase = "TAŞI"; f.checkAt = k.t; f.targets = splitTargets(heldOf(f));
    if (!f.targets.length) return ev("TAŞI", k.bid, `${fmtPct(g)}. Tek kontrat taşınıyor; kâr geri verilirse ya da 15m trend biterse satılır`);
  }
  if (f.phase === "TAŞI") {
    if (k.t >= k.endAt) return sell(k.bid, "15m yön döndü ya da gün sonu");
    // hedefi gelen kontratlar satılır
    const tg = f.tp ? [] : f.targets ?? [], hit = tg.filter((x) => x.at == null && g >= x.pct);
    const rest = tg.filter((x) => x.at == null && g < x.pct);
    const next = () => (rest.length ? `sıradaki satış ${rest[0].n} × ${usd(Math.ceil(buy.prem * (1 + rest[0].pct) * 100 - 1e-6) / 100)} (+%${Math.round(rest[0].pct * 100)})` : f.tp ? `hedef +%${Math.round(f.tp * 100)}` : buy.n > 1 && heldOf(f) <= 1 ? "15m yön dönene kadar tut" : "kâr koruma açık, trend sürdükçe tut");
    if (hit.length) {
      const n = hit.reduce((a, x) => a + x.n, 0);
      for (const x of hit) { x.at = k.t; x.px = k.bid; }
      sells.push({ t: k.t, prem: k.bid, n, why: `+%${Math.round(hit[hit.length - 1].pct * 100)} hedef` });
      return ev("KISMİ", k.bid, `${n} kontrat ${usd(k.bid)} (${fmtPct(g)}) satıldı. ${rest.length ? `Kalan ${heldOf(f)} kontrat` : "Son kontrat taşınıyor"} · ${next()}`);
    }
    if (due) {
      f.checkAt = k.t;
      f.say = `${heldOf(f)} kontrat ${fmtPct(g)} · ${next()}${safe}`;
    }
    return null;
  }

  if (k.t >= k.endAt) return sell(k.bid, "gün sonu, hedefe ulaşmadı");
  const stuck = (f.stuck ?? 0) >= C.stuckSec && !!f.zone;
  if (stuck && g >= C.stuckPct) return sell(k.bid, `${zoneText(f.zone as StrongZone, f.side)} önünde takıldı, kâra geçince kapatıldı`);
  if (f.zone && (f.stuck ?? 0) >= C.zoneSec && g >= C.zonePct) return sell(k.bid, `${zoneText(f.zone, f.side)} geçilemedi, +%${Math.round(C.zonePct * 100)}'te kapatıldı`);
  if (due) {
    const d = f.side === "CALL" ? 1 : -1;
    if (f.zone && k.c1 != null && (k.c1 - f.zone.brk) * d > 0) f.stuck = 0; // bölge gerçekten kırıldı
    f.stuck = k.ahead ? (f.stuck ?? 0) + Math.min(60, k.t - f.checkAt) : f.stuck ?? 0;
    f.checkAt = k.t;
    if (k.ahead) f.zone = k.ahead;
    if (f.zone && f.stuck >= C.stuckSec) {
      f.say = `${fmtPct(g)} · ${zoneText(f.zone, f.side)} önünde takıldı. Kâra geçer geçmez sat`;
      return null;
    }
    if (f.zone && f.stuck >= C.zoneSec) {
      f.say = `${fmtPct(g)} · ${zoneText(f.zone, f.side)} geçilemiyor. +%${Math.round(C.zonePct * 100)}'te sat`;
      return null;
    }
    const r = k.read;
    const more = wait.length && gate ? ` · kalan alış durdu: ${gate}` : wait.length ? ` · ${wait.reduce((a, x) => a + x.n, 0)} kontrat daha alınacak` : "";
    f.say = !r ? `Tut ${fmtPct(g)}` : r.score >= C.strong ? `Tut ${fmtPct(g)} · trend onaylıyor (${r.yes}/${r.total})` : r.no > r.yes ? `Tut ${fmtPct(g)} · DİKKAT, okumaların çoğu ters (${r.no}/${r.total})` : `Tut ${fmtPct(g)} · yön kararsız (${r.yes}/${r.total})`;
    f.say += (f.tp ? ` · hedef +%${Math.round(f.tp * 100)}` : "") + safe + more;
  }
  return null;
}

/* ---------------- v3.84 elle işlem (yalnız Boga simülasyonu) ---------------- */
/** satış başladıysa hedefleri elde kalana göre yeniden kurar; geçilmiş hedeflere dönülmez */
function replan(f: Follow, g: number): void {
  if (f.targets) f.targets = [...f.targets.filter((x) => x.at != null), ...splitTargets(heldOf(f), g)];
}
export function manualFollow(x: Pick<Follow, "id" | "date" | "side" | "strike" | "expiry" | "occ" | "qty">, k: { t: number; bid: number; ask: number; under: number | null }): Follow {
  const f = newFollow({ ...x, trigAt: k.t }), g = k.bid / k.ask - 1, text = `${x.qty} kontrat ${usd(k.ask)} · elle alındı`;
  return { ...f, manual: true, sys: true, tp: FOLLOW_CFG.sysTp, trig: k.ask, low: k.ask, lowAt: k.t, prev: k.ask, phase: "TUT", buy: { t: k.t, prem: k.ask, under: k.under, why: "elle", n: x.qty }, hi: g, lo: g, checkAt: k.t, stuck: 0, say: text, events: [{ t: k.t, step: "AL", prem: k.ask, under: k.under, text }] };
}
export function addFollow(f: Follow, n: number, k: { t: number; bid: number; ask: number; under: number | null }): void {
  const b = f.buy as NonNullable<Follow["buy"]>;
  f.rungs ??= [{ off: 0, n: b.n, limit: b.prem, at: b.t, px: b.prem }];
  f.rungs.push({ off: 0, n, limit: k.ask, at: k.t, px: k.ask });
  b.prem = (b.prem * b.n + k.ask * n) / (b.n + n); b.n += n; f.qty += n;
  const g = k.bid / b.prem - 1;
  f.pk = g; f.pkAt = k.t; // ortalama değişti, koruma yeniden başlar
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
