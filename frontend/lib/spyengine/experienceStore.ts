/**
 * Şeflerin deneyim hafızası — sunucu. shared_store `spyengine_experience`: {from, upTo, days, cells}.
 *  · Her akşam kapanıştan 10 dk sonra günün formasyonları gerçek sonuçlarıyla eklenir (kaçan günler de tamamlanır).
 *  · expAt: girişte "bu kurulumu kaç kez gördüm, kaçı tuttu" notu. BOGA Şef ve Hızlı Şef işlemine yazar, işlemi ENGELLEMEZ.
 *  · karne: notların gerçek işlem sonucuyla karşılaştırması. Zayıf notlu işlemler kalıcı olarak zarar yazarsa eleme kararı kullanıcınındır.
 * ÖLÇÜM (2026-12-26; 9 Mar–24 Ara 203 seans; her gün yalnız önceki günlerin deneyimiyle): zayıf notluları elemek Şef'te 110 işlem $28207 → 104 işlem $27164,
 *  Hızlı Şef'te 97 işlem $334 → 92 işlem $280. Kitabın rejim ≥6 kapısı Şef'te $21755, Hızlı Şef'te $264. İkisi de kazancı düşürdü → kapı yok.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import type { HTrade } from "../hunter/engine";
import { isRthBar, isTradingDay, nyParts, rthCloseMinOf, type Bar } from "./core";
import { addSamples, cellKey, judge, samplesAt, SHRINK, type Experience, type Judge } from "./experience";
import { EXPERIENCE_SEED } from "./experienceSeed";
import type { Follow } from "./follow";
import { liveTrackSpy } from "./liveTrack";
import { FORM_IDS, FORMS, readSetups } from "./playbook";
import type { PulseWord } from "./pulse";
import { pulseView } from "./pulseStore";

const PROD = process.platform === "linux";
const KEY = PROD ? "spyengine_experience" : "spyenginedev_experience";
interface Doc { from: string; upTo: string; days: number; cells: Experience }
/** işleme yazılan not */
export interface ExpNote { v: Judge["verdict"]; text: string }

const G = globalThis as typeof globalThis & { __bogaExp?: { doc: Doc | null; bars: Bar[]; at: number; timer?: NodeJS.Timeout } };
const M = (G.__bogaExp ??= { doc: null, bars: [], at: 0 });
const sec = () => Math.floor(Date.now() / 1000);

async function load(): Promise<Doc> {
  if (M.doc) return M.doc;
  const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", KEY).maybeSingle();
  if (error) throw new Error(`deneyim okunamadı: ${error.message}`);
  return (M.doc = (data?.value as Doc | undefined) ?? structuredClone(EXPERIENCE_SEED));
}

/** geçmiş + bugünün normal seans 5m mumları */
async function bars(now: number): Promise<Bar[]> {
  if (now - M.at < 4 && M.bars.length) return M.bars;
  const lt = await liveTrackSpy(now), d = (b: Bar) => nyParts(b.time).ymd;
  M.bars = [...(lt.hist5 ?? []).filter((b) => d(b) < lt.date), ...(lt.inp?.m5 ?? []).filter((b) => d(b) === lt.date)].filter(isRthBar);
  M.at = now;
  return M.bars;
}
async function readNow(now: number) {
  const b = (await bars(now)).filter((x) => x.time + 300 <= now), l = b.at(-1);
  return l && now - l.time < 900 ? readSetups(b.slice(-801)) : null;
}

const noteOf = (j: Judge): ExpNote => ({
  v: j.verdict,
  text: j.forms.length ? j.forms.map((f) => `${FORMS[f.form]}: ${f.n} kez görüldü, %${Math.round((100 * f.win) / Math.max(1, f.n))} tuttu`).join(" · ") : "Kitaptaki 12 formasyondan biri yok",
});
/** Girişteki deneyim notu; okunamazsa null (işlemi hiçbir zaman durdurmaz) */
export async function expAt(side: "CALL" | "PUT", now = sec()): Promise<ExpNote | null> {
  try { return noteOf(judge((await load()).cells, await readNow(now), side === "CALL" ? 1 : -1)); }
  catch (e) { console.error(`[deneyim] ${e instanceof Error ? e.message : String(e)}`); return null; }
}

/** Biten seansları deneyime ekler; eklenen gün sayısını döner */
export async function learnDays(now = sec()): Promise<number> {
  const p = nyParts(now), doc = await load(), over = (d: string) => d < p.ymd || (d === p.ymd && p.minutes >= rthCloseMinOf(d) + 10);
  if (!isTradingDay(p.ymd) && doc.upTo >= p.ymd) return 0;
  if (doc.upTo >= p.ymd || (isTradingDay(p.ymd) && p.minutes >= 570 && p.minutes < rthCloseMinOf(p.ymd) + 10)) return 0;
  const b = await bars(now), days = [...new Set(b.map((x) => nyParts(x.time).ymd))].filter((d) => d > doc.upTo && over(d));
  if (!days.length) return 0;
  const next: Doc = structuredClone(doc);
  for (const d of days) {
    const end = rthCloseMinOf(d);
    let k = 0;
    for (let i = 60; i < b.length; i++) {
      const q = nyParts(b[i].time);
      if (q.ymd !== d) continue;
      k++;
      if (q.minutes + 5 <= end - 60) addSamples(next.cells, samplesAt(b, i));
    }
    if (k < ((end - 570) / 5) * 0.9) { console.error(`[deneyim] ${d} mumları eksik (${k}), beklenecek`); return 0; }
    next.upTo = d; next.days++;
  }
  const { error } = await supabaseAdmin.from("shared_store").upsert({ key: KEY, value: next, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(`deneyim yazılamadı: ${error.message}`);
  M.doc = next;
  console.log(`[deneyim] ${days.join(", ")} eklendi, toplam ${next.days} seans`);
  return days.length;
}

export function startExperience(): void {
  if (M.timer) return;
  const run = () => void learnDays().catch((e) => console.error(`[deneyim] ${e instanceof Error ? e.message : String(e)}`));
  M.timer = setInterval(run, 600_000);
  M.timer.unref();
  console.log("[deneyim] şeflerin hafızası başladı");
}

export interface CardRow { v: ExpNote["v"] | PulseWord; n: number; win: number; /** ortalama getiri (oran) */ avg: number }
const card = (words: readonly CardRow["v"][], xs: { v?: CardRow["v"]; pct: number }[]): CardRow[] => words.map((v) => {
  const a = xs.filter((x) => x.v === v);
  return { v, n: a.length, win: a.filter((x) => x.pct > 0).length, avg: a.length ? a.reduce((s, x) => s + x.pct, 0) / a.length : 0 };
});
const values = async (like: string) => {
  const { data, error } = await supabaseAdmin.from("shared_store").select("key,value").like("key", like).order("key", { ascending: false }).limit(120);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.value as unknown);
};

/** iki şefin biten işlemleri; gün belgeleri 5 dakikada bir okunur */
let done: { at: number; sef: Done[]; hizli: Done[] } | null = null;
interface Done { exp?: ExpNote["v"]; pulse?: PulseWord; pct: number }
async function trades(now: number) {
  if (done && now - done.at < 300) return done;
  const [chief, fast] = await Promise.all([values(PROD ? "spyengine_follow:%" : "spyenginedev_follow:%"), values(PROD ? "hunter:day:%" : "hunterdev:day:%")]);
  return (done = {
    at: now,
    sef: chief.flatMap((d) => (d as { items?: Follow[] }).items ?? []).flatMap((f) => (f.out ? [{ exp: f.exp?.v, pulse: f.pulse?.v, pct: f.out.pct }] : [])),
    hizli: fast.flatMap((d) => (d as { trades?: HTrade[] }).trades ?? []).flatMap((t) => (t.out ? [{ exp: t.exp?.v, pulse: t.pulse?.v, pct: t.out.px / t.entry - 1 }] : [])),
  });
}
const cards = (a: Done[]) => ({
  exp: card(["İYİ", "NÖTR", "ZAYIF", "YOK"], a.map((x) => ({ v: x.exp, pct: x.pct }))),
  pulse: card(["DESTEKLİYOR", "KARIŞIK", "TERS"], a.map((x) => ({ v: x.pulse, pct: x.pct }))),
});

export async function experienceView() {
  const now = sec(), doc = await load(), p = nyParts(now), open = isTradingDay(p.ymd) && p.minutes >= 580 && p.minutes < rthCloseMinOf(p.ymd);
  const [r, t, pulse] = await Promise.all([open ? readNow(now).catch(() => null) : null, trades(now), pulseView()]);
  const forms = FORM_IDS.map((f) => {
    const row = ([1, 0] as const).map((s) => { const c = doc.cells[cellKey(f, s)] ?? { n: 0, win: 0, sum: 0 }; return { n: c.n, win: c.win, avg: c.sum / (c.n + SHRINK) }; });
    return { id: f, name: FORMS[f], same: row[0], other: row[1] };
  });
  return {
    now, from: doc.from, upTo: doc.upTo, days: doc.days, forms, pulse,
    live: r ? { CALL: noteOf(judge(doc.cells, r, 1)), PUT: noteOf(judge(doc.cells, r, -1)), at: r.ctx.t } : null,
    card: { sef: cards(t.sef), hizli: cards(t.hizli) },
  };
}
export type ExperienceView = Awaited<ReturnType<typeof experienceView>>;
