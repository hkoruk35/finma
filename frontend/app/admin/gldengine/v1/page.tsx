"use client";

/**
 * GLD Engine — Takip Sistemi (/admin/gldengine/v1), 2026-12-10. SPY Engine ile birebir aynı tasarım ve motor
 * (components/admin/spyengine/TrackerEnginePage.tsx · lib/spyengine/tracker.ts); GLD'a özel ayar lib/spyengine/engines.ts'te (SPDR altın ETF).
 * Yalnızca admin: /admin/** proxy.ts tarafından boga_auth ile korunur.
 */

import TrackerEnginePage from "@/components/admin/spyengine/TrackerEnginePage";

export default function GLDEnginePage() {
  return <TrackerEnginePage symbol="GLD" />;
}
