/** v3.84 — Boga simülasyonunun sınırları ve seçenekleri (saf; sayfa ve sunucu ortak) */
import type { OptSide } from "./optionPick";

export const SIM_CAPITAL = { def: 10_000, min: 500, max: 1_000_000 };
export const SIM_MAX_QTY = 10;
/** gerçek hesapta seçilebilen kâr hedefleri (ortalama alışa göre) */
export const SIM_TPS = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3] as const;
export type SimAction = { a: "buy"; side: OptSide } | { a: "add"; id: string } | { a: "half" } | { a: "closeAll" };
