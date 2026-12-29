/** v3.98 — biten günlerin Şef kaydından "12:00'ye kadar alış yaptı mı" bilgisi (sunucu). Bugünü seans içinde followStore canlı yazar. */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { putChiefNoon, chiefNoonOf } from "./chiefNoon";
import { nyParts } from "./core";
import { boughtByNoon, NOON_STOP, type Follow } from "./follow";

const PRE = process.platform === "linux" ? "spyengine_follow:" : "spyenginedev_follow:";
let done = "", at = 0;

/** Günde bir kez okur; hata vermez (okunamazsa motor kendi işlemine bakar, 30 sn sonra yeniden denenir) */
export async function loadChiefNoon(now = Math.floor(Date.now() / 1000)): Promise<void> {
  const today = nyParts(now).ymd;
  if (done === today || Date.now() - at < 30_000) return;
  at = Date.now();
  const { data, error } = await supabaseAdmin.from("shared_store").select("key,value").like("key", `${PRE}%`).gte("key", PRE + NOON_STOP.from).order("key", { ascending: false }).limit(90);
  if (error) { console.error(`[şef 12:00] ${error.message}`); return; }
  for (const r of data ?? []) {
    const v = r.value as { date: string; items?: Follow[] };
    if (chiefNoonOf(v.date) == null) putChiefNoon(v.date, boughtByNoon(v.date, v.items ?? []));
  }
  done = today;
}
