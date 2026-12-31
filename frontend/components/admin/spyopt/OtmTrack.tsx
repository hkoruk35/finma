"use client";

/**
 * SPY Opsiyon: önerilen her kontratın yanında OTM1 ve OTM2'nin takibi (2026-12-31, kullanıcı talebi). Yalnız izleme ve karşılaştırma:
 * SPY Engine, Şef ve otomasyonlar ATM ile çalışmaya devam eder. Canlı sayfa ve arşiv aynı parçaları kullanır.
 */
import { useMemo } from "react";
import { nyClock } from "@/lib/spyengine/core";
import { OTM_NAMES, otmOf, peakBar, premAt, type OptBar, type OptLeg, type OptQuote } from "@/lib/spyopt/calc";
import OptChart, { type OptMark, type Sync } from "./OptChart";
import { Cell, COL, nameOf, pct, peakMarks, tone, usd, viewOf, type View } from "./SpyOptPage";

export interface OtmView { otm: 1 | 2; v: View; /** karşılaştırmanın başladığı an: Şef'in alışı, alış yoksa öneri */ at: number; bought: boolean }
const startOf = (v: View) => { const f = v.p.trades.at(-1); return { at: f?.buy?.t ?? f?.trigAt ?? v.p.at, bought: !!f?.buy }; };

export function otmViews(v: View, barsOf: (occ: string) => OptBar[] | undefined, quoteOf: (occ: string) => OptQuote | null, spot: number, now: number, date: string): OtmView[] {
  return otmOf(v.p).map(({ otm, strike, occ }) => {
    const bars = barsOf(occ) ?? [], leg: OptLeg = { occ, side: v.p.side, strike, otm, q: quoteOf(occ), bars, delta: false };
    return { otm, ...startOf(v), v: viewOf({ ...v.p, occ, strike, trades: [] }, leg, bars, spot, now, date) };
  });
}

/** `at` anındaki primden bu yana: şimdi, sonraki zirve ve dip */
function since(v: View, at: number, from: number | null, closed: boolean) {
  const cur = (closed ? null : v.r.mid) ?? v.bars.at(-1)?.close ?? null, later = v.bars.filter((b) => b.time >= at), top = peakBar(later), lo = later.length ? Math.min(...later.map((b) => b.low)) : null;
  const d = (x: number | null | undefined) => (from && x != null ? x / from - 1 : null);
  return { cur, ch: d(cur), top, up: d(top?.high), dip: d(lo == null || from == null ? lo : Math.min(lo, from)) };
}

const H = ["Kontrat", "Uzaklık", "Başlangıç", "O anki prim", "Şimdi", "Bu yana", "Sonraki zirve", "Zirvede", "En derin düşüş"];
/** aynı andan başlayarak ATM, OTM1 ve OTM2 yan yana */
export function OtmTable({ views, otms, closed = false }: { views: View[]; otms: OtmView[][]; closed?: boolean }) {
  const td = "whitespace-nowrap px-2.5";
  return (
    <section aria-label="OTM1 ve OTM2 karşılaştırması" className="mt-2 overflow-x-auto rounded-md border border-[#1c2635] bg-[#0b1019]">
      <h2 className="px-3 pt-2 text-[14px] font-semibold text-slate-100">ATM · OTM1 · OTM2 <span className="text-[12.5px] font-normal text-slate-500">aynı anda alınsaydı; yalnız takip, SPY Engine ATM ile çalışır</span></h2>
      <table className="w-full min-w-[760px] text-right font-mono text-[12.5px]">
        <thead className="font-sans text-slate-400"><tr>{H.map((h) => <th key={h} className={`px-2.5 py-1 font-normal ${h === "Kontrat" ? "text-left" : ""}`}>{closed && h === "Şimdi" ? "Kapanış" : h}</th>)}</tr></thead>
        <tbody>{views.flatMap((v, i) => {
          const s = startOf(v), buy = v.p.trades.at(-1)?.buy?.prem ?? null;
          return [{ otm: 0, v, from: buy ?? premAt(v.bars, s.at) }, ...(otms[i] ?? []).map((o) => ({ otm: o.otm, v: o.v, from: premAt(o.v.bars, s.at) }))].map((x) => {
            const r = since(x.v, s.at, x.from, closed);
            return (
              <tr key={`${v.p.occ}${x.otm}`} className={`border-t ${x.otm ? "border-[#151c28]" : "border-[#33415a]"}`}>
                <th className={`whitespace-nowrap px-2.5 py-1 text-left ${COL[v.p.side].head} ${x.otm ? "font-normal" : ""}`}>{v.p.side} {nameOf(x.v.p)}</th>
                <td className={`${td} text-slate-300`}>{OTM_NAMES[x.otm]}</td>
                <td className={`${td} text-slate-400`}>{nyClock(s.at)} {s.bought ? "alış" : "öneri"}</td>
                <td className={`${td} font-bold text-sky-300`}>{usd(x.from)}</td>
                <td className={`${td} font-bold text-slate-100`}>{usd(r.cur)}</td><td className={`${td} ${tone(r.ch)}`}>{pct(r.ch)}</td>
                <td className={`${td} text-fuchsia-300`}>{usd(r.top?.high)}{r.top && <span className="ml-1 text-slate-500">{nyClock(r.top.time)}</span>}</td><td className={`${td} ${tone(r.up)}`}>{pct(r.up)}</td>
                <td className={`${td} ${tone(r.dip)}`}>{pct(r.dip)}</td>
              </tr>);
          });
        })}</tbody>
      </table>
    </section>
  );
}

function OtmCard({ o, sync, closed }: { o: OtmView; sync: Sync; closed: boolean }) {
  const { v, at } = o, n = nameOf(v.p), from = premAt(v.bars, at), r = since(v, at, from, closed);
  const { bought } = o, { bars } = v;
  const marks = useMemo<OptMark[]>(() => { const px = premAt(bars, at); return peakMarks(px == null ? [] : [{ t: at, buy: true, text: `${bought ? "Şef'in alış anı" : "Öneri anı"} ${usd(px)}`, label: usd(px) }], bars); }, [bars, at, bought]);
  return (
    <article aria-label={`${OTM_NAMES[o.otm]} ${v.p.side} ${n}`} className={`min-w-0 overflow-hidden rounded-md border bg-[#0b1019] ${COL[v.p.side].border}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-2.5 pt-2">
        <h3 className={`text-[15px] font-semibold ${COL[v.p.side].head}`}>{OTM_NAMES[o.otm]} · {v.p.side} {n}</h3>
        <span className="font-mono text-[18px] font-bold leading-none text-slate-50">{usd(r.cur)}</span>
        {!closed && <span className="font-mono text-[12.5px] text-slate-400">alış {usd(v.leg.q?.bid)} · satış {usd(v.leg.q?.ask)}{v.r.spread != null && v.r.spread > 0.1 && <b className="text-amber-300"> · makas geniş</b>}</span>}
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 px-2.5 py-2 sm:grid-cols-4">
        <Cell k={`${o.bought ? "Alış" : "Öneri"} anında (${nyClock(at)})`} v={usd(from)} />
        <Cell k="Bu yana" v={pct(r.ch)} cls={tone(r.ch)} />
        <Cell k="Sonraki zirve" v={usd(r.top?.high)} sub={r.top ? `${pct(r.up)} · ${nyClock(r.top.time)}` : undefined} cls="text-fuchsia-300" />
        <Cell k="En derin düşüş" v={pct(r.dip)} cls={tone(r.dip)} />
      </div>
      {v.bars.length ? <OptChart bars={v.bars} sync={sync} marks={marks} viewKey={v.p.occ} span={0} height={170} title={<b className="font-sans text-[12.5px] text-slate-100">{n} primi · 1m</b>} label={`SPY ${n} opsiyon primi, 1 dakikalık mumlar`} /> : <p className="px-2.5 pb-3 text-[12.5px] text-slate-500">{closed ? "Bu kontratın kaydı yok." : "Primler bekleniyor…"}</p>}
    </article>
  );
}
export const OtmCards = ({ list, sync, closed = false }: { list: OtmView[]; sync: Sync; closed?: boolean }) => <div className="flex min-w-0 flex-col gap-2">{list.map((o) => <OtmCard key={o.v.p.occ} o={o} sync={sync} closed={closed} />)}</div>;
