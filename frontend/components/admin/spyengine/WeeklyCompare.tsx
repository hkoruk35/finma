"use client";

/**
 * Haftalık karşılaştırma (2026-12-10, kullanıcı talebi) — /admin/merkez/haftalik?symbol=SPY.
 * Önerilen İşlemler'in tamamlanmış seansları (Takip günlüğü + opsiyon arşivi, Supabase) hafta bazında (pazartesi başlangıç):
 * +%20'de kâr al sonucu, taşısaydık, zirve (teorik), TP oranı, kârlı gün. Hesap lib/spyengine/tradeStats.ts — motor sayfasındaki
 * Önerilen İşlemler ile aynı. Bugünkü (bitmemiş) seans yok: günlük kayıt seans kapanışında dondurulur.
 */

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ENGINES, type EngineSymbol } from "@/lib/spyengine/engines";
import { INDEX_ENGINES } from "@/lib/adminHub";
import type { OptRec } from "@/lib/spyengine/optionTrack";
import type { TrackerSummary } from "@/lib/spyengine/trackerStore";
import { addDays, dm, optIndexOf, tradeRow, weeklyStats, type WeekStat } from "@/lib/spyengine/tradeStats";
import PnlBars from "@/components/admin/spyengine/PnlBars";

const usd = (v: number) => `$${Math.round(Math.abs(v)).toLocaleString("tr-TR")}`;
const usdS = (v: number) => `${v >= 0 ? "+" : "−"}${usd(v)}`;
const pc = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(Math.round(v * 100))}`;
const pnlCls = (v: number) => (v >= 0 ? "text-[#4ade80]" : "text-[#f87171]");
const weekTxt = (w: string) => `${dm(w)}–${dm(addDays(w, 4))}`;

export default function WeeklyCompare({ symbol }: { symbol: EngineSymbol }) {
  const [hist, setHist] = useState<TrackerSummary | null>(null);
  const [opt, setOpt] = useState<{ recs: OptRec[]; deleted: Set<string> } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [h, o] = await Promise.all([
          fetch(`/api/admin/spyengine/v2/tracker?symbol=${symbol}`, { credentials: "include", cache: "no-store" }).then((r) => r.json()),
          fetch(`/api/admin/engine/${symbol}/optarchive?days=250`, { credentials: "include", cache: "no-store" }).then((r) => r.json()),
        ]);
        if (!alive) return;
        if (!h.ok) { setErr(h.error ?? "Takip günlüğü alınamadı"); return; }
        setHist(h as TrackerSummary);
        setOpt({ recs: o.ok ? (o.days as { recs: OptRec[] }[]).flatMap((d) => d.recs) : [], deleted: new Set(o.ok && Array.isArray(o.deleted) ? (o.deleted as string[]) : []) });
      } catch (e) {
        if (alive) setErr(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => { alive = false; };
  }, [symbol]);

  const weeks = useMemo<WeekStat[]>(() => {
    if (!hist || !opt) return [];
    const idx = optIndexOf(opt.recs);
    const rows = hist.allTrades.filter((a) => !opt.deleted.has(`${a.date}|${a.id}`)).map((a) => tradeRow(a.date, a, idx));
    return weeklyStats(rows);
  }, [hist, opt]);
  const withOpt = weeks.filter((w) => w.done > 0);
  const cur = withOpt[withOpt.length - 1] ?? null, prev = withOpt[withOpt.length - 2] ?? null;
  const tot = withOpt.reduce((a, w) => ({ cap: a.cap + w.cap, tp: a.tp + w.pnlTp, carry: a.carry + w.pnlCarry, pos: a.pos + (w.pnlTp > 0 ? 1 : 0) }), { cap: 0, tp: 0, carry: 0, pos: 0 });

  return (
    <div className="flex flex-col gap-3 text-slate-200">
      <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
        <span className="text-slate-500">Motor:</span>
        <Link href="/admin/merkez/haftalik" className="rounded border border-amber-500/50 bg-amber-500/10 px-2.5 py-0.5 font-bold text-amber-200 hover:bg-amber-500/20">7 endeks kıyas</Link>
        {INDEX_ENGINES.map((s) => (
          <Link key={s} href={`/admin/merkez/haftalik?symbol=${s}`}
            className={`rounded border px-2.5 py-0.5 font-bold ${s === symbol ? ENGINES[s].cls : "border-[#30363d] text-slate-400 hover:text-slate-200"}`}>{s}</Link>
        ))}
        {!INDEX_ENGINES.includes(symbol) && <span className={`rounded border px-2.5 py-0.5 font-bold ${ENGINES[symbol].cls}`}>{symbol}</span>}
        <Link href={ENGINES[symbol].page} className="ml-auto rounded border border-[#30363d] px-2.5 py-0.5 text-sky-300 hover:bg-white/5">{symbol} Engine sayfası →</Link>
      </div>

      {err && <div className="rounded border border-rose-500/50 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200">{err}</div>}
      {!err && (!hist || !opt) && <div className="px-3 py-6 text-center text-[12.5px] text-slate-500">Kayıtlar yükleniyor…</div>}

      {hist && opt && (
        <>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Box label={cur ? `Son hafta (${weekTxt(cur.week)})` : "Son hafta"} value={cur ? usdS(cur.pnlTp) : "—"} cls={cur ? pnlCls(cur.pnlTp) : ""}
              sub={cur ? `+%20 ile · TP ${cur.tp}/${cur.done} · sermaye ${usd(cur.cap)}` : "kayıt yok"} />
            <Box label={prev ? `Önceki hafta (${weekTxt(prev.week)})` : "Önceki hafta"} value={prev ? usdS(prev.pnlTp) : "—"} cls={prev ? pnlCls(prev.pnlTp) : ""}
              sub={prev ? `+%20 ile · TP ${prev.tp}/${prev.done} · sermaye ${usd(prev.cap)}` : "kayıt yok"} />
            <Box label="Haftadan haftaya" value={cur && prev ? usdS(cur.pnlTp - prev.pnlTp) : "—"} cls={cur && prev ? pnlCls(cur.pnlTp - prev.pnlTp) : ""}
              sub={cur && prev ? `TP oranı %${Math.round((100 * cur.tp) / cur.done)} ← %${Math.round((100 * prev.tp) / prev.done)}` : "iki hafta gerekli"} />
            <Box label={`Tüm haftalar (${withOpt.length})`} value={usdS(tot.tp)} cls={pnlCls(tot.tp)}
              sub={`${tot.pos}/${withOpt.length} kârlı hafta · sermaye ${usd(tot.cap)} · ${tot.cap ? pc(tot.tp / tot.cap) : "—"}`} />
          </div>

          <div className="rounded-lg border border-[#1c2635] bg-[#0f141d] px-3 py-2">
            <div className="mb-1 text-[13px] font-semibold text-slate-200">Hafta bazlı karşılaştırma — {symbol} <span className="font-normal text-slate-500">(önerilen kontratla, $)</span></div>
            <PnlBars
              items={withOpt.map((w) => ({
                key: w.week, label: dm(w.week), a: w.pnlTp, b: w.pnlCarry,
                title: `${weekTxt(w.week)} · ${w.days} seans · ${w.n} işlem\nTP +%20: ${w.tp}/${w.done} (%${Math.round((100 * w.tp) / w.done)})\nsermaye ${usd(w.cap)}\n+%20'de kâr al: ${usdS(w.pnlTp)} (${pc(w.pnlTp / w.cap)})\ntaşısaydık: ${usdS(w.pnlCarry)}\nzirvede (teorik): ${usdS(w.pnlPeak)}\nkârlı gün ${w.posDays}/${w.days}`,
              }))}
              aLabel="+%20'de kâr al ($)" bLabel="taşısaydık ($)" cumulative height={240}
            />
          </div>

          <div className="overflow-x-auto rounded-lg border border-[#1c2635] bg-[#0f141d]">
            <table className="w-full min-w-[900px] text-[12px]">
              <thead className="bg-[#0b1019] text-slate-500">
                <tr className="text-left">
                  <th className="px-2 py-1.5 font-normal">hafta</th><th className="px-2 text-right font-normal">seans</th><th className="px-2 text-right font-normal">işlem</th>
                  <th className="px-2 text-right font-normal">TP +%20</th><th className="px-2 text-right font-normal">sermaye</th>
                  <th className="px-2 text-right font-normal">+%20&apos;de kâr al</th><th className="px-2 text-right font-normal">taşısaydık</th>
                  <th className="px-2 text-right font-normal">zirvede (teorik)</th><th className="px-2 text-right font-normal">kârlı gün</th>
                  <th className="px-2 text-right font-normal">önceki haftaya göre</th>
                </tr>
              </thead>
              <tbody className="font-mono">
                {weeks.slice().reverse().map((w) => {
                  const i = withOpt.indexOf(w);
                  const p = i > 0 ? withOpt[i - 1] : null;
                  return (
                    <tr key={w.week} className="border-t border-[#151c28]">
                      <td className="px-2 py-1 text-slate-300">{weekTxt(w.week)}.{w.week.slice(0, 4)}</td>
                      <td className="px-2 text-right text-slate-400">{w.days}</td>
                      <td className="px-2 text-right text-slate-400">{w.n}</td>
                      <td className="px-2 text-right text-[#4ade80]">{w.done ? `${w.tp}/${w.done} (%${Math.round((100 * w.tp) / w.done)})` : "—"}</td>
                      <td className="px-2 text-right text-sky-200">{w.done ? usd(w.cap) : "—"}</td>
                      <td className={`px-2 text-right font-bold ${pnlCls(w.pnlTp)}`}>{w.done ? <>{usdS(w.pnlTp)} <span className="font-normal text-slate-500">{pc(w.pnlTp / w.cap)}</span></> : "—"}</td>
                      <td className={`px-2 text-right ${pnlCls(w.pnlCarry)}`}>{w.done ? usdS(w.pnlCarry) : "—"}</td>
                      <td className="px-2 text-right text-emerald-200">{w.done ? usdS(w.pnlPeak) : "—"}</td>
                      <td className="px-2 text-right text-slate-300">{w.posDays}/{w.days}</td>
                      <td className={`px-2 text-right ${p ? pnlCls(w.pnlTp - p.pnlTp) : "text-slate-500"}`}>{p && w.done ? usdS(w.pnlTp - p.pnlTp) : "—"}</td>
                    </tr>
                  );
                })}
                {weeks.length === 0 && <tr><td colSpan={10} className="px-3 py-4 text-center text-slate-500">Kayıtlı işlem yok.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="text-[11.5px] leading-snug text-slate-500">
            Hafta pazartesi başlar. Kaynak: Takip günlüğünün tamamlanmış seansları ({hist.from ?? "—"} → {hist.to ?? "—"}) ve opsiyon arşivi; bugünkü seans kapanışta eklenir.
            Sermaye = önerilen kontrat × alış primi × 100 (komisyon/kayma yok, model prim). +%20: primi +%20&apos;ye değen işlem +%20 kâr aldı, değmeyen takip sonu primiyle.
            Zirvede satış teorik üst sınırdır. Silinen işlemler hesaba girmez. Geçmiş günler o günkü motor sürümüyle üretildi.
          </div>
        </>
      )}
    </div>
  );
}

function Box({ label, value, sub, cls }: { label: string; value: string; sub: string; cls: string }) {
  return (
    <div className="min-w-0 rounded-md border border-[#1c2635] bg-[#0f141d] px-3 py-2">
      <div className="truncate text-[11.5px] text-slate-500">{label}</div>
      <div className={`font-mono text-[19px] font-bold ${cls || "text-slate-200"}`}>{value}</div>
      <div className="truncate font-mono text-[11.5px] text-slate-500">{sub}</div>
    </div>
  );
}
