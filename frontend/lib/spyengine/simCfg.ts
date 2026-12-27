/**
 * v3.84 (2026-12-27, kullanıcı talebi) — Boga simülasyonunun ayarları: sermaye, kontrat sayısı (sabit ya da motorun önerisi), kâr hedefi, kâr koruma.
 * shared_store `spyengine_sim`. Yalnız simülasyonu etkiler; Şef'in kendi kaydı, Sandbox ve Gerçek Hesap bunları okumaz.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { SIM_CAPITAL, SIM_MAX_QTY, SIM_TPS } from "./simRules";

export interface SimCfg { capital: number; /** null = motorun önerdiği adet */ qty: number | null; /** null = Şef'in satış planı */ tp: number | null; lock: boolean }
const DEF: SimCfg = { capital: SIM_CAPITAL.def, qty: 1, tp: null, lock: true };
const KEY = process.platform === "linux" ? "spyengine_sim" : "spyengine_sim:local";
const G = globalThis as typeof globalThis & { __bogaSimCfg?: SimCfg };

export async function simCfg(): Promise<SimCfg> {
  if (!G.__bogaSimCfg) {
    const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", KEY).maybeSingle();
    if (error) throw new Error(`Simülasyon ayarı okunamadı: ${error.message}`);
    G.__bogaSimCfg ??= { ...DEF, ...((data?.value as Partial<SimCfg> | undefined) ?? {}) };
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
    if (typeof p.lock !== "boolean") throw new Error("Geçersiz ayar");
    next.lock = p.lock;
  }
  const { error } = await supabaseAdmin.from("shared_store").upsert({ key: KEY, value: next, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(`Simülasyon ayarı yazılamadı: ${error.message}`);
  G.__bogaSimCfg = next;
}
