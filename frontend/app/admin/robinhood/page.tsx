"use client";

/** Robinhood — hesap ve pozisyon takibi (/admin/robinhood). Sayfa proxy.ts, verisi yalnız "admin" rolüyle korunur. */

import RobinhoodPage from "@/components/admin/robinhood/RobinhoodPage";

export default function Page() {
  return <RobinhoodPage />;
}
