/**
 * v3.84 — Boga simülasyonunun başlangıç sermayesi (rapor için). shared_store `spyengine_sim`.
 * v4.10 (2026-12-30, KULLANICI KURALI: "Şef hepsini yönetsin"): adet, kâr hedefi ve kâr koruma seçenekleri kalktı; simülasyon Şef'in kaydının aynısıdır.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { SIM_CAPITAL } from "./simRules";

export interface SimCfg { capital: number }
const KEY = process.platform === "linux" ? "spyengine_sim" : "spyengine_sim:local";
const G = globalThis as typeof globalThis & { __bogaSimCfg?: SimCfg };

export async function simCfg(): Promise<SimCfg> {
  if (!G.__bogaSimCfg) {
    const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", KEY).maybeSingle();
    if (error) throw new Error(`Simülasyon ayarı okunamadı: ${error.message}`);
    G.__bogaSimCfg ??= { capital: (data?.value as Partial<SimCfg> | undefined)?.capital ?? SIM_CAPITAL.def };
  }
  return G.__bogaSimCfg;
}
export async function setSimCapital(v: unknown): Promise<void> {
  if (typeof v !== "number" || !Number.isFinite(v) || v < SIM_CAPITAL.min || v > SIM_CAPITAL.max) throw new Error(`Sermaye $${SIM_CAPITAL.min}–$${SIM_CAPITAL.max.toLocaleString("en-US")} arası olmalı`);
  const next = { capital: Math.round(v) };
  const { error } = await supabaseAdmin.from("shared_store").upsert({ key: KEY, value: next, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(`Simülasyon ayarı yazılamadı: ${error.message}`);
  G.__bogaSimCfg = next;
}
