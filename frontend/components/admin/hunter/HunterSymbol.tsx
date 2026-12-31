"use client";

/** Hunter endeks sekmesi: canlı 5m (EMA8/EMA20 kesişimleri işaretli) ve 1m grafik + motorun o anki okuması. Grafik SPY Engine'inkiyle aynı bileşen. */

import { useEffect, useMemo, useState } from "react";
import LiveCharts, { type ChartMark } from "@/components/admin/spyengine/LiveCharts";
import { sideOf, to5m, tpOf, type HSym } from "@/lib/hunter/engine";
import type { HView } from "@/lib/hunter/store";
import { ema, fromCompact, nyClock, nyParts, type Bar } from "@/lib/spyengine/core";
import { f2 } from "./format";

export function ReadCard({ s, v }: { s: HSym; v: HView }) {
  const x = v.syms[s], r = x.read, side = r ? sideOf(r.dir.d) : null;
  return (
    <div className="rounded-lg border border-[#1c2635] bg-[#0b1019] px-3 py-2 text-[12.5px] text-slate-300">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <b className="text-[14px] text-slate-100">{s}</b><span className="font-mono text-slate-100">{f2(x.px)}</span>
        <b className={side === "CALL" ? "text-emerald-300" : side === "PUT" ? "text-rose-300" : "text-slate-400"}>{r ? `${{ TREND: "Trend", NORMAL: "Normal gün", YATAY: "Yatay", "DÖNÜŞ": "Dönüş", FORMASYON: "Formasyon", ENGINE: "Engine", "DÜZELTME": "Düzeltme", EMA20: "Düzeltme" }[r.dir.regime]}${side ? ` · ${side} · hedef +%${Math.round(r.dir.tp * 100)}` : ""}` : "Okuma yok"}</b>
        {r?.dir.cross && <span className={r.dir.cross.d === 1 ? "text-sky-300" : "text-pink-300"}>Son kesişim {nyClock(r.dir.cross.t)} {r.dir.cross.d === 1 ? "yukarı" : "aşağı"}</span>}
      </div>
      {r ? <>
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">{r.dir.checks.map((c, i) => <span key={i} className={c.ok ? "text-emerald-300" : "text-slate-400"}>{c.ok ? "✓" : "–"} {c.text}</span>)}</div>
        <div className="mt-1 text-slate-300">{x.gate ? <span className="text-amber-300">{x.gate[0].toLocaleUpperCase("tr") + x.gate.slice(1)}</span> : r.trig.text[0].toLocaleUpperCase("tr") + r.trig.text.slice(1)}</div>
      </> : <div className="mt-1 text-slate-400">{x.gate ? x.gate[0].toLocaleUpperCase("tr") + x.gate.slice(1) : "İlk okuma bekleniyor"}</div>}
    </div>
  );
}

function crossMarks(m5: Bar[]): ChartMark[] {
  const c = m5.map((b) => b.close), a = ema(c, 8), b = ema(c, 20), out: ChartMark[] = [];
  for (let i = 1; i < m5.length; i++) {
    const x = a[i], y = b[i], px = a[i - 1], py = b[i - 1];
    if (x == null || y == null || px == null || py == null || x > y === px > py) continue;
    out.push({ t: m5[i].time, kind: "cross", side: x > y ? "CALL" : "PUT", text: "8×20" });
  }
  return out;
}

export default function HunterSymbol({ s, v }: { s: HSym; v: HView }) {
  const [m1, setM1] = useState<Bar[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    const go = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const j = await (await fetch(`/api/admin/hunter?bars=${s}`, { credentials: "include", cache: "no-store" })).json();
        if (off) return;
        if (j.ok) { setM1(fromCompact(j.m1)); setErr(null); } else setErr(j.error);
      } catch { if (!off) setErr("Mumlar okunamadı, yeniden denenecek"); }
    };
    void go();
    const id = setInterval(() => void go(), 5000);
    return () => { off = true; clearInterval(id); };
  }, [s]);
  const m5 = useMemo(() => to5m(m1), [m1]);
  const slot = Math.floor(v.now / 300), nTrade = v.trades.length, nOut = v.trades.filter((x) => x.out).length;
  const marks = useMemo(() => {
    const t: ChartMark[] = v.trades.filter((x) => x.sym === s).flatMap((x) => [
      { t: x.at, kind: "entry" as const, side: x.side, text: x.side },
      ...(x.out ? [{ t: x.out.at, kind: x.out.why === "TP" ? "tp" as const : "exit" as const, side: x.side, text: `+%${Math.round(tpOf(x) * 100)}` }] : []),
    ]);
    // oluşan 5m mumun kesişimi kesinleşmemiştir
    return { m1: t, m5: [...t, ...crossMarks(m5.filter((b) => b.time + 300 <= slot * 300))] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, m5, slot, nTrade, nOut]);
  const date = m1.length ? nyParts(m1[m1.length - 1].time).ymd : v.date;
  const legend = <div className="px-1 text-[12.5px] text-slate-400"><span className="mr-4"><b className="text-[#38bdf8]">EMA8</b> · <b className="text-[#f472b6]">EMA20</b> · <b className="text-[#facc15]">VWAP</b></span><span className="mr-4"><b className="text-[#38bdf8]">● 8×20</b> yukarı, <b className="text-[#f472b6]">● 8×20</b> aşağı kesişim</span><span>▲ CALL / ▼ PUT giriş · ■ çıkış · ● hedef</span></div>;
  return (
    <div className="flex flex-col gap-2">
      <ReadCard s={s} v={v} />
      {err && <p className="text-[12.5px] text-rose-300">{err}</p>}
      {!m1.length && !err && <p className="text-[12.5px] text-slate-400">Mumlar yükleniyor…</p>}
      <LiveCharts symbol={s} m1={m1} m5={m5} date={date} marks={marks.m5} nowSec={v.now} only="5m" legend={legend} />
      <LiveCharts symbol={s} m1={m1} m5={m5} date={date} marks={marks.m1} nowSec={v.now} only="1m" legend={<span />} />
    </div>
  );
}
