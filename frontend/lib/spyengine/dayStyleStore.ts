/**
 * v3.67 — Günün tarzı verisi (sunucu): shared_store `spyengine_dayctx` {days: {YYYY-AA-GG: DayCtx}}. 09:40–09:45 ET arasında bir kez
 * hesaplanır ve DONDURULUR; sayfa, emir otomasyonu, günlük ve opsiyon arşivi aynı kaydı okur. Yalnız SPY.
 */

import { supabaseAdmin } from "@/lib/supabase-admin";
import { dropBadPrints, isTradingDay, normalizeBars, nyParts, snapToInterval, type Bar } from "./core";
import { buildDayCtx, dayCtxOf, DAYCTX_ALT_MIN, DAYCTX_END_MIN, DAYCTX_FINAL_MIN, putDayCtx, TRACK_ROOM_FROM, type DayCtx } from "./dayStyle";
import { loadChiefNoon } from "./chiefNoonStore";
import { chart } from "./openForecastFetch";

const KEY = "spyengine_dayctx";
interface Doc { days: Record<string, DayCtx>; updatedAt: string }
const S = globalThis as typeof globalThis & { __dayCtxState?: { read: boolean; checked: string; at: number; run: Promise<void> | null; timer?: NodeJS.Timeout } };
const st = (S.__dayCtxState ??= { read: false, checked: "", at: 0, run: null });

async function readDoc(): Promise<Doc> {
  const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", KEY).maybeSingle();
  if (error) throw new Error(error.message);
  const v = data?.value as Doc | undefined;
  return v?.days ? v : { days: {}, updatedAt: "" };
}

/** Bugünün kaydı yalnız bu pencerede oluşur (ilk giriş 09:45): sonradan gelen veri verilmiş bir tetiği geriye dönük değiştiremez.
 *  Pencerede veri tamamlanmazsa o gün kural hiç uygulanmaz. */
const inWindow = (np: { ymd: string; weekday: number; minutes: number }) =>
  isTradingDay(np.ymd) && np.ymd >= TRACK_ROOM_FROM && np.minutes >= DAYCTX_FINAL_MIN && np.minutes < DAYCTX_END_MIN;

async function refresh(now: number): Promise<void> {
  const d = nyParts(now).ymd;
  const doc = await readDoc();
  Object.values(doc.days).forEach(putDayCtx);
  st.read = true;
  if (doc.days[d] || !inWindow(nyParts(now))) return;
  const m5 = (b: Bar[]) => snapToInterval(normalizeBars(b), 300);
  const [spy, es, vix] = await Promise.all([chart("SPY", "60d"), chart("ES=F", "60d"), chart("^VIX", "60d")]);
  const c = buildDayCtx(d, dropBadPrints(m5(spy)).bars, m5(es), m5(vix), nyParts(Math.floor(Date.now() / 1000)).minutes >= DAYCTX_ALT_MIN);
  if (!c || !inWindow(nyParts(Math.floor(Date.now() / 1000)))) return;
  doc.days[d] = c;
  doc.updatedAt = new Date().toISOString();
  // önce kayıt, sonra kullanım: yazılamayan veri sunucu yeniden başlayınca kaybolur ve arşivle ayrışırdı
  const { error } = await supabaseAdmin.from("shared_store").upsert({ key: KEY, value: doc }, { onConflict: "key" });
  if (error) throw new Error(`yazılamadı: ${error.message}`);
  putDayCtx(c);
  console.log(`[dayctx] ${d}: beklenen yol ${c.exp} · gece ${c.night} · gap ${c.gap} · VIX ${c.vix} (${c.dVix}%)${c.alt ? " · YEDEK (SPY seans dışı)" : ""}`);
}

/** Motor çağrısından önce: bugünün (ve son günlerin) kaydını hazırlar. Hata vermez, en çok 4 sn bekletir; kayıt hazırsa ağa çıkmaz. */
export async function loadDayCtx(now = Math.floor(Date.now() / 1000)): Promise<void> {
  await Promise.race([loadChiefNoon(now), new Promise((r) => setTimeout(r, 4000))]);
  const np = nyParts(now);
  const due = inWindow(np) && !dayCtxOf(np.ymd);
  if (!due && st.read && st.checked === np.ymd) return;
  if (!st.run) {
    if (Date.now() - st.at < 10_000) return;
    st.at = Date.now();
    st.run = refresh(now).then(() => { st.checked = np.ymd; }).catch((e) => { console.error(`[dayctx] ${e instanceof Error ? e.message : String(e)}`); }).finally(() => { st.run = null; });
  }
  await Promise.race([st.run, new Promise((r) => setTimeout(r, 4000))]);
}

/** 09:40'ta kaydı motor tetiğinden önce hazırlar */
export function startDayCtxScheduler(): void {
  if (st.timer) return;
  st.timer = setInterval(() => {
    const np = nyParts(Math.floor(Date.now() / 1000));
    if (inWindow(np)) void loadDayCtx();
  }, 5_000);
  st.timer.unref();
  console.log("[dayctx] zamanlayıcı başladı");
}
