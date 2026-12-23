"use client";

/**
 * Ortak etkileşimli grafik (canlı 1m/5m ile aynı altyapı: lightweight-charts).
 * Fare tekerleği / iki parmak: yakınlaştır-uzaklaştır · sürükle: geçmişe git · düğmeler: − + ◀ ▶ Sığdır Son, "güne git", tam ekran.
 * Sola sona yaklaşıldıkça `onNeedOlder` ile arşivden daha eski mumlar istenir. Yalnız gösterim, karar üretmez.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  createChart, CandlestickSeries, HistogramSeries, LineSeries, LineStyle, CrosshairMode, createSeriesMarkers,
  type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi, type SeriesMarker, type Time,
} from "lightweight-charts";
import { nyClock, nyParts, type Bar } from "@/lib/spyengine/core";
import { BTN, OVERLAY, useFull } from "@/components/admin/spyengine/useFull";

export interface ZLine {
  /** c: nokta bazında renk (Supertrend) */
  pts: { t: number; v: number | null | undefined; c?: string }[];
  color: string;
  width?: 1 | 2 | 3 | 4;
  style?: "solid" | "dash" | "dot";
  /** noktaları da göster (senaryo / tahmin yolu) */
  dots?: boolean;
  /** alt bölme (1, 2 …); 0 = fiyat */
  pane?: number;
  /** çubuk olarak (MACD): işarete göre yeşil / kırmızı */
  hist?: boolean;
  /** fiyat ölçeğini bu çizgi de genişletsin (senaryo, koni) */
  auto?: boolean;
  /** eksende son değer etiketi */
  title?: string;
}
export interface ZLevel { price: number; label: string; color: string; style?: "solid" | "dash" | "dot"; strong?: boolean }
export interface ZMark { t: number; pos: "above" | "below"; shape: "arrowUp" | "arrowDown" | "circle" | "square"; color: string; text?: string; size?: number }

const C = { bg: "#0a0e17", grid: "#151c28", border: "#1c2635", text: "#8b949e", up: "#22c55e", down: "#ef4444" };
const T = (s: number) => s as unknown as Time;
const STYLE = { solid: LineStyle.Solid, dash: LineStyle.Dashed, dot: LineStyle.Dotted };
const dm = (t: number) => { const p = nyParts(t).ymd; return `${p.slice(8)}.${p.slice(5, 7)}`; };
const full4 = (t: number) => nyParts(t).ymd.split("-").reverse().join(".");

interface Api {
  chart: IChartApi;
  candle: ISeriesApi<"Candlestick">;
  ghost: ISeriesApi<"Candlestick">;
  vol: ISeriesApi<"Histogram">;
  space: ISeriesApi<"Line">;
  mk: ISeriesMarkersPluginApi<Time>;
  lines: (ISeriesApi<"Line"> | ISeriesApi<"Histogram">)[];
  /** çizgi düzeni (bölme / tür); değişmedikçe seriler yerinde güncellenir */
  shape: string;
  levels: IPriceLine[];
}

export interface ZoomChartProps {
  bars: Bar[];
  /** tahmin mumları (gelecek; soluk çizilir) */
  ghost?: Bar[];
  lines?: ZLine[];
  levels?: ZLevel[];
  marks?: ZMark[];
  /** mum süresi (sn) */
  step: number;
  /** eksen: gün içi saat · tarih */
  axis?: "intraday" | "date";
  /** sağa boş zaman ekle (tahmin ufku) */
  until?: number | null;
  height?: number;
  /** alt bölme yükseklik oranları */
  paneRatio?: number;
  /** ilk görünümde sağdaki kaç mum (verilmezse hepsi) */
  initialBars?: number;
  /** ilk görünüm zaman aralığı (initialBars yerine) */
  focus?: [number, number] | null;
  /** değişince görünüm baştan kurulur */
  viewKey: string;
  volume?: boolean;
  onNeedOlder?: () => void;
  title?: ReactNode;
  label?: string;
}

export default function ZoomChart({ bars, ghost, lines, levels, marks, step, axis = "intraday", until, height = 360, paneRatio = 0.18, initialBars, focus, viewKey, volume = true, onNeedOlder, title, label }: ZoomChartProps) {
  const box = useRef<HTMLDivElement | null>(null);
  const host = useRef<HTMLDivElement | null>(null);
  const api = useRef<Api | null>(null);
  const view = useRef<{ key: string; first: number; len: number } | null>(null);
  const older = useRef(onNeedOlder);
  const future = useRef(0);
  const [full, toggleFull] = useFull(box);
  const [jump, setJump] = useState("");
  useEffect(() => { older.current = onNeedOlder; }, [onNeedOlder]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const daily = axis === "date";
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { color: C.bg }, textColor: C.text, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 11, attributionLogo: false, panes: { separatorColor: C.border, separatorHoverColor: C.border } },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: C.border, scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: {
        borderColor: C.border, timeVisible: !daily, secondsVisible: false, rightOffset: 4, minBarSpacing: 0.3, lockVisibleTimeRangeOnResize: true,
        tickMarkFormatter: (t: Time, type: number) => (daily || type < 3 ? dm(t as number) : nyClock(t as number)),
      },
      localization: { timeFormatter: (t: Time) => (daily ? full4(t as number) : `${full4(t as number)} ${nyClock(t as number)} ET`), priceFormatter: (p: number) => p.toFixed(2) },
    });
    const vol = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    const space = chart.addSeries(LineSeries, { lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
    const ghostS = chart.addSeries(CandlestickSeries, { upColor: "rgba(34,197,94,0.28)", downColor: "rgba(239,68,68,0.28)", borderUpColor: C.up, borderDownColor: C.down, wickUpColor: "rgba(34,197,94,0.6)", wickDownColor: "rgba(239,68,68,0.6)", priceLineVisible: false, lastValueVisible: false });
    const candle = chart.addSeries(CandlestickSeries, { upColor: C.up, downColor: C.down, borderUpColor: C.up, borderDownColor: C.down, wickUpColor: C.up, wickDownColor: C.down });
    api.current = { chart, candle, ghost: ghostS, vol, space, mk: createSeriesMarkers(candle, []), lines: [], shape: "", levels: [] };
    chart.timeScale().subscribeVisibleLogicalRangeChange((r) => { if (r && r.from < 15 && view.current) older.current?.(); });
    return () => { api.current = null; view.current = null; chart.remove(); };
  }, [axis]);

  useEffect(() => {
    const g = api.current;
    if (!g) return;
    const ts = g.chart.timeScale();
    const keep = view.current?.key === viewKey ? ts.getVisibleLogicalRange() : null;
    const snap = (t: number) => (axis === "intraday" ? Math.floor(t / step) * step : t);

    g.candle.setData(bars.map((b) => ({ time: T(b.time), open: b.open, high: b.high, low: b.low, close: b.close })));
    g.vol.setData(volume ? bars.map((b) => ({ time: T(b.time), value: b.volume || 0, color: b.close >= b.open ? "rgba(34,197,94,0.35)" : "rgba(239,68,68,0.35)" })) : []);
    const last = bars.length ? bars[bars.length - 1].time : 0;
    g.ghost.setData((ghost ?? []).filter((b) => b.time > last).map((b) => ({ time: T(b.time), open: b.open, high: b.high, low: b.low, close: b.close })));
    const space: { time: Time }[] = [];
    // boş zaman yalnız aynı gün içinde eklenir: ertesi güne uzanan ufuk gece boyunca boş ekran yaratıyordu
    if (until != null && last && (axis !== "intraday" || nyParts(until).ymd === nyParts(last).ymd)) for (let t = snap(last) + step, n = 0; t <= until && n < 600; t += step, n++) space.push({ time: T(t) });
    g.space.setData(space);

    // seriler silinip yeniden kurulmaz (her saniye titreme / alt bölme sıfırlanması olurdu); yalnız düzen değişirse kurulur
    const drawn = (lines ?? []).filter((l) => l.pts.some((p) => p.v != null && Number.isFinite(p.v)));
    const shape = drawn.map((l) => `${l.pane ?? 0}${l.hist ? "h" : "l"}${l.auto ? "a" : ""}`).join(",");
    const rebuild = shape !== g.shape;
    if (rebuild) {
      for (const s of g.lines) g.chart.removeSeries(s);
      g.lines = [];
      g.shape = shape;
    }
    drawn.forEach((l, k) => {
      // zamanı artan ve tekil olmalı: aynı muma düşen noktalardan sonuncusu kalır
      const m = new Map<number, number>(), col = new Map<number, string>();
      for (const p of l.pts) if (p.v != null && Number.isFinite(p.v)) { m.set(snap(p.t), p.v); if (p.c) col.set(snap(p.t), p.c); }
      const data = [...m.entries()].sort((a, b) => a[0] - b[0]);
      const pane = l.pane ?? 0;
      if (l.hist) {
        const s = rebuild ? g.chart.addSeries(HistogramSeries, { lastValueVisible: false, priceLineVisible: false, title: l.title ?? "" }, pane) : g.lines[k];
        s.setData(data.map(([t, v]) => ({ time: T(t), value: v, color: v >= 0 ? "rgba(34,197,94,0.55)" : "rgba(239,68,68,0.55)" })));
        if (rebuild) g.lines.push(s);
        return;
      }
      const opts = {
        color: l.color, lineWidth: l.width ?? 1, lineStyle: STYLE[l.style ?? "solid"], pointMarkersVisible: !!l.dots,
        lastValueVisible: !!l.title, title: l.title ?? "", priceLineVisible: false, crosshairMarkerVisible: false,
        ...(pane === 0 && !l.auto ? { autoscaleInfoProvider: () => null } : {}),
      };
      const s = rebuild ? g.chart.addSeries(LineSeries, opts, pane) : g.lines[k];
      if (!rebuild) s.applyOptions(opts);
      s.setData(data.map(([t, value]) => ({ time: T(t), value, ...(col.has(t) ? { color: col.get(t) } : {}) })));
      if (rebuild) g.lines.push(s);
    });

    const lvOpts = (levels ?? []).map((l) => ({ price: l.price, color: l.color, lineWidth: (l.strong ? 2 : 1) as 1 | 2, lineStyle: STYLE[l.style ?? "dash"], axisLabelVisible: true, title: l.label }));
    while (g.levels.length > lvOpts.length) g.candle.removePriceLine(g.levels.pop()!);
    lvOpts.forEach((o, i) => { if (g.levels[i]) g.levels[i].applyOptions(o); else g.levels.push(g.candle.createPriceLine(o)); });

    const times = new Set(bars.map((b) => b.time));
    const ms: SeriesMarker<Time>[] = (marks ?? []).flatMap((m) => {
      const t = snap(m.t);
      return times.has(t) ? [{ time: T(t), position: m.pos === "above" ? "aboveBar" as const : "belowBar" as const, shape: m.shape, color: m.color, text: m.text, size: m.size ?? 1 }] : [];
    });
    ms.sort((a, b) => (a.time as number) - (b.time as number));
    g.mk.setMarkers(ms);

    // alt bölme yüksekliği yalnız kurulurken ayarlanır: kullanıcı elle büyüttüyse öyle kalır
    const panes = rebuild ? g.chart.panes() : [];
    for (let i = 1; i < panes.length; i++) { try { panes[i].setHeight(Math.round(height * paneRatio)); } catch { /* bölme sonra oturur */ } }

    if (!bars.length) return;
    // son mumdan sonraki zamanlar (senaryo / koni / tahmin mumu) — ilk görünüm hepsini göstersin
    const ahead = new Set<number>(space.map((x) => x.time as number));
    for (const l of lines ?? []) for (const p of l.pts) if (p.v != null && snap(p.t) > last) ahead.add(snap(p.t));
    for (const b of ghost ?? []) if (b.time > last) ahead.add(b.time);
    future.current = ahead.size;
    const prev = view.current?.key === viewKey ? view.current : null;
    if (prev && keep) {
      // başa eski mum eklendiyse görünüm yerinde kalsın; sağ uçtaysa yeni mumla birlikte kaysın
      const added = bars.findIndex((b) => b.time === prev.first);
      const shift = Math.max(0, added);
      const grown = bars.length - prev.len - shift;
      const atEnd = keep.to >= prev.len - 1;
      const d = shift + (atEnd && grown > 0 ? grown : 0);
      // görünüm zaten yerindeyse dokunulmaz (sürükleme / kaydırma kesilmesin)
      const cur = ts.getVisibleLogicalRange();
      if (!cur || Math.abs(cur.from - keep.from - d) > 0.01 || Math.abs(cur.to - keep.to - d) > 0.01) ts.setVisibleLogicalRange({ from: keep.from + d, to: keep.to + d });
    } else if (focus) {
      ts.setVisibleRange({ from: T(snap(focus[0])), to: T(snap(focus[1])) });
    } else if (initialBars) {
      ts.setVisibleLogicalRange({ from: bars.length - initialBars, to: bars.length + future.current + 2 });
    } else ts.fitContent();
    view.current = { key: viewKey, first: bars[0].time, len: bars.length };
  }, [bars, ghost, lines, levels, marks, step, axis, until, height, paneRatio, initialBars, focus, viewKey, volume]);

  const zoom = (f: number) => {
    const ts = api.current?.chart.timeScale(), r = ts?.getVisibleLogicalRange();
    if (!ts || !r) return;
    const span = (r.to - r.from) * f;
    ts.setVisibleLogicalRange({ from: r.to - Math.max(10, span), to: r.to });
  };
  const pan = (k: number) => {
    const ts = api.current?.chart.timeScale(), r = ts?.getVisibleLogicalRange();
    if (!ts || !r) return;
    const d = (r.to - r.from) * k;
    ts.setVisibleLogicalRange({ from: r.from + d, to: r.to + d });
  };
  const reset = () => { view.current = null; const ts = api.current?.chart.timeScale(); if (!ts) return; if (initialBars) ts.setVisibleLogicalRange({ from: bars.length - initialBars, to: bars.length + future.current + 2 }); else if (focus) ts.setVisibleRange({ from: T(focus[0]), to: T(focus[1]) }); else ts.fitContent(); if (bars.length) view.current = { key: viewKey, first: bars[0].time, len: bars.length }; };
  const goDay = (ymd: string) => {
    setJump(ymd);
    const ts = api.current?.chart.timeScale();
    if (!ts || !ymd || !bars.length) return;
    const i = bars.findIndex((b) => nyParts(b.time).ymd >= ymd);
    // istenen gün yüklü değilse önce arşivden eskisi istenir (her seçimde/tıklamada bir parça daha gelir)
    if (i <= 0 && nyParts(bars[0].time).ymd > ymd) { older.current?.(); ts.setVisibleLogicalRange({ from: 0, to: 80 }); return; }
    if (i < 0) return;
    let j = i;
    while (j + 1 < bars.length && nyParts(bars[j + 1].time).ymd === nyParts(bars[i].time).ymd) j++;
    const span = axis === "date" ? 60 : j - i + 2;
    ts.setVisibleLogicalRange({ from: i - 1, to: i + span });
  };

  return (
    <div ref={box} className={`flex min-w-0 flex-col ${full ? OVERLAY : "rounded-md border border-[#1c2635] bg-[#0a0e17]"}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#1c2635] bg-black px-2 py-1 font-mono text-[11.5px] text-slate-400">
        {title}
        <span className="ml-auto flex flex-wrap items-center gap-1">
          <input type="date" value={jump} onChange={(e) => goDay(e.target.value)} title="Güne git" aria-label="Güne git" className={`${BTN} [color-scheme:dark]`} />
          <button type="button" onClick={() => pan(-0.6)} className={BTN} title="Geçmişe kaydır">◀</button>
          <button type="button" onClick={() => pan(0.6)} className={BTN} title="İleri kaydır">▶</button>
          <button type="button" onClick={() => zoom(1.5)} className={BTN} title="Uzaklaştır">−</button>
          <button type="button" onClick={() => zoom(1 / 1.5)} className={BTN} title="Yakınlaştır">+</button>
          <button type="button" onClick={reset} className={BTN} title="İlk görünüm">Sığdır</button>
          <button type="button" onClick={() => api.current?.chart.timeScale().scrollToRealTime()} className={BTN} title="En son muma git">Son ⇥</button>
          <button type="button" onClick={toggleFull} className={BTN} title={full ? "Tam ekrandan çık (Esc)" : "Tam ekran"}>{full ? "✕" : "⛶"}</button>
        </span>
      </div>
      <div ref={host} role="img" aria-label={label ?? "Grafik"} style={full ? undefined : { height }} className={`w-full ${full ? "min-h-0 flex-1" : ""}`} />
      {!bars.length && <div className="px-2.5 py-1 text-[11.5px] text-slate-500">Mum verisi bekleniyor.</div>}
    </div>
  );
}
