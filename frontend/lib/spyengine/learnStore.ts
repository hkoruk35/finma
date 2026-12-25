/**
 * v3.24 (2026-12-08) — Kendi kendine öğrenme deposu + SAAT SONU ANALİZİ (gözlem modu). Supabase `shared_store` anahtarı
 * `{sembol}engine_learn` (spyengine_learn, qqqengine_learn, …). Değer: { v, lessons, hist, reports, updatedAt }.
 *
 *  · hist[tarih] = o günün HAM motor işlemleri (sunucu oynatması, Yahoo 5m — trackerStore.replayTrackDay), giriş özellikleriyle.
 *    Motor sürümü değişince (ENGINES[sym].version) gün yeniden oynatılır. Son ~45 seans.
 *  · Her saat sonunda (10:00 … 16:00 ET, learnScheduler) bugün o saate kadar oynatılır; o saatte biten her işlem DOĞRU / YANLIŞ
 *    kararı ve nedeniyle rapora yazılır (learn.diagnose), girişte uyan ders varsa dersin haklı çıkıp çıkmadığı da.
 *  · Ardından dersler güncellenir (learn.updateLessons): yeni zararlı kalıp → ders (since = saat sonu); derse uyan işlemler toplamda
 *    kârlıysa ya da kalıp düzeldiyse → ders kaldırılır (until). Kaldırılan ders silinmez (geçmiş sayfa okumaları değişmesin).
 *  · GÖZLEM MODU: ders motorun kararını DEĞİŞTİRMEZ; sayfa dersleri trackerRead'e "warn" ile verir, TETİK kaydına uyarı eklenir.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { dropBadPrints, isRthBar, isTradingDay, normalizeBars, nyDateTimeToEpoch, nyParts, rthCloseMinOf, snapToInterval, type Bar } from "./core";
import { chart } from "./openForecastFetch";
import { ENGINES, type EngineSymbol } from "./engines";
import { refSymbolOf, replayTrackDay } from "./trackerStore";
import {
  candidatePatterns, diagnose, FEAT_KEYS, LEARN_ENGINE, LEARN_V, lessonHit, ltradeOf, patKey, patMatch, patText, statOf, updateLessons,
  type HourReport, type Lesson, type LTrade, type PatStat,
} from "./learn";

const keyOf = (sym: string) => `${sym.toLowerCase()}engine_learn`;
const HIST_DAYS = 45;
const REPORT_DAYS = 15;
const MAX_LESSONS = 60;

interface Store {
  v: number;
  lessons: Lesson[];
  hist: Record<string, { ver: string; trades: LTrade[] }>;
  reports: Record<string, HourReport[]>;
  updatedAt: string;
}

const emptyStore = (): Store => ({ v: LEARN_V, lessons: [], hist: {}, reports: {}, updatedAt: "" });

async function readStore(sym: string): Promise<Store> {
  try {
    const { data } = await supabaseAdmin.from("shared_store").select("value").eq("key", keyOf(sym)).maybeSingle();
    const v = data?.value as Partial<Store> | undefined;
    if (v && typeof v === "object" && v.v === LEARN_V) {
      return { v: LEARN_V, lessons: v.lessons ?? [], hist: v.hist ?? {}, reports: v.reports ?? {}, updatedAt: v.updatedAt ?? "" };
    }
  } catch {
    // Supabase erişilemiyorsa boş — sayfa yine çalışsın
  }
  return emptyStore();
}

async function writeStore(sym: string, s: Store): Promise<void> {
  const hd = Object.keys(s.hist).sort();
  for (const k of hd.slice(0, Math.max(0, hd.length - HIST_DAYS))) delete s.hist[k];
  const rd = Object.keys(s.reports).sort();
  for (const k of rd.slice(0, Math.max(0, rd.length - REPORT_DAYS))) delete s.reports[k];
  // kaldırılmış en eski dersler budanır (etkinler kalır)
  while (s.lessons.length > MAX_LESSONS) {
    const i = s.lessons.findIndex((l) => l.until != null);
    if (i < 0) break;
    s.lessons.splice(i, 1);
  }
  s.updatedAt = new Date().toISOString();
  await supabaseAdmin.from("shared_store").upsert({ key: keyOf(sym), value: s }, { onConflict: "key" });
}

const m5Of = async (sym: string): Promise<Bar[]> => dropBadPrints(snapToInterval(normalizeBars(await chart(sym, "60d")), 300)).bars;
const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** saat sonu dakikası (NY): 10:00 … 16:00; seans öncesi / ilk saat dolmadıysa null */
export function hourSlotOf(minutes: number, close = 16 * 60): number | null {
  if (minutes >= 16 * 60 + 7) return 16 * 60;
  if (minutes >= close + 7) return null; // yarım gün: kapanıştan sonra saat başı raporu yok, gün sonu raporu 16:07'de
  const m = Math.floor((minutes - 3) / 60) * 60;
  return m >= 10 * 60 && m < 16 * 60 ? m : null;
}

const memo: Partial<Record<string, number>> = {};

/**
 * Bir motor için: ham geçmişi tamamlar, bugünün en son saat sonu raporunu yazar (yoksa), dersleri günceller.
 * `nowSec` = analiz anı (varsayılan şimdi). Döner: yazılan rapor (yoksa null).
 */
export async function runLearn(sym: EngineSymbol, nowSec = Math.floor(Date.now() / 1000)): Promise<HourReport | null> {
  memo[sym] = Date.now();
  const store = await readStore(sym);
  const m5 = await m5Of(sym);
  if (!m5.length) return null;
  const refSym = refSymbolOf(sym);
  const refM5 = refSym ? await m5Of(refSym) : null;
  const ver = ENGINES[sym].version;
  const np = nyParts(nowSec);
  const dates = Array.from(new Set(m5.filter(isRthBar).map((b) => nyParts(b.time).ymd))).sort();
  // ilk ~15 gün göstergelerin ısınması için (trackerStore ile aynı)
  const usable = dates.slice(Math.min(15, Math.max(0, dates.length - 1)));
  const closeSec = (d: string) => nyDateTimeToEpoch(d, 16 * 60 + 5);
  if (sym === "SPY") await (await import("./dayStyleStore")).loadDayCtx(nowSec);
  // 1) tamamlanmış günlerin ham işlemleri
  for (const d of usable.slice(-HIST_DAYS)) {
    if (d > np.ymd || (d === np.ymd && np.minutes < 16 * 60 + 5)) continue;
    if (store.hist[d]?.ver === ver) continue;
    const r = replayTrackDay(m5, d, sym, refM5, null, closeSec(d));
    if (!r) continue;
    store.hist[d] = { ver, trades: r.trades.map((t) => ltradeOf(t, d)).filter(Boolean) as LTrade[] };
  }
  // 2) bugün: saat sonu
  const today = np.ymd;
  const slot = hourSlotOf(np.minutes, rthCloseMinOf(np.ymd));
  const hasToday = usable.includes(today) && isTradingDay(today);
  let report: HourReport | null = null;
  let todayTs: LTrade[] = [];
  let analysisAt = nowSec;
  if (hasToday && slot != null) {
    const endSec = slot >= 16 * 60 ? closeSec(today) : nyDateTimeToEpoch(today, slot);
    analysisAt = endSec;
    const r = replayTrackDay(m5, today, sym, refM5, null, endSec);
    todayTs = (r?.trades ?? []).map((t) => ltradeOf(t, today)).filter((t): t is LTrade => !!t && (t.x as number) < endSec);
    const reps = (store.reports[today] ??= []);
    const hour = hm(slot);
    if (!reps.some((x) => x.hour === hour)) {
      const lastAt = reps.length ? reps[reps.length - 1].at : 0;
      const sessions = Object.keys(store.hist).sort().slice(-LEARN_ENGINE.window);
      const pool = sessions.flatMap((d) => store.hist[d].trades);
      const featStat = (k: (typeof FEAT_KEYS)[number], v: string): PatStat | null => {
        const ts = pool.filter((t) => t.f[k] === v);
        return ts.length ? statOf(ts) : null;
      };
      const trades = todayTs.filter((t) => (t.x as number) >= lastAt).map((t) => {
        const v = diagnose(t, featStat);
        const l = lessonHit(store.lessons, t.f, t.t);
        return l ? { ...v, lesson: l.text, lessonRight: t.r <= 0 } : v;
      });
      report = {
        hour, at: endSec, trades, created: [], lifted: [],
        dayR: Math.round(todayTs.reduce((a, t) => a + t.r, 0) * 100) / 100, dayN: todayTs.length,
      };
      reps.push(report);
    }
    if (slot >= 16 * 60) store.hist[today] = { ver, trades: todayTs };
  }
  // 3) dersler (düzeltme + yeni) — pencere: tamamlanmış günler + bugün o ana kadar biten işlemler
  const histDays = Object.keys(store.hist).sort();
  const sessions = histDays.includes(today) || !todayTs.length ? histDays : [...histDays, today];
  const ts = [...histDays.flatMap((d) => (d === today ? [] : store.hist[d].trades)), ...(store.hist[today]?.trades ?? todayTs)];
  const ch = updateLessons(store.lessons, ts, analysisAt, today, LEARN_ENGINE, "ENGINE", sessions);
  if (report) {
    report.created = ch.created.map((l) => l.text);
    report.lifted = ch.lifted.map((l) => `${l.text} — ${l.liftWhy}`);
  }
  await writeStore(sym, store);
  return report;
}

export interface LearnView {
  mode: "warn";
  lessons: Lesson[];
  reports: { date: string; hours: HourReport[] }[];
  /** derse yaklaşan kalıplar (henüz eşik altında) — izleniyor */
  watch: { text: string; stat: PatStat }[];
  /** pencere özeti */
  window: { sessions: number; n: number; sumR: number; winPct: number; from: string | null; to: string | null };
  updatedAt: string;
}

/** sayfa için: dersler (kaldırılanlar dahil — geçmiş okumalar için), son raporlar, izlenen kalıplar. Bayatsa (≥ 70 dk) önce analiz. */
export async function readLearn(sym: EngineSymbol): Promise<LearnView> {
  let store = await readStore(sym);
  const age = store.updatedAt ? Date.now() - Date.parse(store.updatedAt) : Infinity;
  if (age > 70 * 60 * 1000 && (!memo[sym] || Date.now() - memo[sym]! > 10 * 60 * 1000)) {
    try { await runLearn(sym); store = await readStore(sym); } catch { /* sonraki çağrıda */ }
  }
  const sessions = Object.keys(store.hist).sort().slice(-LEARN_ENGINE.window);
  const pool = sessions.flatMap((d) => store.hist[d].trades);
  const active = store.lessons.filter((l) => l.until == null);
  const C = LEARN_ENGINE;
  const watch = candidatePatterns(pool, C.pairs)
    .filter((p) => !active.some((l) => patKey(l.when) === patKey(p)))
    .map((p) => ({ p, stat: statOf(pool.filter((t) => patMatch(p, t.f))) }))
    .filter((x) => x.stat.n >= 8 && x.stat.avgR <= -0.3 && x.stat.sumR <= -3)
    .sort((a, b) => a.stat.sumR - b.stat.sumR)
    .slice(0, 6)
    .map((x) => ({ text: patText(x.p), stat: x.stat }));
  const all = statOf(pool);
  return {
    mode: "warn",
    lessons: store.lessons,
    reports: Object.keys(store.reports).sort().reverse().slice(0, 5).map((d) => ({ date: d, hours: store.reports[d] })),
    watch,
    window: { sessions: sessions.length, n: all.n, sumR: all.sumR, winPct: all.winPct, from: sessions[0] ?? null, to: sessions[sessions.length - 1] ?? null },
    updatedAt: store.updatedAt,
  };
}
