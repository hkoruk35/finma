/**
 * SPY OPSİYON günlük arşivi (sunucu; 2026-12-28, kullanıcı talebi). Supabase `shared_store`: `spyopsiyon_day:{tarih}` → DayDoc.
 * v2 (2026-12-30): sayfanın tamamı saklanır — BOGA Şef'in önerileri, alış/satışları (saat, adet, fiyat), adımları ve SPY Engine işaretleri.
 * Her seansın SPY 1m mumları ve o gün ATM / OTM1 / OTM2 olabilmiş TÜM kontratların (gün dibi − 2 … gün tepesi + 2) gerçek 1m primleri.
 * Süresi dolan kontratın verisi Tradier'dan ertesi gün silinir → kayıt opsiyon kapanışından hemen sonra (kapanış + 16 dk) alınır,
 * tamamlanana kadar 5 dakikada bir yeniden denenir. Tam kaydedilen gün bir daha değişmez, eski günler silinmez.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { isTradingDay, nyDateTimeToEpoch, nyParts, rthCloseMinOf } from "../spyengine/core";
import { occSymbol } from "../spyengine/tradier";
import { followView } from "../spyengine/followStore";
import { otmOf, picksOf, type DayDoc, type DayLeg, type OptBar } from "./calc";
import { engineDay } from "./engineDay";
import { dayBars } from "./feed";

const PRE = "spyopsiyon_day:", sec = () => Math.floor(Date.now() / 1000);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function readDay(date: string): Promise<DayDoc | null> {
  const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", PRE + date).maybeSingle();
  if (error) throw new Error(`arşiv okunamadı: ${error.message}`);
  return (data?.value as DayDoc | undefined) ?? null;
}

/** kayıtlı günler, yeniden eskiye */
export async function listDays(): Promise<string[]> {
  const { data, error } = await supabaseAdmin.from("shared_store").select("key").like("key", `${PRE}%`).order("key", { ascending: false }).limit(1000);
  if (error) throw new Error(`arşiv listesi okunamadı: ${error.message}`);
  return (data ?? []).map((r) => String(r.key).slice(PRE.length));
}

/** SPY'ın gün tepesi ve dibine göre kaydedilecek strike aralığı */
export function strikeRange(spy: OptBar[]): [number, number] {
  return [Math.round(Math.min(...spy.map((b) => b[3]))) - 2, Math.round(Math.max(...spy.map((b) => b[2]))) + 2];
}

/** yarım kalan denemede alınan kontratlar bellekte kalır, sonraki denemede yalnız eksikler istenir */
const part: { date: string; legs: Map<string, OptBar[]> } = { date: "", legs: new Map() };

/** günü toplar; eksik varsa null (yeniden denenir) */
export async function collectDay(date: string, gap = 1700): Promise<DayDoc | null> {
  if (part.date !== date) { part.date = date; part.legs.clear(); }
  const open = nyDateTimeToEpoch(date, 570), close = nyDateTimeToEpoch(date, rthCloseMinOf(date));
  const spy = (await dayBars("SPY", date))?.filter((b) => b[0] >= open && b[0] < close) ?? [];
  if (!spy.length || spy[spy.length - 1][0] < close - 180 || spy[0][0] > open + 300) return null;
  const [lo, hi] = strikeRange(spy), legs: DayLeg[] = [];
  let missing = 0;
  for (const side of ["CALL", "PUT"] as const) for (let strike = lo; strike <= hi; strike++) {
    const occ = occSymbol("SPY", date, side, strike);
    let bars = part.legs.get(occ);
    if (!bars) {
      await wait(gap); // dakikada en çok ~35 istek
      const b = await dayBars(occ, date);
      if (!b) { missing++; continue; }
      bars = b;
      part.legs.set(occ, b);
    }
    if (bars.length) legs.push({ occ, side, strike, bars });
  }
  // önerilen (ve OTM1 / OTM2'si) ama aralık dışında kalan ya da vadesi başka gün olan kontratlar
  const { items } = await followView(date);
  for (const p of picksOf(items).flatMap((x) => [x, ...otmOf(x).map((o) => ({ ...o, side: x.side }))])) if (!legs.some((l) => l.occ === p.occ)) {
    await wait(gap);
    const b = await dayBars(p.occ, date);
    if (!b) missing++; else if (b.length) legs.push({ occ: p.occ, side: p.side, strike: p.strike, bars: b });
  }
  if (missing || !legs.length) return null;
  // işaretler okunamazsa bir saat yeniden denenir; sonra primler kaybolmasın diye işaretsiz kaydedilir
  const engine = await engineDay(date).catch((e) => { if (sec() < close + 76 * 60) throw e; console.error(`[spyopsiyon] işaretler okunamadı: ${e instanceof Error ? e.message : String(e)}`); return undefined; });
  return { v: 2, date, spy, legs, savedAt: sec(), follow: items, engine };
}

const state = globalThis as typeof globalThis & { __spyOptArchive?: NodeJS.Timeout };
let done = "", running = false;

async function tick(): Promise<void> {
  const p = nyParts(sec());
  if (running || done === p.ymd || !isTradingDay(p.ymd) || p.minutes < rthCloseMinOf(p.ymd) + 16) return;
  running = true;
  try {
    if (((await readDay(p.ymd))?.v ?? 0) < 2) {
      const doc = await collectDay(p.ymd);
      if (!doc) { console.log(`[spyopsiyon] ${p.ymd} arşivi eksik, yeniden denenecek`); return; }
      const { error } = await supabaseAdmin.from("shared_store").upsert({ key: PRE + p.ymd, value: doc }, { onConflict: "key" });
      if (error) throw new Error(error.message);
      console.log(`[spyopsiyon] ${p.ymd} arşivlendi: ${doc.legs.length} kontrat`);
    }
    done = p.ymd;
    part.legs.clear();
  } catch (e) { console.error(`[spyopsiyon] arşiv: ${e instanceof Error ? e.message : String(e)}`); } finally { running = false; }
}

export function startSpyOptArchive(): void {
  if (state.__spyOptArchive) return;
  state.__spyOptArchive = setInterval(() => { void tick(); }, 5 * 60_000);
  state.__spyOptArchive.unref();
  setTimeout(() => { void tick(); }, 60_000).unref();
}
