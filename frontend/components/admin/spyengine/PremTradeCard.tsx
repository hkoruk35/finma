"use client";

import { useState } from "react";
import PremChart from "@/components/admin/spyengine/PremChart";
import { nyClock } from "@/lib/spyengine/core";
import { OPT_TP_MORE, OPT_TP_PCT, tpHit, type OptRec, type PremBar } from "@/lib/spyengine/optionTrack";

const TPS = [OPT_TP_PCT, ...OPT_TP_MORE];
const COLORS = ["#22c55e", "#4ade80", "#86efac", "#bbf7d0"];
const f2 = (v: number) => v.toFixed(2);
const pct = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(Math.round(v * 100))}`;
const tpName = (q: number) => `+%${Math.round(q * 100)}`;

function downloadCsv(sym: string, r: OptRec, bars: PremBar[], under: Map<number, number>) {
  const rows = bars.map(([t, o, h, l, c, v]) => [nyClock(t), o, h, l, c, v, under.get(t) ?? "", (c / r.buy.prem - 1).toFixed(4)].join(","));
  const blob = new Blob([[`saat_ET,acilis,yuksek,dusuk,kapanis,hacim,${sym},alisa_gore`, ...rows].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${r.date}_${r.buy.clock.replace(":", "")}_${sym}_${r.strike}${r.side === "CALL" ? "C" : "P"}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** tek kontratın kartı — prim arşivi sayfası ve paneldeki Kontrat takibi sekmeleri (v3.48) aynı kartı kullanır */
export default function TradeCard({ sym, name, r, bars, under, now = null, quote = null, partial = false, loading = false }: {
  sym: string; name: string; r: OptRec; bars: PremBar[]; under: Map<number, number>;
  /** takipteki kontratın canlı primi ve alış/satışı */
  now?: number | null; quote?: { bid: number | null; ask: number | null } | null;
  /** geçmiş günün takip sonu yazılmamış kaydı */
  partial?: boolean;
  /** prim mumları henüz okunuyor */
  loading?: boolean;
}) {
  const [rows, setRows] = useState(false);
  const trig = r.trig ?? r.buy;
  // tetikten 15 dk önceden takip sonuna kadar (tablo ve CSV günün tamamı)
  const view = bars.filter((b) => b[0] >= trig.t - 900 && b[0] <= (r.end?.t ?? Infinity) + 300);
  const levels = [
    ...TPS.map((q, i) => ({ v: r.buy.prem * (1 + q), label: tpName(q), color: COLORS[i], strong: i === 0 })),
    ...(Math.abs(trig.prem - r.buy.prem) >= 0.01 ? [{ v: trig.prem, label: "tetik primi", color: "#fbbf24", dash: true }] : []),
    { v: r.buy.prem, label: "alış", color: "#38bdf8", strong: true },
  ];
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-[#1c2635] bg-[#0d131d] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className={`font-mono text-[16px] font-extrabold ${r.side === "CALL" ? "text-emerald-300" : "text-rose-300"}`}>{trig.clock} {r.side} · {name}{now != null && <span className="ml-3 text-slate-100">şimdi ${f2(now)} <span className={now >= r.buy.prem ? "text-emerald-300" : "text-rose-300"}>{pct(now / r.buy.prem - 1)}</span></span>}</h2>
        <span className="text-[12.5px] text-slate-400">{r.src === "tradier" ? <span className="text-emerald-400">gerçek prim</span> : "kayıt model primli"}{r.end ? ` · takip sonu ${r.end.clock}, ${r.end.reason}` : partial ? " · yarım kayıt, takip sonu yazılmamış" : " · takip sürüyor"}</span>
      </div>
      {r.fix && (
        <div className="rounded-md border border-sky-500/50 bg-sky-500/10 px-2.5 py-1.5 text-[12.5px] text-sky-100">
          {r.fix.note} Sistemin asıl sonucu: {r.fix.orig.end?.clock} {pct(r.fix.orig.resultPct ?? 0)}.
        </div>
      )}
      {r.cut && (
        <div className="rounded-md border border-amber-400/60 bg-amber-400/10 px-2.5 py-1.5 text-[12.5px] text-amber-100">
          {r.cut.clock}&apos;de çıkış önerisi verildi ({r.cut.why === "sıkışma" ? "fiyat sıkıştı" : "süre doldu"}): prim ${f2(r.cut.prem)}, {pct(r.cut.pct)}.{" "}
          {r.tp ? `+%20 sonra, ${r.tp.clock}'de geldi.` : r.end ? `Takip sonu ${pct(r.end.pct)}.` : ""}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        <Box k="Tetik primi" v={`$${f2(trig.prem)}`} s={trig.clock} />
        <Box k="Alış" v={`$${f2(r.buy.prem)}`} s={`${r.buy.clock} · ${r.fill === "limit" ? "limitten" : r.fill === "piyasa" ? "piyasadan" : "tetikte"}`} cls="border-sky-500/50 text-sky-200" />
        {TPS.map((q) => {
          const hit = tpHit(r, q);
          return <Box key={q} k={`TP ${tpName(q)}`} v={`$${f2(r.buy.prem * (1 + q))}`} s={hit ? `✓ ${hit.clock ?? "değdi"}` : "değmedi"} cls={hit ? "border-emerald-400 bg-emerald-500/15 text-emerald-200" : "border-[#1c2635] text-slate-500"} />;
        })}
        <Box k="Zirve" v={r.peak ? `$${f2(r.peak.prem)}` : "—"} s={r.peak ? `${r.peak.clock} · ${pct(r.peak.pct)}` : ""} cls="border-[#1c2635] text-emerald-200" />
        <Box k="Dip" v={r.low ? `$${f2(r.low.prem)}` : "—"} s={r.low ? `${r.low.clock} · ${pct(r.low.pct)}` : ""} cls="border-[#1c2635] text-rose-200" />
      </div>
      {view.length ? <PremChart bars={bars} focus={[view[0][0], view[view.length - 1][0]]} levels={levels} trigT={trig.t} until={r.limit != null ? trig.t + 180 : null} buy={r.buy} quote={quote} cutAt={!r.end && !r.tp ? r.cutAt : null} cut={r.cut} title={`${trig.clock} ${r.side} · ${name} primi, 1 dakikalık`} /> : <div className="rounded-md border border-[#1c2635] px-3 py-4 text-[12.5px] text-slate-500">{loading ? "Grafik yükleniyor…" : "Bu kontratın 1 dakikalık primi kaydedilmemiş."}</div>}
      {bars.length > 0 && (
        <div className="flex flex-wrap gap-3 text-[12.5px] font-semibold">
          <button type="button" onClick={() => setRows((v) => !v)} className="text-slate-300 hover:text-white">{rows ? "▾" : "▸"} Dakika dakika primler ({bars.length})</button>
          <button type="button" onClick={() => downloadCsv(sym, r, bars, under)} className="text-sky-300 hover:text-sky-200">CSV indir</button>
        </div>
      )}
      {rows && (
        <div className="max-h-[420px] overflow-auto rounded-md border border-[#1c2635]">
          <table className="w-full min-w-[560px] border-collapse text-right font-mono text-[12.5px]">
            <thead className="sticky top-0 bg-[#0b1019] text-slate-500"><tr>{["Saat", sym, "Açılış", "Yüksek", "Düşük", "Kapanış", "Hacim", "Alışa göre"].map((h) => <th key={h} className="px-2 py-1.5 font-sans text-[11.5px]">{h}</th>)}</tr></thead>
            <tbody>
              {bars.map(([t, o, h, l, c, v]) => {
                const own = t >= r.buy.t - 60 && (!r.end || t < r.end.t);
                return (
                  <tr key={t} className={`border-t border-[#151c28] ${own ? "text-slate-200" : "text-slate-600"} ${Math.abs(t - trig.t) < 60 && t >= trig.t ? "bg-amber-400/10" : ""}`}>
                    <td className="px-2 py-0.5">{nyClock(t)}</td><td className="px-2">{under.has(t) ? f2(under.get(t)!) : "—"}</td>
                    <td className="px-2">{f2(o)}</td><td className="px-2">{f2(h)}</td><td className="px-2">{f2(l)}</td><td className="px-2 font-bold">{f2(c)}</td><td className="px-2">{v.toLocaleString("tr-TR")}</td>
                    <td className={`px-2 ${!own ? "" : c >= r.buy.prem ? "text-emerald-300" : "text-rose-300"}`}>{own ? pct(c / r.buy.prem - 1) : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Box({ k, v, s, cls = "border-[#1c2635] text-slate-200" }: { k: string; v: string; s: string; cls?: string }) {
  return (
    <div className={`min-w-0 rounded-md border px-2.5 py-1.5 ${cls}`}>
      <div className="truncate text-[11.5px] font-semibold opacity-90">{k}</div>
      <div className="font-mono text-[17px] font-bold leading-tight">{v}</div>
      <div className="truncate text-[11.5px] opacity-80">{s}</div>
    </div>
  );
}
