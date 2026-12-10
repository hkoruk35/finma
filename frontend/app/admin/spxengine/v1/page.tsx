"use client";

/**
 * SPX Engine — Takip Sistemi (/admin/spxengine/v1), 2026-12-10. SPY Engine ile birebir aynı tasarım ve motor
 * (components/admin/spyengine/TrackerEnginePage.tsx · lib/spyengine/tracker.ts); SPX'a özel ayar lib/spyengine/engines.ts'te (S&P 500 endeksi, Yahoo ^SPX).
 * Yalnızca admin: /admin/** proxy.ts tarafından boga_auth ile korunur.
 */

import TrackerEnginePage from "@/components/admin/spyengine/TrackerEnginePage";

export default function SPXEnginePage() {
  return <TrackerEnginePage symbol="SPX" />;
}
