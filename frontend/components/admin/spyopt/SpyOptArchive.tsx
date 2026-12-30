"use client";

/** SPY Opsiyon arşivi: kayıtlı bir seans, canlı sayfayla aynı düzende (SPY 1m/5m, solda OTM2 CALL sağda OTM2 PUT). Kayıtta diğer strike'lar da durur, burada yalnız OTM2 gösterilir. */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import LiveCharts from "@/components/admin/spyengine/LiveCharts";
import { bucketAggregate, nyClock, type Bar } from "@/lib/spyengine/core";
import { atmMinutes, otm2Seen, OTM_NAMES, SIDES, strikeOf, toBars, trackRow, type DayDoc } from "@/lib/spyopt/calc";
import OptChart, { createSync, type OptMark, type Sync } from "./OptChart";
import { Cell, ChartLegend, chartMarks, COL, peakMarks, PremNote, Shell, sideMarks, TrackTable, usd, useFollow } from "./SpyOptPage";

const ends = (b: Bar[]) => {
  if (!b.length) return null;
  let hi = b[0], lo = b[0];
  for (const x of b) { if (x.high > hi.high) hi = x; if (x.low < lo.low) lo = x; }
  return { open: b[0].open, close: b[b.length - 1].close, hi, lo };
};

function DayCard({ name, side, strike, bars, occ, sync, marks }: { name: string; side: "CALL" | "PUT"; strike: number; bars: Bar[]; occ: string; sync: Sync; marks: OptMark[] }) {
  const e = ends(bars), n = `${strike}${side === "CALL" ? "C" : "P"}`;
  return (
    <article className="flex min-w-0 flex-col overflow-hidden rounded-md border border-[#1c2635] bg-[#0b1019]">
      <h3 className={`px-2.5 pt-2 text-[14px] font-semibold ${COL[side].head}`}>{name} · {n}</h3>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 px-2.5 py-2 sm:grid-cols-4">
        <Cell k="Açılış" v={usd(e?.open)} />
        <Cell k="Gün dibi" v={usd(e?.lo.low)} sub={e ? nyClock(e.lo.time) : undefined} />
        <Cell k="Zirve" v={usd(e?.hi.high)} sub={e ? nyClock(e.hi.time) : undefined} cls="text-fuchsia-300" />
        <Cell k="Kapanış" v={usd(e?.close)} />
      </div>
      <OptChart bars={bars} sync={sync} marks={peakMarks(marks, bars)} viewKey={occ || `${side}${strike}`} span={0} title={<b className="font-sans text-[12.5px] text-slate-100">{n} primi · 1m</b>} label={`SPY ${n} opsiyon primi, 1 dakikalık mumlar`} />
    </article>
  );
}

export default function SpyOptArchive({ date, pick }: { date: string; pick: ReactNode }) {
  const [doc, setDoc] = useState<DayDoc | null>(null), [err, setErr] = useState<string | null>(null), [sel, setSel] = useState<number | null>(null);
  const [sync] = useState(createSync), follow = useFollow(date);
  useEffect(() => {
    let off = false;
    void fetch(`/api/admin/spyopsiyon?date=${date}`, { credentials: "include", cache: "no-store" }).then((r) => r.json())
      .then((j) => { if (off) return; if (j.ok) setDoc(j.doc); else setErr(j.error ?? "Kayıt okunamadı"); }).catch((e) => { if (!off) setErr(String(e)); });
    return () => { off = true; };
  }, [date]);
  const m1 = useMemo(() => toBars(doc?.spy ?? []), [doc]);
  const m5 = useMemo(() => bucketAggregate(m1, 5), [m1]);
  const atms = useMemo(() => atmMinutes(doc?.spy ?? []), [doc]), day = useMemo(() => ends(m1), [m1]);
  const atm = sel ?? [...atms].sort((a, b) => b.min - a.min)[0]?.atm ?? null;
  const marks = useMemo(() => chartMarks(follow), [follow]), legMarks = useMemo(() => sideMarks(follow), [follow]);
  const legs = useMemo(() => (doc && atm != null ? SIDES.map((side) => ([2] as const).map((o) => {
    const strike = strikeOf(side, atm, o), l = doc.legs.find((x) => x.side === side && x.strike === strike);
    return { side, o, strike, occ: l?.occ ?? "", bars: toBars(l?.bars ?? []) };
  })) : []), [doc, atm]);
  const rows = useMemo(() => (doc ? otm2Seen(doc.spy).map((x) => trackRow(x, doc.legs.find((l) => l.side === x.side && l.strike === x.strike)?.bars ?? [], null, (doc.spy.at(-1)?.[0] ?? 0) + 60)) : []), [doc]);
  const ch = day ? day.close - day.open : 0;
  return (
    <Shell pick={pick} right={<span className="rounded border border-sky-500/40 px-2 py-1 text-sky-300">Arşiv · {date.split("-").reverse().join(".")}</span>}>
      {!doc || !day || atm == null ? <p role={err ? "alert" : undefined} className={`py-10 text-center text-[13px] ${err ? "text-amber-200" : "text-slate-500"}`}>{err ?? "Kayıt yükleniyor…"}</p> : <>
        <section aria-label="Seans özeti" className="mb-2 grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-2 sm:grid-cols-5">
          <Cell k="SPY açılış" v={usd(day.open)} />
          <Cell k="Gün dibi" v={usd(day.lo.low)} sub={nyClock(day.lo.time)} />
          <Cell k="Gün tepesi" v={usd(day.hi.high)} sub={nyClock(day.hi.time)} />
          <Cell k="Kapanış" v={usd(day.close)} />
          <Cell k="Açılıştan kapanışa" v={`${ch >= 0 ? "+" : "−"}${Math.abs(ch).toFixed(2)}$`} cls={ch >= 0 ? "text-[#4ade80]" : "text-[#f87171]"} />
        </section>
        <LiveCharts symbol="SPY" m1={m1} m5={m5} date={date} marks={marks} nowSec={m1[m1.length - 1].time + 60} legend={<ChartLegend />} />
        <div className="mb-2 mt-3 flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] font-semibold text-slate-100">Kontratlar <span className="ml-1 text-[12.5px] font-normal text-slate-400">gün içindeki ATM:</span></h2>
          {atms.map((a) => <button key={a.atm} type="button" aria-pressed={a.atm === atm} onClick={() => setSel(a.atm)} title={`${a.min} dakika ATM kaldı`} className={`rounded border px-2.5 py-1 font-mono text-[12.5px] ${a.atm === atm ? "border-sky-500/60 bg-sky-500/15 font-semibold text-sky-200" : "border-[#2a3648] text-slate-300 hover:bg-white/5"}`}>{a.atm}</button>)}
        </div>
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
          {legs.map((ls) => (
            <section key={ls[0].side} aria-label={COL[ls[0].side].title} className="flex min-w-0 flex-col gap-2">
              <h2 className={`text-[14px] font-semibold ${COL[ls[0].side].head}`}>{COL[ls[0].side].title} <span className="text-[12.5px] font-normal text-slate-500">{COL[ls[0].side].hint}</span></h2>
              {ls.map((l) => <DayCard key={l.o} name={OTM_NAMES[l.o]} side={l.side} strike={l.strike} bars={l.bars} occ={l.occ} sync={sync} marks={legMarks[l.side]} />)}
            </section>
          ))}
        </div>
        <div className="mt-2"><TrackTable rows={rows} closed /></div>
        <PremNote />
      </>}
    </Shell>
  );
}
