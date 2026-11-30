import Link from "next/link";
import type { Locale } from "@/lib/i18n/copy";
import { INDEX_DEFINITIONS, type IndexSymbol } from "@/lib/indices";
import { getLatestSnapshotPerSymbol, resolveNarrative } from "@/lib/indexSnapshots";
import { ClientTime } from "@/components/global/ClientTime";

// Ana sayfanin EN ALTINDA, tam genislikte: S&P 500 / Nasdaq 100 disindaki
// tum dunya endeksleri icin SADECE METIN (grafiksiz, istatistik tablosuz)
// SEO ozeti — her endeksin en son session'ina ait AI ozetinden (ayni
// kaynak, IndexDailySnapshotSection ile) tek paragraf TAM (kesilmemis),
// en yeni guncelleme en ustte, en fazla 10 kayit. Onceden dar sidebar
// sutununda line-clamp-3 ile kirpiliyordu -- 2026-09-10 kullanici talebiyle
// (daha metin odakli, Google botlari rahat okusun) tam genislik + tam
// metin + coklu sutun izgaraya tasindi (bkz. home/page.tsx).
const OTHER_SYMBOLS: IndexSymbol[] = [
  "DJI", "RUT", "DAX", "FTSE100", "CAC40", "IBEX35", "STOXX600", "FTSEMIB", "SMI", "AEX",
  "NIKKEI225", "HANGSENG", "SHANGHAI", "KOSPI", "NIFTY50", "IHSG", "ASX200",
  "BOVESPA", "IPCMEXICO", "MERVAL",
];

const MAX_ITEMS = 10;
// 2026-11-30: ana sayfa sol sütunu (yoğun terminal düzeni) — ABD dahil TÜM endeksler, kısa özet.
const ALL_SYMBOLS = Object.keys(INDEX_DEFINITIONS) as IndexSymbol[];
const COMPACT_MAX_ITEMS = 8;

const REGION: Record<Locale, Record<string, string>> = {
  tr: { us: "ABD", europe: "Avrupa", asia: "Asya", latam: "Latin Amerika" },
  en: { us: "US", europe: "Europe", asia: "Asia", latam: "LatAm" },
  es: { us: "EE. UU.", europe: "Europa", asia: "Asia", latam: "Latam" },
  fr: { us: "États-Unis", europe: "Europe", asia: "Asie", latam: "Latam" },
  pt: { us: "EUA", europe: "Europa", asia: "Ásia", latam: "Latam" },
  id: { us: "AS", europe: "Eropa", asia: "Asia", latam: "Latam" },
};

const STRINGS: Record<Locale, { title: string; readMore: string }> = {
  tr: { title: "Son Dünya Borsası Analizleri", readMore: "Devamı →" },
  en: { title: "Latest World Market Analyses", readMore: "Read More →" },
  es: { title: "Últimos Análisis de Mercados Mundiales", readMore: "Leer Más →" },
  fr: { title: "Dernières Analyses des Marchés Mondiaux", readMore: "Lire la Suite →" },
  pt: { title: "Últimas Análises dos Mercados Mundiais", readMore: "Ler Mais →" },
  id: { title: "Analisis Pasar Dunia Terbaru", readMore: "Baca Selengkapnya →" },
};

export default async function HomeIndexTextFeed({ locale, compact = false }: { locale: Locale; compact?: boolean }) {
  const t = STRINGS[locale] ?? STRINGS.en;
  const snapshots = await getLatestSnapshotPerSymbol(compact ? ALL_SYMBOLS : OTHER_SYMBOLS);

  const items = snapshots
    .map((snapshot) => {
      const narrative = resolveNarrative(snapshot.ai_narrative, locale);
      if (!narrative?.summary) return null;
      const indexDef = INDEX_DEFINITIONS[snapshot.index_symbol];
      if (!indexDef) return null;
      return { snapshot, narrative, indexDef };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => new Date(b.snapshot.created_at).getTime() - new Date(a.snapshot.created_at).getTime())
    .slice(0, compact ? COMPACT_MAX_ITEMS : MAX_ITEMS);

  if (items.length === 0) return null;

  if (compact) {
    const nyFmt = new Intl.DateTimeFormat(locale, { timeZone: "America/New_York", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    return (
      <div className="bg-[#0f1117] border border-[#1e2a3a] rounded-md overflow-hidden">
        <div className="flex items-center justify-between px-3 py-2 border-b border-[#1e2a3a] bg-[#0b0e14]">
          <h2 className="text-[12px] font-bold tracking-wider uppercase text-[#fbbf24]">{t.title}</h2>
          <Link href={`/global/${locale}/markets`} className="text-[10px] font-bold text-[#38bdf8] hover:underline">{t.readMore}</Link>
        </div>
        <ul className="divide-y divide-[#161b22]">
          {items.map(({ snapshot, narrative, indexDef }) => {
            const chg = snapshot.change_pct;
            const color = chg == null ? "#8b949e" : chg >= 0 ? "#3fb950" : "#f85149";
            return (
              <li key={snapshot.index_symbol}>
                <Link href={`/global/${locale}/${indexDef.slug}`} className="group block px-3 py-2 hover:bg-white/[0.03] transition-colors">
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="font-bold text-white group-hover:text-[#38bdf8] text-[13px]">{indexDef.names[locale]}</span>
                    <span className="px-1 py-px rounded bg-white/5 text-[9px] font-semibold text-slate-400 uppercase">{(REGION[locale] ?? REGION.en)[indexDef.region]}</span>
                    {chg != null && (
                      <span className="font-mono font-bold" style={{ color }}>{chg >= 0 ? "+" : ""}{chg.toFixed(2)}%</span>
                    )}
                    <span className="ml-auto font-mono text-[10px] text-slate-500 whitespace-nowrap">NY {nyFmt.format(new Date(snapshot.created_at))}</span>
                  </div>
                  <p className="mt-0.5 text-[12px] leading-snug text-slate-300 line-clamp-2">{narrative.summary}</p>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  return (
    <div className="bg-[#202327] border border-[#30343A] rounded-xl overflow-hidden shadow-[0_0_0_1px_rgba(0,0,0,0.15)]">
      <div className="flex items-center px-4 py-3.5 border-b border-[#30343A]">
        <span className="w-1 h-5 rounded-full shrink-0 bg-[#FFFFFF] mr-2.5" />
        <h3 className="text-[18px] font-bold text-[#FFFFFF]">{t.title}</h3>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 p-3">
        {items.map(({ snapshot, narrative, indexDef }) => (
          <div key={snapshot.index_symbol} className="rounded-lg border border-[#30343A]/60 bg-white/[0.02] p-3.5 flex flex-col">
            <Link
              href={`/global/${locale}/${indexDef.slug}`}
              className="text-[15px] font-bold text-[#FFFFFF] hover:underline transition-colors"
            >
              {indexDef.names[locale]}
            </Link>
            {/* Ana sayfada 4 farklı tarih formatı karışıyordu (2026-08-23 kullanıcı
                geri bildirimi) — bu satır artık HomeIndexHighlights.tsx'teki "NY:"
                satırıyla (yıl dahil DD.MM.YYYY HH:MM) aynı formatı kullanıyor. */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-500 font-medium mt-0.5 mb-2">
              <span>NY: {new Intl.DateTimeFormat(locale, { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(snapshot.created_at))}</span>
              <span className="opacity-40">·</span>
              <span>Local: <ClientTime timestamp={snapshot.created_at} lang={locale} /></span>
            </div>
            <p className="text-[13px] text-slate-300 leading-relaxed mb-2 flex-1">
              {narrative.summary}
            </p>
            <Link
              href={`/global/${locale}/${indexDef.slug}`}
              className="text-[11px] font-bold text-[#FFFFFF] hover:underline self-start"
            >
              {t.readMore}
            </Link>
          </div>
        ))}
      </div>
    </div>
  );
}
