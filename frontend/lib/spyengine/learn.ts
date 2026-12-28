/**
 * v3.24 (2026-12-08) — KENDİ KENDİNE ÖĞRENME (kullanıcı talebi: "yapılan işlemleri her saat sonunda analiz etsin, doğru mu değil mi;
 * kaybeden işlemlerin tekrar etmemesi için önlem alsın, akıllı hareket etsin; kontrol ve düzeltme mekanizması").
 *
 * Saf modül (sayfa + sunucu aynı kodu kullanır, ağ/Supabase yok):
 *  · featOf: her işlemin GİRİŞ ANINDAKİ özellikleri (yön, kurulum, saat dilimi, seans öncesi eğilim, gap, hacim, testere, sıra, 1s trend).
 *  · mineLessons: ham motor işlemlerinde (öğrenme filtresi olmadan) tekrar eden ZARARLI KALIPLARI bulur — tek özellik ya da ikili.
 *    Ders olması için örnek yeterli, kazanç oranı düşük, ortalama R negatif ve kalıp HEM eski HEM yeni yarıda zararlı olmalı (tesadüf değil).
 *  · lessonHit: motor (tracker.ts) girişte etkin dersle eşleşen tetiği işaretler. Ders yalnız `since` anından SONRAKİ girişlere bakar
 *    (geçmiş oynatmalar değişmez, her bakışta aynı sonuç).
 *  · GÖZLEM MODU (kullanıcı kararı 2026-12-08): ders tetiği ENGELLEMEZ, TETİK kaydına uyarı ekler. Neden: ileriye dönük ölçüm
 *    (25 motor, 36 seans, her gün yalnız geçmişten ders çıkarıp ertesi güne uygulama): gevşek eşikle engelleme 144,8 → 126,9R (−17,8R),
 *    yalnız tek özellik −5,8R, sıkı eşik (aşağıdaki LEARN_ENGINE) +5,2R (4032 işlemde gürültü düzeyi), tüm motorların ortak dersi hiç oluşmadı.
 *    Engellemeye geçiş (tracker learnMode "block") ancak dersin canlı gölge sonucu kanıtlarsa, kullanıcı kararıyla.
 *  · DÜZELTME: derse uyan işlemlerin sonucu gölgede izlenir ("engelleseydik ne olurdu") — uyan işlemler toplamda kârlıysa ya da kalıp
 *    artık zararlı değilse ders kaldırılır (`until`), kaldırılan kalıp bir süre yeniden ders olamaz (gidip gelme yok).
 *  · diagnose: saat sonu analizinde her biten işleme DOĞRU / YANLIŞ kararı ve nedeni.
 */
import type { Side, SetupTag, TrackTrade } from "./tracker";

export const LEARN_V = 1;

export type FeatKey = "side" | "tag" | "tod" | "bias" | "gap" | "vol" | "chop" | "seq" | "h1";
export type TradeFeat = Record<FeatKey, string>;
export const FEAT_KEYS: FeatKey[] = ["side", "tag", "tod", "bias", "gap", "vol", "chop", "seq", "h1"];

export const FEAT_TEXT: Record<FeatKey, Record<string, string>> = {
  side: { CALL: "CALL", PUT: "PUT" },
  tag: { T5_TREND: "yeni hiza tetiği", T5_PB: "geri çekilme tetiği", T5_BRK: "sıçrama kırılımı", T5_X8: "EMA8×VWAP tetiği", T5_REV: "dönüş tetiği" },
  tod: { A: "09:45–10:30", B: "10:30–12:00", C: "12:00–13:30", D: "13:30–15:00" },
  bias: { WITH: "seans öncesi eğilim yönünde", AGAINST: "seans öncesi eğilime ters", N: "eğilim nötr" },
  gap: { WITH: "gap yönünde", AGAINST: "gap'e ters", FLAT: "gapsiz gün" },
  vol: { LOW: "düşük hacim (RVOL < 0,8)", MID: "normal hacim", HIGH: "yüksek hacim (RVOL ≥ 1,5)" },
  chop: { CHOP: "testere gün (≥ 4 VWAP kesişimi)", CLEAN: "temiz gün (< 4 VWAP kesişimi)" },
  seq: { FIRST: "günün ilk işlemi", WIN: "kazançtan sonraki işlem", LOSS: "kayıptan sonraki işlem" },
  h1: { WITH: "1 saatlik trend yönünde", AGAINST: "1 saatlik trende ters", FLAT: "1 saatlik trend yatay" },
};

/** giriş anı özellikleri — tracker.ts giriş kapısında çağırır */
export function featOf(x: {
  side: Side; tag: SetupTag; entryMin: number; bias: Side | "NÖTR"; gapType: "UP" | "DOWN" | "FLAT";
  rvol: number | null; crosses: number; prevR: number | null | undefined; h1: number;
}): TradeFeat {
  const d = x.side === "CALL" ? 1 : -1;
  const m = x.entryMin;
  return {
    side: x.side,
    tag: x.tag,
    tod: m < 10 * 60 + 30 ? "A" : m < 12 * 60 ? "B" : m < 13 * 60 + 30 ? "C" : "D",
    bias: x.bias === "NÖTR" ? "N" : x.bias === x.side ? "WITH" : "AGAINST",
    gap: x.gapType === "FLAT" ? "FLAT" : (x.gapType === "UP" ? 1 : -1) === d ? "WITH" : "AGAINST",
    vol: x.rvol == null ? "MID" : x.rvol < 0.8 ? "LOW" : x.rvol >= 1.5 ? "HIGH" : "MID",
    chop: x.crosses >= 4 ? "CHOP" : "CLEAN",
    seq: x.prevR === undefined ? "FIRST" : (x.prevR ?? 0) > 0 ? "WIN" : "LOSS",
    h1: !x.h1 ? "FLAT" : x.h1 === d ? "WITH" : "AGAINST",
  };
}

export type Pattern = Partial<TradeFeat>;
export const patKey = (p: Pattern): string => FEAT_KEYS.filter((k) => p[k] != null).map((k) => `${k}=${p[k]}`).join("&");
export const patText = (p: Pattern): string => FEAT_KEYS.filter((k) => p[k] != null).map((k) => FEAT_TEXT[k][p[k] as string] ?? `${k}=${p[k]}`).join(" + ");
export const patMatch = (p: Pattern, f: TradeFeat | undefined): boolean => !!f && FEAT_KEYS.every((k) => p[k] == null || p[k] === f[k]);

export interface PatStat { n: number; win: number; sumR: number; avgR: number; winPct: number; oldR: number; newR: number }

export interface Lesson {
  id: string;
  /** "ENGINE" = bu motorun kendi işlemlerinden (ortak "ALL" ölçümde hiç oluşmadı, kullanılmıyor) */
  scope: "ENGINE" | "ALL";
  when: Pattern;
  text: string;
  /** bu andan (epoch sn) sonraki girişleri engeller */
  since: number;
  /** kaldırıldıysa: bu andan sonra engellemez */
  until: number | null;
  createdDate: string;
  /** ders çıkarılırken ölçülen istatistik */
  stats: PatStat;
  /** derse uyan (engelleseydik alınmayacak) işlemler — gerçekleşen sonuç; toplam > 0 ise ders yanlış */
  shadow: { n: number; sumR: number; ids: string[] };
  liftWhy?: string;
  liftDate?: string;
}

/** öğrenme işlemi: ham motor işlemi (öğrenme filtresi yok) — tarih + giriş/çıkış + sonuç + özellik */
export interface LTrade { id: string; date: string; t: number; x: number | null; r: number; mfe: number; mae: number; h1Hit: boolean; side: Side; clock: string; f: TradeFeat }

export const ltradeOf = (t: TrackTrade, date: string): LTrade | null =>
  t.feat && t.resultR != null && t.exitTime != null
    ? { id: t.id, date, t: t.entryTime, x: t.exitTime, r: t.resultR, mfe: t.mfeR, mae: t.maeR, h1Hit: t.h1Hit, side: t.side, clock: t.entryClock, f: t.feat }
    : null;

export interface LearnCfg {
  /** öğrenme penceresi (seans) */
  window: number;
  minN: number;
  maxWinPct: number;
  maxAvgR: number;
  maxSumR: number;
  /** kaldırma: kalıbın ortalaması bunun üstüne çıktıysa ya da kazanç oranı bunun üstündeyse */
  keepAvgR: number;
  keepWinPct: number;
  /** gölge düzeltmesi: engellenen işlemler en az bu kadar ve toplamı bu R'nin üstündeyse ders yanlış */
  shadowMinN: number;
  shadowLiftR: number;
  /** kaldırılan kalıp bu kadar seans yeniden ders olamaz */
  cooldown: number;
  maxActive: number;
  /** ham işlemlerin en çok bu oranı engellenebilir (aşırı filtre olmasın) */
  maxBlockShare: number;
  /** ikili kalıplar da aransın mı (false = yalnız tek özellik) */
  pairs: boolean;
}

/** ileriye dönük ölçümde en iyi sonuç veren (sıkı) eşik — en az 15 işlem, ort. ≤ −0,5R, toplam ≤ −6R, iki yarıda da zararlı */
export const LEARN_ENGINE: LearnCfg = {
  window: 40, minN: 15, maxWinPct: 30, maxAvgR: -0.5, maxSumR: -6, keepAvgR: -0.1, keepWinPct: 45,
  shadowMinN: 3, shadowLiftR: 1.5, cooldown: 5, maxActive: 4, maxBlockShare: 0.3, pairs: true,
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function statOf(ts: LTrade[]): PatStat {
  const n = ts.length;
  const sumR = ts.reduce((a, t) => a + t.r, 0);
  const win = ts.filter((t) => t.r > 0).length;
  const half = Math.floor(n / 2);
  const sorted = [...ts].sort((a, b) => a.t - b.t);
  return {
    n, win, sumR: r2(sumR), avgR: n ? r2(sumR / n) : 0, winPct: n ? Math.round((win / n) * 100) : 0,
    oldR: r2(sorted.slice(0, half).reduce((a, t) => a + t.r, 0)), newR: r2(sorted.slice(half).reduce((a, t) => a + t.r, 0)),
  };
}

/** tek özellikler + ikililer — işlemlerde görülen bütün değerlerden */
export function candidatePatterns(ts: LTrade[], pairs = true): Pattern[] {
  const seen = new Map<string, Pattern>();
  for (const t of ts) {
    for (let a = 0; a < FEAT_KEYS.length; a++) {
      const ka = FEAT_KEYS[a];
      const p1: Pattern = { [ka]: t.f[ka] };
      seen.set(patKey(p1), p1);
      for (let b = a + 1; pairs && b < FEAT_KEYS.length; b++) {
        const kb = FEAT_KEYS[b];
        const p2: Pattern = { [ka]: t.f[ka], [kb]: t.f[kb] };
        seen.set(patKey(p2), p2);
      }
    }
  }
  return [...seen.values()];
}

const isBad = (s: PatStat, c: LearnCfg) =>
  s.n >= c.minN && s.winPct <= c.maxWinPct && s.avgR <= c.maxAvgR && s.sumR <= c.maxSumR && s.oldR < 0 && s.newR < 0;
const stillBad = (s: PatStat, c: LearnCfg) => s.n >= Math.ceil(c.minN / 2) && s.avgR <= c.keepAvgR && s.winPct <= c.keepWinPct;

/** ders aktif mi (t anındaki giriş için) */
export const lessonActive = (l: Lesson, t: number) => t >= l.since && (l.until == null || t < l.until);

/** girişteki özellik etkin bir dersle eşleşiyorsa o ders */
export function lessonHit(lessons: Lesson[] | null | undefined, f: TradeFeat, t: number): Lesson | null {
  if (!lessons?.length) return null;
  for (const l of lessons) if (lessonActive(l, t) && patMatch(l.when, f)) return l;
  return null;
}

export interface LearnChange { created: Lesson[]; lifted: Lesson[] }

/**
 * Dersleri günceller (saat sonu). `ts` = pencere içindeki ham motor işlemleri (bitmiş). `now` = analiz anı (yeni dersin since'i).
 * Önce DÜZELTME (gölge + kalıp kontrolü → kaldır), sonra yeni ders (en zararlı kalıplar, örtüşmeyen, engelleme payı sınırlı).
 */
export function updateLessons(lessons: Lesson[], ts: LTrade[], now: number, today: string, cfg: LearnCfg, scope: Lesson["scope"], sessions: string[]): LearnChange {
  const created: Lesson[] = [];
  const lifted: Lesson[] = [];
  const win = new Set(sessions.slice(-cfg.window));
  const pool = ts.filter((t) => win.has(t.date));
  // 1) gölge takip + düzeltme
  for (const l of lessons) {
    if (l.until != null) continue;
    const blocked = ts.filter((t) => t.t >= l.since && patMatch(l.when, t.f));
    l.shadow = { n: blocked.length, sumR: r2(blocked.reduce((a, t) => a + t.r, 0)), ids: blocked.slice(-20).map((t) => t.id) };
    const st = statOf(pool.filter((t) => patMatch(l.when, t.f)));
    let why = "";
    if (l.shadow.n >= cfg.shadowMinN && l.shadow.sumR >= cfg.shadowLiftR) why = `ders yanlış çıktı: dersten sonra uyan ${l.shadow.n} işlem toplam +${l.shadow.sumR}R kazandı`;
    else if (!stillBad(st, cfg)) why = `kalıp düzeldi: son ${cfg.window} seansta ${st.n} işlem · %${st.winPct} kazanç · ort. ${st.avgR}R`;
    if (why) { l.until = now; l.liftWhy = why; l.liftDate = today; lifted.push(l); }
  }
  // 2) yeni dersler
  const active = lessons.filter((l) => l.until == null);
  const cool = (k: string) => lessons.some((l) => patKey(l.when) === k && l.liftDate && sessionsSince(sessions, l.liftDate) < cfg.cooldown);
  const blockedIds = new Set(pool.filter((t) => active.some((l) => patMatch(l.when, t.f))).map((t) => t.id));
  const cands = candidatePatterns(pool, cfg.pairs)
    .map((p) => ({ p, k: patKey(p), s: statOf(pool.filter((t) => patMatch(p, t.f))) }))
    .filter((c) => isBad(c.s, cfg) && !cool(c.k) && !active.some((l) => patKey(l.when) === c.k))
    .sort((a, b) => a.s.sumR - b.s.sumR);
  for (const c of cands) {
    if (active.length >= cfg.maxActive) break;
    // daha genel bir aktif ders bunu zaten kapsıyorsa ya da bu çoğunlukla aynı işlemleri engelliyorsa atla
    const hits = pool.filter((t) => patMatch(c.p, t.f));
    const fresh = hits.filter((t) => !blockedIds.has(t.id));
    if (fresh.length < cfg.minN * 0.6) continue;
    if ((blockedIds.size + fresh.length) / Math.max(1, pool.length) > cfg.maxBlockShare) continue;
    const l: Lesson = {
      id: `${scope}-${c.k}-${today}`, scope, when: c.p, text: patText(c.p), since: now, until: null, createdDate: today,
      stats: c.s, shadow: { n: 0, sumR: 0, ids: [] },
    };
    lessons.push(l);
    active.push(l);
    created.push(l);
    for (const t of fresh) blockedIds.add(t.id);
  }
  return { created, lifted };
}

function sessionsSince(sessions: string[], d: string): number {
  return sessions.filter((s) => s > d).length;
}

// ── saat sonu analizi ────────────────────────────────────────────────

export interface Verdict {
  id: string; clock: string; side: Side; r: number; ok: boolean; why: string[];
  /** girişte uyan etkin ders (gözlem) ve dersin bu işlemde haklı çıkıp çıkmadığı (işlem kaybettiyse haklı) */
  lesson?: string; lessonRight?: boolean;
}
export interface HourReport {
  /** saat sonu (NY, "11:00") */
  hour: string;
  at: number;
  /** bu saatte biten işlemler (motorun kendisi — gözlem modunda ders işlemi değiştirmez) */
  trades: Verdict[];
  /** bu saat sonunda çıkarılan / kaldırılan dersler (metin) */
  created: string[];
  lifted: string[];
  /** günün o ana kadarki toplamı */
  dayR: number;
  dayN: number;
}

/** işlemin doğru/yanlış kararı + nedenleri. `stat` = pencere istatistiği (tek özellik bazında) */
export function diagnose(t: LTrade, featStat: (k: FeatKey, v: string) => PatStat | null): Verdict {
  const ok = t.r > 0;
  const why: string[] = [];
  if (ok) {
    why.push(t.h1Hit ? `doğru: ilk hedef alındı, sonuç +${t.r}R` : `doğru: +${t.r}R ile kapandı`);
  } else {
    if (t.mfe < 0.25) why.push(`giriş yanlış: fiyat girişten sonra lehe hiç gitmedi (en iyi +${r2(t.mfe)}R)`);
    else if (t.mfe >= 0.75 && !t.h1Hit) why.push(`çıkış zayıf: +${r2(t.mfe)}R'ye gitti, hedefe ulaşmadan döndü`);
    else why.push(`zayıf hareket: en iyi +${r2(t.mfe)}R, en kötü −${r2(Math.abs(t.mae))}R`);
    const bad = FEAT_KEYS.map((k) => ({ k, v: t.f[k], s: featStat(k, t.f[k]) }))
      .filter((x) => x.s && x.s.n >= 5 && x.s.avgR <= -0.2)
      .sort((a, b) => (a.s as PatStat).avgR - (b.s as PatStat).avgR)
      .slice(0, 3);
    for (const b of bad) why.push(`${FEAT_TEXT[b.k][b.v]}: ${b.s!.n} işlem · %${b.s!.winPct} kazanç · ort. ${b.s!.avgR}R`);
  }
  return { id: t.id, clock: t.clock, side: t.side, r: t.r, ok, why };
}
