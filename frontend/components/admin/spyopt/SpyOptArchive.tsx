"use client";

/**
 * SPY Opsiyon arşivi: kayıtlı bir seans, canlı sayfayla aynı düzende — BOGA Şef'in adımları, SPY 1m/5m (SPY Engine işaretleriyle), o gün önerilen kontratlar ve alış/satışları.
 * 30 Aralık 2026'dan önceki kayıtlarda Şef'in adımları kendi kaydından okunur; uyarı işaretleri yoktur.
 */
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import LiveCharts from "@/components/admin/spyengine/LiveCharts";
import { engineMarks } from "@/lib/spyengine/engineMarks";
import { bucketAggregate, nyClock, type Bar } from "@/lib/spyengine/core";
import { picksOf, toBars, type DayDoc, type OptLeg } from "@/lib/spyopt/calc";
import { createSync } from "./OptChart";
import { OtmCards, OtmTable, otmViews } from "./OtmTrack";
import { Cell, ChartLegend, chartMarks, DaySteps, PickCard, PickTable, PremNote, Relation, Shell, usd, useFollow, viewOf } from "./SpyOptPage";

const ends = (b: Bar[]) => {
  if (!b.length) return null;
  let hi = b[0], lo = b[0];
  for (const x of b) { if (x.high > hi.high) hi = x; if (x.low < lo.low) lo = x; }
  return { open: b[0].open, close: b[b.length - 1].close, hi, lo };
};

export default function SpyOptArchive({ date, pick }: { date: string; pick: ReactNode }) {
  const [doc, setDoc] = useState<DayDoc | null>(null), [err, setErr] = useState<string | null>(null);
  const [sync] = useState(createSync), old = useFollow(doc && !doc.follow ? date : ""), follow = doc?.follow ?? old;
  useEffect(() => {
    let off = false;
    void fetch(`/api/admin/spyopsiyon?date=${date}`, { credentials: "include", cache: "no-store" }).then((r) => r.json())
      .then((j) => { if (off) return; if (j.ok) setDoc(j.doc); else setErr(j.error ?? "Kayıt okunamadı"); }).catch((e) => { if (!off) setErr(String(e)); });
    return () => { off = true; };
  }, [date]);
  const { m1, m5, day, end } = useMemo(() => { const x = toBars(doc?.spy ?? []); return { m1: x, m5: bucketAggregate(x, 5), day: ends(x), end: (x.at(-1)?.time ?? 0) + 60 }; }, [doc]);
  const marks = useMemo(() => (doc?.engine ? engineMarks({ ...doc.engine, seen: [], now: null, barClock: Math.floor(end / 300) }) : chartMarks(follow)), [doc, follow, end]);
  const views = useMemo(() => (doc && day ? picksOf(follow).map((p) => {
    const bars = doc.legs.find((l) => l.occ === p.occ)?.bars ?? [], leg: OptLeg = { occ: p.occ, side: p.side, strike: p.strike, otm: 0, q: null, bars, delta: false };
    return viewOf(p, leg, bars, day.close, end, date);
  }) : []), [doc, day, follow, end, date]);
  const otms = useMemo(() => views.map((v) => otmViews(v, (o) => doc?.legs.find((l) => l.occ === o)?.bars, () => null, day?.close ?? 0, end, date)), [views, doc, day, end, date]);
  const ch = day ? day.close - day.open : 0;
  return (
    <Shell pick={pick} right={<span className="rounded border border-sky-500/40 px-2 py-1 text-sky-300">Arşiv · {date.split("-").reverse().join(".")}</span>}>
      {!doc || !day ? <p role={err ? "alert" : undefined} className={`py-10 text-center text-[13px] ${err ? "text-amber-200" : "text-slate-500"}`}>{err ?? "Kayıt yükleniyor…"}</p> : <>
        <section aria-label="Seans özeti" className="mb-2 grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-2 sm:grid-cols-5">
          <Cell k="SPY açılış" v={usd(day.open)} />
          <Cell k="Gün dibi" v={usd(day.lo.low)} sub={nyClock(day.lo.time)} />
          <Cell k="Gün tepesi" v={usd(day.hi.high)} sub={nyClock(day.hi.time)} />
          <Cell k="Kapanış" v={usd(day.close)} />
          <Cell k="Açılıştan kapanışa" v={`${ch >= 0 ? "+" : "−"}${Math.abs(ch).toFixed(2)}$`} cls={ch >= 0 ? "text-[#4ade80]" : "text-[#f87171]"} />
        </section>
        <DaySteps items={follow} />
        <LiveCharts symbol="SPY" m1={m1} m5={m5} date={date} marks={marks} nowSec={end} legend={doc.engine ? undefined : <ChartLegend />} />
        <h2 className="mb-2 mt-3 text-[15px] font-semibold text-slate-100">SPY Engine&apos;in o gün önerdiği kontratlar</h2>
        {!views.length ? <p className="rounded-md border border-[#1c2635] py-8 text-center text-[13px] text-slate-400">Bu gün öneri yok.</p> : <>
          <PickTable views={views} closed />
          <OtmTable views={views} otms={otms} closed />
          <div className="mt-2 grid grid-cols-1 gap-2 lg:grid-cols-2">{views.map((v, i) => <Fragment key={v.p.occ}><PickCard v={v} sync={sync} closed /><OtmCards list={otms[i]} sync={sync} closed /></Fragment>)}</div>
          <div className="mt-2"><Relation views={views} m1={m1} now={end} /></div>
          <PremNote />
        </>}
      </>}
    </Shell>
  );
}
