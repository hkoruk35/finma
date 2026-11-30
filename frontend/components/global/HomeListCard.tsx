'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Locale } from '@/lib/i18n/copy';
import { copy } from '@/lib/i18n/copy';
import Sparkline from './Sparkline';
import TickerHoverChart from '../TickerHoverChart';
import { formatNumber } from "@/lib/formatNumber";

export interface HomeListStock {
  ticker: string;
  sector: string;
  price: number;
  change_pct: number;
  sparkline?: number[];
}

function getLabels(locale: Locale) {
  if (locale === 'tr') return { all: 'Tümü', stock: 'Hisse / Sektör', price: 'Fiyat', empty: 'Veri bulunmamaktadır', showMore: 'Daha Fazla', showLess: 'Daha Az' };
  if (locale === 'pt') return { all: 'Todos', stock: 'Ação / Setor', price: 'Preço', empty: 'Nenhum dado disponível', showMore: 'Ver Mais', showLess: 'Ver Menos' };
  if (locale === 'es') return { all: 'Todo', stock: 'Acción / Sector', price: 'Precio', empty: 'No hay datos disponibles', showMore: 'Ver Más', showLess: 'Ver Menos' };
  if (locale === 'fr') return { all: 'Tout', stock: 'Action / Secteur', price: 'Prix', empty: 'Aucune donnée disponible', showMore: 'Voir Plus', showLess: 'Voir Moins' };
  return { all: 'All', stock: 'Stock / Sector', price: 'Price', empty: 'No data available', showMore: 'Show More', showLess: 'Show Less' };
}

interface Props {
  title: string;
  accent: string;
  viewAllHref?: string;
  stocks: HomeListStock[];
  locale: Locale;
  loading?: boolean;
  /** Set edilirse liste başta bu kadar satır gösterir, altında "Daha Fazla" ile genişler (compact sidebar kartları için). */
  initialVisible?: number;
  /** Ana sayfa yoğun (terminal) düzeni: koyu panel, küçük büyük-harf başlık, sıkı satırlar */
  dense?: boolean;
}

export default function HomeListCard({ title, accent, viewAllHref, stocks, locale, loading, initialVisible, dense = false }: Props) {
  const router = useRouter();
  const labels = getLabels(locale);
  const sectorNames = (copy[locale]?.top100?.sectors ?? {}) as Record<string, string>;
  const [expanded, setExpanded] = useState(false);
  const hasMore = !!initialVisible && stocks.length > initialVisible;
  const visibleStocks = initialVisible && !expanded ? stocks.slice(0, initialVisible) : stocks;

  return (
    <div className={dense ? "bg-[#0f1117] border border-[#1e2a3a] rounded-md overflow-hidden flex flex-col" : "bg-[#202327] border border-[#30343A]/60 rounded-xl overflow-hidden flex flex-col h-full"}>
      <div className={dense ? "flex items-center justify-between px-3 py-2 border-b border-[#1e2a3a] bg-[#0b0e14]" : "flex items-center justify-between px-3 py-2.5 border-b border-[#30343A]"}>
        <div className="flex items-center gap-2 min-w-0">
          {!dense && <span className="w-1 h-4 rounded-full shrink-0" style={{ background: accent }} />}
          <h3 className={dense ? "text-[12px] font-bold tracking-wider uppercase truncate" : "text-[16px] font-bold tracking-tight truncate"} style={{ color: dense ? "#fbbf24" : accent }}>{title}</h3>
        </div>
        {viewAllHref && (
          <Link
            href={viewAllHref}
            className="inline-flex items-center gap-1 px-2 py-0.5 text-[12px] bg-[#1e293b] border rounded-full font-bold tracking-wide transition-all duration-200 hover:bg-white/5 shrink-0"
            style={{ color: accent, borderColor: `${accent}4d` }}
          >
            {labels.all}
            <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 4.5L21 12m0 0l-7.5 7.5M21 12H3" />
            </svg>
          </Link>
        )}
      </div>

      {visibleStocks.length > 0 ? (
        <>
          <div className="flex-1 min-h-0 divide-y divide-[#30343A]/70">
            {visibleStocks.map((stock, idx) => {
              return (
                <div
                  key={stock.ticker + idx}
                  className={`grid grid-cols-[1fr_68px_60px] gap-2 items-center px-3 ${dense ? "py-1.5" : "py-2"} transition-colors duration-150 hover:bg-white/[0.03] cursor-pointer`}
                  onClick={() => router.push(`/global/${locale}/graphic/${stock.ticker}`)}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[10px] font-mono font-medium text-slate-500 w-3 shrink-0">{idx + 1}</span>
                    <div className="min-w-0 flex-1">
                      <TickerHoverChart ticker={stock.ticker} locale={locale}>
                        <div className="text-[13px] font-medium text-white truncate">{stock.ticker}</div>
                      </TickerHoverChart>
                      <div className="text-[11px] text-slate-500 truncate">{sectorNames[stock.sector] ?? stock.sector}</div>
                    </div>
                  </div>

                  <div className="justify-self-center">
                    <Sparkline data={stock.sparkline ?? []} color={stock.change_pct >= 0 ? '#22c55e' : '#ef4444'} changePct={stock.change_pct} width={60} height={26} />
                  </div>

                  <div className="text-right shrink-0">
                    <div className="font-mono text-[13px] font-medium text-white/90">
                      {stock.price > 0 ? `$${formatNumber(stock.price, 2, locale)}` : '—'}
                    </div>
                    <span
                      className="inline-block mt-0.5 text-[9px] font-medium font-mono"
                      style={{ color: stock.change_pct >= 0 ? '#22c55e' : '#ef4444' }}
                    >
                      {stock.change_pct >= 0 ? '+' : ''}{formatNumber(stock.change_pct, 2, locale)}%
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
          {hasMore && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="flex items-center justify-center gap-1 px-3 py-2 text-[10px] font-medium text-slate-400 hover:text-white hover:bg-white/[0.03] border-t border-[#30343A] transition-colors"
            >
              {expanded ? labels.showLess : labels.showMore}
              <svg className={`w-2.5 h-2.5 transition-transform ${expanded ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            </button>
          )}
        </>
      ) : (
        <div className="flex-1 flex items-center justify-center py-10">
          <p className="text-xs text-white/60">{loading ? '···' : labels.empty}</p>
        </div>
      )}
    </div>
  );
}
