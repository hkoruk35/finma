"use client";

/**
 * SPY OPSİYON: elle takip sayfası. Tek ekranda: BOGA Şef'in sözü, SPY 1m/5m grafikleri (işaretler SPY Engine ile TEK kaynaktan: engineMarks.ts) ve
 * YALNIZ SPY Engine'in bugün önerdiği kontratlar (2026-12-30 kullanıcı kararı; önerilmeyen yön gösterilmez) ve 2026-12-31'den beri onların OTM1 / OTM2'si (OtmTrack.tsx): alış/satış saati, adedi ve fiyatı, prim grafiği, limit alış.
 * Kontrat, adet ve fiyatlar BOGA Şef'in kaydından gelir (FollowPanel ile aynı okuma). Günlük arşiv aynı düzeni açar (SpyOptArchive.tsx).
 * Yalnız takip: emir göndermez, otomasyonlara bağlı değildir; motorun ve Şef'in verisini okur, hiçbirini değiştirmez.
 */
import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import FollowPanel from "@/components/admin/spyengine/FollowPanel";
import LiveCharts, { type ChartMark } from "@/components/admin/spyengine/LiveCharts";
import { PriceStrip } from "@/components/admin/spyengine/TrackerEnginePage";
import { PhaseBadge } from "@/components/admin/spyengine/panels";
import SessionGuard from "@/components/admin/spyengine/SessionGuard";
import { engineMarks, type EngineMarkInput } from "@/lib/spyengine/engineMarks";
import type { FollowView } from "@/lib/spyengine/followStore";
import { liveTurnWarns, type TurnWarn } from "@/lib/spyengine/turnWarn";
import { isRthBar, nyClock, nyParts, rthCloseMinOf, type Bar } from "@/lib/spyengine/core";
import { fmtPct, gainOf, heldOf, openOn, type Follow } from "@/lib/spyengine/follow";
import type { OptSide } from "@/lib/spyengine/optionPick";
import { closeBefore, fillsOf, mergeLeg, otmOccs, peakBar, picksOf, readLeg, SPANS, toBars, type EngineDay, type LegRead, type OptBar, type OptBoard, type OptLeg, type Pick1 } from "@/lib/spyopt/calc";
import { readLimit, readPull, type LimitRead } from "@/lib/spyopt/limit";
import OptChart, { createSync, type OptMark, type Sync } from "./OptChart";
import { OtmCards, OtmTable, otmViews } from "./OtmTrack";
import SpyOptArchive from "./SpyOptArchive";
import { useSpyLive } from "./useSpyLive";

export const usd = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(2));
export const pct = (v: number | null | undefined) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}%${Math.abs(Math.round(v * 100))}`);
export const tone = (v: number | null | undefined) => (v == null || Math.abs(v) < 0.005 ? "text-slate-300" : v > 0 ? "text-[#4ade80]" : "text-[#f87171]");
export const COL: Record<OptSide, { head: string; border: string }> = { CALL: { head: "text-emerald-300", border: "border-emerald-500/40" }, PUT: { head: "text-rose-300", border: "border-rose-500/40" } };
export const nameOf = (p: { strike: number; side: OptSide }) => `${p.strike}${p.side === "CALL" ? "C" : "P"}`;
export interface View { p: Pick1; leg: OptLeg; bars: Bar[]; r: LegRead }
/** kontratın o günkü mumları ve okuması (canlı ve arşiv aynı) */
export function viewOf(p: Pick1, leg: OptLeg, all: OptBar[], spot: number, now: number, date: string): View {
  const bars = toBars(all).filter((b) => nyParts(b.time).ymd === date);
  return { p, leg, bars, r: readLeg(leg, bars, spot, p.expiry, now) };
}

function useBoard(occs: string, otm: string) {
  const [b, setB] = useState<OptBoard | null>(null), [bars, setBars] = useState<Record<string, OptBar[]>>({}), [err, setErr] = useState<string | null>(null);
  const keep = useRef<Record<string, OptBar[]>>({}), busy = useRef(false);
  const load = useCallback(async () => {
    if (!occs || busy.current || document.visibilityState !== "visible") return;
    busy.current = true;
    try {
      const have = Object.keys(keep.current).filter((k) => keep.current[k].length), last = Math.min(...have.map((k) => keep.current[k].at(-1)?.[0] ?? 0)), q = new URLSearchParams({ occs, otm });
      if (have.length && last > 0) { q.set("have", have.join(",")); q.set("since", String(last - 240)); }
      const j = (await (await fetch(`/api/admin/spyopsiyon?${q}`, { credentials: "include", cache: "no-store" })).json()) as OptBoard & { ok: boolean; error?: string };
      if (!j.ok) { setErr(j.error ?? "Primler okunamadı"); return; }
      keep.current = Object.fromEntries(j.legs.map((l) => [l.occ, mergeLeg(keep.current[l.occ], l)]));
      setBars(keep.current); setB(j); setErr(null);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { busy.current = false; }
  }, [occs, otm]);
  useEffect(() => { const first = setTimeout(() => void load(), 0), id = setInterval(() => void load(), 3000); return () => { clearTimeout(first); clearInterval(id); }; }, [load]);
  return { b, bars, err };
}

/** SPY Engine'in bugünkü işlemleri (Boga Şef kaydı): grafiklerdeki giriş / çıkış işaretleri */
export function useFollow(date: string) {
  const [items, setItems] = useState<Follow[]>([]);
  useEffect(() => {
    if (!date) return;
    let off = false;
    const load = () => void fetch(`/api/admin/spyengine/v2/follow?date=${date}`, { credentials: "include", cache: "no-store" }).then((r) => r.json()).then((j) => { if (!off && j.ok) setItems(j.items); }).catch(() => { /* işaretsiz çizilir */ });
    load();
    const id = setInterval(load, 15_000);
    return () => { off = true; clearInterval(id); };
  }, [date]);
  return items;
}

export const Cell = ({ k, v, sub, cls = "text-slate-100" }: { k: string; v: string; sub?: string; cls?: string }) => (
  <div className="min-w-0"><div className="text-[11.5px] text-slate-500">{k}</div><div className={`font-mono text-[13px] font-semibold ${cls}`}>{v}{sub && <span className="ml-1 font-normal text-slate-500">{sub}</span>}</div></div>
);

/** bir yönde şu an geçerli erken uyarı; key aynı kaldıkça limit fiyatları ilk andaki gibi durur */
interface Alarm { key: string; t: number; text: string; /** motor tetik verdi */ fired?: boolean }
interface HeldLimit { t: number; lim: LimitRead }
const c2 = (v: number) => v.toFixed(2).replace(".", ",");

function LimitBox({ side, alarm, held, live }: { side: OptSide; alarm: Alarm | null; held: HeldLimit | null; live: LimitRead | null }) {
  const x = alarm && held ? held.lim : live, dir = live ? (live.d5 > 0 ? ["5m yön bu tarafta", "text-emerald-300"] : live.d5 < 0 ? ["5m yön ters", "text-rose-300"] : ["5m yön karışık", "text-slate-400"]) : null;
  return (
    <div role={alarm ? "status" : undefined} className={`mx-2.5 mb-2 rounded-md border px-2.5 py-1.5 ${alarm ? "border-amber-400 bg-amber-500/15" : "border-[#1c2635]"}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 text-[12.5px]">
        <b className={alarm ? "text-[14px] text-amber-200" : "text-slate-300"}>{alarm ? `⚡ ${alarm.fired ? "TETİK" : "ERKEN UYARI"} · ${side}` : "Limit alış · uyarı yok"}</b>
        {dir && <span className={dir[1]}>{dir[0]}</span>}
        {alarm && held && <span className="text-slate-300">fiyatlar {nyClock(held.t, true)} uyarı anından</span>}
      </div>
      {alarm && <div className="text-[12.5px] text-slate-200">{alarm.text}</div>}
      {!x ? <div className="text-[12.5px] text-slate-500">Hesap için canlı satış fiyatı bekleniyor.</div> : (
        <div className="mt-1 grid grid-cols-3 gap-x-3">
          <Cell k={alarm && held ? "Uyarıda satış" : "Şimdi satış"} v={c2(x.ask)} />
          {x.rungs.map((r) => {
            const hit = alarm && live && live.ask <= r.px + 1e-9;
            return <div key={r.tf} className="min-w-0"><div className="text-[11.5px] text-slate-500">Limit · {r.tf} çekilme</div>
              <div className={`font-mono text-[15px] font-bold ${alarm ? "text-amber-200" : "text-slate-200"}`}>{c2(r.px)} <span className="text-[11.5px] font-normal text-slate-400">{r.off > 0.004 ? `−%${Math.round(r.off * 100)}` : "şimdiki fiyat"}</span></div>
              <div className="text-[11.5px] text-slate-400">{hit ? <b className="text-emerald-300">fiyat burada</b> : `SPY ${c2(r.spy)}`}</div></div>;
          })}
        </div>)}
    </div>
  );
}

/** alış ve satışların dökümü: saat · adet × fiyat */
function Fills({ p }: { p: Pick1 }) {
  const rows = p.trades.flatMap((f) => fillsOf(f).map((x) => ({ f, x })));
  if (!rows.length) return <div className="px-2.5 pb-2 text-[12.5px] text-slate-400">{p.trades.at(-1)?.pass ? `Alınmadı: ${p.trades.at(-1)?.pass?.why}` : "Henüz alış yok."}</div>;
  return (
    <ul className="mx-2.5 mb-2 overflow-hidden rounded-md border border-[#1c2635] font-mono text-[13px]">
      {rows.map(({ f, x }, i) => (
        <li key={`${f.id}${i}`} className={`flex flex-wrap items-baseline gap-x-3 border-t border-[#151c28] px-2.5 py-1 first:border-t-0 ${x.buy ? "bg-sky-500/10" : ""}`}>
          <span className="text-slate-400">{nyClock(x.t, true)}</span>
          <b className={x.buy ? "text-sky-300" : "text-amber-300"}>{x.buy ? "ALIŞ" : "SATIŞ"}</b>
          <b className="text-slate-50">{x.n} kontrat × {usd(x.px)}</b>
          <span className={x.buy ? "text-slate-400" : tone(x.pct)}>{x.buy ? `$${Math.round(x.n * x.px * 100).toLocaleString("en-US")}` : fmtPct(x.pct ?? 0)}</span>
          {!x.buy && <span className="font-sans text-[12.5px] text-slate-500">{x.why}</span>}
        </li>))}
    </ul>
  );
}

export function PickCard({ v, sync, alarm = null, held = null, limit = null, closed = false }: { v: View; sync: Sync; alarm?: Alarm | null; held?: HeldLimit | null; limit?: LimitRead | null; /** arşiv */ closed?: boolean }) {
  const { p, leg, r } = v, n = nameOf(p), cur = (closed ? null : r.mid ?? leg.q?.last) ?? v.bars.at(-1)?.close ?? null, f = p.trades.at(-1), buy = f?.buy ?? null;
  const all = useMemo(() => peakMarks(fillMarks(p.trades), v.bars), [p, v.bars]);
  const held0 = f ? heldOf(f) : 0, state = !f ? "uyarı, tetik bekleniyor" : f.out ? `kapandı ${fmtPct(f.out.pct)}` : f.buy ? `elde ${held0}/${f.buy.n} kontrat` : f.pass ? "alınmadı" : "alış bekleniyor";
  return (
    <article aria-label={`${p.side} ${n}`} className={`flex min-w-0 flex-col overflow-hidden rounded-md border bg-[#0b1019] ${alarm ? "border-amber-400" : COL[p.side].border}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-2.5 pt-2">
        <h3 className={`text-[15px] font-semibold ${COL[p.side].head}`}>{p.side} {n}</h3>
        <span className="font-mono text-[20px] font-bold leading-none text-slate-50">{usd(cur)}</span>
        {!closed && <span className="font-mono text-[12.5px] text-slate-400">alış {usd(leg.q?.bid)} · satış {usd(leg.q?.ask)}{r.spread != null && r.spread > 0.1 && <b className="text-amber-300"> · makas geniş</b>}</span>}
        <span className="text-[12.5px] text-slate-300">öneri {nyClock(p.at)} · {p.qty} kontrat · <b className={f?.out ? tone(f.out.pct) : "text-slate-100"}>{state}</b></span>
      </div>
      <div className="grid grid-cols-3 gap-x-3 gap-y-1.5 px-2.5 py-2 sm:grid-cols-6">
        <Cell k="Ortalama alış" v={buy ? usd(buy.prem) : "—"} />
        <Cell k="Alıştan bu yana" v={buy && cur != null ? pct(cur / buy.prem - 1) : "—"} cls={tone(buy && cur != null ? cur / buy.prem - 1 : null)} />
        <Cell k="Zirve" v={usd(r.dayHi)} sub={r.dayHiAt ? nyClock(r.dayHiAt) : undefined} cls="text-fuchsia-300" />
        <Cell k="Zirveden" v={cur == null || !r.dayHi ? "—" : `−%${Math.max(0, Math.round((1 - cur / r.dayHi) * 100))}`} />
        {closed ? <><Cell k="Gün dibi" v={usd(r.dayLo)} /><Cell k="Açılış" v={usd(v.bars[0]?.open)} /></> : <><Cell k="SPY 1$ → prim" v={r.delta == null ? "—" : `${Math.abs(r.delta).toFixed(2)}$`} /><Cell k="Başabaş" v={usd(r.breakeven)} /></>}
      </div>
      {alarm && <LimitBox side={p.side} alarm={alarm} held={held} live={limit} />}
      <Fills p={p} />
      <OptChart bars={v.bars} sync={sync} marks={all} viewKey={p.occ} span={0} height={closed ? 270 : 230} lines={alarm && held ? held.lim.rungs.map((x) => ({ px: x.px, text: `limit ${x.tf}` })) : undefined} title={<b className="font-sans text-[12.5px] text-slate-100">{n} primi · 1m</b>} label={`SPY ${n} opsiyon primi, 1 dakikalık mumlar`} />
    </article>
  );
}

/** SPY ne yaptı, primler ne yaptı: son dakikalar ve seans başından bu yana */
export function Relation({ views, m1, now }: { views: View[]; m1: Bar[]; now: number }) {
  const at = m1.at(-1)?.time, ymd = at != null ? nyParts(at).ymd : "", day = m1.filter((b) => isRthBar(b) && nyParts(b.time).ymd === ymd);
  const cur = day.at(-1)?.close ?? null, diff = (p: number | null | undefined) => (cur != null && p != null ? cur - p : null);
  const spans = [...SPANS.map((n, i) => ({ name: `Son ${n} dk`, spy: diff(closeBefore(day, now, n)), leg: (r: LegRead) => r.ch[i] })), { name: "Seans başı", spy: diff(day[0]?.open), leg: (r: LegRead) => r.chOpen }];
  return (
    <section aria-label="SPY ile primlerin ilişkisi" className="overflow-x-auto rounded-md border border-[#1c2635] bg-[#0b1019]">
      <table className="w-full min-w-[420px] text-right font-mono text-[12.5px]">
        <thead className="font-sans text-slate-400">
          <tr><th className="px-3 pt-2 text-left font-semibold text-slate-200">SPY ile birlikte</th><th className="px-3 pt-2">SPY</th>{views.map((v) => <th key={v.p.occ} className={`px-3 pt-2 ${COL[v.p.side].head}`}>{v.p.side} {nameOf(v.p)}</th>)}</tr>
        </thead>
        <tbody>{spans.map((x) => (
          <tr key={x.name} className="border-t border-[#151c28]">
            <th className="px-3 py-1 text-left font-sans font-normal text-slate-400">{x.name}</th>
            <td className={`px-3 ${x.spy == null || Math.abs(x.spy) < 0.01 ? "text-slate-300" : x.spy > 0 ? "text-[#4ade80]" : "text-[#f87171]"}`}>{x.spy == null ? "—" : `${x.spy >= 0 ? "+" : "−"}${Math.abs(x.spy).toFixed(2)}$`}</td>
            {views.map((w) => { const v = x.leg(w.r); return <td key={w.p.occ} className={`px-3 ${tone(v)} ${v != null && v >= 0.2 ? "font-bold" : ""}`}>{pct(v)}</td>; })}
          </tr>))}</tbody>
      </table>
    </section>
  );
}

/** Günün önerilen kontratları: önerildiği andan bu yana (canlı ve arşiv aynı) */
export function PickTable({ views, closed = false }: { views: View[]; closed?: boolean }) {
  const td = "whitespace-nowrap px-2.5";
  return (
    <section aria-label="Günün önerilen kontratları" className="overflow-x-auto rounded-md border border-[#1c2635] bg-[#0b1019]">
      <h2 className="px-3 pt-2 text-[14px] font-semibold text-slate-100">Günün önerilen kontratları</h2>
      <table className="w-full min-w-[820px] text-right font-mono text-[12.5px]">
        <thead className="font-sans text-slate-400"><tr>{["Kontrat", "Öneri", "Alış", "Adet × fiyat", "Satılan", "Şef sonucu", closed ? "Kapanış" : "Şimdi", "Alıştan bu yana", "Alış sonrası zirve", "Zirvede"].map((h) => <th key={h} className={`px-2.5 py-1 font-normal ${h === "Kontrat" ? "text-left" : ""}`}>{h}</th>)}</tr></thead>
        <tbody>{views.flatMap((v) => (v.p.trades.length ? v.p.trades : [null]).map((f) => ({ v, f }))).sort((a, b) => (a.f?.trigAt ?? a.v.p.at) - (b.f?.trigAt ?? b.v.p.at)).map(({ v, f }) => {
          const buy = f?.buy ?? null, cur = (closed ? null : v.r.mid) ?? v.bars.at(-1)?.close ?? null, top = buy ? peakBar(v.bars.filter((b) => b.time >= buy.t)) : null, ch = buy && cur != null ? cur / buy.prem - 1 : null, up = buy && top ? top.high / buy.prem - 1 : null;
          return (
            <tr key={f?.id ?? v.p.occ} className="border-t border-[#151c28]">
              <th className={`whitespace-nowrap px-2.5 py-1 text-left ${COL[v.p.side].head}`}>{v.p.side} {nameOf(v.p)}</th>
              <td className={`${td} text-slate-300`}>{nyClock(f?.trigAt ?? v.p.at)}</td>
              <td className={`${td} text-slate-300`}>{buy ? nyClock(buy.t, true) : "—"}</td>
              <td className={`${td} font-bold text-sky-300`}>{buy ? `${buy.n} × ${usd(buy.prem)}` : f?.pass ? "alınmadı" : `öneri ${v.p.qty}`}</td>
              <td className={`${td} text-slate-300`}>{f && buy ? `${buy.n - heldOf(f)}/${buy.n}` : "—"}</td>
              <td className={`${td} font-bold ${tone(f?.out?.pct)}`}>{f?.out ? pct(f.out.pct) : buy ? "açık" : "—"}</td>
              <td className={`${td} font-bold text-slate-100`}>{usd(cur)}</td><td className={`${td} ${tone(ch)}`}>{pct(ch)}</td>
              <td className={`${td} text-fuchsia-300`}>{usd(top?.high)}{top && <span className="ml-1 text-slate-500">{nyClock(top.time)}</span>}</td><td className={`${td} ${tone(up)}`}>{pct(up)}</td>
            </tr>);
        })}</tbody>
      </table>
    </section>
  );
}
/** arşivde BOGA Şef bölümü: günün sonucu ve bütün adımlar */
export function DaySteps({ items }: { items: Follow[] }) {
  const g = items.map((f) => gainOf(f, null)), sum = g.reduce<number>((a, x) => a + (x ?? 0), 0);
  return (
    <section aria-label="BOGA Şef günün adımları" className="mb-2 rounded-lg border border-[#1c2635] bg-[#0a0e17] px-3 py-2 text-[12.5px] text-slate-300">
      <h2 className="text-[15px] font-bold text-slate-100">BOGA Şef {items.some((f) => f.buy) && <span className="ml-1 text-[12.5px] font-normal">Gün sonucu: <b className={sum >= 0 ? "text-emerald-300" : "text-rose-300"}>{sum >= 0 ? "+" : "−"}${Math.abs(Math.round(sum))}</b></span>}</h2>
      {!items.length ? <p>Bu gün öneri yok.</p> : (
        <ul className="mt-1 max-h-64 overflow-y-auto">{items.flatMap((f) => f.events.map((e, i) => (
          <li key={`${f.id}${i}`} className="flex gap-2 border-t border-[#151c28] py-1"><span className="font-mono text-slate-400">{nyClock(e.t, true)}</span><b className="whitespace-nowrap">{nameOf(f)} {e.step}</b><span>{e.text}</span></li>)))}</ul>)}
    </section>
  );
}

/** işlem kayıtlarından grafik işaretleri (canlı ve arşiv aynı) */
export const chartMarks = (follow: Follow[]): ChartMark[] => follow.flatMap((f) => [{ t: f.trigAt - 1, kind: "entry" as const, side: f.side, text: `${f.side} ${f.strike}` }, ...(f.out ? [{ t: f.out.t, kind: "exit" as const, side: f.side, text: "ÇIKIŞ" }] : [])]);
/** alış ve satışlar prim grafiğinde: alışın yanında adet × fiyat yazar, satışın bilgisi fareyle gezince çıkar */
export function fillMarks(trades: Follow[]): OptMark[] {
  const m = new Map<string, { t: number; buy: boolean; n: number; cost: number }>();
  // aynı dakikadaki alışlar (ya da satışlar) tek işaret
  for (const x of trades.flatMap(fillsOf)) { const k = `${Math.floor(x.t / 60)}${x.buy}`, o = m.get(k); if (o) { o.n += x.n; o.cost += x.n * x.px; } else m.set(k, { t: x.t, buy: x.buy, n: x.n, cost: x.n * x.px }); }
  return [...m.values()].map((x) => { const q = `${x.n} × ${usd(x.cost / x.n)}`; return { t: x.t, buy: x.buy, text: `${x.buy ? "ALIŞ" : "SATIŞ"} ${q}`, ...(x.buy ? { label: q } : {}) }; });
}
/** son günün zirvesi işaretlere eklenir */
export function peakMarks(marks: OptMark[], bars: Bar[]): OptMark[] {
  const at = bars.at(-1)?.time, d = at != null ? nyParts(at).ymd : "", p = peakBar(bars.filter((b) => nyParts(b.time).ymd === d));
  return p ? [...marks, { t: p.time, buy: false, peak: true, text: `ZİRVE ${usd(p.high)}` }] : marks;
}

/** SPY Engine'in bugünkü işlemleri ve uyarıları (yalnız grafik işaretleri için) */
type EngineLive = Omit<EngineDay, "turns">;
function useEngineDay(): EngineLive {
  const [d, setD] = useState<EngineLive>({ date: "", alerts: [], trades: [], log: [], tps: [] });
  useEffect(() => {
    let off = false;
    const get = (u: string, f: (j: Record<string, never>) => Partial<EngineLive>) => () => void fetch(u, { credentials: "include", cache: "no-store" }).then((r) => r.json()).then((j) => { if (!off && j.ok) setD((o) => ({ ...o, ...f(j) })); }).catch(() => { /* işaretler sonraki okumada */ });
    const a = get("/api/admin/spyopsiyon?engine=1", (j) => ({ date: j.date, alerts: j.alerts, trades: j.trades }));
    const b = get("/api/admin/spyengine/v2/tracker?symbol=SPY", (j) => ({ log: j.alertLog ?? [] }));
    const c = get("/api/admin/engine/SPY/optarchive?days=1", (j) => ({ tps: (j.days as { recs: EngineMarkInput["tps"] }[]).flatMap((x) => x.recs) }));
    a(); b(); c();
    const ids = [setInterval(a, 10_000), setInterval(b, 300_000), setInterval(c, 120_000)];
    return () => { off = true; ids.forEach(clearInterval); };
  }, []);
  return d;
}
export const ChartLegend = () => <div className="flex flex-wrap gap-x-4 gap-y-0.5 px-1 text-[12.5px] text-slate-500"><span>▲ CALL / ▼ PUT: SPY Engine girişi</span><span>■ çıkış</span><span>Küçük oklar: mum formasyonu</span></div>;
export const PremNote = () => <p className="mt-2 px-1 text-[12.5px] text-slate-500">Mavi ▲ Şef&apos;in alışı (adet × fiyat), turuncu ▼ satışıdır; satışın adedi ve fiyatı üstüne gelince görünür. <span className="text-fuchsia-300">ZİRVE</span> günün en yüksek primi. <span className="text-[#facc15]">VWAP</span> · <span className="text-[#38bdf8]">EMA8</span> · <span className="text-[#f472b6]">EMA20</span> primin kendi çizgileridir. Bir grafikte gezdiğin dakika ve yakınlaştırma hepsinde birden görünür.</p>;
const trDate = (d: string) => d.split("-").reverse().join(".");

export default function SpyOptPage() {
  const [day, setDay] = useState(""), [days, setDays] = useState<string[]>([]);
  useEffect(() => {
    let off = false;
    const load = () => void fetch("/api/admin/spyopsiyon?days=1", { credentials: "include", cache: "no-store" }).then((r) => r.json()).then((j) => { if (!off && j.ok) setDays(j.days); }).catch(() => { /* liste boş kalır */ });
    load();
    const id = setInterval(load, 600_000);
    return () => { off = true; clearInterval(id); };
  }, []);
  const pick = (
    <label className="flex items-center gap-1.5 text-[12.5px] text-slate-400">Gün
      <select value={day} onChange={(e) => setDay(e.target.value)} className="rounded border border-[#2a3648] bg-[#0b1019] px-2 py-1 text-[12.5px] text-slate-100">
        <option value="">Canlı</option>
        {days.map((d) => <option key={d} value={d}>{trDate(d)}</option>)}
      </select>
    </label>
  );
  return day ? <SpyOptArchive key={day} date={day} pick={pick} /> : <SpyOptLive pick={pick} />;
}

export function Shell({ pick, right, children }: { pick: ReactNode; right: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[#0a0e17] p-2 text-slate-300">
      <SessionGuard />
      <header className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-[#1c2635] pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[17px] font-semibold text-sky-300">SPY Opsiyon</h1>
          <nav className="flex flex-wrap gap-1" aria-label="Sayfalar">
            <Link href="/admin/spyengine/v1" className="rounded-md border border-slate-600/60 px-2 py-0.5 text-[12.5px] text-slate-300 hover:bg-white/5">SPY Engine</Link>
            <Link href="/admin/hunter" className="rounded-md border border-slate-600/60 px-2 py-0.5 text-[12.5px] text-slate-300 hover:bg-white/5">Hunter</Link>
          </nav>
          {pick}
        </div>
        <div className="flex items-center gap-2 font-mono text-[12.5px]">{right}</div>
      </header>
      {children}
    </div>
  );
}

function SpyOptLive({ pick }: { pick: ReactNode }) {
  const s = useSpyLive();
  const [chef, setChef] = useState<FollowView | null>(null), follow = useMemo(() => chef?.items ?? [], [chef]), eng = useEngineDay(), chefDay = chef?.date ?? "";
  const w = chef?.live ? chef.warn : null, picks = useMemo(() => picksOf(follow, w), [follow, w]);
  const { b, bars, err } = useBoard(picks.map((p) => p.occ).join(","), otmOccs(picks).join(","));
  const [sync] = useState(createSync);
  const lastT = s.m1.at(-1)?.time ?? 0, live = !!s.data?.session.isLive && s.data.session.phase === "RTH";

  const views = useMemo<View[]>(() => {
    if (!b) return [];
    const t = Math.max(0, ...Object.values(bars).map((x) => x.at(-1)?.[0] ?? 0)), at = live ? b.now : t;
    return picks.flatMap((p) => { const leg = b.legs.find((l) => l.occ === p.occ); return leg ? [viewOf(p, leg, bars[p.occ] ?? [], b.spot, at, chefDay)] : []; });
  }, [b, bars, live, picks, chefDay]);
  const otms = useMemo(() => views.map((v) => otmViews(v, (o) => bars[o], (o) => b?.legs.find((l) => l.occ === o)?.q ?? null, b?.spot ?? 0, live && b ? b.now : lastT, chefDay)), [views, bars, b, live, lastT, chefDay]);
  // SPY Engine ile aynı işaretler: erken uyarı, giriş, çıkış, +%20, dönüş uyarısı
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const turns = useMemo<TurnWarn[]>(() => liveTurnWarns(s.m1, s.date), [lastT, s.date, s.m1.length]);
  const [seen, setSeen] = useState<(EngineMarkInput["seen"][number] & { key: string })[]>([]);
  if (w && s.now && !seen.some((x) => x.key === `${w.bar}${w.side}`)) setSeen([...seen, { key: `${w.bar}${w.side}`, t: s.now, side: w.side, text: w.text }].slice(-80));
  const barClock = Math.floor((Math.min(s.now || lastT, lastT + 60) - 60) / 300);
  const marks = useMemo(() => engineMarks({ date: s.date, seen, log: eng.log, alerts: eng.date === s.date ? eng.alerts : [], now: null, trades: eng.date === s.date ? eng.trades : [], tps: eng.tps, turns, barClock }), [s.date, seen, eng, turns, barClock]);
  const turnLast = turns.at(-1), turnNow = live && turnLast && s.now - turnLast.t < 300 && !openOn(follow, turnLast.side) ? turnLast : null;

  // erken uyarı → limit fiyatları uyarı anında sabitlenir
  const alarmOf = (p: Pick1): Alarm | null => {
    if (!live || !chef?.live) return null;
    if (w?.occ === p.occ) return { key: `m${w.bar}`, t: s.now, text: `SPY Engine: 5m mum ${nyClock(w.bar + 300)}'de kapanınca tetik kesinleşir · öneri ${w.qty} kontrat` };
    const f = p.trades.at(-1);
    return f && !f.pass && !f.out && s.now - f.trigAt < 180 ? { key: `m${f.trigAt - 300}`, t: f.trigAt, fired: true, text: `SPY Engine tetik verdi (${nyClock(f.trigAt)}) · öneri ${f.qty} kontrat` } : null;
  };
  const minute = Math.floor((live ? s.now : lastT + 60) / 60) * 60;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pull = useMemo(() => readPull(s.m1, minute), [minute, s.m1.length]);
  const [held, setHeld] = useState<Record<string, HeldLimit>>({});
  const cards = views.map((v) => {
    const alarm = alarmOf(v.p), limit = alarm && b ? readLimit(pull, v.p.side, v.p.strike, v.p.expiry, s.price ?? b.spot, v.leg.q?.ask, b.now) : null, key = alarm ? `${alarm.key}|${v.leg.occ}` : "";
    return { v, alarm, limit, key };
  });
  const fresh = cards.find((x) => x.alarm && x.limit && !held[x.key]);
  if (fresh?.limit) setHeld({ ...held, [fresh.key]: { t: s.now, lim: fresh.limit } });

  const down = !!s.err && s.now - s.okAt > 5, late = b && live && s.now - b.quoteAt > 20;
  const status = s.stale != null ? ["Veri bayat", "border-red-500/40 text-red-300"] : down ? ["Bağlantı yok", "border-red-500/40 text-red-300"] : !s.data ? ["Bağlanıyor", "border-[#1c2635] text-slate-400"] : live ? ["Canlı", "border-green-500/40 text-green-300"] : ["Piyasa kapalı", "border-amber-500/40 text-amber-300"];
  return (
    <Shell pick={pick} right={<>
      <span className={`rounded border px-2 py-1 ${status[1]}`}>{status[0]}</span>
      <span className="rounded border border-[#1c2635] px-2 py-1 text-slate-400">{s.now ? `${nyClock(s.now, true)} ET` : "—"}</span>
    </>}>
      <PriceStrip symbol="SPY" live price={s.price} change={s.data?.spot.change ?? null} changePct={s.data?.spot.changePct ?? null}
        badge={s.data ? <PhaseBadge phase={s.data.session.phase} early={rthCloseMinOf(s.date) < 960} /> : null} hour={s.hour} day={s.day} vwap={s.vwap} ema={s.ema} piv={s.piv} />
      {(down || err || b?.note || late) && <p role="alert" className="mb-2 rounded border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[12.5px] text-amber-200">{down ? `SPY akışı: ${s.err}` : err ? `Primler: ${err}` : b?.note ?? "Primler 20 saniyedir yenilenmedi; ekrandaki son fiyatlardır."}</p>}

      <div className="mb-2 flex flex-col gap-2">
        <FollowPanel compact onView={setChef} />
        {turnNow && <div role="status" className="rounded-lg border-2 border-[#fb923c] bg-[#fb923c]/10 px-4 py-1.5 text-[14px] font-bold text-[#fdba74]">⚠ {nyClock(turnNow.t)} {turnNow.text} · işlem değil, yalnız uyarı</div>}
      </div>
      <LiveCharts symbol="SPY" m1={s.m1} m5={s.m5} date={s.date} marks={marks} nowSec={s.now || lastT} height={270} />

      <h2 className="mb-2 mt-3 text-[15px] font-semibold text-slate-100">SPY Engine&apos;in bugün önerdiği kontratlar</h2>
      {!picks.length ? <p className="rounded-md border border-[#1c2635] py-8 text-center text-[13px] text-slate-400">{chef ? "Bugün henüz öneri yok. SPY Engine kontrat önerince burada görünür." : "Yükleniyor…"}</p> : !b ? <p className="py-10 text-center text-[13px] text-slate-500">Primler yükleniyor…</p> : <>
        <PickTable views={views} />
        <OtmTable views={views} otms={otms} />
        <div className="mt-2 grid grid-cols-1 gap-2 lg:grid-cols-2">
          {cards.map((x, i) => <Fragment key={x.v.p.occ}><PickCard v={x.v} sync={sync} alarm={x.alarm} held={held[x.key] ?? null} limit={x.limit} /><OtmCards list={otms[i] ?? []} sync={sync} /></Fragment>)}
        </div>
        <div className="mt-2"><Relation views={views} m1={s.m1} now={live ? b.now : lastT} /></div>
        <PremNote />
      </>}
    </Shell>
  );
}
