/**
 * v3.82 — Hesaplar (sunucu): Boga simülasyonu + Sandbox + Gerçek hesap raporu. Yalnız okur. Simülasyonun ayarları simCfg.ts,
 * kaydı followStore.ts'tedir (v3.84: Şef'in kaydından ayrı); Tradier'a ek istek göndermez.
 */
import { nyParts } from "./core";
import { followView, simOpen, simPast, simToday } from "./followStore";
import { FEE, followTrade } from "./ledger";
import { desks } from "./orderDeskStore";
import { simCfg } from "./simCfg";

/** past: geçmiş günler de (ilk açılışta); yoksa yalnız bugün */
export async function accountsView(past: boolean) {
  const now = Math.floor(Date.now() / 1000), today = nyParts(now).ymd;
  const [s, f, old, sb, lv] = await Promise.all([simCfg(), followView(), past ? simPast() : [], desks.sandbox.deskReport(), desks.live.deskReport()]);
  const cut = <T extends { date: string }>(ts: T[]) => (past ? ts : ts.filter((t) => t.date === today));
  return {
    now, today, past, fee: FEE,
    boga: { ...s, open: simOpen(now), live: f.live, error: f.error, trades: [...old, ...simToday()].filter((x) => !x.pass?.open).map(followTrade), bids: Object.fromEntries(Object.entries(f.prem).map(([k, q]) => [k, q.bid])) as Record<string, number | null> },
    sandbox: { ...sb, trades: cut(sb.trades) }, live: { ...lv, trades: cut(lv.trades) },
  };
}
export type AccountsView = Awaited<ReturnType<typeof accountsView>>;
