import HubShell from "@/components/admin/hub/HubShell";
import WeeklyCompare from "@/components/admin/spyengine/WeeklyCompare";
import WeeklyAll from "@/components/admin/spyengine/WeeklyAll";
import { ENGINE_SYMBOLS, type EngineSymbol } from "@/lib/spyengine/engines";

/** Haftalık karşılaştırma (2026-12-10) — motor sayfasındaki Önerilen İşlemler'den bağlanır: /admin/merkez/haftalik?symbol=SPY ·
 *  symbol yok / ALL → 7 endeks kıyası (2026-12-11) */
export const metadata = { title: "Haftalık Karşılaştırma | BOGA AI" };

export default async function WeeklyComparePage({ searchParams }: { searchParams: Promise<{ symbol?: string }> }) {
  const raw = ((await searchParams).symbol ?? "ALL").toUpperCase();
  const symbol: EngineSymbol | null = (ENGINE_SYMBOLS as readonly string[]).includes(raw) ? (raw as EngineSymbol) : null;
  return (
    <HubShell title="📊 Haftalık Karşılaştırma" subtitle="Önerilen İşlemler — hafta bazında +%20 kâr al, taşıma ve zirve sonuçları (önerilen kontratla)">
      {symbol ? <WeeklyCompare key={symbol} symbol={symbol} /> : <WeeklyAll />}
    </HubShell>
  );
}
