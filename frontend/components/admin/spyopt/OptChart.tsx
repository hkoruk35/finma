"use client";

/**
 * Bir kontratın canlı 1m prim grafiği (lightweight-charts; görünüm SPY Engine'deki prim grafiğiyle aynı).
 * Grafikler birbirine bağlıdır (Sync): birinde gezilen dakika hepsinde işaretlenir, birinde kaydırılan / yakınlaştırılan aralık hepsine geçer.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  createChart, CandlestickSeries, HistogramSeries, LineSeries, LineStyle, CrosshairMode, createSeriesMarkers,
  type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type SeriesMarker, type Time,
} from "lightweight-charts";
import { nyClock, nyParts, type Bar } from "@/lib/spyengine/core";
import { BTN, OVERLAY, useFull } from "@/components/admin/spyengine/useFull";
import { premLines } from "@/lib/spyopt/calc";

export interface OptMark { t: number; buy: boolean; text: string; /** grafikte işaretin yanında yazar (alışta adet × fiyat) */ label?: string; /** günün zirvesi */ peak?: boolean }
interface Peer { chart: IChartApi; candle: ISeriesApi<"Candlestick">; px: Map<number, number> }
/** ortak bağ: grafikler kendini buraya yazar; `lead` = farenin üzerinde olduğu grafik (yalnız o diğerlerini sürükler) */
export interface Sync { peers: Set<Peer>; lead: () => Peer | null; take: (p: Peer | null) => void }
export const createSync = (): Sync => { let lead: Peer | null = null; return { peers: new Set(), lead: () => lead, take: (p) => { lead = p; } }; };

const C = { bg: "#0a0e17", grid: "#151c28", border: "#1c2635", text: "#8b949e", up: "#22c55e", down: "#ef4444", vwap: "#facc15", e8: "#38bdf8", e20: "#f472b6" };
const NO_LINES: { px: number; text: string }[] = [];
const T = (s: number) => s as unknown as Time;

export default function OptChart({ bars, sync, marks, viewKey, height = 230, span = 90, title, label, lines = NO_LINES }: { bars: Bar[]; sync: Sync; marks: OptMark[]; viewKey: string; height?: number; /** açılışta görünen dakika; 0 = tüm mumlar */ span?: number; /** yatay çizgiler: limit fiyatları */ lines?: { px: number; text: string }[]; title: ReactNode; label: string }) {
  const box = useRef<HTMLDivElement | null>(null), host = useRef<HTMLDivElement | null>(null);
  const g = useRef<(Peer & { vol: ISeriesApi<"Histogram">; vwap: ISeriesApi<"Line">; e8: ISeriesApi<"Line">; e20: ISeriesApi<"Line">; mk: ISeriesMarkersPluginApi<Time> }) | null>(null);
  const fitted = useRef("");
  const tips = useRef(new Map<number, string[]>()), [hover, setHover] = useState<string | null>(null);
  const [full, toggleFull] = useFull(box);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { color: C.bg }, textColor: C.text, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: C.border, scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { borderColor: C.border, timeVisible: true, secondsVisible: false, rightOffset: 4, minBarSpacing: 0.3, lockVisibleTimeRangeOnResize: true, tickMarkFormatter: (t: Time, type: number) => (type < 3 ? nyParts(t as number).ymd.slice(5).split("-").reverse().join(".") : nyClock(t as number)) },
      localization: { timeFormatter: (t: Time) => `${nyClock(t as number)} ET`, priceFormatter: (p: number) => p.toFixed(2) },
    });
    const vol = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    const line = (color: string, w: 1 | 2) => chart.addSeries(LineSeries, { color, lineWidth: w, lineStyle: LineStyle.Solid, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null });
    const vwap = line(C.vwap, 2), e20 = line(C.e20, 1), e8 = line(C.e8, 1);
    const candle = chart.addSeries(CandlestickSeries, { upColor: C.up, downColor: C.down, borderUpColor: C.up, borderDownColor: C.down, wickUpColor: C.up, wickDownColor: C.down });
    const me = { chart, candle, vol, vwap, e8, e20, mk: createSeriesMarkers(candle, []), px: new Map<number, number>() };
    g.current = me;
    sync.peers.add(me);
    const enter = () => { sync.take(me); };
    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointerdown", enter);
    const others = () => [...sync.peers].filter((p) => p !== me);
    chart.subscribeCrosshairMove((p) => {
      const x = p.time != null ? tips.current.get(p.time as number) : undefined;
      setHover(x ? `${nyClock(p.time as number)} ${x.join(" · ")}` : null);
      if (sync.lead() !== me) return;
      at = p.time as number | undefined;
      place(at);
    });
    let at: number | undefined, raf = 0;
    const place = (t: number | undefined) => {
      for (const o of others()) { const v = t != null ? o.px.get(t) : undefined; if (v != null) o.chart.setCrosshairPosition(v, T(t as number), o.candle); else o.chart.clearCrosshairPosition(); }
    };
    chart.timeScale().subscribeVisibleTimeRangeChange((r) => {
      if (sync.lead() !== me || !r) return;
      for (const o of others()) { try { if (o.px.size) o.chart.timeScale().setVisibleRange(r); } catch { /* o grafikte mum yok */ } }
      // çizgi ekran konumunda kalır: aralık çizildikten sonra aynı dakikaya yeniden konur
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => { if (at != null && sync.lead() === me) place(at); }); });
    });
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("pointerenter", enter); el.removeEventListener("pointerdown", enter);
      sync.peers.delete(me); if (sync.lead() === me) sync.take(null);
      g.current = null; fitted.current = ""; chart.remove();
    };
  }, [sync]);

  useEffect(() => {
    const a = g.current;
    if (!a) return;
    a.px = new Map(bars.map((b) => [b.time, b.close]));
    a.candle.setData(bars.map((b) => ({ time: T(b.time), open: b.open, high: b.high, low: b.low, close: b.close })));
    a.vol.setData(bars.map((b) => ({ time: T(b.time), value: b.volume || 0, color: b.close >= b.open ? "rgba(34,197,94,0.35)" : "rgba(239,68,68,0.35)" })));
    const L = premLines(bars), pts = (s: (number | null)[]) => bars.flatMap((b, i) => (s[i] == null ? [] : [{ time: T(b.time), value: s[i] as number }]));
    a.vwap.setData(pts(L.vwap)); a.e8.setData(pts(L.e8)); a.e20.setData(pts(L.e20));
    a.mk.setMarkers(marks.map((m) => ({ ...m, t: Math.floor(m.t / 60) * 60 })).filter((m) => a.px.has(m.t)).sort((x, y) => x.t - y.t).map((m): SeriesMarker<Time> => ({ time: T(m.t), position: m.buy ? "belowBar" : "aboveBar", shape: m.peak ? "circle" : m.buy ? "arrowUp" : "arrowDown", color: m.peak ? "#e879f9" : m.buy ? "#38bdf8" : "#f59e0b", ...(m.peak ? { text: m.text } : m.label ? { text: m.label } : {}) })));
    tips.current = marks.reduce((x, m) => { const t = Math.floor(m.t / 60) * 60; return x.set(t, [...(x.get(t) ?? []), m.text]); }, new Map<number, string[]>());
    if (bars.length && fitted.current !== viewKey) {
      const last = bars[bars.length - 1].time;
      a.chart.timeScale().setVisibleRange({ from: T(span ? Math.max(bars[0].time, last - span * 60) : bars[0].time), to: T(last) });
      fitted.current = viewKey;
    }
  }, [bars, marks, viewKey, span]);

  const lineKey = lines.map((l) => `${l.text}${l.px}`).join("|");
  useEffect(() => {
    const a = g.current;
    if (!a) return;
    const on = lines.map((l) => a.candle.createPriceLine({ price: l.px, color: "#fbbf24", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: l.text }));
    return () => { if (g.current === a) for (const l of on) a.candle.removePriceLine(l); };
    // yalnız fiyat değişince
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineKey]);

  const zoom = (f: number) => {
    const a = g.current, ts = a?.chart.timeScale(), r = ts?.getVisibleLogicalRange();
    if (!a || !ts || !r) return;
    sync.take(a);
    ts.setVisibleLogicalRange({ from: r.to - Math.max(10, (r.to - r.from) * f), to: r.to });
  };
  const toEnd = () => { const a = g.current; if (!a) return; sync.take(a); a.chart.timeScale().scrollToRealTime(); };
  return (
    <div ref={box} className={`flex min-w-0 flex-col ${full ? OVERLAY : ""}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-y border-[#1c2635] bg-black px-2 py-1 font-mono text-[11.5px] text-slate-400">
        {title}
        <span className="ml-auto flex gap-1">
          <button type="button" onClick={() => zoom(1.5)} className={BTN} aria-label="Uzaklaştır" title="Uzaklaştır (hepsi)">−</button>
          <button type="button" onClick={() => zoom(1 / 1.5)} className={BTN} aria-label="Yakınlaştır" title="Yakınlaştır (hepsi)">+</button>
          <button type="button" onClick={toEnd} className={BTN} title="En son muma git (hepsi)">Son ⇥</button>
          <button type="button" onClick={toggleFull} className={BTN} title={full ? "Tam ekrandan çık (Esc)" : "Tam ekran"}>{full ? "✕ Kapat" : "⛶"}</button>
        </span>
      </div>
      <div className={`relative ${full ? "min-h-0 flex-1" : ""}`}>
        {hover && <div className="pointer-events-none absolute left-2 top-1.5 z-10 rounded bg-black/85 px-2 py-0.5 text-[12.5px] text-slate-100">{hover}</div>}
        <div ref={host} role="img" aria-label={label} style={full ? undefined : { height }} className={`w-full ${full ? "h-full" : ""}`} />
        {!bars.length && <div className="absolute inset-0 flex items-center justify-center text-[12.5px] text-slate-500">Bu kontratta henüz işlem yok.</div>}
      </div>
    </div>
  );
}
