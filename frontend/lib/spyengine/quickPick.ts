/**
 * v3.83 — elle alış düğmesinin kontratı (sunucu): canlı SPY fiyatına en yakın strike (ATM), vade motorun kuralı (12:00 ET öncesi bugün, sonrası sıradaki gün).
 * Yalnız sayfa açıkken ve seansta okunur; 4 sn önbellek.
 */
import { expirations, quotes } from "../hunter/feed";
import { nyParts } from "./core";
import type { OptSide } from "./optionPick";
import type { QuickPick } from "./orderDesk";
import { occSymbol } from "./tradier";

const G = globalThis as typeof globalThis & { __quickPick?: { at: number; v: Record<OptSide, QuickPick> } };
/** motorun 0DTE kesimi (v3.17) */
const DTE0_UNTIL = 12 * 60;

export async function quickPicks(maxAgeMs = 4000): Promise<Record<OptSide, QuickPick> | null> {
  if (G.__quickPick && Date.now() - G.__quickPick.at < maxAgeMs) return G.__quickPick.v;
  const n = nyParts(Math.floor(Date.now() / 1000)), [spy, exps] = await Promise.all([quotes(["SPY"]), expirations("SPY")]);
  const px = spy.SPY?.last, expiry = exps.find((e) => (n.minutes < DTE0_UNTIL ? e >= n.ymd : e > n.ymd));
  if (!px || !expiry) return null;
  const strike = Math.round(px), occ = { CALL: occSymbol("SPY", expiry, "CALL", strike), PUT: occSymbol("SPY", expiry, "PUT", strike) }, q = await quotes([occ.CALL, occ.PUT]);
  const v = { CALL: { strike, expiry, ask: q[occ.CALL]?.ask ?? null }, PUT: { strike, expiry, ask: q[occ.PUT]?.ask ?? null } };
  G.__quickPick = { at: Date.now(), v };
  return v;
}
