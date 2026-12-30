"use client";

/**
 * SPY OPSİYON (2026-12-28, kullanıcı talebi): SPY'ın canlı hâli ile en yakın kontratların primleri tek ekranda.
 * Üstte SPY Engine'in canlı fiyat satırı ve 1m/5m grafikleri; altında solda CALL, sağda PUT: ATM, OTM1, OTM2 (1m prim).
 * Günlük arşiv (2026-12-28): üstteki tarih seçimi kayıtlı bir seansı aynı düzende açar (SpyOptArchive.tsx).
 * Yalnız takip: karar üretmez, emir göndermez, otomasyonlara bağlı değildir. Mevcut motorların verisini okur, hiçbirini değiştirmez.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import LiveCharts, { type ChartMark } from "@/components/admin/spyengine/LiveCharts";
import { PriceStrip } from "@/components/admin/spyengine/TrackerEnginePage";
import { PhaseBadge } from "@/components/admin/spyengine/panels";
import SessionGuard from "@/components/admin/spyengine/SessionGuard";
import { liveTurnWarns } from "@/lib/spyengine/turnWarn";
import { nyClock, rthCloseMinOf, type Bar } from "@/lib/spyengine/core";
import type { Follow } from "@/lib/spyengine/follow";
import type { OptSide } from "@/lib/spyengine/optionPick";
import { closeBefore, mergeLeg, nextAtm, OTM_NAMES, readLeg, SIDES, SPANS, toBars, type LegRead, type OptBar, type OptBoard, type OptLeg } from "@/lib/spyopt/calc";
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

function LegCard({ v, sync, marks, hot }: { v: View; sync: Sync; marks: OptMark[]; hot: boolean }) {
  const { leg, r } = v, c = COL[leg.side], n = `${leg.strike}${leg.side === "CALL" ? "C" : "P"}`;
  return (
    <article className={`flex min-w-0 flex-col overflow-hidden rounded-md border bg-[#0b1019] ${hot ? c.border : "border-[#1c2635]"}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-2.5 pt-2">
        <h3 className={`text-[14px] font-semibold ${c.head}`}>{OTM_NAMES[leg.otm]} · {n}</h3>
        <span className="font-mono text-[20px] font-bold leading-none text-slate-50">{usd(r.mid ?? leg.q?.last)}</span>
        <span className="font-mono text-[12.5px] text-slate-400">alış {usd(leg.q?.bid)} · satış {usd(leg.q?.ask)}{r.spread != null && r.spread > 0.1 && <b className="text-amber-300"> · makas geniş</b>}</span>
        {hot && <span className={`ml-auto text-[12.5px] font-semibold ${c.head}`}>5 dk&apos;nın en güçlüsü</span>}
      </div>
      <div className="grid grid-cols-3 gap-x-3 gap-y-1.5 px-2.5 py-2 sm:grid-cols-6">
        <Cell k="5 dk" v={pct(r.ch[1])} cls={tone(r.ch[1])} />
        <Cell k="Tepeden" v={r.back == null ? "—" : `−%${Math.round(r.back * 100)}`} sub="20 dk" />
        <Cell k="Dipten" v={r.up == null ? "—" : `+%${Math.round(r.up * 100)}`} sub="20 dk" />
        <Cell k="SPY 1$ → prim" v={r.delta == null ? "—" : `${Math.abs(r.delta).toFixed(2)}$`} />
        <Cell k="Başabaş" v={usd(r.breakeven)} />
        <Cell k="Gün" v={r.dayLo == null ? "—" : `${usd(r.dayLo)}–${usd(r.dayHi)}`} />
      </div>
      <OptChart bars={v.bars} sync={sync} marks={marks} viewKey={leg.occ} title={<b className="font-sans text-[12.5px] text-slate-100">{n} primi · 1m</b>} label={`SPY ${n} opsiyon primi, 1 dakikalık mumlar`} />
    </article>
  );
}

/** SPY ne yaptı, primler ne yaptı: 1 / 5 / 15 dk yan yana */
function Relation({ views, m1, now }: { views: View[]; m1: Bar[]; now: number }) {
  const cur = m1.at(-1)?.close ?? null, spy = SPANS.map((n) => { const p = closeBefore(m1, now, n); return cur != null && p != null ? cur - p : null; });
  const of = (s: OptSide, o: number) => views.find((v) => v.leg.side === s && v.leg.otm === o);
  return (
    <section aria-label="SPY ile primlerin ilişkisi" className="overflow-x-auto rounded-md border border-[#1c2635] bg-[#0b1019]">
      <table className="w-full min-w-[640px] text-right font-mono text-[12.5px]">
        <thead className="font-sans text-slate-400">
          <tr><th className="px-3 pt-2 text-left font-semibold text-slate-200">SPY ile birlikte</th><th className="px-3 pt-2">SPY</th><th colSpan={3} className="px-3 pt-2 text-center text-emerald-300">CALL</th><th colSpan={3} className="px-3 pt-2 text-center text-rose-300">PUT</th></tr>
          <tr className="text-[12.5px]"><th /><th />{SIDES.flatMap((s) => [0, 1, 2].map((o) => <th key={s + o} className="px-3 pb-1 font-normal">{OTM_NAMES[o]} {of(s, o)?.leg.strike ?? ""}</th>))}</tr>
        </thead>
        <tbody>{SPANS.map((n, i) => (
          <tr key={n} className="border-t border-[#151c28]">
            <th className="px-3 py-1 text-left font-sans font-normal text-slate-400">Son {n} dk</th>
            <td className={`px-3 ${spy[i] == null || Math.abs(spy[i] as number) < 0.01 ? "text-slate-300" : (spy[i] as number) > 0 ? "text-[#4ade80]" : "text-[#f87171]"}`}>{spy[i] == null ? "—" : `${(spy[i] as number) >= 0 ? "+" : "−"}${Math.abs(spy[i] as number).toFixed(2)}$`}</td>
            {SIDES.flatMap((s) => [0, 1, 2].map((o) => { const x = of(s, o)?.r.ch[i]; return <td key={s + o} className={`px-3 ${tone(x)} ${x != null && x >= 0.2 ? "font-bold" : ""}`}>{pct(x)}</td>; }))}
          </tr>))}</tbody>
      </table>
    </section>
  );
}

/** işlem kayıtlarından grafik işaretleri (canlı ve arşiv aynı) */
export const chartMarks = (follow: Follow[]): ChartMark[] => follow.flatMap((f) => [{ t: f.trigAt - 1, kind: "entry" as const, side: f.side, text: `${f.side} ${f.strike}` }, ...(f.out ? [{ t: f.out.t, kind: "exit" as const, side: f.side, text: "ÇIKIŞ" }] : [])]);
export const occMarks = (follow: Follow[]) => { const m: Record<string, OptMark[]> = {}; for (const f of follow) if (f.buy) (m[f.occ] ??= []).push({ t: f.buy.t, buy: true, text: "ALIŞ" }, ...(f.out ? [{ t: f.out.t, buy: false, text: "SATIŞ" }] : [])); return m; };
/** SPY Engine'deki dönüş uyarılarının aynısı; dakikada bir hesaplanır */
function useTurns(m1: Bar[], date: string): ChartMark[] {
  const at = m1.at(-1)?.time ?? 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => liveTurnWarns(m1, date).map((w) => ({ t: w.t - 1, kind: "turn" as const, side: w.side, text: w.text })), [at, date, m1.length]);
}
export const ChartLegend = ({ turn = false }: { turn?: boolean }) => <div className="flex flex-wrap gap-x-4 gap-y-0.5 px-1 text-[12.5px] text-slate-500"><span>▲ CALL / ▼ PUT: SPY Engine girişi</span><span>■ çıkış</span>{turn && <span><b className="text-[#fb923c]">⚠</b> dirençten ya da destekten dönüş uyarısı (alış değildir)</span>}<span>Küçük oklar: mum formasyonu</span></div>;
export const PremNote = () => <p className="mt-2 px-1 text-[12.5px] text-slate-500"><span className="text-[#facc15]">VWAP</span> · <span className="text-[#38bdf8]">EMA8</span> · <span className="text-[#f472b6]">EMA20</span> primin kendi çizgileridir. Bir grafikte gezdiğin dakika ve yakınlaştırma altı grafikte birden görünür.</p>;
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
  const follow = useFollow(s.date);
  const [sync] = useState(createSync);
  const lastT = s.m1.at(-1)?.time ?? 0, live = !!s.data?.session.isLive && s.data.session.phase === "RTH";

  const views = useMemo<View[]>(() => {
    if (!b) return [];
    const t = Math.max(0, ...Object.values(bars).map((x) => x.at(-1)?.[0] ?? 0)), at = live ? b.now : t;
    return b.legs.map((leg) => { const x = toBars(bars[leg.occ] ?? []); return { leg, bars: x, r: readLeg(leg, x, b.spot, b.expiry, at) }; });
  }, [b, bars, live]);
  const best = views.filter((v) => (v.r.ch[1] ?? 0) >= 0.05).sort((x, y) => (y.r.ch[1] as number) - (x.r.ch[1] as number))[0]?.leg.occ;
  const turns = useTurns(s.m1, s.date), marks = useMemo(() => [...chartMarks(follow), ...turns], [follow, turns]), legMarks = useMemo(() => occMarks(follow), [follow]);

  const down = !!s.err && s.now - s.okAt > 5, late = b && live && s.now - b.quoteAt > 20;
  const status = s.stale != null ? ["Veri bayat", "border-red-500/40 text-red-300"] : down ? ["Bağlantı yok", "border-red-500/40 text-red-300"] : !s.data ? ["Bağlanıyor", "border-[#1c2635] text-slate-400"] : live ? ["Canlı", "border-green-500/40 text-green-300"] : ["Piyasa kapalı", "border-amber-500/40 text-amber-300"];
  return (
    <Shell pick={pick} right={<>
      <span className={`rounded border px-2 py-1 ${status[1]}`}>{status[0]}</span>
      <span className="rounded border border-[#1c2635] px-2 py-1 text-slate-400">{s.now ? `${nyClock(s.now, true)} ET` : "—"}</span>
    </>}>
      <PriceStrip symbol="SPY" price={s.price} change={s.data?.spot.change ?? null} changePct={s.data?.spot.changePct ?? null}
        badge={s.data ? <PhaseBadge phase={s.data.session.phase} early={rthCloseMinOf(s.date) < 960} /> : null} hour={s.hour} day={s.day} vwap={s.vwap} ema={s.ema} piv={s.piv} />
      {(down || err || b?.note || late) && <p role="alert" className="mb-2 rounded border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[12.5px] text-amber-200">{down ? `SPY akışı: ${s.err}` : err ? `Primler: ${err}` : b?.note ?? "Primler 20 saniyedir yenilenmedi; ekrandaki son fiyatlardır."}</p>}

      <LiveCharts symbol="SPY" m1={s.m1} m5={s.m5} date={s.date} marks={marks} nowSec={s.now || lastT} legend={<ChartLegend turn />} />

      <div className="mb-2 mt-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-slate-100">Kontratlar{b && <span className="ml-2 text-[12.5px] font-normal text-slate-400">vade {b.expiry.split("-").reverse().join(".")}{b.dte0 ? " (bugün)" : " (sıradaki seans)"} · ATM {b.atm}</span>}</h2>
        {b && <button type="button" aria-pressed={pin != null} onClick={() => setPin(pin == null ? b.atm : null)} title="Açık: SPY hareket etse de aynı strike'lar izlenir" className={`rounded border px-2.5 py-1 text-[12.5px] font-semibold ${pin != null ? "border-sky-500/60 bg-sky-500/15 text-sky-200" : "border-[#2a3648] text-slate-300 hover:bg-white/5"}`}>{pin != null ? `Strike'lar sabit (${pin}) · bırak` : "Strike'ları sabitle"}</button>}
      </div>
      {!b ? <p className="py-10 text-center text-[13px] text-slate-500">Primler yükleniyor…</p> : <>
        <Relation views={views} m1={s.m1} now={live ? b.now : lastT} />
        <div className="mt-2 grid grid-cols-1 gap-2 lg:grid-cols-2">
          {SIDES.map((side, i) => (
            <section key={side} aria-label={COL[side].title} className="flex min-w-0 flex-col gap-2">
              <h2 className={`text-[14px] font-semibold ${COL[side].head}`}>{COL[side].title} <span className="text-[12.5px] font-normal text-slate-500">{COL[side].hint}</span></h2>
              {views.slice(i * 3, i * 3 + 3).map((v) => <LegCard key={v.leg.otm} v={v} sync={sync} marks={legMarks[v.leg.occ] ?? NONE} hot={v.leg.occ === best} />)}
            </section>
          ))}
        </div>
        <PremNote />
      </>}
    </Shell>
  );
}
export const NONE: OptMark[] = [];
