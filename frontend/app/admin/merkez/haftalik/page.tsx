import HubShell from "@/components/admin/hub/HubShell";
import WeeklyCompare from "@/components/admin/spyengine/WeeklyCompare";
import { ENGINE_SYMBOLS, type EngineSymbol } from "@/lib/spyengine/engines";

/** Haftalık karşılaştırma (2026-12-10) — motor sayfasındaki Önerilen İşlemler'den bağlanır: /admin/merkez/haftalik?symbol=SPY */
export const metadata = { title: "Haftalık Karşılaştırma | BOGA AI" };

export default async function WeeklyComparePage({ searchParams }: { searchParams: Promise<{ symbol?: string }> }) {
  const raw = ((await searchParams).symbol ?? "SPY").toUpperCase();
  const symbol: EngineSymbol = (ENGINE_SYMBOLS as readonly string[]).includes(raw) ? (raw as EngineSymbol) : "SPY";
  return (
    <HubShell title="📊 Haftalık Karşılaştırma" subtitle="Önerilen İşlemler — hafta bazında +%20 kâr al, taşıma ve zirve sonuçları (önerilen kontratla)">
      <WeeklyCompare key={symbol} symbol={symbol} />
    </HubShell>
  );
}
