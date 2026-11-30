import Link from "next/link";
import type { Locale } from "@/lib/i18n/copy";
import { INDEX_DEFINITIONS, type IndexSymbol } from "@/lib/indices";
import { getLatestSnapshotPerSymbol, resolveNarrative, type IndexDailySnapshot } from "@/lib/indexSnapshots";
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


// 2026-11-30: AI metni üretilemediğinde (ör. DeepSeek bakiyesi bitti → ai_narrative=null) satırın
// gerçek quant verisinden kural tabanlı kısa özet. Ana sayfa böylece her zaman EN GÜNCEL analizi
// gösterir; AI metni varsa o kullanılır.
type QuantRow = Pick<IndexDailySnapshot, "close" | "change_pct" | "rsi14" | "ema20" | "ema50" | "ema200">;
const QUANT_TPL: Record<Locale, { lead: (n: string, c: string, p: string) => string; above: string; below: string; mixed: (k: number) => string; rsi: (r: string, z: string) => string; ob: string; os: string; neutral: string }> = {
  tr: { lead: (n, c, p) => `${n} ${c} seviyesinde (${p}).`, above: "Fiyat EMA20/50/200'ün üzerinde.", below: "Fiyat EMA20/50/200'ün altında.", mixed: (k) => `Fiyat 3 ortalamanın ${k} tanesinin üzerinde.`, rsi: (r, z) => `RSI(14) ${r} (${z}).`, ob: "aşırı alım", os: "aşırı satım", neutral: "nötr" },
  en: { lead: (n, c, p) => `${n} at ${c} (${p}).`, above: "Price is above the 20/50/200-day EMAs.", below: "Price is below the 20/50/200-day EMAs.", mixed: (k) => `Price is above ${k} of the 3 key EMAs.`, rsi: (r, z) => `RSI(14) ${r} (${z}).`, ob: "overbought", os: "oversold", neutral: "neutral" },
  es: { lead: (n, c, p) => `${n} en ${c} (${p}).`, above: "El precio está por encima de las EMA 20/50/200.", below: "El precio está por debajo de las EMA 20/50/200.", mixed: (k) => `El precio está por encima de ${k} de las 3 EMA clave.`, rsi: (r, z) => `RSI(14) ${r} (${z}).`, ob: "sobrecompra", os: "sobreventa", neutral: "neutral" },
  fr: { lead: (n, c, p) => `${n} à ${c} (${p}).`, above: "Le prix est au-dessus des EMA 20/50/200.", below: "Le prix est sous les EMA 20/50/200.", mixed: (k) => `Le prix est au-dessus de ${k} des 3 EMA clés.`, rsi: (r, z) => `RSI(14) ${r} (${z}).`, ob: "surachat", os: "survente", neutral: "neutre" },
  pt: { lead: (n, c, p) => `${n} em ${c} (${p}).`, above: "O preço está acima das EMAs 20/50/200.", below: "O preço está abaixo das EMAs 20/50/200.", mixed: (k) => `O preço está acima de ${k} das 3 EMAs principais.`, rsi: (r, z) => `RSI(14) ${r} (${z}).`, ob: "sobrecompra", os: "sobrevenda", neutral: "neutro" },
  id: { lead: (n, c, p) => `${n} di ${c} (${p}).`, above: "Harga di atas EMA 20/50/200.", below: "Harga di bawah EMA 20/50/200.", mixed: (k) => `Harga di atas ${k} dari 3 EMA utama.`, rsi: (r, z) => `RSI(14) ${r} (${z}).`, ob: "jenuh beli", os: "jenuh jual", neutral: "netral" },
};

function quantSummary(row: QuantRow, name: string, locale: Locale): string | null {
  if (row.close == null) return null;
  const t = QUANT_TPL[locale] ?? QUANT_TPL.en;
  const close = row.close.toLocaleString(locale, { maximumFractionDigits: 2 });
  const pct = row.change_pct == null ? "—" : `${row.change_pct >= 0 ? "+" : ""}${row.change_pct.toFixed(2)}%`;
  const parts = [t.lead(name, close, pct)];
  const emas = [row.ema20, row.ema50, row.ema200].filter((e): e is number => e != null);
  if (emas.length === 3) {
    const k = emas.filter((e) => row.close! > e).length;
    parts.push(k === 3 ? t.above : k === 0 ? t.below : t.mixed(k));
  }
  if (row.rsi14 != null) {
    const zone = row.rsi14 >= 70 ? t.ob : row.rsi14 <= 30 ? t.os : t.neutral;
    parts.push(t.rsi(row.rsi14.toFixed(0), zone));
  }
  return parts.join(" ");
}

export default async function HomeIndexTextFeed({ locale, compact = false }: { locale: Locale; compact?: boolean }) {
  const t = STRINGS[locale] ?? STRINGS.en;
  const snapshots = await getLatestSnapshotPerSymbol(compact ? ALL_SYMBOLS : OTHER_SYMBOLS);

  const items = snapshots
    .map((snapshot) => {
      const narrative = resolveNarrative(snapshot.ai_narrative, locale);
      const indexDef = INDEX_DEFINITIONS[snapshot.index_symbol];
      if (!indexDef) return null;
      // Tam görünüm yalnız AI metni olanları gösterir; ana sayfa (compact) metin yoksa quant özetine düşer.
      const summary = narrative?.summary || (compact ? quantSummary(snapshot, indexDef.names[locale], locale) : null);
      if (!summary) return null;
      return { snapshot, narrative, indexDef, summary };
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
          {items.map(({ snapshot, indexDef, summary }) => {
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
                  <p className="mt-0.5 text-[12px] leading-snug text-slate-300 line-clamp-2">{summary}</p>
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
        {items.map(({ snapshot, indexDef, summary }) => (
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
              {summary}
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
