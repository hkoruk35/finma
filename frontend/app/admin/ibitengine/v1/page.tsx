"use client";

/**
 * IBIT Engine — Takip Sistemi (/admin/ibitengine/v1), 2026-12-10. SPY Engine ile birebir aynı tasarım ve motor
 * (components/admin/spyengine/TrackerEnginePage.tsx · lib/spyengine/tracker.ts); IBIT'a özel ayar lib/spyengine/engines.ts'te (iShares Bitcoin ETF).
 * Yalnızca admin: /admin/** proxy.ts tarafından boga_auth ile korunur.
 */

import TrackerEnginePage from "@/components/admin/spyengine/TrackerEnginePage";

export default function IBITEnginePage() {
  return <TrackerEnginePage symbol="IBIT" />;
}
