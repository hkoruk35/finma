"use client";

/**
 * v3.57 (2026-12-22, kullanıcı talebi) — CANLI 1m + 5m GRAFİK (Piyasa durumunun altında).
 * Her grafikte: mumlar, hacim çubukları, VWAP (seans, RTH), EMA8, EMA20, alt bölmede RSI(14).
 * İşaretler: mum formasyonları (kapanmış mumda, candlePatterns.ts — motorun kullandığı tarama), erken uyarı (⚡), giriş (CALL/PUT),
 * çıkış (motor) ve opsiyon kâr al (+%20). Göstergeler core.ts'ten — motorun kendi fonksiyonları. Yalnız gösterim, karar üretmez.
 * Zaman damgaları gerçek unix saniyesi; eksen New York saatine çevrilir.
 * 2026-12-30 (kullanıcı: "yazılar grafiği çok kirletmiş"): mumların üstünde yalnız işaret durur, yazı yalnız girişte (CALL/PUT). Açıklama fareyle gelinen
 *  mumda sol üstte ve grafiğin altındaki "Bugün" satırında.
 * 2026-12-30: SPY'da oluşan mum Tradier canlı akışıyla boyanır (spyTick.ts); her grafikte mum kapanış geri sayımı var.
 * v3.58: her grafik (ve ikisi birlikte) tam ekran olur; ayrı pencerede açılır (çoklu ekran, ?panes=live1m|live5m|livecharts).
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  createChart, CandlestickSeries, HistogramSeries, LineSeries, LineStyle, CrosshairMode, createSeriesMarkers,
  type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type SeriesMarker, type Time,
} from "lightweight-charts";
import { ema, isRthBar, nyClock, nyParts, rsi, type Bar } from "@/lib/spyengine/core";
import { detectCandlePatterns } from "@/lib/spyengine/candlePatterns";
import { BTN, OVERLAY, useFull } from "@/components/admin/spyengine/useFull";
import { liveBar, liveNow, tickFresh, watchTick } from "@/components/admin/spyengine/spyTick";
import { mergeBars, useBarHistory } from "@/components/admin/spyengine/useBarHistory";

export interface ChartMark {
  /** olay anı (sn) — işaret bu anı içeren mumda durur */
  t: number;
  kind: "warn" | /** v4.00 dirençten/destekten dönüş uyarısı (turnWarn.ts) */ "turn" | "entry" | "exit" | "tp" | /** EMA8×EMA20 kesişimi (Hunter) */ "cross";
  side: "CALL" | "PUT" | null;
  text: string;
  /** erken uyarının yanında yazan kısa açıklama */
  label?: string;
}

const C = { bg: "#0a0e17", grid: "#151c28", border: "#1c2635", text: "#8b949e", up: "#22c55e", down: "#ef4444", vwap: "#facc15", e8: "#38bdf8", e20: "#f472b6", rsi: "#a78bfa" };
const SHORT: Record<string, string> = {
  bullish_engulfing: "Yutan", bearish_engulfing: "Yutan", hammer: "Çekiç", shooting_star: "Yıldız", doji: "Doji", inside_bar: "İç mum",
  breakout_retest: "Retest", failed_breakout: "Tuzak", volume_climax: "Hacim doruğu", low_vol_break: "Sıkışma kırılımı",
};
const T = (s: number) => s as unknown as Time;
const f2 = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(2));

interface Calc {
  bars: Bar[];
  vwap: (number | null)[];
  e8: (number | null)[];
  e20: (number | null)[];
  rsi: (number | null)[];
  pats: { i: number; label: string; long: boolean; strength: number }[];
}

/** arşiv + bugünün mumları (RTH; seans açılmadıysa bugünün tüm mumları) + göstergeler. VWAP her gün sıfırlanır; EMA/RSI süreklidir. */
function calc(all: Bar[], date: string, step: number, minStrength: number, closedBefore: number): Calc {
  const closes = all.map((b) => b.close);
  const E8 = ema(closes, 8), E20 = ema(closes, 20), R = rsi(closes, 14);
  const ymd = all.map((b) => nyParts(b.time).ymd);
  const todayRth = all.some((b, i) => ymd[i] === date && isRthBar(b));
  const idx: number[] = [];
  all.forEach((b, i) => { if (ymd[i] < date ? isRthBar(b) : ymd[i] === date && (!todayRth || isRthBar(b))) idx.push(i); });
  const bars = idx.map((i) => all[i]);
  let pv = 0, vol = 0, day = "";
  const vwap = idx.map((i) => { const b = all[i]; if (ymd[i] !== day) { day = ymd[i]; pv = 0; vol = 0; } const v = b.volume || 0; pv += ((b.high + b.low + b.close) / 3) * v; vol += v; return vol > 0 ? pv / vol : null; });
  const pats: Calc["pats"] = [];
  let dayStart = 0;
  bars.forEach((b, i) => {
    if (ymd[idx[i]] !== ymd[idx[dayStart]]) dayStart = i;
    if (b.time + step > closedBefore) return; // oluşan mumda formasyon yok
    const hits = detectCandlePatterns(bars.slice(dayStart, i + 1), i - dayStart).filter((h) => h.strength >= minStrength && (step > 60 || h.key !== "doji"));
    if (!hits.length) return;
    const h = hits.reduce((a, x) => (x.strength > a.strength ? x : a));
    pats.push({ i, label: SHORT[h.key] ?? h.label, long: h.direction === "LONG", strength: h.strength });
  });
  return { bars, vwap, e8: idx.map((i) => E8[i]), e20: idx.map((i) => E20[i]), rsi: idx.map((i) => R[i]), pats };
}

const ICON: Record<ChartMark["kind"], [string, string]> = { warn: ["●", "#facc15"], turn: ["●", "#fb923c"], entry: ["●", "#94a3b8"], exit: ["■", "#f59e0b"], tp: ["●", "#4ade80"], cross: ["●", "#38bdf8"] };
/** işaretin sözlü karşılığı: fareyle gelinen mumda ve "Bugün" satırında */
const say = (m: ChartMark) => (m.kind === "warn" ? m.label ?? "erken uyarı" : m.kind === "entry" ? `${m.side ?? ""} işlem açıldı`.trim() : m.kind === "exit" ? "çıkış" : m.kind === "tp" ? `${m.text} kâr` : m.kind === "cross" ? `EMA ${m.text}` : m.text);
/** 5m olayları mum kapanışında (…:59) damgalıdır: kapanış dakikası yazılır */
const clockOf = (m: ChartMark) => nyClock(m.kind === "warn" ? m.t : Math.ceil(m.t / 60) * 60);

/** mumun kapanmasına kalan süre; akış canlıysa yeşil nokta. Son mum eskiyse (seans kapalı, arşiv) görünmez */
function Countdown({ step, last, live }: { step: number; last: number | undefined; live: boolean }) {
  const [now, setNow] = useState(0);
  useEffect(() => { const go = () => setNow(Math.floor(liveNow() / 1000)), first = setTimeout(go, 0), id = setInterval(go, 250); return () => { clearTimeout(first); clearInterval(id); }; }, []);
  if (!now || last == null || now - last >= 2 * step + 30) return null;
  const left = step - (now % step), soon = left <= 10;
  return (
    <span title={`${step === 60 ? "1m" : "5m"} mumun kapanmasına kalan süre`} className={`rounded border px-1.5 font-bold tabular-nums ${soon ? "border-amber-400 bg-amber-500/20 text-amber-200" : "border-[#2a3648] text-slate-100"}`}>
      {live && tickFresh() && <span className="mr-1 text-[#22c55e]" title="Tradier canlı akış">●</span>}Kapanış {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
    </span>
  );
}

const rsiText = (v: number | null, prev: number | null) => {
  if (v == null) return "RSI —";
  const dir = prev == null ? "" : v > prev + 0.2 ? " ▲" : v < prev - 0.2 ? " ▼" : " ▶";
  const zone = v >= 70 ? "aşırı alım" : v <= 30 ? "aşırı satım" : v >= 55 ? "alıcılar güçlü" : v <= 45 ? "satıcılar güçlü" : "dengede";
  return `RSI ${v.toFixed(0)}${dir} · ${zone}`;
};

function OneChart({ symbol, tf, all: live, date, marks, nowSec, height, tall, fill, onPopout }: {
  symbol: string; tf: "1m" | "5m"; all: Bar[]; date: string; marks: ChartMark[]; nowSec: number; height: number;
  /** ayrı pencerede: pencere yüksekliğini doldur */
  tall?: boolean;
  /** ikisi birlikte tam ekranken: kalan alanı doldur */
  fill?: boolean;
  onPopout?: () => void;
}) {
  const step = tf === "1m" ? 60 : 300;
  const box = useRef<HTMLDivElement | null>(null);
  const [full, toggleFull] = useFull(box);
  const grow = full || fill;
  const host = useRef<HTMLDivElement | null>(null);
  const ref = useRef<{ chart: IChartApi; candle: ISeriesApi<"Candlestick">; vol: ISeriesApi<"Histogram">; vwap: ISeriesApi<"Line">; e8: ISeriesApi<"Line">; e20: ISeriesApi<"Line">; rsi: ISeriesApi<"Line">; mk: ISeriesMarkersPluginApi<Time> } | null>(null);
  const fitted = useRef<string | null>(null);
  /** mum başına işaret açıklamaları ve fareyle gelinen mumun yazısı */
  const tips = useRef(new Map<number, string[]>()), [hover, setHover] = useState<string | null>(null);
  const lastBar = useRef<Bar | undefined>(undefined), paint = useRef<() => void>(() => {}), px = useRef<HTMLSpanElement | null>(null);
  const closedSlot = Math.floor(nowSec / step);
  const { bars: hist, loadOlder } = useBarHistory(symbol, tf);
  const older = useRef(loadOlder);
  useEffect(() => { older.current = loadOlder; }, [loadOlder]);
  const all = useMemo(() => mergeBars(hist, live), [hist, live]);
  const [jump, setJump] = useState("");
  const last = all.at(-1);
  const c = useMemo(() => calc(all, date, step, tf === "1m" ? 0.75 : 0.7, closedSlot * step),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all.length, all[0]?.time, last?.time, last?.close, last?.volume, date, step, closedSlot]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { color: C.bg }, textColor: C.text, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 11, attributionLogo: false, panes: { separatorColor: C.border, separatorHoverColor: "#26334a", enableResize: true } },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: C.border, scaleMargins: { top: 0.12, bottom: 0.08 } },
      // büyütünce aynı zaman aralığı kalır, mumlar büyür
      timeScale: { borderColor: C.border, minBarSpacing: 0.3, timeVisible: true, secondsVisible: false, rightOffset: 6, barSpacing: tf === "1m" ? 6 : 8, lockVisibleTimeRangeOnResize: true, tickMarkFormatter: (t: Time) => nyClock(t as number) },
      localization: { timeFormatter: (t: Time) => `${nyClock(t as number)} ET`, priceFormatter: (p: number) => p.toFixed(2) },
    });
    const noAuto = () => null;
    const vol = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    // VWAP ölçeğe katılır: fiyattan uzaklaşsa da grafikte görünür kalır
    const vwap = chart.addSeries(LineSeries, { color: C.vwap, lineWidth: 2, lastValueVisible: false, priceLineVisible: false });
    const e20 = chart.addSeries(LineSeries, { color: C.e20, lineWidth: 1, lastValueVisible: false, priceLineVisible: false, autoscaleInfoProvider: noAuto });
    const e8 = chart.addSeries(LineSeries, { color: C.e8, lineWidth: 1, lastValueVisible: false, priceLineVisible: false, autoscaleInfoProvider: noAuto });
    const candle = chart.addSeries(CandlestickSeries, { upColor: C.up, downColor: C.down, borderUpColor: C.up, borderDownColor: C.down, wickUpColor: C.up, wickDownColor: C.down, priceLineVisible: true });
    const r = chart.addSeries(LineSeries, { color: C.rsi, lineWidth: 1, priceLineVisible: false, lastValueVisible: true, priceFormat: { type: "price", precision: 0, minMove: 1 } }, 1);
    r.createPriceLine({ price: 70, color: "#ef444480", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: "" });
    r.createPriceLine({ price: 50, color: "#64748b80", lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: "" });
    r.createPriceLine({ price: 30, color: "#22c55e80", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: "" });
    try { chart.panes()[1]?.setHeight(Math.round(height * 0.22)); } catch { /* bölme sonra oturur */ }
    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => { if (range && range.from < 15 && fitted.current) older.current(); });
    chart.subscribeCrosshairMove((p) => { const t = p.time as number | undefined, x = t != null ? tips.current.get(t) : undefined; setHover(x ? `${nyClock(t as number)} ${x.join(" · ")}` : null); });
    ref.current = { chart, candle, vol, vwap, e8, e20, rsi: r, mk: createSeriesMarkers(candle, []) };
    return () => { ref.current = null; fitted.current = null; chart.remove(); };
  }, [tf, height]);

  // başlıktaki fiyat ekrana çizilmeden önce canlı değerine döner
  useLayoutEffect(() => { lastBar.current = c.bars.at(-1); paint.current(); }, [c]);

  useEffect(() => {
    const g = ref.current;
    if (!g) return;
    const { bars } = c;
    g.candle.setData(bars.map((b) => ({ time: T(b.time), open: b.open, high: b.high, low: b.low, close: b.close })));
    g.vol.setData(bars.map((b) => ({ time: T(b.time), value: b.volume || 0, color: b.close >= b.open ? "rgba(34,197,94,0.35)" : "rgba(239,68,68,0.35)" })));
    const line = (s: (number | null)[]) => bars.flatMap((b, i) => (s[i] == null ? [] : [{ time: T(b.time), value: s[i] as number }]));
    g.vwap.setData(line(c.vwap));
    g.e8.setData(line(c.e8));
    g.e20.setData(line(c.e20));
    g.rsi.setData(line(c.rsi));
    // yoklama akıştan biraz geridedir: canlı fiyat hemen yeniden işlenir, mum geri zıplamaz
    lastBar.current = bars.at(-1);
    paint.current();
    // işaretler: formasyon + olaylar, mum başına zaman sıralı
    const times = new Set(bars.map((b) => b.time));
    const ms: SeriesMarker<Time>[] = c.pats.map((p) => ({
      time: T(bars[p.i].time), position: p.long ? "belowBar" : "aboveBar", shape: p.long ? "arrowUp" : "arrowDown", size: 0.6,
      color: p.long ? "#93c5fd" : "#fda4af", 
    }));
    for (const m of marks) {
      const bt = Math.floor(m.t / step) * step;
      if (!times.has(bt)) continue;
      const call = m.side === "CALL";
      ms.push(m.kind === "cross" ? { time: T(bt), position: call ? "belowBar" : "aboveBar", shape: "circle", color: call ? "#38bdf8" : "#f472b6", size: 1 } : m.kind === "turn" ? { time: T(bt), position: call ? "belowBar" : "aboveBar", shape: "circle", color: "#fb923c", size: 1 } : m.kind === "warn" ? { time: T(bt), position: call ? "belowBar" : "aboveBar", shape: "circle", color: "#facc15", size: 0.7 }
        : m.kind === "entry" ? { time: T(bt), position: call ? "belowBar" : "aboveBar", shape: call ? "arrowUp" : "arrowDown", color: call ? "#22c55e" : "#ef4444", size: 1.6, text: m.side ?? "GİRİŞ" }
        : m.kind === "exit" ? { time: T(bt), position: call ? "aboveBar" : "belowBar", shape: "square", color: "#f59e0b", size: 1 }
        : { time: T(bt), position: call ? "aboveBar" : "belowBar", shape: "circle", color: "#4ade80", size: 1 });
    }
    const tip = new Map<number, string[]>(), put = (t: number, x: string) => tip.set(t, [...(tip.get(t) ?? []), x]);
    for (const m of marks) put(Math.floor(m.t / step) * step, `${ICON[m.kind][0]} ${say(m)}`);
    for (const p of c.pats) put(bars[p.i].time, `${p.long ? "▲" : "▼"} ${p.label} mumu`);
    tips.current = tip;
    ms.sort((a, b) => (a.time as number) - (b.time as number));
    g.mk.setMarkers(ms);
    // arşiv geldikten sonra ilk görünüm bir kez daha kurulur (bugün ekranda)
    const key = `${date}|${tf}|${hist.length ? 1 : 0}`;
    if (bars.length && fitted.current !== key) {
      // yalnız seans mumları var: saatle değil mum sayısıyla kurulur, açılışta dünün sonu da görünür (1m ≈ 2 saat, 5m ≈ 1 seans)
      g.chart.timeScale().setVisibleLogicalRange({ from: bars.length - (tf === "1m" ? 120 : 78), to: bars.length + 5 });
      fitted.current = key;
    }
  }, [c, marks, step, tf, date, hist.length]);

  // SPY: oluşan mum Tradier akışıyla saniyede birkaç kez boyanır (yalnız gösterim)
  useEffect(() => {
    if (symbol !== "SPY") return;
    paint.current = () => {
      const g = ref.current, b = liveBar(lastBar.current, step as 60 | 300);
      if (!g || !b) return;
      // çizilmiş son mumdan eskiyse kütüphane hata verir
      try { g.candle.update({ time: T(b.time), open: b.open, high: b.high, low: b.low, close: b.close }); } catch { return; }
      if (px.current) px.current.textContent = `${nyClock(b.time)} · K ${f2(b.close)}`;
    };
    const off = watchTick(() => paint.current());
    return () => { off(); paint.current = () => {}; };
  }, [symbol, step]);

  const zoom = (f: number) => {
    const ts = ref.current?.chart.timeScale(), r = ts?.getVisibleLogicalRange();
    if (ts && r) ts.setVisibleLogicalRange({ from: r.to - Math.max(10, (r.to - r.from) * f), to: r.to });
  };
  const goDay = (day: string) => {
    setJump(day);
    const ts = ref.current?.chart.timeScale(), bars = c.bars;
    if (!ts || !day || !bars.length) return;
    const i = bars.findIndex((b) => nyParts(b.time).ymd >= day);
    if (i <= 0 && nyParts(bars[0].time).ymd > day) { older.current(); ts.setVisibleLogicalRange({ from: 0, to: 80 }); return; }
    if (i >= 0) ts.setVisibleLogicalRange({ from: i - 1, to: i + (tf === "1m" ? 392 : 80) });
  };

  const n = c.bars.length, lb = c.bars[n - 1];
  const lastPat = c.pats.at(-1);
  return (
    <div ref={box} className={`flex min-w-0 flex-col ${full ? OVERLAY : `rounded-md border border-[#1c2635] bg-[#0a0e17] ${fill ? "min-h-0 flex-1" : ""}`}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-[#1c2635] px-2.5 py-1 font-mono text-[11.5px] text-slate-400">
        <b className="font-sans text-[12.5px] text-slate-100">{tf} canlı</b>
        <Countdown step={step} last={lb?.time} live={symbol === "SPY"} />
        {lb && <span ref={px}>{`${nyClock(lb.time)} · K ${f2(lb.close)}`}</span>}
        <span style={{ color: C.vwap }}>VWAP {f2(c.vwap[n - 1])}</span>
        <span style={{ color: C.e8 }}>EMA8 {f2(c.e8[n - 1])}</span>
        <span style={{ color: C.e20 }}>EMA20 {f2(c.e20[n - 1])}</span>
        <span style={{ color: C.rsi }}>{rsiText(c.rsi[n - 1] ?? null, c.rsi[n - 2] ?? null)}</span>
        {lastPat && <span className={lastPat.long ? "text-sky-300" : "text-rose-300"}>son formasyon {lastPat.label} {lastPat.long ? "▲" : "▼"} ({nyClock(c.bars[lastPat.i].time)})</span>}
        {!fill && (
          <span className="ml-auto flex gap-1">
            <input type="date" value={jump} onChange={(e) => goDay(e.target.value)} title="Güne git" aria-label="Güne git" className={`${BTN} [color-scheme:dark]`} />
            <button type="button" onClick={() => zoom(1.5)} className={BTN} title="Uzaklaştır">−</button>
            <button type="button" onClick={() => zoom(1 / 1.5)} className={BTN} title="Yakınlaştır">+</button>
            <button type="button" onClick={() => ref.current?.chart.timeScale().scrollToRealTime()} className={BTN} title="En son muma git">Son ⇥</button>
            <button type="button" onClick={toggleFull} className={BTN} title={full ? "Tam ekrandan çık (Esc)" : `${tf} grafiğini tam ekran yap`}>{full ? "✕ Kapat" : "⛶ Tam ekran"}</button>
            {onPopout && !full && <button type="button" onClick={onPopout} className={BTN} title={`${tf} grafiğini ayrı pencerede aç (çoklu ekran)`}>⧉</button>}
          </span>
        )}
      </div>
      <div className={`relative ${grow ? "flex min-h-0 flex-1 flex-col" : ""}`}>
      {hover && <div className="pointer-events-none absolute left-2 top-1.5 z-10 max-w-[80%] rounded bg-black/85 px-2 py-0.5 text-[12.5px] text-slate-100">{hover}</div>}
      <div ref={host} style={grow ? undefined : { height: tall ? `max(${height}px, calc(100vh - 230px))` : height }} className={`w-full ${grow ? "min-h-0 flex-1" : ""}`} />
      </div>
      {n === 0 && <div className="px-2.5 py-1 text-[11.5px] text-slate-500">Bugünün mumu henüz yok.</div>}
    </div>
  );
}

export type ChartPane = "livecharts" | "live1m" | "live5m";

export default function LiveCharts({ symbol, m1, m5, date, marks, nowSec, only, tall, onPopout, legend, height = 340 }: {
  symbol: string; m1: Bar[]; m5: Bar[]; date: string | null; marks: ChartMark[]; nowSec: number;
  /** çoklu ekran penceresinde yalnız bir grafik */
  only?: "1m" | "5m";
  tall?: boolean;
  onPopout?: (k: ChartPane) => void;
  /** grafik yüksekliği (px) */
  height?: number;
  /** alttaki açıklama satırının yerine (Hunter) */
  legend?: ReactNode;
}) {
  const box = useRef<HTMLElement | null>(null);
  const [full, toggleFull] = useFull(box);
  if (!date || (!m1.length && !m5.length)) return null;
  const chart = (tf: "1m" | "5m") => (
    <OneChart key={`${symbol}${tf}`} symbol={symbol} tf={tf} all={tf === "1m" ? m1 : m5} date={date} marks={marks} nowSec={nowSec} height={height} tall={tall} fill={full}
      onPopout={onPopout ? () => onPopout(tf === "1m" ? "live1m" : "live5m") : undefined} />
  );
  // uyarısı olmayan sayfada (Hunter) işlemler zaten kendi listesinde yazar
  const events = !only && marks.some((m) => m.kind === "warn" || m.kind === "turn") ? marks.filter((m) => m.kind !== "cross" && nyParts(m.t).ymd === date).sort((a, b) => b.t - a.t).slice(0, 5) : [];
  return (
    <section ref={box} className={`flex flex-col gap-1 ${full ? OVERLAY : ""}`}>
      {!only && (
        <div className="flex items-center justify-end gap-1">
          <button type="button" onClick={toggleFull} className={BTN} title={full ? "Tam ekrandan çık (Esc)" : "1m ve 5m grafikleri birlikte tam ekran yap"}>{full ? "✕ Kapat (Esc)" : "⛶ İkisi tam ekran"}</button>
          {onPopout && !full && <button type="button" onClick={() => onPopout("livecharts")} className={BTN} title="İki grafiği ayrı pencerede aç (çoklu ekran)">⧉ Ayrı pencere</button>}
        </div>
      )}
      <div className={only ? "flex flex-col" : `grid grid-cols-1 gap-1.5 xl:grid-cols-2 ${full ? "min-h-0 flex-1 auto-rows-fr" : ""}`}>
        {only ? chart(only) : <>{chart("1m")}{chart("5m")}</>}
      </div>
      {events.length > 0 && <div className="flex flex-wrap gap-x-4 gap-y-0.5 px-1 text-[12.5px] text-slate-300">
        <b className="text-slate-100">Bugün</b>
        {events.map((m, i) => <span key={i}><span className="font-mono text-slate-400">{clockOf(m)}</span> <b style={{ color: ICON[m.kind][1] }}>{ICON[m.kind][0]}</b> {say(m)}</span>)}
      </div>}
      {legend ?? <div className="flex flex-wrap gap-x-4 gap-y-0.5 px-1 text-[11.5px] text-slate-500">
        <span><b className="text-[#facc15]">●</b> erken uyarı</span>
        {symbol === "SPY" && <span><b className="text-[#fb923c]">●</b> dönüş uyarısı</span>}
        <span><b className="text-emerald-400">▲ CALL</b> / <b className="text-rose-400">▼ PUT</b> işlem</span>
        <span><b className="text-amber-400">■</b> çıkış</span>
        <span><b className="text-green-400">●</b> +%20 kâr</span>
        <span><b className="text-sky-300">▴</b>/<b className="text-rose-300">▾</b> mum formasyonu</span>
        <span>Açıklama için işaretin üstüne gel</span>
      </div>}
    </section>
  );
}
