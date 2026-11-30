"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Locale } from "@/lib/i18n/copy";
import { SCHEDULES, type ScheduleItem } from "@/components/global/ScheduleClient";

// 2026-11-30 kullanıcı talebi: "Dünya borsa analizlerini ve görev zamanlarını ana sayfaya geri getir."
// /markets/schedule sayfasıyla AYNI SCHEDULES listesini kullanır (tek kaynak) — burada bugünün
// günlük analiz görevleri bölge bazında gruplanıp yoğun bir tabloda gösterilir: tamamlandı / çalışıyor / sırada.

const STR: Record<Locale, {
  title: string; all: string; time: string; region: string; indices: string; status: string;
  done: string; live: string; next: string; later: string; weekend: string;
  us: string; eu: string; latam: string; asia: string;
  PreMarket: string; Midday: string; Closing: string;
}> = {
  tr: { title: "Analiz Görev Zamanları", all: "Tümü", time: "Saat (ET)", region: "Bölge", indices: "Endeksler", status: "Durum", done: "Tamamlandı", live: "Çalışıyor", next: "Sıradaki", later: "Bekliyor", weekend: "Hafta sonu: haftalık analizler çalışır", us: "ABD", eu: "Avrupa", latam: "Latin Amerika", asia: "Asya", PreMarket: "Açılış Öncesi", Midday: "Gün Ortası", Closing: "Kapanış" },
  en: { title: "Analysis Schedule", all: "All", time: "Time (ET)", region: "Region", indices: "Indices", status: "Status", done: "Done", live: "Running", next: "Next", later: "Queued", weekend: "Weekend: weekly analyses run", us: "US", eu: "Europe", latam: "Latin America", asia: "Asia", PreMarket: "Pre-Market", Midday: "Midday", Closing: "Close" },
  es: { title: "Calendario de Análisis", all: "Todo", time: "Hora (ET)", region: "Región", indices: "Índices", status: "Estado", done: "Hecho", live: "En curso", next: "Siguiente", later: "En cola", weekend: "Fin de semana: análisis semanales", us: "EE. UU.", eu: "Europa", latam: "Latinoamérica", asia: "Asia", PreMarket: "Pre-Mercado", Midday: "Mediodía", Closing: "Cierre" },
  fr: { title: "Calendrier des Analyses", all: "Tout", time: "Heure (ET)", region: "Région", indices: "Indices", status: "Statut", done: "Terminé", live: "En cours", next: "Suivant", later: "En attente", weekend: "Week-end : analyses hebdomadaires", us: "États-Unis", eu: "Europe", latam: "Amérique Latine", asia: "Asie", PreMarket: "Pré-Marché", Midday: "Mi-séance", Closing: "Clôture" },
  pt: { title: "Agenda de Análises", all: "Todos", time: "Hora (ET)", region: "Região", indices: "Índices", status: "Status", done: "Concluído", live: "Rodando", next: "Próximo", later: "Na fila", weekend: "Fim de semana: análises semanais", us: "EUA", eu: "Europa", latam: "América Latina", asia: "Ásia", PreMarket: "Pré-Mercado", Midday: "Meio-dia", Closing: "Fechamento" },
  id: { title: "Jadwal Analisis", all: "Semua", time: "Jam (ET)", region: "Wilayah", indices: "Indeks", status: "Status", done: "Selesai", live: "Berjalan", next: "Berikutnya", later: "Antre", weekend: "Akhir pekan: analisis mingguan", us: "AS", eu: "Eropa", latam: "Amerika Latin", asia: "Asia", PreMarket: "Pra-Pasar", Midday: "Tengah Hari", Closing: "Penutupan" },
};

interface Slot {
  key: string;
  mins: number;
  region: ScheduleItem["region"];
  suffix: string;
  items: ScheduleItem[];
}

function fmtEt(mins: number) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export default function HomeAnalysisSchedule({ locale }: { locale: Locale }) {
  const t = STR[locale] ?? STR.en;
  const [now, setNow] = useState<{ day: number; mins: number } | null>(null);

  useEffect(() => {
    const tick = () => {
      const et = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
      setNow({ day: et.getDay(), mins: et.getHours() * 60 + et.getMinutes() });
    };
    tick();
    const iv = setInterval(tick, 30000);
    return () => clearInterval(iv);
  }, []);

  // Günlük görevler aynı saat + bölge + tür bazında tek satırda toplanır (örn. 09:00 ABD Açılış Öncesi: S&P 500, Nasdaq 100…)
  const slots = useMemo<Slot[]>(() => {
    const map = new Map<string, Slot>();
    for (const s of SCHEDULES) {
      if (s.type !== "daily") continue;
      const mins = s.etHour * 60 + s.etMinute;
      const key = `${mins}-${s.region}-${s.suffix}`;
      if (!map.has(key)) map.set(key, { key, mins, region: s.region, suffix: s.suffix, items: [] });
      map.get(key)!.items.push(s);
    }
    return Array.from(map.values()).sort((a, b) => a.mins - b.mins);
  }, []);

  const isWeekday = now ? now.day >= 1 && now.day <= 5 : true;
  const nextKey = now && isWeekday ? slots.find((s) => s.mins > now.mins)?.key : undefined;

  const statusOf = (s: Slot): { label: string; color: string; dot: string } => {
    if (!now || !isWeekday) return { label: t.later, color: "#8b949e", dot: "#475569" };
    const diff = now.mins - s.mins;
    if (diff >= 0 && diff <= 30) return { label: t.live, color: "#3fb950", dot: "#3fb950" };
    if (diff > 30) return { label: t.done, color: "#64748b", dot: "#334155" };
    if (s.key === nextKey) return { label: t.next, color: "#fbbf24", dot: "#fbbf24" };
    return { label: t.later, color: "#8b949e", dot: "#475569" };
  };

  const regionLabel = (r: ScheduleItem["region"]) => t[r];

  return (
    <div className="bg-[#0f1117] border border-[#1e2a3a] rounded-md overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 border-b border-[#1e2a3a] bg-[#0b0e14]">
        <h2 className="text-[12px] font-bold tracking-wider uppercase text-[#fbbf24]">{t.title}</h2>
        <Link href={`/global/${locale}/markets/schedule`} className="text-[10px] font-bold text-[#38bdf8] hover:underline">
          {t.all} →
        </Link>
      </div>
      {!isWeekday && (
        <div className="px-3 py-1.5 text-[11px] text-slate-400 border-b border-[#1e2a3a]">{t.weekend}</div>
      )}
      <table className="w-full text-[11px]">
        <thead>
          <tr className="text-[9px] uppercase tracking-wider text-[#58a6ff] border-b border-[#1e2a3a]">
            <th className="text-left font-semibold px-3 py-1.5">{t.time}</th>
            <th className="text-left font-semibold px-2 py-1.5">{t.region}</th>
            <th className="text-left font-semibold px-2 py-1.5">{t.indices}</th>
            <th className="text-right font-semibold px-3 py-1.5">{t.status}</th>
          </tr>
        </thead>
        <tbody>
          {slots.map((s) => {
            const st = statusOf(s);
            const suffixLabel = (t as Record<string, string>)[s.suffix] ?? s.suffix;
            return (
              <tr key={s.key} className="border-b border-[#161b22] last:border-0 hover:bg-white/[0.02]">
                <td className="px-3 py-1.5 font-mono text-white/90 whitespace-nowrap">{fmtEt(s.mins)}</td>
                <td className="px-2 py-1.5 whitespace-nowrap text-slate-300">
                  {regionLabel(s.region)} <span className="text-slate-500">· {suffixLabel}</span>
                </td>
                <td className="px-2 py-1.5 text-slate-400">
                  <div className="line-clamp-1">
                    {s.items.map((it, i) => (
                      <span key={it.ticker}>
                        {i > 0 && ", "}
                        <Link href={`/global/${locale}/${it.slug}`} className="hover:text-white hover:underline">{it.name}</Link>
                      </span>
                    ))}
                  </div>
                </td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: st.color }}>
                    <span className={`w-1.5 h-1.5 rounded-full ${st.label === t.live ? "animate-pulse" : ""}`} style={{ background: st.dot }} />
                    {st.label}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
