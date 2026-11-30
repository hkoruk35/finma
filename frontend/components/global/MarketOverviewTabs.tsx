'use client';

import { useState } from 'react';
import Link from 'next/link';
import { formatAssetPrice } from '@/lib/symbols';
import type { Locale } from '@/lib/i18n/copy';
import Sparkline from './Sparkline';
import TickerHoverChart from '@/components/TickerHoverChart';
import { formatNumber } from "@/lib/formatNumber";

export interface MarketQuoteItem {
  ticker: string;
  label: string;
  quote?: { value: number; change_pct: number; recent_closes: number[] };
}

export interface MarketGroup {
  key: string;
  label: string;
  items: MarketQuoteItem[];
}

export default function MarketOverviewTabs({ groups, locale, dense = false }: { groups: MarketGroup[]; locale: Locale; /** Ana sayfa yoğun (terminal) düzeni */ dense?: boolean }) {
  const [active, setActive] = useState(groups[0]?.key ?? '');
  const activeGroup = groups.find((g) => g.key === active) ?? groups[0];

  if (!activeGroup) return null;

  return (
    <section className={dense ? "" : "mb-6"}>
      <div className={`flex items-center gap-1.5 ${dense ? "mb-2" : "mb-3"} w-full overflow-x-auto scrollbar-hide`}>
        {groups.map((g) => {
          const isActive = active === g.key;
          return (
            <button
              key={g.key}
              type="button"
              onClick={() => setActive(g.key)}
              className={`${dense ? "px-2.5 py-1 rounded text-[11px]" : "px-3.5 py-1.5 rounded-lg text-[13px]"} font-medium tracking-wide whitespace-nowrap transition-all duration-200 cursor-pointer ${
                isActive
                  ? 'bg-white text-[#151719] shadow-[0_0_15px_rgba(255,255,255,0.35)]'
                  : 'bg-[#38bdf8]/10 text-[#38bdf8] hover:bg-[#38bdf8]/25 hover:text-white shadow-[0_0_8px_rgba(56,189,248,0.15)]'
              }`}
            >
              {g.label}
            </button>
          );
        })}
      </div>

      <div
        className="flex md:grid gap-2.5 md:gap-3 overflow-x-auto snap-x snap-mandatory scrollbar-hide pb-1"
        style={{ gridTemplateColumns: `repeat(${activeGroup.items.length}, minmax(0, 1fr))` }}
      >
        {activeGroup.items.map((item) => {
          const changePct = item.quote?.change_pct ?? 0;
          const positive = changePct >= 0;
          const color = !item.quote ? '#8b949e' : positive ? '#4CAF7D' : '#E2726B';
          return (
            <div key={item.ticker} className="shrink-0 snap-start w-[45%] min-w-[155px] md:w-auto">
              <TickerHoverChart ticker={item.ticker} locale={locale}>
                <Link
                  href={`/global/${locale}/graphic/${item.ticker}`}
                  className={`group block ${dense ? "rounded-md bg-[#0f1117] p-2 md:p-2.5" : "rounded-xl bg-[#181A1D]/80 p-3 md:p-3.5"} border border-[#30343A] hover:border-[#FFFFFF]/50 hover:bg-[#25282C] transition-all duration-200 shadow-sm`}
                >
                  <div className="text-[11px] font-medium text-slate-400 truncate group-hover:text-slate-200 transition-colors">
                    {item.label}
                  </div>
                  <div className="text-sm font-bold font-mono text-white mt-1 tracking-tight">
                    {item.quote ? formatAssetPrice(item.quote.value, item.ticker, locale) : '—'}
                  </div>
                  <div className="flex items-center justify-between mt-2 gap-1.5">
                    <span className="text-[11px] font-bold font-mono px-1.5 py-0.5 rounded" style={{ color, backgroundColor: `${color}15` }}>
                      {item.quote ? `${positive ? '+' : ''}${formatNumber(changePct, 2, locale)}%` : '—'}
                    </span>
                    {item.quote && item.quote.recent_closes.length > 1 && (
                      <Sparkline data={item.quote.recent_closes} color={color} changePct={changePct} width={48} height={18} />
                    )}
                  </div>
                </Link>
              </TickerHoverChart>
            </div>
          );
        })}
      </div>
    </section>
  );
}
