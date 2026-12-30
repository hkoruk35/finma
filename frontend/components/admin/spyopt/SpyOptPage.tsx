"use client";

/**
 * SPY OPSİYON: elle takip sayfası (2026-12-30 kullanıcı kararı). Tek ekranda: BOGA Şef'in sözü, tüm al/sat adımları ve önerdiği kontrat sayısı,
 * SPY 1m/5m grafikleri (işaretler SPY Engine ile TEK kaynaktan: engineMarks.ts) ve yalnız OTM2 CALL / PUT primleri: zirve noktası + limit alış fiyatları (limit.ts).
 * Günlük arşiv (2026-12-28): üstteki tarih seçimi kayıtlı bir seansı aynı düzende açar (SpyOptArchive.tsx).
 * Yalnız takip: emir göndermez, otomasyonlara bağlı değildir; motorun ve Şef'in verisini okur, hiçbirini değiştirmez.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import FollowPanel from "@/components/admin/spyengine/FollowPanel";
import LiveCharts, { type ChartMark } from "@/components/admin/spyengine/LiveCharts";
import { PriceStrip } from "@/components/admin/spyengine/TrackerEnginePage";
import { PhaseBadge } from "@/components/admin/spyengine/panels";
import SessionGuard from "@/components/admin/spyengine/SessionGuard";
import { engineMarks, type EngineMarkInput } from "@/lib/spyengine/engineMarks";
import type { FollowView } from "@/lib/spyengine/followStore";
import { liveTurnWarns, type TurnWarn } from "@/lib/spyengine/turnWarn";
import { isRthBar, nyClock, nyParts, rthCloseMinOf, type Bar } from "@/lib/spyengine/core";
import { openOn, type Follow } from "@/lib/spyengine/follow";
import type { OptSide } from "@/lib/spyengine/optionPick";
import { closeBefore, mergeLeg, nextAtm, OTM_NAMES, peakBar, readLeg, SIDES, SPANS, toBars, type TrackRow, type LegRead, type OptBar, type OptBoard, type OptLeg } from "@/lib/spyopt/calc";
import { readLimit, readPull, type LimitRead } from "@/lib/spyopt/limit";
import OptChart, { createSync, type OptMark, type Sync } from "./OptChart";
import SpyOptArchive from "./SpyOptArchive";
import { useSpyLive } from "./useSpyLive";

export const usd = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(2));
const pct = (v: number | null | undefined) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}%${Math.abs(Math.round(v * 100))}`);
const tone = (v: number | null | undefined) => (v == null || Math.abs(v) < 0.005 ? "text-slate-300" : v > 0 ? "text-[#4ade80]" : "text-[#f87171]");
export const COL: Record<OptSide, { title: string; head: string; border: string; hint: string }> = {
  CALL: { title: "CALL", head: "text-emerald-300", border: "border-emerald-500/40", hint: "SPY yükselince değerlenir" },
  PUT: { title: "PUT", head: "text-rose-300", border: "border-rose-500/40", hint: "SPY düşünce değerlenir" },
};
interface View { leg: OptLeg; bars: Bar[]; r: LegRead }

function useBoard(price: number | null, pin: number | null) {
  const [b, setB] = useState<OptBoard | null>(null), [bars, setBars] = useState<Record<string, OptBar[]>>({}), [err, setErr] = useState<string | null>(null);
  const keep = useRef<Record<string, OptBar[]>>({}), atm = useRef<number | null>(null), busy = useRef(false), px = useRef(price), pinned = useRef(pin);
  useEffect(() => { px.current = price; pinned.current = pin; }, [price, pin]);
  const load = useCallback(async () => {
    if (busy.current || document.visibilityState !== "visible") return;
    busy.current = true;
    try {
      atm.current = pinned.current ?? (px.current != null ? nextAtm(atm.current, px.current) : atm.current);
      const have = Object.keys(keep.current), last = Math.min(...have.map((k) => keep.current[k].at(-1)?.[0] ?? 0)), q = new URLSearchParams();
      if (atm.current != null) q.set("atm", String(atm.current));
      if (have.length && last > 0) { q.set("have", have.join(",")); q.set("since", String(last - 240)); }
      const j = (await (await fetch(`/api/admin/spyopsiyon?${q}`, { credentials: "include", cache: "no-store" })).json()) as OptBoard & { ok: boolean; error?: string };
      if (!j.ok) { setErr(j.error ?? "Primler okunamadı"); return; }
      keep.current = Object.fromEntries(j.legs.map((l) => [l.occ, mergeLeg(keep.current[l.occ], l)]));
      setBars(keep.current); setB(j); setErr(null);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { busy.current = false; }
  }, []);
  useEffect(() => { const first = setTimeout(() => void load(), 0), id = setInterval(() => void load(), 3000); return () => { clearTimeout(first); clearInterval(id); }; }, [load, pin]);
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

function LegCard({ v, sync, marks, alarm, held, limit }: { v: View; sync: Sync; marks: OptMark[]; alarm: Alarm | null; held: HeldLimit | null; limit: LimitRead | null }) {
  const { leg, r } = v, c = COL[leg.side], n = `${leg.strike}${leg.side === "CALL" ? "C" : "P"}`, cur = r.mid ?? leg.q?.last ?? null;
  const all = useMemo(() => peakMarks(marks, v.bars), [marks, v.bars]);
  return (
    <article className={`flex min-w-0 flex-col overflow-hidden rounded-md border bg-[#0b1019] ${alarm ? "border-amber-400" : c.border}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-2.5 pt-2">
        <h3 className={`text-[15px] font-semibold ${c.head}`}>{leg.side} · {OTM_NAMES[leg.otm]} · {n}</h3>
        <span className="font-mono text-[20px] font-bold leading-none text-slate-50">{usd(cur)}</span>
        <span className="font-mono text-[12.5px] text-slate-400">alış {usd(leg.q?.bid)} · satış {usd(leg.q?.ask)}{r.spread != null && r.spread > 0.1 && <b className="text-amber-300"> · makas geniş</b>}</span>
      </div>
      <div className="grid grid-cols-3 gap-x-3 gap-y-1.5 px-2.5 py-2 sm:grid-cols-6">
        <Cell k="Zirve" v={usd(r.dayHi)} sub={r.dayHiAt ? nyClock(r.dayHiAt) : undefined} cls="text-fuchsia-300" />
        <Cell k="Zirveden" v={cur == null || !r.dayHi ? "—" : `−%${Math.max(0, Math.round((1 - cur / r.dayHi) * 100))}`} />
        <Cell k="Dipten" v={r.up == null ? "—" : `+%${Math.round(r.up * 100)}`} sub="20 dk" />
        <Cell k="5 dk" v={pct(r.ch[1])} cls={tone(r.ch[1])} />
        <Cell k="SPY 1$ → prim" v={r.delta == null ? "—" : `${Math.abs(r.delta).toFixed(2)}$`} />
        <Cell k="Başabaş" v={usd(r.breakeven)} />
      </div>
      <LimitBox side={leg.side} alarm={alarm} held={held} live={limit} />
      <OptChart bars={v.bars} sync={sync} marks={all} viewKey={leg.occ} lines={alarm && held ? held.lim.rungs.map((x) => ({ px: x.px, text: `limit ${x.tf}` })) : undefined} title={<b className="font-sans text-[12.5px] text-slate-100">{n} primi · 1m</b>} label={`SPY ${n} opsiyon primi, 1 dakikalık mumlar`} />
    </article>
  );
}

/** SPY ne yaptı, primler ne yaptı: son dakikalar ve seans başından bu yana */
function Relation({ views, m1, now }: { views: View[]; m1: Bar[]; now: number }) {
  const at = m1.at(-1)?.time, ymd = at != null ? nyParts(at).ymd : "", day = m1.filter((b) => isRthBar(b) && nyParts(b.time).ymd === ymd);
  const cur = day.at(-1)?.close ?? null, diff = (p: number | null | undefined) => (cur != null && p != null ? cur - p : null);
  const spans = [...SPANS.map((n, i) => ({ name: `Son ${n} dk`, spy: diff(closeBefore(day, now, n)), leg: (r: LegRead) => r.ch[i] })), { name: "Seans başı", spy: diff(day[0]?.open), leg: (r: LegRead) => r.chOpen }];
  const of = (s: OptSide) => views.find((v) => v.leg.side === s);
  return (
    <section aria-label="SPY ile primlerin ilişkisi" className="overflow-x-auto rounded-md border border-[#1c2635] bg-[#0b1019]">
      <table className="w-full min-w-[420px] text-right font-mono text-[12.5px]">
        <thead className="font-sans text-slate-400">
          <tr><th className="px-3 pt-2 text-left font-semibold text-slate-200">SPY ile birlikte</th><th className="px-3 pt-2">SPY</th>{SIDES.map((s) => <th key={s} className={`px-3 pt-2 ${COL[s].head}`}>{s} {OTM_NAMES[2]} {of(s)?.leg.strike ?? ""}</th>)}</tr>
        </thead>
        <tbody>{spans.map((x) => (
          <tr key={x.name} className="border-t border-[#151c28]">
            <th className="px-3 py-1 text-left font-sans font-normal text-slate-400">{x.name}</th>
            <td className={`px-3 ${x.spy == null || Math.abs(x.spy) < 0.01 ? "text-slate-300" : x.spy > 0 ? "text-[#4ade80]" : "text-[#f87171]"}`}>{x.spy == null ? "—" : `${x.spy >= 0 ? "+" : "−"}${Math.abs(x.spy).toFixed(2)}$`}</td>
            {SIDES.map((s) => { const r = of(s)?.r, v = r ? x.leg(r) : null; return <td key={s} className={`px-3 ${tone(v)} ${v != null && v >= 0.2 ? "font-bold" : ""}`}>{pct(v)}</td>; })}
          </tr>))}</tbody>
      </table>
    </section>
  );
}

/** Bugün OTM2 olmuş bütün kontratlar: ilk OTM2 olduğu andan bu yana (canlı ve arşiv aynı) */
export function TrackTable({ rows, now, closed = false }: { rows: TrackRow[]; /** şu an OTM2 olanlar */ now?: string[]; closed?: boolean }) {
  if (!rows.length) return null;
  const P = ({ v, b }: { v: number | null; b?: boolean }) => <td className={`px-2.5 ${tone(v)} ${b ? "font-bold" : ""}`}>{pct(v)}</td>;
  return (
    <section aria-label="Bugünkü OTM2 kontratları" className="overflow-x-auto rounded-md border border-[#1c2635] bg-[#0b1019]">
      <h2 className="px-3 pt-2 text-[14px] font-semibold text-slate-100">Günün OTM2 kontratları <span className="text-[12.5px] font-normal text-slate-400">sabahtan beri OTM2 olan her kontrat, OTM2 olduğu andan {closed ? "kapanışa" : "şu ana"}</span></h2>
      <table className="w-full min-w-[860px] text-right font-mono text-[12.5px]">
        <thead className="font-sans text-slate-400"><tr>{["Kontrat", "OTM2 olduğu saat", "O anki prim", closed ? "Kapanış" : "Şimdi", "Değişim", "Zirve", "Zirvede", ...(closed ? [] : SPANS.map((n) => `${n} dk`)), "Seans başı"].map((h) => <th key={h} className={`px-2.5 py-1 font-normal ${h === "Kontrat" ? "text-left" : ""}`}>{h}</th>)}</tr></thead>
        <tbody>{SIDES.flatMap((side) => rows.filter((r) => r.side === side)).map((r) => {
          const n = `${r.strike}${r.side === "CALL" ? "C" : "P"}`, on = now?.includes(n);
          return (
            <tr key={n} className={`border-t border-[#151c28] ${on ? "bg-sky-500/10" : ""}`}>
              <th className={`whitespace-nowrap px-2.5 py-1 text-left ${COL[r.side].head}`}>{r.side} {n}{on && <span className="ml-1.5 font-sans font-normal text-sky-300">şu an OTM2</span>}</th>
              <td className="px-2.5 text-slate-300">{nyClock(r.at)}</td><td className="px-2.5 text-slate-300">{usd(r.first)}</td><td className="px-2.5 font-bold text-slate-100">{usd(r.now)}</td><P v={r.ch} b />
              <td className="whitespace-nowrap px-2.5 text-fuchsia-300">{usd(r.hi)}{r.hiAt != null && <span className="ml-1 text-slate-500">{nyClock(r.hiAt)}</span>}</td><P v={r.hi != null && r.first ? r.hi / r.first - 1 : null} />
              {!closed && r.spans.map((v, i) => <P key={i} v={v} />)}<P v={r.open} />
            </tr>);
        })}</tbody>
      </table>
    </section>
  );
}
function useTrack(): TrackRow[] {
  const [rows, setRows] = useState<TrackRow[]>([]);
  useEffect(() => {
    let off = false;
    const load = () => { if (document.visibilityState === "visible") void fetch("/api/admin/spyopsiyon?track=1", { credentials: "include", cache: "no-store" }).then((r) => r.json()).then((j) => { if (!off && j.ok) setRows(j.rows); }).catch(() => { /* sonraki okumada */ }); };
    load();
    const id = setInterval(load, 15_000);
    return () => { off = true; clearInterval(id); };
  }, []);
  return rows;
}

/** işlem kayıtlarından grafik işaretleri (canlı ve arşiv aynı) */
export const chartMarks = (follow: Follow[]): ChartMark[] => follow.flatMap((f) => [{ t: f.trigAt - 1, kind: "entry" as const, side: f.side, text: `${f.side} ${f.strike}` }, ...(f.out ? [{ t: f.out.t, kind: "exit" as const, side: f.side, text: "ÇIKIŞ" }] : [])]);
/** Şef'in alış ve satış anları OTM2 grafiğinde (Şef ATM kontratla çalışır; burada aynı dakikalar gösterilir) */
export function sideMarks(follow: Follow[]): Record<OptSide, OptMark[]> {
  const m: Record<OptSide, OptMark[]> = { CALL: [], PUT: [] };
  for (const f of follow) if (f.buy) {
    const sells = f.sells?.length ? f.sells : f.out ? [f.out] : [], min = (t: number) => Math.floor(t / 60);
    m[f.side].push({ t: f.buy.t, buy: true, text: "Şef aldı" });
    // aynı dakikadaki satışlar tek işaret
    sells.forEach((x, i) => { if (i === sells.length - 1 || min(sells[i + 1].t) !== min(x.t)) m[f.side].push({ t: x.t, buy: false, text: i === sells.length - 1 && f.out ? "Şef çıktı" : "Şef bir kısmını sattı" }); });
  }
  return m;
}
/** son günün zirvesi işaretlere eklenir */
export function peakMarks(marks: OptMark[], bars: Bar[]): OptMark[] {
  const at = bars.at(-1)?.time, d = at != null ? nyParts(at).ymd : "", p = peakBar(bars.filter((b) => nyParts(b.time).ymd === d));
  return p ? [...marks, { t: p.time, buy: false, peak: true, text: `ZİRVE ${usd(p.high)}` }] : marks;
}

/** SPY Engine'in bugünkü işlemleri ve uyarıları (yalnız grafik işaretleri için) */
type EngineDay = Pick<EngineMarkInput, "alerts" | "trades" | "log" | "tps"> & { date: string };
function useEngineDay(): EngineDay {
  const [d, setD] = useState<EngineDay>({ date: "", alerts: [], trades: [], log: [], tps: [] });
  useEffect(() => {
    let off = false;
    const get = (u: string, f: (j: Record<string, never>) => Partial<EngineDay>) => () => void fetch(u, { credentials: "include", cache: "no-store" }).then((r) => r.json()).then((j) => { if (!off && j.ok) setD((o) => ({ ...o, ...f(j) })); }).catch(() => { /* işaretler sonraki okumada */ });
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
export const PremNote = () => <p className="mt-2 px-1 text-[12.5px] text-slate-500"><span className="text-[#facc15]">VWAP</span> · <span className="text-[#38bdf8]">EMA8</span> · <span className="text-[#f472b6]">EMA20</span> primin kendi çizgileridir. <span className="text-fuchsia-300">ZİRVE</span> günün en yüksek primi. Mavi ▲ Şef&apos;in alışı, turuncu ▼ satışıdır (Şef ATM kontratla çalışır). Bir grafikte gezdiğin dakika ve yakınlaştırma iki prim grafiğinde birden görünür.</p>;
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
  const [pin, setPin] = useState<number | null>(null);
  const { b, bars, err } = useBoard(s.price, pin);
  const [chef, setChef] = useState<FollowView | null>(null), follow = useMemo(() => chef?.items ?? [], [chef]), eng = useEngineDay(), rows = useTrack();
  const [sync] = useState(createSync);
  const lastT = s.m1.at(-1)?.time ?? 0, live = !!s.data?.session.isLive && s.data.session.phase === "RTH";

  const views = useMemo<View[]>(() => {
    if (!b) return [];
    const t = Math.max(0, ...Object.values(bars).map((x) => x.at(-1)?.[0] ?? 0)), at = live ? b.now : t;
    return b.legs.map((leg) => { const x = toBars(bars[leg.occ] ?? []); return { leg, bars: x, r: readLeg(leg, x, b.spot, b.expiry, at) }; });
  }, [b, bars, live]);
  // SPY Engine ile aynı işaretler: erken uyarı, giriş, çıkış, +%20, dönüş uyarısı
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const turns = useMemo<TurnWarn[]>(() => liveTurnWarns(s.m1, s.date), [lastT, s.date, s.m1.length]);
  const w = chef?.live ? chef.warn : null, [seen, setSeen] = useState<(EngineMarkInput["seen"][number] & { key: string })[]>([]);
  if (w && s.now && !seen.some((x) => x.key === `${w.bar}${w.side}`)) setSeen([...seen, { key: `${w.bar}${w.side}`, t: s.now, side: w.side, text: w.text }].slice(-80));
  const barClock = Math.floor((Math.min(s.now || lastT, lastT + 60) - 60) / 300);
  const marks = useMemo(() => engineMarks({ date: s.date, seen, log: eng.log, alerts: eng.date === s.date ? eng.alerts : [], now: null, trades: eng.date === s.date ? eng.trades : [], tps: eng.tps, turns, barClock }), [s.date, seen, eng, turns, barClock]);
  const legMarks = useMemo(() => sideMarks(follow), [follow]);
  const turnLast = turns.at(-1), turnNow = live && turnLast && s.now - turnLast.t < 300 && !openOn(follow, turnLast.side) ? turnLast : null;

  // erken uyarı → limit fiyatları uyarı anında sabitlenir
  const alarmOf = (side: OptSide): Alarm | null => {
    if (!live || !chef?.live) return null;
    if (w?.side === side) return { key: `m${w.bar}`, t: s.now, text: `SPY Engine: 5m mum ${nyClock(w.bar + 300)}'de kapanınca tetik kesinleşir · öneri ${w.qty} kontrat` };
    const f = follow.filter((x) => x.side === side).at(-1);
    if (f && !f.pass && !f.out && s.now - f.trigAt < 180) return { key: `m${f.trigAt - 300}`, t: f.trigAt, fired: true, text: `SPY Engine tetik verdi (${nyClock(f.trigAt)}) · öneri ${f.qty} kontrat` };
    return turnNow?.side === side ? { key: `t${turnNow.t}`, t: turnNow.t, text: `${turnNow.text} · tetik değil, yalnız uyarı` } : null;
  };
  const minute = Math.floor((live ? s.now : lastT + 60) / 60) * 60;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pull = useMemo(() => readPull(s.m1, minute), [minute, s.m1.length]);
  const [held, setHeld] = useState<Record<string, HeldLimit>>({});
  const cards = views.map((v) => {
    const alarm = alarmOf(v.leg.side), limit = live && b ? readLimit(pull, v.leg.side, v.leg.strike, b.expiry, s.price ?? b.spot, v.leg.q?.ask, b.now) : null, key = alarm ? `${alarm.key}|${v.leg.occ}` : "";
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

      <div className="mb-2 mt-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-slate-100">OTM2 kontratlar{b && <span className="ml-2 text-[12.5px] font-normal text-slate-400">vade {b.expiry.split("-").reverse().join(".")}{b.dte0 ? " (bugün)" : " (sıradaki seans)"} · ATM {b.atm}</span>}</h2>
        {b && <button type="button" aria-pressed={pin != null} onClick={() => setPin(pin == null ? b.atm : null)} title="Açık: SPY hareket etse de aynı iki kontrat izlenir (elinde kontrat varken)" className={`rounded border px-2.5 py-1 text-[12.5px] font-semibold ${pin != null ? "border-sky-500/60 bg-sky-500/15 text-sky-200" : "border-[#2a3648] text-slate-300 hover:bg-white/5"}`}>{pin != null ? `Kontratlar sabit · bırak` : "Kontratları sabitle"}</button>}
      </div>
      {!b ? <p className="py-10 text-center text-[13px] text-slate-500">Primler yükleniyor…</p> : <>
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
          {cards.map((x) => <LegCard key={x.v.leg.side} v={x.v} sync={sync} marks={legMarks[x.v.leg.side]} alarm={x.alarm} held={held[x.key] ?? null} limit={x.limit} />)}
        </div>
        <div className="mt-2"><Relation views={views} m1={s.m1} now={live ? b.now : lastT} /></div>
        <div className="mt-2"><TrackTable rows={rows} now={b.legs.map((l) => `${l.strike}${l.side === "CALL" ? "C" : "P"}`)} /></div>
        <PremNote />
      </>}
    </Shell>
  );
}
