/**
 * v3.20 (2026-12-03) — Opsiyon takip arşivi (sunucu): Supabase `shared_store` anahtarı `{sembol}engine_optarchive`
 * (spyengine_optarchive, qqqengine_optarchive, …). Değer: { days: Record<tarih, OptRec[]>, updatedAt }.
 * Kayıtlar canlı sayfadan gelir (lib/spyengine/optionTrack.ts · trackOption — kontrat seçimi canlı zincir IV'sine bağlı olduğundan
 * sunucuda yeniden üretilemez); aynı kimlik (tarih|işlem) güncellenir. Son 250 gün, gün başına en çok 80 kayıt.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import type { OptRec } from "./optionTrack";

const keyOf = (sym: string) => `${sym.toLowerCase()}engine_optarchive`;
const MAX_DAYS = 250;
const MAX_PER_DAY = 80;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = new Set(["AÇIK", "TP ALINDI", "STOP", "KAPANDI"]);

interface Store { days: Record<string, OptRec[]>; updatedAt: string }

async function readStore(sym: string): Promise<Store> {
  try {
    const { data } = await supabaseAdmin.from("shared_store").select("value").eq("key", keyOf(sym)).maybeSingle();
    const v = data?.value as Store | undefined;
    if (v && typeof v === "object" && v.days) return { days: v.days, updatedAt: v.updatedAt ?? "" };
  } catch {
    // Supabase erişilemiyorsa boş — sayfa yine çalışsın
  }
  return { days: {}, updatedAt: "" };
}

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const okEv = (e: unknown) => e == null || (typeof e === "object" && num((e as { t: unknown }).t) && num((e as { prem: unknown }).prem));

/** gelen kaydın şeklini doğrular (fazla alan/uzun metin kırpılır) */
export function cleanRec(x: unknown, sym: string): OptRec | null {
  if (!x || typeof x !== "object") return null;
  const r = x as OptRec;
  if (r.v !== 1 || typeof r.id !== "string" || r.id.length > 80 || !DATE_RE.test(r.date) || r.sym !== sym) return null;
  if (r.side !== "CALL" && r.side !== "PUT") return null;
  if (!STATUSES.has(r.status) || !num(r.strike) || !num(r.tpPrem) || !num(r.stopPrem) || !r.buy || !okEv(r.buy)) return null;
  if (![r.tp, r.stop, r.peak, r.low, r.end].every(okEv)) return null;
  const s = JSON.stringify(r);
  if (s.length > 3000) return null;
  const c = JSON.parse(s) as OptRec;
  if (c.end) c.end.reason = String(c.end.reason).slice(0, 80);
  c.tag = String(c.tag).slice(0, 16);
  c.label = String(c.label).slice(0, 8);
  return c;
}

export async function upsertOptRecs(sym: string, recs: OptRec[]): Promise<number> {
  if (!recs.length) return 0;
  const store = await readStore(sym);
  let n = 0;
  for (const r of recs) {
    const day = (store.days[r.date] ??= []);
    const i = day.findIndex((x) => x.id === r.id);
    if (i >= 0) {
      if (JSON.stringify(day[i]) === JSON.stringify(r)) continue;
      day[i] = r;
    } else if (day.length < MAX_PER_DAY) day.push(r);
    else continue;
    n++;
  }
  if (!n) return 0;
  const keys = Object.keys(store.days).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_DAYS))) delete store.days[k];
  store.updatedAt = new Date().toISOString();
  await supabaseAdmin.from("shared_store").upsert({ key: keyOf(sym), value: store }, { onConflict: "key" });
  return n;
}

export async function readOptArchive(sym: string, days = 60): Promise<{ date: string; recs: OptRec[] }[]> {
  const store = await readStore(sym);
  return Object.keys(store.days).sort().reverse().slice(0, days).map((d) => ({ date: d, recs: store.days[d] }));
}
