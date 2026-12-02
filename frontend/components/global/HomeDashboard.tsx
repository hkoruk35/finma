import type { ReactNode } from "react";
import type { Locale } from "@/lib/i18n/copy";
import MarketOverviewTabs, { type MarketGroup } from "@/components/global/MarketOverviewTabs";
import HomePersonalWatchlistCard from "@/components/global/HomePersonalWatchlistCard";
import HomeListCard, { type HomeListStock } from "@/components/global/HomeListCard";
import HomeSearchBar from "@/components/public/HomeSearchBar";
import HomeIndexTextFeed from "@/components/global/HomeIndexTextFeed";
import HomeListsPanel from "@/components/global/HomeListsPanel";

// 2026-11-30 kullanıcı talebi — ana sayfa yoğun "terminal" düzeni (6 dil ortak gövde):
//   üst: arama + piyasa sekmeleri
//   orta: iki ana sütun — SOL dünya borsa analizleri (en güncel analizler üstte; görev takvimi 2026-11-30 kullanıcı talebiyle kaldırıldı),
//         SAĞ sade listeler (Ticker / Eklenme / Sektör / Fiyat / 1G / Detay; detaylar iç sayfada)
//   kenar: izleme listesi + sektörler + ana endeks ETF'leri (SPY/QQQ/IWM/DIA)
// Locale'e özgü veri (etiketler, quote'lar) page.tsx'lerde hazırlanır; burası yalnız yerleşim.

interface Props {
  locale: Locale;
  marketGroups: MarketGroup[];
  sectorStocks: HomeListStock[];
  indexStocks: HomeListStock[];
  labels: { sectors: string; indices: string; lastUpdated: string };
  lastUpdated: string | null;
  /** Kenar sütunun sonuna eklenen locale'e özel kart (örn. TR eğitim kartı) */
  sidebarExtra?: ReactNode;
}

export default function HomeDashboard({ locale, marketGroups, sectorStocks, indexStocks, labels, lastUpdated, sidebarExtra }: Props) {
  return (
    // sm:pl-16 — sol kenarda sabit duran "Geri Bildirim" sekmesi (FeedbackWidget) içerikle çakışmasın
    <main className="flex-1 max-w-[1680px] mx-auto w-full px-3 sm:pl-16 sm:pr-4 py-3">
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_300px] gap-3 items-start">
        <div className="min-w-0 flex flex-col gap-3">
          <HomeSearchBar locale={locale} dense />
          <MarketOverviewTabs groups={marketGroups} locale={locale} dense />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start lg:items-stretch">
            {/* SOL — dünya borsa analizleri */}
            <section className="min-w-0 flex flex-col gap-3">
              <HomeIndexTextFeed locale={locale} compact />
            </section>

            {/* SAĞ — listeler */}
            {/* lg+: panel absolute inset-0 → yüksekliği soldaki analiz sütunu belirler (bkz. HomeListsPanel) */}
            <section className="min-w-0 relative z-10 lg:min-h-[420px]">
              <HomeListsPanel locale={locale} />
            </section>
          </div>
        </div>

        <aside className="flex flex-col gap-3">
          <HomePersonalWatchlistCard locale={locale} initialVisible={5} dense />
          <HomeListCard title={labels.sectors} accent="#3b82f6" stocks={sectorStocks} locale={locale} initialVisible={6} viewAllHref={`/global/${locale}/sectors`} dense />
          <HomeListCard title={labels.indices} accent="#3b82f6" stocks={indexStocks} locale={locale} dense />
          {sidebarExtra}
        </aside>
      </div>

      {lastUpdated && (
        <p className="mt-3 text-center text-[10px] text-white/40">
          {labels.lastUpdated}: <span className="font-mono text-white/60">{lastUpdated}</span> (NY)
        </p>
      )}
    </main>
  );
}
