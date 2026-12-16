"use client";

/**
 * SPY Prim Arşivi (/admin/spyengine/prim-arsivi) — alınan her kontratın gün içi gerçek 1 dk primi (Tradier), alış ve +%20/30/40/50 anları.
 * Kaynak: /api/admin/engine/SPY/optprem (mumlar) + /optarchive (işlem kayıtları). Yalnız okur. Yetki: /admin/** proxy.ts.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import PremChart from "@/components/admin/spyengine/PremChart";
import { nyClock, type Bar } from "@/lib/spyengine/core";
import type { PremDoc } from "@/lib/spyengine/optPremStore";
import { applyReal, OPT_TP_MORE, OPT_TP_PCT, tpHit, type OptRec, type PremBar } from "@/lib/spyengine/optionTrack";

const SYM = "SPY";
const TPS = [OPT_TP_PCT, ...OPT_TP_MORE];
const COLORS = ["#22c55e", "#4ade80", "#86efac", "#bbf7d0"];
const f2 = (v: number) => v.toFixed(2);
const pct = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(Math.round(v * 100))}`;
const tpName = (q: number) => `+%${Math.round(q * 100)}`;
const dmy = (d: string) => d.split("-").reverse().join(".");
const nameOf = (r: OptRec) => `${SYM} ${r.dte === 0 ? "0DTE" : `${r.dte}DTE`} ${r.strike}${r.side === "CALL" ? "C" : "P"} ${r.expiry.slice(5).split("-").reverse().join(".")}`;

async function getJson<T>(url: string): Promise<T> {
  const j = await (await fetch(url, { credentials: "include", cache: "no-store" })).json();
  if (!j.ok) throw new Error(j.error ?? "veri alınamadı");
  return j as T;
}

function downloadCsv(r: OptRec, bars: PremBar[], under: Map<number, number>) {
  const rows = bars.map(([t, o, h, l, c, v]) => [nyClock(t), o, h, l, c, v, under.get(t) ?? "", (c / r.buy.prem - 1).toFixed(4)].join(","));
  const blob = new Blob([["saat_ET,acilis,yuksek,dusuk,kapanis,hacim,SPY,alisa_gore", ...rows].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${r.date}_${r.buy.clock.replace(":", "")}_${SYM}_${r.strike}${r.side === "CALL" ? "C" : "P"}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function TradeCard({ r, bars, under }: { r: OptRec; bars: PremBar[]; under: Map<number, number> }) {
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
        <h2 className={`font-mono text-[16px] font-extrabold ${r.side === "CALL" ? "text-emerald-300" : "text-rose-300"}`}>{trig.clock} {r.side} · {nameOf(r)}</h2>
        <span className="text-[12.5px] text-slate-400">{r.src === "tradier" ? <span className="text-emerald-400">gerçek prim</span> : "kayıt model primli"}{r.end ? ` · takip sonu ${r.end.clock}, ${r.end.reason}` : " · takip sürüyor"}</span>
      </div>
      {r.cut && (
        <div className="rounded-md border border-amber-400/60 bg-amber-400/10 px-2.5 py-1.5 text-[12.5px] text-amber-100">
          <b>+%20 gelmedi, {r.cut.clock}&apos;de {r.cut.why === "sıkışma" ? "fiyat sıkıştığı" : "süre dolduğu"} için ${f2(r.cut.prem)} ile kapatıldı ({pct(r.cut.pct)}).</b>{" "}
          {r.late ? `Taşısaydık +%20 ${r.late.clock}'de gelecekti.` : r.end ? `Taşısaydık +%20 gelmeyecek, sonuç ${pct(r.end.pct)} olacaktı.` : "Sonrası bilgi için izleniyor."}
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
      {view.length ? <PremChart bars={view} levels={levels} trigT={trig.t} until={r.limit != null ? trig.t + 180 : null} buy={r.buy} cut={r.cut} title={`${nameOf(r)} primi, 1 dakikalık`} /> : <div className="rounded-md border border-[#1c2635] px-3 py-4 text-[12.5px] text-slate-500">Bu kontratın 1 dakikalık primi kaydedilmemiş.</div>}
      {bars.length > 0 && (
        <div className="flex flex-wrap gap-3 text-[12.5px] font-semibold">
          <button type="button" onClick={() => setRows((v) => !v)} className="text-slate-300 hover:text-white">{rows ? "▾" : "▸"} Dakika dakika primler ({bars.length})</button>
          <button type="button" onClick={() => downloadCsv(r, bars, under)} className="text-sky-300 hover:text-sky-200">CSV indir</button>
        </div>
      )}
      {rows && (
        <div className="max-h-[420px] overflow-auto rounded-md border border-[#1c2635]">
          <table className="w-full min-w-[560px] border-collapse text-right font-mono text-[12.5px]">
            <thead className="sticky top-0 bg-[#0b1019] text-slate-500"><tr>{["Saat", "SPY", "Açılış", "Yüksek", "Düşük", "Kapanış", "Hacim", "Alışa göre"].map((h) => <th key={h} className="px-2 py-1.5 font-sans text-[11.5px]">{h}</th>)}</tr></thead>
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

export default function PremArchivePage() {
  const [days, setDays] = useState<string[] | null>(null);
  const [recsBy, setRecsBy] = useState<Map<string, OptRec[]>>(new Map());
  const [date, setDate] = useState<string | null>(null);
  const [doc, setDoc] = useState<PremDoc | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([
      getJson<{ days: string[] }>(`/api/admin/engine/${SYM}/optprem`),
      getJson<{ days: { date: string; recs: OptRec[] }[] }>(`/api/admin/engine/${SYM}/optarchive?days=250`),
    ]).then(([p, a]) => {
      if (!alive) return;
      const m = new Map(a.days.map((d) => [d.date, d.recs]));
      setRecsBy(m);
      const ds = p.days.filter((d) => m.get(d)?.length);
      setDays(ds);
      setDate((x) => x ?? ds[0] ?? null);
    }).catch((e) => { if (alive) setErr(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!date) return;
    let alive = true;
    const load = () => getJson<{ doc: PremDoc | null }>(`/api/admin/engine/${SYM}/optprem?date=${date}`)
      .then((j) => { if (alive) { setDoc(j.doc); setErr(null); } }).catch((e) => { if (alive) setErr(e instanceof Error ? e.message : String(e)); });
    void load();
    const id = setInterval(load, 5 * 60_000); // bugünün kaydı 5 dk'da bir büyür
    return () => { alive = false; clearInterval(id); };
  }, [date]);

  const under = useMemo(() => new Map((doc?.under ?? []).map((b) => [b[0], b[4]])), [doc]);
  const barsOf = (r: OptRec) => (doc && doc.date === date ? doc.contracts[`${r.side}|${r.strike}|${r.expiry}`]?.bars ?? [] : []);
  // sunucu kaydı gerçek prime çevirene kadar (kapanış sonrası) gün içi model kaydı burada aynı hesapla çevrilir
  const recs = useMemo(() => {
    const u = new Map((doc?.under ?? []).map((b): [number, Bar] => [b[0], { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }]));
    const now = doc?.updatedAt ? Math.floor(Date.parse(doc.updatedAt) / 1000) || 0 : 0;
    return (date ? recsBy.get(date) ?? [] : []).map((r) => (r.src === "tradier" || !now ? r : applyReal(r, barsOf(r), now, u)) ?? r).filter((r) => !r.pending).sort((a, b) => a.buy.t - b.buy.t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, date, recsBy]);

  return (
    <div className="min-h-screen bg-[#0a0e17] p-3 text-slate-300">
      <header className="mb-3 flex flex-wrap items-end justify-between gap-2 border-b border-[#1c2635] pb-2">
        <div>
          <h1 className="text-[16px] font-semibold text-[#eab308]">SPY Prim Arşivi</h1>
          <p className="text-[12.5px] text-slate-500">Alınan kontratların gerçek 1 dakikalık fiyatları (Tradier). Kayıt 16 Aralık 2026&apos;da başladı; önceki günlerin gerçek primi yok.</p>
        </div>
        <Link href="/admin/spyengine/v1" className="text-[12.5px] font-semibold text-sky-300 hover:text-sky-200">← SPY Engine</Link>
      </header>
      {err && <div className="mb-3 rounded-md border border-rose-500/50 bg-rose-500/10 px-3 py-2 text-[13px] text-rose-200">Arşiv alınamadı: {err}</div>}
      {!days ? !err && <div className="text-[13px] text-slate-500">yükleniyor…</div> : !days.length ? (
        <div className="rounded-md border border-[#1c2635] px-3 py-6 text-center text-[13px] text-slate-500">Henüz kayıt yok. İlk işlemden sonraki 5 dakika içinde burada görünür.</div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {days.slice(0, 40).map((d) => (
              <button key={d} type="button" onClick={() => setDate(d)} className={`rounded border px-2 py-1 text-[12.5px] font-semibold ${d === date ? "border-sky-400 bg-sky-500/20 text-sky-100" : "border-[#1c2635] text-slate-400 hover:text-slate-200"}`}>{dmy(d)} <span className="font-normal opacity-70">({recsBy.get(d)?.length ?? 0})</span></button>
            ))}
          </div>
          <div className="flex flex-col gap-3">
            {recs.map((r) => <TradeCard key={r.id} r={r} under={under} bars={barsOf(r)} />)}
          </div>
        </>
      )}
    </div>
  );
}
