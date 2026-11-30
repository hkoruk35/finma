import { Metadata } from "next";
import Link from "next/link";
import { type MarketGroup, type MarketQuoteItem } from "@/components/global/MarketOverviewTabs";
import HomePersonalWatchlistCard from "@/components/global/HomePersonalWatchlistCard";
import { type HomeListStock } from "@/components/global/HomeListCard";
import HomeDashboard from "@/components/global/HomeDashboard";
import HomeSearchBar from "@/components/public/HomeSearchBar";
import ListsNavigation from "@/components/global/ListsNavigation";
import SwingTracker from "@/components/public/SwingTracker";
import { getLastUpdated, getLiveIndices, getMultiQuote } from "@/lib/homeFeed";
import MemberHeader from "@/components/public/MemberHeader";
import Footer from "@/components/Footer";
import TickerTape from "@/components/TickerTape";
import CookieConsent from "@/components/global/CookieConsent";

export const revalidate = 900; // 15 dk — canli veri bagimliligini gevseterek yuku azaltir

export const metadata: Metadata = {
  title: { absolute: "Análisis de Acciones y Bolsa con IA | Blue Global" },
  alternates: { canonical: "https://bogastock.com/global/es/home" }, openGraph: { url: "https://bogastock.com/global/es/home" }
};


const INDEX_ITEMS: { ticker: string; label: string }[] = [
  { ticker: "SPX", label: "S&P 500" },
  { ticker: "NDX", label: "Nasdaq 100" },
  { ticker: "DJI", label: "Dow Jones" },
  { ticker: "RUT", label: "Russell 2000" },
  { ticker: "VIX", label: "VIX" },
];

const EUROPE_ITEMS: { ticker: string; label: string }[] = [
  { ticker: "DAX", label: "DAX" },
  { ticker: "FTSE100", label: "FTSE 100" },
  { ticker: "CAC40", label: "CAC 40" },
  { ticker: "IBEX35", label: "IBEX 35" },
  { ticker: "STOXX50", label: "STOXX 50" },
];

const ASIA_ITEMS: { ticker: string; label: string }[] = [
  { ticker: "N225", label: "Nikkei 225" },
  { ticker: "SSE", label: "SSE" },
  { ticker: "HSI", label: "HSI" },
  { ticker: "SENSEX", label: "SENSEX" },
  { ticker: "NIFTY50", label: "NIFTY 50" },
  { ticker: "IHSG", label: "IHSG" },
];

const LATAM_ITEMS: { ticker: string; label: string }[] = [
  { ticker: "SPLATA40", label: "S&P Latam 40" },
  { ticker: "SPLATA_BMI", label: "S&P Latam BMI" },
  { ticker: "IBOVESPA", label: "IBOVESPA" },
  { ticker: "IGCX", label: "IGCX" },
  { ticker: "IBXX", label: "IBXX" },
];

const FX_ITEMS: { ticker: string; label: string }[] = [
  { ticker: "EURUSD", label: "EUR/USD" },
  { ticker: "GBPUSD", label: "GBP/USD" },
  { ticker: "USDJPY", label: "USD/JPY" },
  { ticker: "USDTRY", label: "USD/TRY" },
  { ticker: "USDCHF", label: "USD/CHF" },
];

const COMMODITY_ITEMS: { ticker: string; label: string }[] = [
  { ticker: "GOLD", label: "Oro" },
  { ticker: "SILVER", label: "Plata" },
  { ticker: "USOIL", label: "Petróleo Crudo" },
  { ticker: "NATGAS", label: "Gas Natural" },
];

const CRYPTO_ITEMS: { ticker: string; label: string }[] = [
  { ticker: "BTCUSD", label: "Bitcoin" },
  { ticker: "ETHUSD", label: "Ethereum" },
  { ticker: "SOLUSD", label: "Solana" },
  { ticker: "XRPUSD", label: "XRP" },
];

const FUTURES_ITEMS: { ticker: string; label: string }[] = [
  { ticker: "YM_F", label: "Futuros Dow" },
  { ticker: "ES_F", label: "Futuros S&P" },
  { ticker: "NQ_F", label: "Futuros Nasdaq" },
  { ticker: "GC_F", label: "Futuros Oro" },
  { ticker: "CL_F", label: "Futuros Petróleo" },
];

const SECTOR_ITEMS: { ticker: string; label: string }[] = [
  { ticker: "XLK", label: "Tecnología" },
  { ticker: "XLF", label: "Financiero" },
  { ticker: "XLE", label: "Energía" },
  { ticker: "XLV", label: "Salud" },
  { ticker: "XLY", label: "Consumo Discrecional" },
  { ticker: "XLP", label: "Consumo Básico" },
  { ticker: "XLI", label: "Industrial" },
  { ticker: "XLB", label: "Materiales" },
  { ticker: "XLRE", label: "Bienes Raíces" },
  { ticker: "XLU", label: "Servicios Públicos" },
  { ticker: "XLC", label: "Comunicaciones" },
];

// 2026-11-30: kenar sütunda sektörlerin altında ana endeks ETF'leri
const INDEX_ETF_ITEMS: { ticker: string; label: string }[] = [
  { ticker: "SPY", label: "S&P 500" },
  { ticker: "QQQ", label: "Nasdaq 100" },
  { ticker: "IWM", label: "Russell 2000" },
  { ticker: "DIA", label: "Dow Jones" },
];

const SECTOR_LABELS: Record<string, string> = {
  XLK: "Tecnología",
  XLF: "Financiero",
  XLE: "Energía",
  XLV: "Salud",
  XLY: "Consumo Discrecional",
  XLP: "Consumo Básico",
  XLI: "Industrial",
  XLB: "Materiales",
  XLRE: "Bienes Raíces",
  XLU: "Servicios Públicos",
  XLC: "Comunicaciones",
};

type QuoteMap = Record<string, { value: number; change_pct: number; recent_closes: number[] }>;

function toMarketItems(items: { ticker: string; label: string }[], quotes: QuoteMap): MarketQuoteItem[] {
  return items.map((it) => ({ ticker: it.ticker, label: it.label, quote: quotes[it.ticker] }));
}

function toSectorStocks(items: { ticker: string; label: string }[], quotes: QuoteMap): HomeListStock[] {
  return items.map((it) => {
    const q = quotes[it.ticker];
    return {
      ticker: it.ticker,
      sector: it.label,
      price: q?.value ?? 0,
      change_pct: q?.change_pct ?? 0,
      sparkline: q?.recent_closes ?? [],
    };
  });
}

export default async function EsHomePage() {
  const allTickers = [
    ...INDEX_ITEMS,
    ...EUROPE_ITEMS,
    ...ASIA_ITEMS,
    ...LATAM_ITEMS,
    ...FX_ITEMS,
    ...COMMODITY_ITEMS,
    ...CRYPTO_ITEMS,
    ...FUTURES_ITEMS,
    ...SECTOR_ITEMS,
    ...INDEX_ETF_ITEMS,
  ].map((i) => i.ticker);

  const [lastUpdated, indices, quotes] = await Promise.all([
    getLastUpdated(),
    getLiveIndices(),
    getMultiQuote(allTickers),
  ]);

  const marketGroups: MarketGroup[] = [
    { key: "us", label: "US", items: toMarketItems(INDEX_ITEMS, quotes) },
    { key: "europe", label: "Europa", items: toMarketItems(EUROPE_ITEMS, quotes) },
    { key: "asia", label: "Asia", items: toMarketItems(ASIA_ITEMS, quotes) },
    { key: "latam", label: "América Latina", items: toMarketItems(LATAM_ITEMS, quotes) },
    { key: "fx", label: "Divisas", items: toMarketItems(FX_ITEMS, quotes) },
    { key: "commodities", label: "Materias Primas", items: toMarketItems(COMMODITY_ITEMS, quotes) },
    { key: "crypto", label: "Cripto", items: toMarketItems(CRYPTO_ITEMS, quotes) },
    { key: "futures", label: "Futuros", items: toMarketItems(FUTURES_ITEMS, quotes) },
  ];

  const sectorStocks = toSectorStocks(SECTOR_ITEMS, quotes);
  const indexStocks = toSectorStocks(INDEX_ETF_ITEMS, quotes);

  const sectorIndices = Object.fromEntries(
    SECTOR_ITEMS.map(item => [
      item.ticker,
      { value: quotes[item.ticker]?.value ?? 0, change_pct: quotes[item.ticker]?.change_pct ?? 0 }
    ])
  );

  return (
    <div className="min-h-screen flex flex-col bg-boga-bg font-manrope">
      <MemberHeader locale="es" />
      <TickerTape indices={sectorIndices} labels={SECTOR_LABELS} />
      <CookieConsent locale="es" />
      <HomeDashboard
        locale="es"
        marketGroups={marketGroups}
        sectorStocks={sectorStocks}
        indexStocks={indexStocks}
        labels={{ sectors: "Sectores", indices: "Índices Principales", lastUpdated: "Última actualización" }}
        lastUpdated={lastUpdated}
      />

      <Footer hidePlatform={true} locale="es" />
    </div>
  );
}
