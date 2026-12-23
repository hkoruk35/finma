/**
 * MUM ARŞİVİ (sunucu · kullanıcı talebi: "grafiklerde eski kayıtlar silinmesin, geçmişte gezebileyim").
 * Yahoo 1m'i ~8 gün, 5m'i ~60 gün verir; burada saklanan mumlar SİLİNMEZ. `shared_store`:
 *   spyengine_bars5:{SEMBOL}:{YYYY-MM}    → o ayın RTH 5m mumları
 *   spyengine_bars1:{SEMBOL}:{YYYY-MM-DD} → o günün RTH 1m mumları
 * Yazma yalnız ekler/günceller; kısa gelen yanıt eldeki kaydı kısaltmaz.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { dropBadPrints, isRthBar, normalizeBars, nyParts, snapToInterval, type Bar } from "./core";
import { chart } from "./openForecastFetch";

export type BarTf = "1m" | "5m";
export type PackedBar = [number, number, number, number, number, number];

const prefix = (tf: BarTf, sym: string) => `spyengine_bars${tf === "1m" ? 1 : 5}:${sym.toUpperCase()}:`;
const unitOf = (tf: BarTf, t: number) => (tf === "1m" ? nyParts(t).ymd : nyParts(t).ymd.slice(0, 7));
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

async function writeUnit(tf: BarTf, sym: string, unit: string, fresh: PackedBar[]): Promise<void> {
  const key = prefix(tf, sym) + unit;
  const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(error.message);
  const old = ((data?.value as { bars?: PackedBar[] } | undefined)?.bars ?? []);
  const m = new Map(old.map((b) => [b[0], b]));
  let changed = false;
  for (const b of fresh) {
    const o = m.get(b[0]);
    // eldeki mumdan daha az hacimli (yarım) yanıt eskisini ezmez
    if (!o || b[5] > o[5]) { m.set(b[0], b); changed = true; }
  }
  if (!changed) return;
  const bars = [...m.values()].sort((a, b) => a[0] - b[0]);
  const { error: e } = await supabaseAdmin.from("shared_store").upsert({ key, value: { bars }, updated_at: new Date().toISOString() });
  if (e) throw new Error(e.message);
}

/** Sağlayıcıdan okuyup arşive ekler. `deep` = sağlayıcının verdiği tüm geçmiş (ilk doldurma). Yalnız KAPANMIŞ mum yazılır. */
export async function captureBars(sym: string, tf: BarTf, deep: boolean): Promise<number> {
  const step = tf === "1m" ? 60 : 300;
  const range = tf === "1m" ? (deep ? "8d" : "5d") : deep ? "60d" : "5d";
  const now = Math.floor(Date.now() / 1000);
  const raw = await chart(sym, range, tf);
  const bars = dropBadPrints(snapToInterval(normalizeBars(raw), step)).bars.filter((b) => isRthBar(b) && b.time + step <= now);
  const units = new Map<string, PackedBar[]>();
  for (const b of bars) {
    const u = unitOf(tf, b.time);
    if (!units.has(u)) units.set(u, []);
    units.get(u)!.push([b.time, r4(b.open), r4(b.high), r4(b.low), r4(b.close), Math.round(b.volume || 0)]);
  }
  for (const [u, list] of units) await writeUnit(tf, sym, u, list);
  return bars.length;
}

/** `before` biriminden (gün ya da ay) eski en fazla `n` birim, eskiden yeniye */
export async function readBars(sym: string, tf: BarTf, before: string | null, n: number): Promise<{ bars: Bar[]; oldest: string | null; more: boolean }> {
  const p = prefix(tf, sym);
  // "~" gibi bir üst sınır kullanılmaz: veritabanı sıralaması noktalamayı yok sayabilir
  let q = supabaseAdmin.from("shared_store").select("key,value").like("key", `${p}%`);
  if (before) q = q.lt("key", p + before);
  const { data, error } = await q.order("key", { ascending: false }).limit(n);
  if (error) throw new Error(error.message);
  const rows = [...(data ?? [])].reverse();
  const bars = rows.flatMap((r) => ((r.value as { bars?: PackedBar[] })?.bars ?? []).map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume })));
  return { bars, oldest: rows.length ? String(rows[0].key).slice(p.length) : null, more: rows.length === n };
}
