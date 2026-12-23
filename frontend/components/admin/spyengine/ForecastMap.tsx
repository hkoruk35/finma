"use client";

/**
 * SPY Engine — Tahmin Haritası (ortak etkileşimli grafik: yakınlaştır, geçmişe kaydır).
 *
 * Bugünün 5m mumları + VWAP + EMA20 üzerine yalnızca karar için gereken seviyeler:
 * en yakın 2 destek / 2 direnç, POC (değer alanı gölge), en yakın likidite havuzu (her yönde 1),
 * opsiyon duvarları / max pain, gün tepesi / dibi. Takip Sistemi senaryoları (ana + iptal yolu)
 * çizgi olarak çizilir; açıklamaları grafiğin içine değil üstteki senaryo satırına yazılır.
 *
 * Senaryo bir TAHMİNDİR; her seviye ölçülmüş veriden gelir.
 */

import { useMemo } from "react";
import { isRthBar, nyDateTimeToEpoch, nyParts, ema, RTH_OPEN_MIN, RTH_CLOSE_MIN, type Bar } from "@/lib/spyengine/core";
import type { ForecastMapData } from "@/lib/spyengine/openingMap";
import type { FlowRead } from "@/lib/spyengine/flow";
import type { OptionLevels } from "@/lib/spyengine/optionLevels";
import { nextCandles } from "@/lib/spyengine/nextCandles";
import ZoomChart, { type ZLevel, type ZLine, type ZMark } from "@/components/admin/spyengine/ZoomChart";
import { mergeBars, useBarHistory } from "@/components/admin/spyengine/useBarHistory";

export interface MapScenario {
  /** şimdi → … noktaları */
  pts: { t: number; price: number; label: string }[];
  /** ölçülmüş olasılık / isabet (%) */
  pct: number | null;
  color: string;
  /** ana senaryo kalın, alternatif ince */
  main: boolean;
}

export default function ForecastMap({
  symbol, bars, vwapSeries, emaSeries, ema9Series, flow, optLevels, map, date, nowSec, endSec, scenarios, height,
}: {
  symbol: string | null;
  /** grafik yüksekliği (px) */
  height?: number;
  /** x ekseninin sonu (verilmezse 16:00) — Takip Sistemi ufku: şimdi + 90 dk */
  endSec?: number;
  /** Takip Sistemi senaryoları — verilirse gün sonu yolculuğu/konisi yerine çizilir */
  scenarios?: MapScenario[];
  /** Bugünün RTH 5m mumları (oluşmakta olan dahil) */
  bars: Bar[];
  /** bars ile aynı uzunlukta VWAP */
  vwapSeries: (number | null)[];
  /** bars ile aynı uzunlukta EMA20 (çok günlük akıştan ısınmış) */
  emaSeries?: (number | null)[];
  /** bars ile aynı uzunlukta EMA9 (5m, çok günlük akıştan ısınmış) — 2026-11-17 kullanıcı isteği */
  ema9Series?: (number | null)[];
  flow?: FlowRead | null;
  /** 0DTE opsiyon duvarları + max pain — yalnızca seviye çizgisi */
  optLevels?: OptionLevels | null;
  map: ForecastMapData;
  date: string;
  nowSec: number;
}) {
  const { bars: hist, loadOlder } = useBarHistory(symbol, "5m");
  const all = useMemo(() => mergeBars(hist.filter((b) => nyParts(b.time).ymd <= date && isRthBar(b)), bars), [hist, bars, date]);

  // geçmiş günlerin VWAP / EMA'sı arşivden; bugününki motorun serisi
  const series = useMemo(() => {
    const closes = all.map((b) => b.close);
    const e9 = ema(closes, 9), e20 = ema(closes, 20);
    const today = new Map(bars.map((b, i) => [b.time, i]));
    let pv = 0, vol = 0, day = "";
    const vw: (number | null)[] = [];
    for (const b of all) {
      const d = nyParts(b.time).ymd;
      if (d !== day) { day = d; pv = 0; vol = 0; }
      const v = b.volume || 0;
      pv += ((b.high + b.low + b.close) / 3) * v; vol += v;
      const i = today.get(b.time);
      vw.push(i != null ? vwapSeries[i] : vol > 0 ? pv / vol : null);
    }
    const pick = (mine: (number | null)[] | undefined, calc: (number | null)[]) => all.map((b, i) => { const k = today.get(b.time); return { t: b.time, v: k != null ? mine?.[k] : calc[i] }; });
    return { vwap: all.map((b, i) => ({ t: b.time, v: vw[i] })), e20: pick(emaSeries, e20), e9: pick(ema9Series, e9) };
  }, [all, bars, vwapSeries, emaSeries, ema9Series]);

  const closed = useMemo(() => all.filter((b) => b.time + 300 <= nowSec), [all, nowSec]);
  const lastClosed = closed.at(-1)?.time;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const next = useMemo(() => nextCandles(closed), [lastClosed, closed.length]);

  const x0 = nyDateTimeToEpoch(date, RTH_OPEN_MIN);
  const x1 = Math.min(nyDateTimeToEpoch(date, RTH_CLOSE_MIN), Math.max(endSec ?? Infinity, x0 + 3600));
  const scen = scenarios ?? [];

  const lines: ZLine[] = [
    { pts: series.vwap, color: "#facc15", width: 2 },
    { pts: series.e20, color: "#94a3b8" },
    { pts: series.e9, color: "#22d3ee" },
    ...scen.map((sc): ZLine => ({ pts: sc.pts.map((p) => ({ t: Math.min(p.t, x1), v: p.price })), color: sc.color, width: sc.main ? 2 : 1, style: sc.main ? "dash" : "dot", dots: true, auto: true })),
  ];
  if (!scen.length && map.path.length) {
    const first = map.path[0], last = map.path[map.path.length - 1];
    const color = map.bias === "UP" ? "#22c55e" : map.bias === "DOWN" ? "#ef4444" : "#eab308";
    lines.push({ pts: map.path.map((p) => ({ t: p.t, v: p.price })), color, width: 2, style: "dash", dots: true, auto: true });
    for (const v of [map.closeHigh, map.closeLow]) lines.push({ pts: [{ t: first.t, v: first.price }, { t: last.t, v }], color, style: "dot", auto: true });
  }

  const prof = flow?.profile ?? null;
  const short = (s: string) => (s.length > 16 ? `${s.slice(0, 15)}…` : s);
  const lv: (ZLevel & { prio: number })[] = [];
  map.resistances.slice(0, 2).forEach((l) => lv.push({ price: l.price, label: `D · ${short(l.label)}`, color: "#f87171", prio: 1 }));
  map.supports.slice(0, 2).forEach((l) => lv.push({ price: l.price, label: `S · ${short(l.label)}`, color: "#4ade80", prio: 1 }));
  if (prof) {
    lv.push({ price: prof.poc, label: "POC", color: "#eab308", style: "solid", prio: 2 });
    lv.push({ price: prof.vah, label: "VAH", color: "#64748b", style: "dot", prio: 4 });
    lv.push({ price: prof.val, label: "VAL", color: "#64748b", style: "dot", prio: 4 });
  }
  if (flow) {
    const up = flow.pools.filter((pl) => !pl.swept && pl.side === "BUY" && pl.price > map.price).sort((a, b) => a.price - b.price)[0];
    const dn = flow.pools.filter((pl) => !pl.swept && pl.side === "SELL" && pl.price < map.price).sort((a, b) => b.price - a.price)[0];
    if (up) lv.push({ price: up.price, label: "$ alış stopları", color: "#cbd5e1", style: "dot", prio: 3 });
    if (dn) lv.push({ price: dn.price, label: "$ satış stopları", color: "#cbd5e1", style: "dot", prio: 3 });
  }
  if (optLevels) {
    optLevels.callWalls.slice(0, 1).forEach((w) => lv.push({ price: w.strike, label: "C duvar", color: "#94a3b8", prio: 3 }));
    optLevels.putWalls.slice(0, 1).forEach((w) => lv.push({ price: w.strike, label: "P duvar", color: "#94a3b8", prio: 3 }));
    if (optLevels.maxPain != null) lv.push({ price: optLevels.maxPain, label: "max pain", color: "#e2e8f0", prio: 4 });
  }
  // aynı fiyattaki tekrarları birleştir (yüksek öncelikli kalır)
  const levels: ZLevel[] = [];
  for (const l of [...lv].sort((a, b) => a.prio - b.prio)) if (!levels.some((x) => Math.abs(x.price - l.price) < 0.03)) levels.push(l);

  const marks: ZMark[] = [];
  let dayHi: Bar | null = null, dayLo: Bar | null = null;
  for (const b of bars) {
    if (!dayHi || b.high > dayHi.high) dayHi = b;
    if (!dayLo || b.low < dayLo.low) dayLo = b;
  }
  for (const sw of flow?.swings ?? []) {
    if ((sw.kind === "HIGH" && sw.time === dayHi?.time) || (sw.kind === "LOW" && sw.time === dayLo?.time)) continue;
    const hi = sw.kind === "HIGH";
    marks.push({ t: sw.time, pos: hi ? "above" : "below", shape: hi ? "arrowDown" : "arrowUp", color: hi ? "#f87171" : "#4ade80", size: 0.5 });
  }
  if (dayHi) marks.push({ t: dayHi.time, pos: "above", shape: "arrowDown", color: "#f87171", text: `TEPE ${dayHi.high.toFixed(2)}` });
  if (dayLo) marks.push({ t: dayLo.time, pos: "below", shape: "arrowUp", color: "#4ade80", text: `DİP ${dayLo.low.toFixed(2)}` });
  for (const e of flow?.events ?? []) {
    if (e.kind === "SWEEP_HIGH" || e.kind === "SWEEP_LOW") marks.push({ t: e.time, pos: e.kind === "SWEEP_HIGH" ? "above" : "below", shape: "square", color: "#facc15", size: 0.6, text: "✕" });
  }

  const mainSc = scen.find((s) => s.main) ?? null;
  const altSc = scen.filter((s) => !s.main);
  const endLabel = (s: MapScenario) => s.pts.slice(1).map((p) => p.label).join(" → ");

  return (
    <div className="flex flex-col">
      <ZoomChart bars={all} ghost={next?.ghost} lines={lines} levels={levels} marks={marks} step={300} until={x1}
        height={height ?? 420} initialBars={Math.max(12, bars.length)} viewKey={`${symbol}|${date}`} onNeedOlder={loadOlder} label="Tahmin haritası"
        title={<>
          <span className="text-[#facc15]">VWAP</span><span className="text-[#94a3b8]">EMA20</span><span className="text-[#22d3ee]">EMA9</span>
          <span>S/D destek-direnç · POC · $ likidite · ✕ süpürme</span>
        </>} />
      <div className="flex flex-col gap-0.5 bg-[#0a0e17] px-2 py-1 font-mono text-[11.5px]">
        {mainSc && <div style={{ color: mainSc.color }}><b>━ Ana senaryo:</b> {endLabel(mainSc)}{mainSc.pct != null ? ` · hedefe değme %${mainSc.pct}` : ""}</div>}
        {!mainSc && altSc.length > 0 && <div className="text-slate-400">┄ Yön yok — {altSc.map(endLabel).join("  |  ")}</div>}
        {mainSc && altSc.length > 0 && <div className="text-slate-400">┄ İptal yolu: {altSc.map(endLabel).join("  |  ")}</div>}
        {next && next.ghost.length > 0 ? (
          <div className="text-slate-300">
            <b>Sonraki {next.ghost.length} mum (soluk):</b>{" "}
            {next.ghost.map((g, i) => (
              <span key={g.time} className={`mr-2 ${g.close >= g.open ? "text-emerald-300" : "text-rose-300"}`}>{i + 1}. {g.close >= g.open ? "▲" : "▼"} {g.close.toFixed(2)} (yükseliş %{next.upPct[i]})</span>
            ))}
            <span className="text-slate-500">· son mum: {next.what} · {next.samples} benzer örnek</span>
            <div className="text-amber-300/90">Ölçülen yön isabeti {next.hitPct != null ? `%${next.hitPct} (${next.tested} deneme)` : "—"}{next.hitPct != null && next.hitPct < 55 ? " — yazı-turaya yakın, işlem için kullanma." : ""}</div>
          </div>
        ) : <div className="text-slate-500">{next ? "Seans bitti — sonraki mum tahmini yarın açılıştan sonra." : "Sonraki mum tahmini için yeterli geçmiş mum yok."}</div>}
      </div>
    </div>
  );
}
