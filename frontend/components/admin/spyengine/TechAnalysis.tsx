"use client";

/**
 * v3.17 (2026-12-02, kullanıcı talebi) — TEKNİK ANALİZ sekmesi (Tahmin Haritası · Geniş Harita'dan sonra).
 * 5m ve 15m iki ayrı grafik: mumlar · Bollinger (20,2) · VWAP · EMA8/20/50 · destek/direnç · senaryo çizimi (tetik/hedef/iptal) ·
 * sıkışma noktaları (BB Keltner içinde) · hacim (RVOL ≥ 1,5 vurgulu) · MACD histogramı + CMF (akıllı para).
 * Altında yön görüşü, akıllı para okuması, KIRILIM / SIKIŞMA / GERİ ÇEKİLME / AŞIRI UZAMA senaryoları ve gösterge çipleri.
 * Hesaplar lib/spyengine/techAnalysis.ts. İŞLEM TETİĞİ VERMEZ — giriş/çıkış yalnız Takip Sistemi'nden.
 */

import { useMemo } from "react";
import type { Bar } from "@/lib/spyengine/core";
import { isRthBar } from "@/lib/spyengine/core";
import { sessionAggregate } from "@/lib/spyengine/setup15";
import ZoomChart, { type ZLevel, type ZLine, type ZMark } from "@/components/admin/spyengine/ZoomChart";
import { useBarHistory } from "@/components/admin/spyengine/useBarHistory";
import { techRead, type Scenario, type TechRead } from "@/lib/spyengine/techAnalysis";

const toneCls = { bull: "border-emerald-500/50 text-emerald-300", bear: "border-rose-500/50 text-rose-300", neutral: "border-slate-600/60 text-slate-300", warn: "border-amber-400/50 text-amber-300" } as const;

function Chart({ symbol, r, show }: { symbol: string | null; r: TechRead; show: number }) {
  const step = r.tf === "15m" ? 900 : 300;
  const { bars: hist, loadOlder } = useBarHistory(symbol, "5m");
  const older = useMemo(() => {
    const first = r.s.bars[0]?.time ?? 0;
    const rth = hist.filter(isRthBar);
    return (step === 900 ? sessionAggregate(rth, 15) : rth).filter((b) => b.time < first);
  }, [hist, step, r.s.bars]);
  // eski günlerin göstergeleri yalnız çizim için; analiz (seviye / senaryo) yukarıdaki pencereden değişmeden gelir
  const s = useMemo(() => (older.length ? techRead([...older, ...r.s.bars], r.tf)?.s ?? r.s : r.s), [older, r]);
  const bars = s.bars;
  const main = r.scenarios.find((x) => x.strength !== "ZAYIF") ?? r.scenarios[0] ?? null;
  const at = (v: (number | null)[]) => bars.map((b, i) => ({ t: b.time, v: v[i] }));
  const lines: ZLine[] = [
    { pts: at(s.bbUp), color: "#3b6ea8" }, { pts: at(s.bbLo), color: "#3b6ea8" }, { pts: at(s.bbMid), color: "#3b6ea8", style: "dot" },
    { pts: at(s.vwap), color: "#f59e0b", width: 2 }, { pts: at(s.ema8), color: "#22d3ee" }, { pts: at(s.ema20), color: "#e2e8f0" }, { pts: at(s.ema50), color: "#94a3b8", style: "dash" },
    { pts: at(s.macdHist), color: "#64748b", pane: 1, hist: true, title: "MACD" },
    { pts: at(s.cmf), color: "#a78bfa", pane: 2, title: "CMF" },
  ];
  const levels: ZLevel[] = r.levels.map((l) => ({ price: l.price, label: l.kind, color: l.kind === "R" ? "#f43f5e" : "#10b981", style: l.ext ? "dash" : "dot" }));
  if (main && main.trigger != null) {
    levels.push({ price: main.trigger, label: "tetik", color: "#facc15", strong: true });
    if (main.target != null) levels.push({ price: main.target, label: "hedef", color: main.dir >= 0 ? "#22c55e" : "#ef4444", style: "solid", strong: true });
    if (main.invalid != null) levels.push({ price: main.invalid, label: "iptal", color: "#64748b", style: "dot" });
  }
  // sıkışma mumları (BB, Keltner içinde)
  const marks: ZMark[] = bars.flatMap((b, i) => (s.squeeze[i] ? [{ t: b.time, pos: "below" as const, shape: "circle" as const, color: "#ef4444", size: 0.3 }] : []));
  return (
    <ZoomChart bars={bars} lines={lines} levels={levels} marks={marks} step={step} height={420} initialBars={show} viewKey={`${symbol}|${r.tf}`} onNeedOlder={loadOlder} label={`${r.tf} teknik grafik`}
      title={<b className="font-sans text-[12.5px] text-slate-100">{r.tf}</b>} />
  );
}

function ScenarioCard({ x }: { x: Scenario }) {
  const col = x.dir > 0 ? "border-emerald-500/50 bg-emerald-500/[0.06]" : x.dir < 0 ? "border-rose-500/50 bg-rose-500/[0.06]" : "border-amber-400/50 bg-amber-400/[0.06]";
  return (
    <div className={`rounded border px-2 py-1 ${col}`}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <b className="text-[11.5px] text-slate-100">{x.title}</b>
        <span className="font-mono text-[9.5px] text-slate-400">{x.strength}{x.trigger != null ? ` · tetik ${x.trigger.toFixed(2)}` : ""}{x.target != null ? ` · hedef ${x.target.toFixed(2)}` : ""}{x.invalid != null ? ` · iptal ${x.invalid.toFixed(2)}` : ""}</span>
      </div>
      <div className="text-[10.5px] leading-snug text-slate-400">{x.text}{x.reasons.length ? ` — ${x.reasons.join(", ")}` : ""}</div>
    </div>
  );
}

function TfBlock({ symbol, r, show }: { symbol: string | null; r: TechRead | null; show: number }) {
  if (!r) return <div className="rounded border border-[#1a2433] px-3 py-8 text-center text-[12px] text-slate-500">Yeterli mum yok (en az 30).</div>;
  const v = r.verdict;
  const vc = v.dir > 0 ? "border-emerald-500/60 text-emerald-300" : v.dir < 0 ? "border-rose-500/60 text-rose-300" : "border-amber-400/60 text-amber-300";
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded border border-[#1a2433] p-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-slate-300">{r.tf}</span>
        <span className={`rounded border px-1.5 py-px font-mono text-[11px] font-black ${vc}`} title={v.reasons.join(" · ")}>{v.dir > 0 ? "▲" : v.dir < 0 ? "▼" : "◆"} {v.word} ({v.score > 0 ? "+" : ""}{v.score})</span>
        <span className="font-mono text-[10px] text-slate-500">{v.strength}</span>
        {r.squeezeBars > 0 && <span className="rounded border border-red-500/50 px-1.5 py-px font-mono text-[10px] font-bold text-red-300">SIKIŞMA {r.squeezeBars}</span>}
      </div>
      <Chart symbol={symbol} r={r} show={show} />
      <div className="flex flex-wrap gap-1">
        {r.ind.map((k) => (
          <span key={k.label} className={`rounded border bg-slate-500/[0.05] px-1.5 py-px font-mono text-[10px] ${toneCls[k.tone]}`} title={k.hint}>{k.label} <b>{k.value}</b></span>
        ))}
      </div>
      <div className={`rounded border px-2 py-1 text-[10.5px] ${r.smart.dir > 0 ? "border-emerald-500/40 text-emerald-200" : r.smart.dir < 0 ? "border-rose-500/40 text-rose-200" : "border-slate-600/50 text-slate-300"}`}>
        <b className="font-mono text-[9.5px] uppercase tracking-wider text-slate-400">Akıllı para · </b>{r.smart.text}
      </div>
      <div className="text-[10.5px] leading-snug text-slate-500">Yön gerekçesi: {v.reasons.join(" · ") || "işaretler dengede"}</div>
      <div className="flex flex-col gap-1">
        {r.scenarios.length ? r.scenarios.map((x) => <ScenarioCard key={x.key} x={x} />) : <div className="text-[10.5px] text-slate-500">Yakın kırılım / sıkışma / geri çekilme senaryosu yok — fiyat seviyeler arasında.</div>}
      </div>
    </div>
  );
}

export default function TechAnalysis({ symbol, bars5, bars15, levels, only }: { symbol: string | null; bars5: Bar[]; bars15: Bar[]; levels: { price: number; label: string }[]; only?: "5m" | "15m" }) {
  const r5 = useMemo(() => techRead(bars5.slice(-400), "5m", levels), [bars5, levels]);
  const r15 = useMemo(() => techRead(bars15.slice(-300), "15m", levels), [bars15, levels]);
  const align = r5 && r15 ? (r5.verdict.dir && r5.verdict.dir === r15.verdict.dir ? (r5.verdict.dir > 0 ? "UYUMLU ▲ YUKARI" : "UYUMLU ▼ AŞAĞI") : r5.verdict.dir && r15.verdict.dir ? "ÇELİŞKİLİ (5m ↔ 15m)" : "KARARSIZ") : null;
  return (
    <div className="flex flex-col gap-2 p-2">
      {align && (
        <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-slate-400">
          <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">5m + 15m teknik görüş</span>
          <b className={/▲/.test(align) ? "text-emerald-300" : /▼/.test(align) ? "text-rose-300" : "text-amber-300"}>{align}</b>
          <span className="text-[10px] text-slate-600">· teknik görüş — işlem tetiği Takip Sistemi&apos;nden (5m tetik + 15m teyit)</span>
        </div>
      )}
      <div className={`grid grid-cols-1 gap-2 ${only ? "" : "xl:grid-cols-2"}`}>
        {only !== "15m" && <TfBlock symbol={symbol} r={r5} show={only ? 140 : 90} />}
        {only !== "5m" && <TfBlock symbol={symbol} r={r15} show={only ? 120 : 80} />}
      </div>
      <div className="text-[10px] leading-snug text-slate-600">
        Çizgiler: VWAP sarı · EMA8 camgöbeği · EMA20 beyaz · EMA50 kesikli gri · Bollinger mavi bant · kırmızı/yeşil kesikli = direnç/destek (uzun kesik = pivot/POC gibi dış seviye) ·
        mum altındaki kırmızı noktalar = sıkışma (BB Keltner içinde) · sarı kesikli tetik, renkli hedef, gri iptal · alt panellerde MACD histogramı ve CMF (mor).
      </div>
    </div>
  );
}
