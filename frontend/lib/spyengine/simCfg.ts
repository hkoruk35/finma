/**
 * v3.84 (2026-12-27, kullanıcı talebi) — Boga simülasyonunun ayarları: sermaye, kontrat sayısı (sabit ya da motorun önerisi), kâr hedefi, kâr koruma.
 * shared_store `spyengine_sim`. Yalnız simülasyonu etkiler; Şef'in kendi kaydı, Sandbox ve Gerçek Hesap bunları okumaz.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { SIM_CAPITAL, SIM_LOCKS, SIM_MAX_QTY, SIM_TPS } from "./simRules";

export interface SimCfg { capital: number; /** null = motorun önerdiği adet */ qty: number | null; /** null = Şef'in satış planı */ tp: number | null; /** açık kâr koruma basamakları; boş = kapalı */ lock: number[]; /** v3.92: basamaklar +%5'ten başlıyor */ lv?: number }
const DEF: SimCfg = { capital: SIM_CAPITAL.def, qty: null, tp: null, lock: [...SIM_LOCKS], lv: 3 };
const KEY = process.platform === "linux" ? "spyengine_sim" : "spyengine_sim:local";
const G = globalThis as typeof globalThis & { __bogaSimCfg?: SimCfg };

export async function simCfg(): Promise<SimCfg> {
  if (!G.__bogaSimCfg) {
    const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", KEY).maybeSingle();
    if (error) throw new Error(`Simülasyon ayarı okunamadı: ${error.message}`);
    const v = { ...DEF, lv: 1, ...((data?.value as Partial<SimCfg> | undefined) ?? {}) }, old: unknown = v.lock;
    // v3.84'te lock açık/kapalı idi; v3.92 öncesinde +%5 ve +%10 basamakları yoktu · v4.03: +%15 basamağı +%10 seçiliyse açılır → en alttaki eski basamak (+%20) seçiliyse onlar da açılır
    const picked = Array.isArray(old) ? SIM_LOCKS.filter((x) => old.includes(x) || (v.lv < 2 && x < 0.2 && old.includes(0.2)) || (v.lv < 3 && x === 0.15 && old.includes(0.1))) : old === false ? [] : [...SIM_LOCKS];
    G.__bogaSimCfg ??= { ...v, lock: picked, lv: 3 };
  }
  return G.__bogaSimCfg;
}
export async function setSimCfg(p: { [K in keyof SimCfg]?: unknown }): Promise<void> {
  const next = { ...(await simCfg()) };
  if (p.capital !== undefined) {
    if (typeof p.capital !== "number" || !Number.isFinite(p.capital) || p.capital < SIM_CAPITAL.min || p.capital > SIM_CAPITAL.max) throw new Error(`Sermaye $${SIM_CAPITAL.min}–$${SIM_CAPITAL.max.toLocaleString("en-US")} arası olmalı`);
    next.capital = Math.round(p.capital);
  }
  if (p.qty !== undefined) {
    if (p.qty !== null && !(Number.isInteger(p.qty) && (p.qty as number) >= 1 && (p.qty as number) <= SIM_MAX_QTY)) throw new Error(`Kontrat sayısı 1–${SIM_MAX_QTY} olmalı`);
    next.qty = p.qty as number | null;
  }
  if (p.tp !== undefined) {
    if (p.tp !== null && !(SIM_TPS as readonly unknown[]).includes(p.tp)) throw new Error("Geçersiz kâr hedefi");
    next.tp = p.tp as number | null;
  }
  if (p.lock !== undefined) {
    const w = p.lock;
    if (!Array.isArray(w) || !w.every((x) => SIM_LOCKS.includes(x))) throw new Error("Geçersiz koruma");
    next.lock = SIM_LOCKS.filter((x) => w.includes(x));
  }
  const { error } = await supabaseAdmin.from("shared_store").upsert({ key: KEY, value: next, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(`Simülasyon ayarı yazılamadı: ${error.message}`);
  G.__bogaSimCfg = next;
}
