"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Locale } from "@/lib/i18n/copy";
import { useMemberPlan } from "@/hooks/useMemberPlan";
import { isPublicTeaserTicker } from "@/lib/publicTeaserTickers";
import { translateSector } from "@/lib/translationHelpers";
import { formatNumber } from "@/lib/formatNumber";
import TickerHoverChart from "@/components/TickerHoverChart";

// 2026-11-30 kullanıcı talebi: ana sayfada listeler sade — yalnız Ticker / Eklenme Tarihi / Sektör /
// Fiyat / 1G Değişim / Detay. Tüm sütunlar, filtreler ve ısı haritası liste sayfalarında (iç sayfa) kalır;
// sekme başlığındaki "Tümü" bağlantısı o sayfaya götürür. Top 100 ve Tema Listesi ana sayfada yok
// (yönetime özel, bkz. lib/staffOnly.ts). Veri kaynakları liste sayfalarıyla aynı:
// Trend → /api/swing-picks (SwingTracker ile aynı, katman maskesi sunucuda), diğerleri → /api/home-movers.

type TabId = "swing" | "top7" | "gainers" | "losers" | "mostActive";

interface Row {
  ticker: string;
  sector: string | null;
  price: number | null;
  change_pct: number | null;
  date_added: string | null;
}

const TAB_HREF: Record<TabId, string> = {
  swing: "swing",
  top7: "top7",
  gainers: "gainers",
  losers: "losers",
  mostActive: "mostactive",
};

const STR: Record<Locale, {
  title: string; all: string; detail: string; empty: string; loading: string; more: string;
  tabs: Record<TabId, string>;
  cols: { ticker: string; date: string; sector: string; price: string; chg: string; detail: string };
}> = {
  tr: { title: "Listeler", all: "Tüm detaylar", more: "Daha fazla göster", detail: "Detay", empty: "Veri bulunamadı", loading: "Yükleniyor…", tabs: { swing: "Trend Hisseleri", top7: "Top 7", gainers: "Artanlar", losers: "Düşenler", mostActive: "En Aktif" }, cols: { ticker: "Ticker", date: "Ekl.", sector: "Sektör", price: "Fiyat", chg: "1G %", detail: "" } },
  en: { title: "Lists", all: "Full details", more: "Show more", detail: "Detail", empty: "No data available", loading: "Loading…", tabs: { swing: "Trending", top7: "Top 7", gainers: "Gainers", losers: "Losers", mostActive: "Most Active" }, cols: { ticker: "Ticker", date: "Added", sector: "Sector", price: "Price", chg: "1D %", detail: "" } },
  es: { title: "Listas", all: "Ver detalles", more: "Ver más", detail: "Detalle", empty: "Sin datos", loading: "Cargando…", tabs: { swing: "En Tendencia", top7: "Top 7", gainers: "Alzas", losers: "Bajas", mostActive: "Más Activas" }, cols: { ticker: "Ticker", date: "Añad.", sector: "Sector", price: "Precio", chg: "1D %", detail: "" } },
  fr: { title: "Listes", all: "Tous les détails", more: "Voir plus", detail: "Détail", empty: "Aucune donnée", loading: "Chargement…", tabs: { swing: "Tendance", top7: "Top 7", gainers: "Hausses", losers: "Baisses", mostActive: "Plus Actives" }, cols: { ticker: "Ticker", date: "Ajout", sector: "Secteur", price: "Prix", chg: "1J %", detail: "" } },
  pt: { title: "Listas", all: "Ver detalhes", more: "Ver mais", detail: "Detalhe", empty: "Sem dados", loading: "Carregando…", tabs: { swing: "Em Tendência", top7: "Top 7", gainers: "Altas", losers: "Baixas", mostActive: "Mais Ativas" }, cols: { ticker: "Ticker", date: "Adic.", sector: "Setor", price: "Preço", chg: "1D %", detail: "" } },
  id: { title: "Daftar", all: "Detail lengkap", more: "Lihat lainnya", detail: "Detail", empty: "Tidak ada data", loading: "Memuat…", tabs: { swing: "Tren", top7: "Top 7", gainers: "Naik", losers: "Turun", mostActive: "Teraktif" }, cols: { ticker: "Ticker", date: "Tgl", sector: "Sektor", price: "Harga", chg: "1H %", detail: "" } },
};

interface RawRow {
  ticker: string;
  real_ticker?: string | null;
  sector?: string | null;
  price?: number | null;
  change_pct?: number | null;
  date_added?: string | null;
}

const LANG_TAG: Record<Locale, string> = { tr: "tr-TR", en: "en-US", es: "es-ES", fr: "fr-FR", pt: "pt-BR", id: "id-ID" };
const REFRESH_MS = 5 * 60 * 1000;
// Masaüstünde (lg+) panel soldaki analiz sütununun yüksekliğine sabitlenir ve yalnız TAM sığan satırlar
// gösterilir; dar ekranda sütunlar alt alta olduğu için sabit bir üst sınır kullanılır.
const MOBILE_MAX_ROWS = 10;
const MIN_ROWS = 3;

function fmtDate(d: string | null, locale: Locale) {
  if (!d) return "—";
  try {
    return new Date(d + "T12:00:00Z").toLocaleDateString(LANG_TAG[locale] ?? "en-US", { month: "2-digit", day: "2-digit" });
  } catch {
    return d;
  }
}

export default function HomeListsPanel({ locale }: { locale: Locale }) {
  const t = STR[locale] ?? STR.en;
  const { isPremium } = useMemberPlan();
  const [tab, setTab] = useState<TabId>("swing");
  const [data, setData] = useState<Partial<Record<TabId, Row[]>>>({});
  const [loading, setLoading] = useState(true);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [fitRows, setFitRows] = useState<number>(MOBILE_MAX_ROWS);

  const load = useCallback(async () => {
    const next: Partial<Record<TabId, Row[]>> = {};
    const [swing, movers] = await Promise.allSettled([
      fetch("/api/swing-picks?min=10").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/home-movers?limit=10").then((r) => (r.ok ? r.json() : null)),
    ]);
    if (swing.status === "fulfilled" && swing.value?.picks) {
      const picks = swing.value.picks as RawRow[];
      // Canlı fiyat / 1G değişim: SwingTracker ile aynı kaynak (/api/watchlist-data). swing-picks'teki
      // fiyat alanı master veride olmayan hisselerde boş gelebiliyor.
      const live: Record<string, { price?: { current?: number; change_pct?: number }; tracker_1h?: { change_pct_1d?: number }; sector?: string }> = {};
      const syms = picks.map((p) => p.real_ticker || p.ticker).filter((x) => x && !x.startsWith("LOCKED-"));
      if (syms.length > 0) {
        try {
          const res = await fetch(`/api/watchlist-data?tickers=${syms.join(",")}`);
          if (res.ok) {
            const arr = (await res.json()) as Array<{ ticker?: string } & (typeof live)[string]>;
            arr.forEach((it) => { if (it?.ticker) live[it.ticker] = it; });
          }
        } catch {
          // canlı veri gelmezse swing-picks değerleri gösterilir
        }
      }
      next.swing = picks
        .map((p) => {
          const d = live[p.real_ticker || p.ticker];
          const price = d?.price?.current || p.price || null;
          const chg = d?.tracker_1h?.change_pct_1d ?? d?.price?.change_pct ?? (p.price ? p.change_pct ?? null : null);
          return {
            ticker: p.ticker,
            sector: d?.sector || p.sector || null,
            price,
            change_pct: chg ?? null,
            date_added: p.date_added ?? null,
          };
        })
        // En yeni eklenen en üstte
        .sort((a, b) => (b.date_added ?? "").localeCompare(a.date_added ?? ""));
    }
    if (movers.status === "fulfilled" && movers.value) {
      for (const k of ["top7", "gainers", "losers", "mostActive"] as const) {
        next[k] = ((movers.value[k] ?? []) as RawRow[]).map((m) => ({
          ticker: m.ticker,
          sector: m.sector ?? null,
          price: m.price ?? null,
          change_pct: m.change_pct ?? null,
          date_added: null,
        }));
      }
    }
    setData((prev) => ({ ...prev, ...next }));
    setLoading(false);
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const id = setInterval(load, REFRESH_MS);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [load]);

  const rows = data[tab] ?? [];
  const showDate = tab === "swing";
  const listHref = `/global/${locale}/${TAB_HREF[tab]}`;

  // 2026-12-02 kullanıcı talebi: Trend listesi uzadıkça sağ sütun soldaki analizlerden taşıp tasarımı
  // bozuyordu. Liste soldaki sütunla aynı yerde biter; kalan satırlar için "Daha fazla göster" detay
  // sayfasına götürür. Gövde yüksekliği / satır yüksekliği ölçülerek kaç satırın sığdığı hesaplanır.
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const measure = () => {
      if (!mq.matches) {
        setFitRows(MOBILE_MAX_ROWS);
        return;
      }
      const head = el.querySelector("thead");
      const row = el.querySelector("tbody tr");
      const rowH = row ? row.getBoundingClientRect().height : 40;
      const avail = el.clientHeight - (head ? head.getBoundingClientRect().height : 0);
      setFitRows(Math.max(MIN_ROWS, Math.floor(avail / Math.max(rowH, 1))));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    mq.addEventListener("change", measure);
    return () => {
      ro.disconnect();
      mq.removeEventListener("change", measure);
    };
  }, [tab, rows.length]);

  const visibleRows = rows.slice(0, fitRows);
  const hiddenCount = rows.length - visibleRows.length;

  return (
    <div className="bg-[#0f1117] border border-[#1e2a3a] rounded-md overflow-hidden flex flex-col lg:absolute lg:inset-0">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[#1e2a3a] bg-[#0b0e14]">
        <h2 className="text-[12px] font-bold tracking-wider uppercase text-[#fbbf24]">{t.title}</h2>
        <Link href={listHref} className="text-[10px] font-bold text-[#38bdf8] hover:underline whitespace-nowrap">
          {t.all} →
        </Link>
      </div>

      <div className="flex gap-1 px-2 py-1.5 border-b border-[#1e2a3a] overflow-x-auto scrollbar-hide">
        {(Object.keys(t.tabs) as TabId[]).map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`px-2.5 py-1 rounded text-[11px] font-semibold whitespace-nowrap transition-colors ${
              tab === id ? "bg-[#38bdf8]/15 text-[#38bdf8] border border-[#38bdf8]/60" : "text-slate-400 border border-transparent hover:text-white hover:bg-white/5"
            }`}
          >
            {t.tabs[id]}
          </button>
        ))}
      </div>

      <div ref={bodyRef} className="flex-1 min-h-0 overflow-hidden">
        <table className="w-full table-fixed text-[12px]">
          <colgroup>
            <col className="w-[62px]" />
            {showDate && <col className="w-[46px]" />}
            <col />
            <col className="w-[70px]" />
            <col className="w-[60px]" />
            <col className="w-[74px]" />
          </colgroup>
          <thead>
            <tr className="text-[9px] uppercase tracking-wider text-[#58a6ff] border-b border-[#1e2a3a]">
              <th className="text-left font-semibold pl-3 pr-1 py-1.5 whitespace-nowrap">{t.cols.ticker}</th>
              {showDate && <th className="text-left font-semibold px-1 py-1.5 whitespace-nowrap">{t.cols.date}</th>}
              <th className="text-left font-semibold px-1 py-1.5 whitespace-nowrap">{t.cols.sector}</th>
              <th className="text-right font-semibold px-1 py-1.5 whitespace-nowrap">{t.cols.price}</th>
              <th className="text-right font-semibold px-1 py-1.5 whitespace-nowrap">{t.cols.chg}</th>
              <th className="pr-2 py-1.5" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-slate-500">{loading ? t.loading : t.empty}</td>
              </tr>
            ) : (
              visibleRows.map((r, idx) => {
                const locked = r.ticker.startsWith("LOCKED-") || (tab === "swing" && !isPremium && !isPublicTeaserTicker(r.ticker));
                const chg = r.change_pct ?? 0;
                const chgColor = r.change_pct == null ? "#8b949e" : chg >= 0 ? "#3fb950" : "#f85149";
                const detailHref = locked ? listHref : `/global/${locale}/graphic/${r.ticker}`;
                return (
                  <tr key={`${r.ticker}-${idx}`} className="border-b border-[#161b22] last:border-0 hover:bg-white/[0.03]">
                    <td className="pl-3 pr-1 py-1.5 whitespace-nowrap overflow-hidden">
                      {locked ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#fbbf24]">
                          <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor" aria-hidden><path d="M11.5 1A3.5 3.5 0 0 0 8 4.5V6H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1H9.5V4.5A2 2 0 0 1 11.5 2.5h.5v-1h-.5zM8 9a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z" /></svg>
                          Premium
                        </span>
                      ) : (
                        <TickerHoverChart ticker={r.ticker} locale={locale}>
                          <Link href={detailHref} className="font-bold text-white hover:text-[#38bdf8]">{r.ticker}</Link>
                        </TickerHoverChart>
                      )}
                    </td>
                    {showDate && <td className="px-1 py-1.5 text-slate-500 font-mono whitespace-nowrap">{fmtDate(r.date_added, locale)}</td>}
                    <td className="px-1 py-1.5 text-slate-400 truncate" title={translateSector(r.sector, locale)}>{translateSector(r.sector, locale)}</td>
                    <td className="px-1 py-1.5 text-right font-mono font-semibold text-white whitespace-nowrap">
                      {r.price ? `$${formatNumber(r.price, 2, locale)}` : "—"}
                    </td>
                    <td className="px-1 py-1.5 text-right font-mono font-bold whitespace-nowrap" style={{ color: chgColor }}>
                      {r.change_pct == null ? "—" : `${chg >= 0 ? "+" : ""}${formatNumber(chg, 2, locale)}%`}
                    </td>
                    <td className="pr-2 py-1.5 text-right">
                      <Link
                        href={detailHref}
                        className="inline-block text-[9px] font-bold uppercase px-1.5 py-0.5 rounded border border-[#38bdf8]/50 text-[#38bdf8] hover:bg-[#38bdf8]/10"
                      >
                        {t.detail}
                      </Link>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <Link
        href={listHref}
        className="shrink-0 flex items-center justify-center gap-1 px-3 py-2 border-t border-[#1e2a3a] bg-[#0b0e14] text-[11px] font-bold text-[#38bdf8] hover:bg-[#38bdf8]/10 transition-colors"
      >
        {t.more}{hiddenCount > 0 ? ` (+${hiddenCount})` : ""} →
      </Link>
    </div>
  );
}
