"use client";

/**
 * DRAM Engine — Takip Sistemi (/admin/dramengine/v1), 2026-12-10. SPY Engine ile birebir aynı tasarım ve motor
 * (components/admin/spyengine/TrackerEnginePage.tsx · lib/spyengine/tracker.ts); DRAM'a özel ayar lib/spyengine/engines.ts'te (Roundhill bellek ETF).
 * Yalnızca admin: /admin/** proxy.ts tarafından boga_auth ile korunur.
 */

import TrackerEnginePage from "@/components/admin/spyengine/TrackerEnginePage";

export default function DRAMEnginePage() {
  return <TrackerEnginePage symbol="DRAM" />;
}
