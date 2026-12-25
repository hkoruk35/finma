/**
 * BOGA ŞEF — karar kuralları (saf). KULLANICI TALEBİ (2026-12-24): "bu şef hem karar verecek hem de yönetecek" — uyarıdan kapanışa kadar
 * DİRENÇ (zones.ts): yönün önünde 0,5 ATR5 içinde ≥2 bağımsız seviye varsa tetikte ALINMAZ → KIRILIM beklenir (1m kapanış bölgeyi 0,15 ATR5 aşmalı),
 *   30 dk'da kırılmazsa PAS. Alıştan sonra güçlü bölgenin önünde toplam 5 dk kalan işlem kâra geçer geçmez (+%2) kapatılır.
 *   Ölçüm (144 işlem, model prim): bu kurallarla +$3163, onlarsız +$3121 (IV×1: 2954 / 2945) → toplam kâr AYNI, işlem 144 → 135, gerçek primli 21 işlem +$57.
 *   Prim iki katına çıktıysa kovalanmaz (sınırsız +$3434 ama fark 2 işlemden). Kırılım payı 0–0,35 ATR arasında sonuç aynı; 0,75 ATR'lik geniş bölge zararlı ($2583); her yatayda çıkmak zararlı.
 * tek işlemi izler ve her an TEK sıradaki adımı söyler:
 *   HAZIRLAN → BEKLE → AL (kademeli) → TUT → +%20: YARISINI SAT → kalanı 15m trend sürdükçe TAŞI → SAT → BİTTİ
 * v3.70 (2026-12-25, KULLANICI TASARIMI: "kademeli alım ve satım; pozisyonu momentum ve günlük trend sürdüğü müddetçe taşı"):
 *   · ALIŞ: 2+ kontratta dörde bölünür: tetikte, −%4, −%8, −%12; 2 dakikada dolmayan kısım piyasadan. Tek kontratta ters fitil beklenir (eski kural).
 *     Dirençte ("KIRILIM") tamamı kırılımda alınır.
 *   · SATIŞ: ortalama alışa göre +%20'de yarısı satılır. Kalanı 15m kapanış EMA20'nin ters tarafına geçince ya da motor işlemi bitirince satılır.
 *     Trend +%20 anında zaten bozuksa hepsi satılır. Tek kontrat yalnız günlük trend de onaylıyorsa taşınır.
 *   · Taşınan kısma prim tabanı YOK: denenen her taban (0, −%10…−%50, kademeli yükselen) toplam kârı düşürdü. Bedeli: kazanan işlem oranı düşer.
 *   Ölçüm notları ve sayılar: hafıza spyengine_v370_scale_carry. Kârın önemli kısmı birkaç güçlü trend gününden gelir.
 * Okuma: 1m, 5m, 15m mumlarında aynı anda mum yönü, EMA8/20, VWAP, RSI; ayrıca VIX. Fiyat: gerçek Tradier alış/satışı.
 * ÖLÇÜM (2026-12-24; 22 Eki–24 Ara 142 SPY işlemi, 1 kontrat, model prim, yalnız 19'u gerçek primli): sistem (5 sn gecikmeyle tetikte alış,
 *   +%20) +$2075 · bu kurallar +$3169 (%90 aralık fark −128…+2357); ama Aralık −$390, gerçek primli 19 işlem −$28 → üstünlük KANITLI DEĞİL.
 *   Alıştan sonra +%20 öncesi erken çıkışların hepsi zarar yazdı → ters okumada yalnız DİKKAT yazar, satmaz.
 * Motorun tetiğini, sistem kaydını, arşivi ve emirleri DEĞİŞTİRMEZ; kendi kaydını tutar.
 */
import { bucketAggregate, ema, lastNum, nyParts, rsi, sessionVwap, isRthBar, type Bar } from "./core";
import type { OptSide } from "./optionPick";
import { zoneAhead, type Level, type Zone } from "./zones";

export const FOLLOW_CFG = {
  /** karar aralığı (sn) — kullanıcı kuralı */
  checkSec: 30,
  /** tetikten sonra dönüşü en çok bu kadar bekler, sonra alır (kaçırılan işlem ölçümde en pahalı seçenek) */
  waitSec: 180,
  /** ters fitil sayılması için primin tetik priminden gerilemesi */
  dipPct: 0.05,
  /** fitil gelmeden prim tetiğin bu kadar üstüne çıktıysa beklemez, alır */
  runPct: 0.03,
  /** kaçış da 30 sn'lik kontrolde aranır: anında alış ölçümde sıçramanın tepesinden aldırdı */
  tpPct: 0.2,
  /** kademeli alış: tetik priminin bu kadar altı (0 = tetikte) · dolmayan kademe bu süre sonunda piyasadan */
  rungs: [0, 0.04, 0.08, 0.12],
  rungSec: 120,
  /** +%20'de satılan pay; kalanı taşınır */
  sellPart: 0.5,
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

/** trend15: son KAPANAN 15m mum EMA20'nin işlem tarafında · day: ayrıca 15m EMA8/20 dizilimi, VWAP ve gün açılışı da işlem yönünde. Veri yetmezse null */
export interface TrendRead { trend15: boolean | null; day: boolean | null }
export function readTrend(m1: Bar[], side: OptSide, now: number): TrendRead {
  const d = side === "CALL" ? 1 : -1, rth = m1.filter((b) => isRthBar(b) && b.time + 60 <= now).slice(-900);
  const b15 = bucketAggregate(rth, 15).filter((b) => b.time + 900 <= now), c = b15.map((b) => b.close), l = b15.at(-1), px = rth.at(-1)?.close;
  const e8 = lastNum(ema(c, 8)), e20 = lastNum(ema(c, 20));
  if (!l || px == null || c.length < 21 || e8 == null || e20 == null) return { trend15: null, day: null };
  const ymd = nyParts(now).ymd, today = rth.filter((b) => nyParts(b.time).ymd === ymd), vw = lastNum(sessionVwap(today)), trend15 = (l.close - e20) * d >= 0;
  return { trend15, day: vw == null || !today.length ? null : trend15 && (e8 - e20) * d > 0 && (px - vw) * d > 0 && (px - today[0].open) * d > 0 };
}

export type FollowPhase = "HAZIRLAN" | "KIRILIM" | "BEKLE" | "TUT" | "TAŞI" | "BİTTİ";
export type FollowStep = "HAZIRLAN" | "KIRILIM" | "PAS" | "BEKLE" | "AL" | "TUT" | "TAŞI" | "SAT";
/** kademeli alış satırı; at/px dolunca yazılır */
export interface FollowRung { off: number; n: number; limit: number; at: number | null; px: number | null }
export interface FollowEvent { t: number; step: FollowStep; prem: number | null; under: number | null; text: string }
export interface Follow {
  id: string; date: string; side: OptSide; strike: number; expiry: string; occ: string; qty: number;
  /** tetik anı (5m mum kapanışı) */ trigAt: number; /** tetik anındaki satıcı fiyatı */ trig: number | null;
  phase: FollowPhase; low: number | null; lowAt: number | null; dip: boolean; prev: number | null;
  /** prem = ortalama alış · n = alınan kontrat */
  buy: { t: number; prem: number; under: number | null; why: string; n: number } | null;
  /** kademeli alış (2+ kontrat) */ rungs?: FollowRung[] | null;
  /** kısmi ve son satışlar */ sells?: { t: number; prem: number; n: number; why: string }[];
  hi: number; lo: number;
  /** işlem bitti: prem = ortalama satış */ out: { t: number; prem: number; pct: number; under: number | null; why: string } | null;
  /** tetikte yönün önünde duran güçlü bölge: kırılmadan alınmaz */ zone?: StrongZone | null;
  /** alıştan sonra güçlü bölgenin önünde geçen süre (sn) */ stuck?: number;
  /** alınmadan bırakıldıysa */ pass?: { t: number; why: string } | null;
  /** son karar anı (30 sn aralık) */ checkAt: number;
  say: string; events: FollowEvent[];
}

const usd = (v: number) => `$${v.toFixed(2).replace(".", ",")}`;
export const fmtPct = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(Math.round(v * 100))}`;

export const newFollow = (x: Pick<Follow, "id" | "date" | "side" | "strike" | "expiry" | "occ" | "qty" | "trigAt">): Follow =>
  ({ ...x, trig: null, phase: "BEKLE", low: null, lowAt: null, dip: false, prev: null, buy: null, rungs: null, sells: [], hi: 0, lo: 0, out: null, checkAt: 0, say: "", events: [] });

export interface FollowTick { t: number; bid: number; ask: number; under: number | null; read: FollowRead | null; /** gün sonu ya da motorun işlemi bitirdiği an */ endAt: number; /** 15m ve günlük trend */ trend?: TrendRead | null; /** son KAPANAN 1m mumun kapanışı */ c1?: number | null; /** şu an yönün önündeki güçlü bölge */ ahead?: StrongZone | null }

/** elde kalan kontrat */
export const heldOf = (f: Follow) => (f.buy?.n ?? 0) - (f.sells ?? []).reduce((a, s) => a + s.n, 0);
/** işlemin toplam sonucu ($): satılanlar + eldekinin o anki satış değeri; fiyat yoksa null */
export function gainOf(f: Follow, bid: number | null | undefined): number | null {
  if (!f.buy) return 0;
  const h = heldOf(f);
  if (h > 0 && !bid) return null;
  return ((f.sells ?? []).reduce((a, s) => a + s.prem * s.n, 0) + h * (bid ?? 0) - f.buy.prem * f.buy.n) * 100;
}
/** n kontratı kademelere dağıtır; artan yakın kademeye */
const splitRungs = (n: number, trig: number): FollowRung[] => FOLLOW_CFG.rungs.map((off, i, a) => ({ off, n: Math.floor(n / a.length) + (i < n % a.length ? 1 : 0), limit: Math.round(trig * (1 - off) * 100) / 100, at: null, px: null })).filter((r) => r.n > 0);

const px2 = (v: number) => v.toFixed(2).replace(".", ",");
/** "740,00–740,24 direnci (740 yuvarlak, pivot R2, 1.12 zirvesi)" */
export const zoneText = (z: Zone, side: OptSide) => `${z.hi - z.lo < 0.005 ? px2(z.hi) : `${px2(z.lo)}–${px2(z.hi)}`} ${side === "CALL" ? "direnci" : "desteği"} (${z.levels.map((l) => l.text).slice(0, 4).join(", ")})`;

/** Her fiyatta çağrılır. Alış kademeleri ve +%20 hedefi anında, diğer kararlar 30 sn'de bir verilir. f'yi günceller, yeni adım varsa döndürür. */
export function stepFollow(f: Follow, k: FollowTick): FollowEvent | null {
  const C = FOLLOW_CFG;
  const ev = (step: FollowStep, prem: number, text: string) => { const e = { t: k.t, step, prem, under: k.under, text }; f.events.push(e); f.say = text; return e; };
  if (f.phase === "BİTTİ" || f.phase === "HAZIRLAN") return null;
  const due = k.t - f.checkAt >= C.checkSec;

  if (f.phase === "KIRILIM" || (f.phase === "BEKLE" && f.trig == null && k.ahead)) {
    const d = f.side === "CALL" ? 1 : -1, word = d > 0 ? "üstünde" : "altında";
    if (f.trig == null) {
      f.trig = k.ask; f.low = k.ask; f.lowAt = k.t; f.prev = k.ask; f.checkAt = f.trigAt; f.zone = k.ahead as StrongZone; f.phase = "KIRILIM";
      return ev("KIRILIM", k.ask, `Tetik geldi ama fiyat ${zoneText(f.zone, f.side)} önünde. Alma: 1m kapanış ${px2(f.zone.brk)} ${word} olursa alınır`);
    }
    if (k.ask < (f.low ?? Infinity)) { f.low = k.ask; f.lowAt = k.t; }
    if (!due) return null;
    f.checkAt += Math.floor((k.t - f.checkAt) / C.checkSec) * C.checkSec;
    const z = f.zone as StrongZone, e = z.brk, left = C.breakSec - (k.t - f.trigAt);
    if (k.c1 != null && k.under != null && (k.c1 - e) * d > 0 && (k.under - e) * d > 0) {
      if (k.ask > f.trig * (1 + C.chasePct)) {
        const why = `Bölge kırıldı ama prim ${usd(k.ask)}, tetiktekinin (${usd(f.trig)}) iki katından pahalı: kovalanmadı`;
        f.pass = { t: k.t, why }; f.phase = "BİTTİ"; return ev("PAS", k.ask, why);
      }
      f.buy = { t: k.t, prem: k.ask, under: k.under, why: "kırılım", n: f.qty }; f.phase = "TUT"; f.hi = f.lo = k.bid / k.ask - 1; f.stuck = 0;
      return ev("AL", k.ask, `${f.qty} kontrat ${usd(k.ask)} · 1m mum ${px2(e)} ${word} kapandı, bölge kırıldı`);
    }
    if (left <= 0 || k.t >= k.endAt) {
      const why = left <= 0 ? `${px2(e)} ${C.breakSec / 60} dakikada kırılmadı, işlem alınmadı` : "Bölge kırılmadan motor işlemi bitirdi, alınmadı";
      f.pass = { t: k.t, why }; f.phase = "BİTTİ"; return ev("PAS", k.ask, why);
    }
    f.say = `${zoneText(z, f.side)} kırılmadı. 1m kapanış ${px2(e)} ${word} bekleniyor (${Math.ceil(left / 60)} dk)`;
    return null;
  }

  if (f.phase === "BEKLE") {
    if (f.trig == null && f.qty > 1) {
      f.trig = k.ask; f.low = k.ask; f.lowAt = k.t; f.checkAt = f.trigAt;
      f.rungs = splitRungs(f.qty, k.ask);
      const r = f.rungs[0]; r.at = k.t; r.px = k.ask;
      f.buy = { t: k.t, prem: k.ask, under: k.under, why: "kademeli", n: r.n }; f.phase = "TUT"; f.hi = f.lo = k.bid / k.ask - 1;
      return ev("AL", k.ask, `${r.n} kontrat ${usd(k.ask)}. Kalan ${f.qty - r.n}: ${f.rungs.slice(1).map((x) => `${x.n} × ${usd(x.limit)}`).join(", ")}. ${C.rungSec / 60} dk'da dolmayan piyasadan`);
    }
    if (f.trig == null) { f.trig = k.ask; f.low = k.ask; f.lowAt = k.t; f.prev = k.ask; f.checkAt = f.trigAt; return ev("BEKLE", k.ask, `Tetik geldi. Hemen alma: ters fitil bekleniyor (en çok ${C.waitSec / 60} dk)`); }
    if (k.ask < (f.low ?? Infinity)) { f.low = k.ask; f.lowAt = k.t; }
    const age = k.t - f.trigAt;
    const run = !f.dip && k.ask >= f.trig * (1 + C.runPct);
    if (!due) return null;
    f.checkAt += Math.floor((k.t - f.checkAt) / C.checkSec) * C.checkSec;
    const was = f.dip, turned = was && f.prev != null && k.ask > f.prev;
    if (k.ask <= f.trig * (1 - C.dipPct)) f.dip = true;
    f.prev = k.ask;
    if (turned || run || age >= C.waitSec) {
      const why = turned ? "dipten döndü" : run ? "fitil gelmedi, fiyat gidiyor" : `${C.waitSec / 60} dk doldu`;
      f.buy = { t: k.t, prem: k.ask, under: k.under, why, n: f.qty }; f.phase = "TUT"; f.hi = f.lo = k.bid / k.ask - 1;
      const diff = k.ask / f.trig - 1;
      return ev("AL", k.ask, `${usd(k.ask)} · ${why} · tetik ${usd(f.trig)} (${fmtPct(diff)}), dip ${usd(f.low as number)}`);
    }
    f.say = f.dip ? `Prim ${usd(k.ask)}, tetiğin ${fmtPct(k.ask / f.trig - 1)} altında. Dönüş bekleniyor` : `Prim ${usd(k.ask)}. Ters fitil henüz gelmedi`;
    return null;
  }

  const buy = f.buy as NonNullable<Follow["buy"]>, sells = (f.sells ??= []);
  // bekleyen alış kademeleri: fiyat inince limitten, süre dolunca piyasadan
  const wait = f.phase === "TUT" ? (f.rungs ?? []).filter((r) => r.at == null) : []; // satış başlayınca alış biter
  if (wait.length && k.t < k.endAt) {
    const late = k.t - f.trigAt >= C.rungSec, hit = wait.filter((r) => late || k.ask <= r.limit);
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
  /** elde kalanın tamamını satar, işlemi bitirir */
  const sell = (prem: number, why: string) => {
    const n = heldOf(f), part = sells.length > 0;
    sells.push({ t: k.t, prem, n, why });
    const avg = sells.reduce((a, s) => a + s.prem * s.n, 0) / buy.n, pct = avg / buy.prem - 1;
    f.out = { t: k.t, prem: avg, pct, under: k.under, why }; f.phase = "BİTTİ";
    return ev("SAT", prem, `${part ? "Kalan " : ""}${n} kontrat ${usd(prem)} (${fmtPct(prem / buy.prem - 1)}) · ${why}${part ? ` · işlem toplamı ${fmtPct(pct)}` : ""}`);
  };

  if (f.phase === "TAŞI") {
    if (k.t >= k.endAt) return sell(k.bid, "15m yön döndü ya da gün sonu");
    if (due) {
      f.checkAt = k.t;
      if (k.trend?.trend15 === false) return sell(k.bid, "15m mum EMA20'nin ters tarafında kapandı, trend bozuldu");
      f.say = `${heldOf(f)} kontrat taşınıyor ${fmtPct(g)} · ${k.trend?.trend15 == null ? "15m verisi bekleniyor" : "15m trend sürüyor, satma"}`;
    }
    return null;
  }

  if (g >= C.tpPct) {
    const n = heldOf(f), part = n > 1 ? Math.ceil(n * C.sellPart) : 0, t15 = k.trend?.trend15 ?? null;
    if (n > 1 ? t15 !== true : k.trend?.day !== true) return sell(k.bid, `+%20 hedef; ${n > 1 ? "15m" : "günlük"} trend taşımayı onaylamıyor`);
    f.phase = "TAŞI"; f.checkAt = k.t;
    if (!part) return ev("TAŞI", k.bid, `${fmtPct(g)}. Tek kontrat, günlük trend onaylıyor: satma, 15m trend bozulana kadar taşı`);
    sells.push({ t: k.t, prem: k.bid, n: part, why: "+%20 hedef" });
    return ev("TAŞI", k.bid, `${part} kontrat ${usd(k.bid)} (${fmtPct(g)}) satıldı. Kalan ${n - part} kontratı 15m trend bozulana kadar taşı`);
  }
  if (k.t >= k.endAt) return sell(k.bid, "gün sonu, hedefe ulaşmadı");
  const stuck = (f.stuck ?? 0) >= C.stuckSec && !!f.zone;
  if (stuck && g >= C.stuckPct) return sell(k.bid, `${zoneText(f.zone as StrongZone, f.side)} önünde takıldı, kâra geçince kapatıldı`);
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
    const r = k.read;
    const more = wait.length ? ` · ${wait.reduce((a, x) => a + x.n, 0)} kontrat daha alınacak` : "";
    f.say = !r ? `Tut ${fmtPct(g)}` : r.score >= C.strong ? `Tut ${fmtPct(g)} · trend onaylıyor (${r.yes}/${r.total})` : r.no > r.yes ? `Tut ${fmtPct(g)} · DİKKAT, okumaların çoğu ters (${r.no}/${r.total})` : `Tut ${fmtPct(g)} · yön kararsız (${r.yes}/${r.total})`;
    f.say += more;
  }
  return null;
}
