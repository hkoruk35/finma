"use client";

/**
 * 7 endeks haftalık kıyas (2026-12-11, kullanıcı talebi: "haftalık sayfada 7 endeksi de kıyasla") — /admin/merkez/haftalik (symbol yok / ALL).
 * Her motorun Önerilen İşlemler'i (Takip günlüğü + opsiyon arşivi) hafta bazında; hesap lib/spyengine/tradeStats.ts (motor sayfası ve
 * tek motor haftalık görünümüyle aynı). Kontrat primleri motorlar arasında çok farklı (SPX ≈ SPY × 10) olduğundan grafik varsayılan olarak
 * SERMAYEYE GÖRE % gösterir; $ görünümü seçilebilir.
 */

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ENGINES, type EngineSymbol } from "@/lib/spyengine/engines";
import { INDEX_ENGINES } from "@/lib/adminHub";
import type { OptRec } from "@/lib/spyengine/optionTrack";
import type { TrackerSummary } from "@/lib/spyengine/trackerStore";
import { addDays, dm, optIndexOf, tradeRow, weeklyStats, type WeekStat } from "@/lib/spyengine/tradeStats";

const COLORS: Record<string, string> = { SPY: "#38bdf8", QQQ: "#818cf8", IWM: "#c084fc", IBIT: "#fb923c", GLD: "#facc15", DRAM: "#2dd4bf", SPX: "#e879f9" };
const colorOf = (s: string) => COLORS[s] ?? "#94a3b8";
const usd = (v: number) => `$${Math.round(Math.abs(v)).toLocaleString("tr-TR")}`;
const usdS = (v: number) => `${v >= 0 ? "+" : "−"}${usd(v)}`;
const pc = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(Math.round(v * 100))}`;
const pnlCls = (v: number) => (v >= 0 ? "text-[#4ade80]" : "text-[#f87171]");
const weekTxt = (w: string) => `${dm(w)}–${dm(addDays(w, 4))}`;

type EngWeeks = { sym: EngineSymbol; weeks: Map<string, WeekStat>; from: string | null; to: string | null };

async function loadWeeks(sym: EngineSymbol): Promise<EngWeeks> {
  const [h, o] = await Promise.all([
    fetch(`/api/admin/spyengine/v2/tracker?symbol=${sym}`, { credentials: "include", cache: "no-store" }).then((r) => r.json()),
    fetch(`/api/admin/engine/${sym}/optarchive?days=250`, { credentials: "include", cache: "no-store" }).then((r) => r.json()),
  ]);
  if (!h.ok) throw new Error(`${sym}: ${h.error ?? "Takip günlüğü alınamadı"}`);
  const hist = h as TrackerSummary;
  const recs: OptRec[] = o.ok ? (o.days as { recs: OptRec[] }[]).flatMap((d) => d.recs) : [];
  const del = new Set<string>(o.ok && Array.isArray(o.deleted) ? (o.deleted as string[]) : []);
  const idx = optIndexOf(recs);
  const rows = hist.allTrades.filter((a) => !del.has(`${a.date}|${a.id}`)).map((a) => tradeRow(a.date, a, idx));
  return { sym, weeks: new Map(weeklyStats(rows).filter((w) => w.done > 0).map((w) => [w.week, w])), from: hist.from, to: hist.to };
}

export default function WeeklyAll() {
  const [data, setData] = useState<EngWeeks[] | null>(null);
  const [err, setErr] = useState<string[]>([]);
  const [unit, setUnit] = useState<"pct" | "usd">("pct");

  useEffect(() => {
    let alive = true;
    void Promise.allSettled(INDEX_ENGINES.map(loadWeeks)).then((res) => {
      if (!alive) return;
      setData(res.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])));
      setErr(res.flatMap((r) => (r.status === "rejected" ? [r.reason instanceof Error ? r.reason.message : String(r.reason)] : [])));
    });
    return () => { alive = false; };
  }, []);

  const weeks = useMemo(() => Array.from(new Set((data ?? []).flatMap((e) => [...e.weeks.keys()]))).sort(), [data]);
  const totals = useMemo(() => (data ?? []).map((e) => {
    const ws = [...e.weeks.values()];
    const t = ws.reduce((a, w) => ({ n: a.n + w.n, done: a.done + w.done, tp: a.tp + w.tp, cap: a.cap + w.cap, pnl: a.pnl + w.pnlTp, carry: a.carry + w.pnlCarry, peak: a.peak + w.pnlPeak, pos: a.pos + (w.pnlTp > 0 ? 1 : 0), days: a.days + w.days, posDays: a.posDays + w.posDays }),
      { n: 0, done: 0, tp: 0, cap: 0, pnl: 0, carry: 0, peak: 0, pos: 0, days: 0, posDays: 0 });
    return { sym: e.sym, weeksN: ws.length, ...t };
  }).sort((a, b) => (b.cap ? b.pnl / b.cap : 0) - (a.cap ? a.pnl / a.cap : 0)), [data]);
  const valOf = (w: WeekStat | undefined) => (!w ? null : unit === "pct" ? (w.cap ? w.pnlTp / w.cap : 0) : w.pnlTp);
  const fmt = (v: number) => (unit === "pct" ? pc(v) : usdS(v));

  return (
    <div className="flex flex-col gap-3 text-slate-200">
      <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
        <span className="text-slate-500">Görünüm:</span>
        <span className="rounded border border-amber-500/70 bg-amber-500/15 px-2.5 py-0.5 font-bold text-amber-200">7 endeks kıyas</span>
        {INDEX_ENGINES.map((s) => (
          <Link key={s} href={`/admin/merkez/haftalik?symbol=${s}`} className="rounded border border-[#30363d] px-2.5 py-0.5 font-bold text-slate-400 hover:text-slate-200">{s}</Link>
        ))}
        <span className="ml-auto flex gap-1">
          {(["pct", "usd"] as const).map((u) => (
            <button key={u} type="button" onClick={() => setUnit(u)} className={`rounded border px-2 py-0.5 ${unit === u ? "border-sky-500/70 bg-sky-500/15 font-semibold text-sky-200" : "border-[#30363d] text-slate-400"}`}>
              {u === "pct" ? "sermayeye göre %" : "$"}
            </button>
          ))}
        </span>
      </div>
      {err.length > 0 && <div className="rounded border border-rose-500/50 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200">{err.join(" · ")}</div>}
      {!data && <div className="px-3 py-6 text-center text-[12.5px] text-slate-500">7 motorun kayıtları yükleniyor…</div>}

      {data && (
        <>
          {/* ── motor sıralaması (tüm haftalar) ── */}
          <div className="overflow-x-auto rounded-lg border border-[#1c2635] bg-[#0f141d]">
            <div className="border-b border-[#1c2635] px-3 py-1.5 text-[13px] font-semibold text-slate-200">Motor sıralaması — tüm haftalar <span className="font-normal text-slate-500">(+%20&apos;de kâr al, sermayeye göre)</span></div>
            <table className="w-full min-w-[900px] text-[12px]">
              <thead className="bg-[#0b1019] text-slate-500">
                <tr className="text-left">
                  <th className="px-2 py-1.5 font-normal">#</th><th className="px-2 font-normal">motor</th><th className="px-2 text-right font-normal">hafta</th><th className="px-2 text-right font-normal">işlem</th>
                  <th className="px-2 text-right font-normal">TP +%20</th><th className="px-2 text-right font-normal">sermaye</th><th className="px-2 text-right font-normal">+%20&apos;de kâr al</th>
                  <th className="px-2 text-right font-normal">getiri</th><th className="px-2 text-right font-normal">taşısaydık</th><th className="px-2 text-right font-normal">kârlı hafta</th><th className="px-2 text-right font-normal">kârlı gün</th>
                </tr>
              </thead>
              <tbody className="font-mono">
                {totals.map((t, i) => (
                  <tr key={t.sym} className="border-t border-[#151c28]">
                    <td className="px-2 py-1 text-slate-500">{i + 1}</td>
                    <td className="px-2"><Link href={`/admin/merkez/haftalik?symbol=${t.sym}`} className="font-bold hover:underline" style={{ color: colorOf(t.sym) }}>{t.sym}</Link> <span className="font-sans text-[11.5px] text-slate-500">{ENGINES[t.sym].name}</span></td>
                    <td className="px-2 text-right text-slate-400">{t.weeksN}</td>
                    <td className="px-2 text-right text-slate-400">{t.n}</td>
                    <td className="px-2 text-right text-[#4ade80]">{t.done ? `${t.tp}/${t.done} (%${Math.round((100 * t.tp) / t.done)})` : "—"}</td>
                    <td className="px-2 text-right text-sky-200">{usd(t.cap)}</td>
                    <td className={`px-2 text-right font-bold ${pnlCls(t.pnl)}`}>{usdS(t.pnl)}</td>
                    <td className={`px-2 text-right font-bold ${pnlCls(t.pnl)}`}>{t.cap ? pc(t.pnl / t.cap) : "—"}</td>
                    <td className={`px-2 text-right ${pnlCls(t.carry)}`}>{usdS(t.carry)}</td>
                    <td className="px-2 text-right text-slate-300">{t.pos}/{t.weeksN}</td>
                    <td className="px-2 text-right text-slate-300">{t.posDays}/{t.days}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* ── hafta × motor grafiği ── */}
          <div className="rounded-lg border border-[#1c2635] bg-[#0f141d] px-3 py-2">
            <div className="mb-1 text-[13px] font-semibold text-slate-200">Hafta bazlı kıyas — 7 endeks <span className="font-normal text-slate-500">(+%20&apos;de kâr al, {unit === "pct" ? "sermayeye göre %" : "$"})</span></div>
            <GroupBars weeks={weeks} data={data} valOf={valOf} fmt={fmt} />
          </div>

          {/* ── hafta × motor tablosu ── */}
          <div className="overflow-x-auto rounded-lg border border-[#1c2635] bg-[#0f141d]">
            <table className="w-full min-w-[900px] text-[12px]">
              <thead className="bg-[#0b1019] text-slate-500">
                <tr className="text-left">
                  <th className="px-2 py-1.5 font-normal">hafta</th>
                  {data.map((e) => <th key={e.sym} className="px-2 text-right font-semibold" style={{ color: colorOf(e.sym) }}>{e.sym}</th>)}
                  <th className="px-2 text-right font-normal">haftanın en iyisi</th>
                </tr>
              </thead>
              <tbody className="font-mono">
                {weeks.slice().reverse().map((wk) => {
                  const cells = data.map((e) => ({ sym: e.sym, w: e.weeks.get(wk) }));
                  const best = cells.filter((x) => x.w).sort((a, b) => (valOf(b.w) ?? 0) - (valOf(a.w) ?? 0))[0];
                  return (
                    <tr key={wk} className="border-t border-[#151c28]">
                      <td className="px-2 py-1 text-slate-300">{weekTxt(wk)}</td>
                      {cells.map(({ sym, w }) => {
                        const v = valOf(w);
                        return (
                          <td key={sym} className={`px-2 text-right ${v == null ? "text-slate-600" : pnlCls(v)} ${best?.sym === sym ? "font-bold" : ""}`}
                            title={w ? `${sym} ${weekTxt(wk)} · ${w.n} işlem · TP ${w.tp}/${w.done}\nsermaye ${usd(w.cap)} · +%20: ${usdS(w.pnlTp)} (${pc(w.cap ? w.pnlTp / w.cap : 0)})\ntaşısaydık ${usdS(w.pnlCarry)}` : ""}>
                            {v == null ? "—" : fmt(v)}
                            {w && <span className="ml-1 text-[11.5px] font-normal text-slate-500">{w.tp}/{w.done}</span>}
                          </td>
                        );
                      })}
                      <td className="px-2 text-right font-bold" style={{ color: best ? colorOf(best.sym) : undefined }}>{best?.sym ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="text-[11.5px] leading-snug text-slate-500">
            Hafta pazartesi başlar; hücrede +%20 sonucu ve TP sayısı (TP/sonuçlanan). Kontrat primleri motorlar arasında çok farklıdır (SPX primi SPY&apos;ın ~10 katı) —
            kıyas için sermayeye göre % kullanın. Kaynak: her motorun Takip günlüğü (tamamlanmış seanslar) + opsiyon arşivi; IBIT · GLD · DRAM · SPX kayıtları 10 Aralık&apos;ta
            geriye dönük üretildi. Sermaye = önerilen kontrat × alış primi × 100 (komisyon/kayma yok, model prim). Silinen işlemler hesaba girmez.
          </div>
        </>
      )}
    </div>
  );
}

/** hafta başına 7 motorun yan yana çubukları */
function GroupBars({ weeks, data, valOf, fmt }: { weeks: string[]; data: EngWeeks[]; valOf: (w: WeekStat | undefined) => number | null; fmt: (v: number) => string }) {
  if (!weeks.length) return <div className="px-3 py-6 text-center text-[12.5px] text-slate-500">Kayıt yok.</div>;
  const vals = [0, ...weeks.flatMap((wk) => data.map((e) => valOf(e.weeks.get(wk)) ?? 0))];
  const max = Math.max(...vals), min = Math.min(...vals), span = max - min || 1;
  const n = data.length, bw = 9, gap = 3, slot = Math.max(n * (bw + gap) + 22, 1000 / weeks.length);
  const W = weeks.length * slot + 60, H = 260, padT = 16, padB = 30;
  const y = (v: number) => padT + ((max - v) / span) * (H - padT - padB);
  const y0 = y(0);
  return (
    <div className="flex flex-col gap-1">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ maxHeight: H + 40 }} role="img" aria-label="7 endeks haftalık kıyas">
        {[max, max / 2, 0, min / 2, min].filter((v, i, a) => a.indexOf(v) === i).map((v) => (
          <g key={v}>
            <line x1={52} x2={W} y1={y(v)} y2={y(v)} stroke={v === 0 ? "#475569" : "#1c2635"} strokeWidth={v === 0 ? 1 : 0.6} strokeDasharray={v === 0 ? undefined : "3 3"} />
            <text x={48} y={y(v) + 3.5} textAnchor="end" fontSize={10} fill="#64748b">{fmt(v)}</text>
          </g>
        ))}
        {weeks.map((wk, i) => {
          const x0 = 56 + i * slot + (slot - n * (bw + gap)) / 2;
          return (
            <g key={wk}>
              {data.map((e, j) => {
                const w = e.weeks.get(wk);
                const v = valOf(w);
                if (v == null || !w) return null;
                return (
                  <rect key={e.sym} x={x0 + j * (bw + gap)} y={Math.min(y(v), y0)} width={bw} height={Math.max(1, Math.abs(y(v) - y0))} rx={1.5} fill={colorOf(e.sym)} opacity={v >= 0 ? 0.9 : 0.45}>
                    <title>{`${e.sym} ${weekTxt(wk)} · ${fmt(v)} · TP ${w.tp}/${w.done} · ${w.n} işlem`}</title>
                  </rect>
                );
              })}
              <text x={56 + i * slot + slot / 2} y={H - 12} textAnchor="middle" fontSize={10} fill="#94a3b8">{weekTxt(wk)}</text>
            </g>
          );
        })}
      </svg>
      <div className="flex flex-wrap gap-3 px-1 text-[11.5px] text-slate-500">
        {data.map((e) => <span key={e.sym}><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: colorOf(e.sym) }} />{e.sym}</span>)}
        <span>· soluk çubuk = zarar · üzerine gel: ayrıntı</span>
      </div>
    </div>
  );
}
