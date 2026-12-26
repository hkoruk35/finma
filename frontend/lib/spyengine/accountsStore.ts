/**
 * v3.82 — Hesaplar (sunucu): Boga simülasyonu + Sandbox + Gerçek hesap raporu. Yalnız okur; tek ayarı simülasyonun başlangıç sermayesidir
 * (shared_store `spyengine_sim`). Simülasyon Şef'in kaydından gelir (followStore), Tradier'a ek istek göndermez.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { nyParts } from "./core";
import { followPast, followView } from "./followStore";
import { FEE, followTrade } from "./ledger";
import { desks } from "./orderDeskStore";

const KEY = process.platform === "linux" ? "spyengine_sim" : "spyengine_sim:local";
export const SIM_CAPITAL = { def: 10_000, min: 500, max: 1_000_000 };
const G = globalThis as typeof globalThis & { __bogaSim?: { capital: number } };

async function sim(): Promise<{ capital: number }> {
  if (!G.__bogaSim) {
    const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", KEY).maybeSingle();
    if (error) throw new Error(`Simülasyon ayarı okunamadı: ${error.message}`);
    G.__bogaSim = { capital: (data?.value as { capital?: number } | undefined)?.capital ?? SIM_CAPITAL.def };
  }
  return G.__bogaSim;
}
export async function setSimCapital(v: unknown): Promise<void> {
  if (typeof v !== "number" || !Number.isFinite(v) || v < SIM_CAPITAL.min || v > SIM_CAPITAL.max) throw new Error(`Sermaye $${SIM_CAPITAL.min}–$${SIM_CAPITAL.max.toLocaleString("en-US")} arası olmalı`);
  const next = { capital: Math.round(v) }, { error } = await supabaseAdmin.from("shared_store").upsert({ key: KEY, value: next, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(`Simülasyon ayarı yazılamadı: ${error.message}`);
  G.__bogaSim = next;
}

/** past: geçmiş günler de (ilk açılışta); yoksa yalnız bugün */
export async function accountsView(past: boolean) {
  const now = Math.floor(Date.now() / 1000), today = nyParts(now).ymd;
  const [s, f, old, sb, lv] = await Promise.all([sim(), followView(), past ? followPast() : [], desks.sandbox.deskReport(), desks.live.deskReport()]);
  const cut = <T extends { date: string }>(ts: T[]) => (past ? ts : ts.filter((t) => t.date === today));
  return {
    now, today, past, fee: FEE,
    boga: { capital: s.capital, live: f.live, error: f.error, trades: [...old, ...f.items].filter((x) => !x.pass?.open).map(followTrade), bids: Object.fromEntries(Object.entries(f.prem).map(([k, q]) => [k, q.bid])) as Record<string, number | null> },
    sandbox: { ...sb, trades: cut(sb.trades) }, live: { ...lv, trades: cut(lv.trades) },
  };
}
export type AccountsView = Awaited<ReturnType<typeof accountsView>>;
