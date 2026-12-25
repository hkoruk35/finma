/**
 * SPY gamma kaydı (sunucu): Tradier canlı zinciri + Supabase `shared_store` anahtarı `spyengine_gex_log`.
 * Zamanlı yazıcı üretim sunucusu içindeki gexScheduler'dır; sayfa yalnız okur. Kayıt yalnız ölçüm içindir,
 * Takip Sistemi kararlarına girmez.
 */

import { supabaseAdmin } from "@/lib/supabase-admin";
import { closeShiftOf, isTradingDay, nyDateTimeToEpoch, nyParts } from "./core";
import { computeGex, type GexExpiry, type GexRead } from "./gex";
import { tradierChain, tradierExpirations } from "./tradier";

const STORE_KEY = "spyengine_gex_log";
const CACHE_MS = 5 * 60 * 1000;
const STALE_MS = 30 * 60 * 1000;
/** en uzun kapsam 45 gün; daha uzak vadeler istenmez */
const MAX_DAYS = 45;
const MAX_SESSIONS = 90;
const BUCKET_MIN = 30;
const FIRST_MIN = 9 * 60;
const LAST_MIN = 16 * 60 + 10;

export interface GexSnapshot extends GexRead { bucket: number }
interface Store { sessions: Record<string, { date: string; snapshots: GexSnapshot[] }>; updatedAt: string }

let cache: { at: number; value: GexRead } | null = null;
let inflight: Promise<GexRead | null> | null = null;

/** 45 güne kadar vadelerin tamamı. Bir vade bile eksikse null: eksik zincir net GEX'i sessizce bozar. */
async function loadGex(): Promise<GexRead | null> {
  const now = Math.floor(Date.now() / 1000);
  const expirations = (await tradierExpirations("SPY"))?.filter((d) => {
    const end = nyDateTimeToEpoch(d, 16 * 60);
    return end > now && end - now <= MAX_DAYS * 86400;
  });
  if (!expirations?.length) return null;
  const expiries: GexExpiry[] = [];
  let spot = 0, quotedSec = 0;
  // sırayla: kontrat paneliyle aynı kotayı paylaşır
  for (const expiry of expirations) {
    const c = await tradierChain("SPY", expiry);
    if (!c) return null;
    spot = c.spot;
    quotedSec = Math.max(quotedSec, c.quotedSec);
    expiries.push({ expiry, quotedSec: c.quotedSec, calls: c.calls, puts: c.puts });
  }
  const m = nyParts(Math.floor(quotedSec)).minutes;
  const clock = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return computeGex({ spot, source: `Tradier canlı ${clock} ET`, expiries }, now);
}

export async function fetchGex(): Promise<GexRead | null> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  inflight ??= loadGex().catch(() => null).finally(() => { inflight = null; });
  const value = await inflight;
  if (value) cache = { at: Date.now(), value };
  // kısa kesintide kart ve Günlük Plan son okumayı kullanır; kayıt yazıcısı `at` ile tazeliği ayrıca denetler
  return value ?? (cache && Date.now() - cache.at < STALE_MS ? cache.value : null);
}

async function readStore(): Promise<Store> {
  const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", STORE_KEY).maybeSingle();
  if (error) throw new Error(error.message);
  const v = data?.value as Store | undefined;
  return v?.sessions ? v : { sessions: {}, updatedAt: "" };
}

/** Tatil gününe yazılmış kayıt (25 Aralık 2026) gösterilmez */
export async function readGexDay(date: string): Promise<GexSnapshot[]> {
  if (!isTradingDay(date)) return [];
  try {
    return (await readStore()).sessions[date]?.snapshots ?? [];
  } catch {
    return [];
  }
}

/** Kayıt saatindeyse NY tarihi ve 30 dakikalık dilim */
export function currentGexBucket(nowSec = Math.floor(Date.now() / 1000)): { date: string; bucket: number } | null {
  const now = nyParts(nowSec);
  if (!isTradingDay(now.ymd) || now.minutes < FIRST_MIN || now.minutes > LAST_MIN - closeShiftOf(now.ymd)) return null;
  return { date: now.ymd, bucket: Math.floor(now.minutes / BUCKET_MIN) * BUCKET_MIN };
}

/** NY işlem saatlerinde 30 dakikalık dilim başına bir özet yazar. */
export async function recordGexSnapshot(): Promise<{ saved: boolean; reason: string; date: string; bucket: number | null; count: number }> {
  const slot = currentGexBucket();
  if (!slot) return { saved: false, reason: "kayıt saati dışında", date: nyParts(Math.floor(Date.now() / 1000)).ymd, bucket: null, count: 0 };
  const { date, bucket } = slot;
  const store = await readStore();
  const day = store.sessions[date] ?? { date, snapshots: [] };
  if (day.snapshots.some((s) => s.bucket === bucket)) {
    return { saved: false, reason: "bu dilim zaten kayıtlı", date, bucket, count: day.snapshots.length };
  }
  const read = await fetchGex();
  if (!read || Date.now() / 1000 - read.at > 2 * CACHE_MS / 1000) throw new Error("Tradier zinciri alınamadı");

  day.snapshots = [...day.snapshots, { ...read, bucket }].sort((a, b) => a.bucket - b.bucket);
  store.sessions[date] = day;
  for (const k of Object.keys(store.sessions).sort().reverse().slice(MAX_SESSIONS)) delete store.sessions[k];
  store.updatedAt = new Date().toISOString();

  const { error } = await supabaseAdmin.from("shared_store").upsert({ key: STORE_KEY, value: store }, { onConflict: "key" });
  if (error) throw new Error(error.message);
  return { saved: true, reason: "kaydedildi", date, bucket, count: day.snapshots.length };
}
