"use client";

/**
 * v3.19 (2026-12-02, kullanıcı talebi) — "4H · HAFTALIK" sekmesi (Teknik Analiz'in yanında; tüm motorlar).
 * Üstte kısa / orta / uzun vade durumu (4h · günlük · haftalık) ve birleşik dönüş bölgeleri; altta 4h ve haftalık
 * etkileşimli grafikler: katman düğmeleri (EMA · Bollinger · Ichimoku · Supertrend · Fibonacci · zigzag/yapı · formasyon ·
 * destek/direnç · çapalı VWAP · hacim profili), mum sayısı seçimi, yakınlaştırma / geçmişe kaydırma. Her grafiğin altında piyasa yapısı,
 * formasyonlar, setuplar, dönüş işaretleri ve seviye tablosu. Hesaplar lib/spyengine/htfTa.ts. İŞLEM TETİĞİ VERMEZ.
 */

import { useEffect, useMemo, useState } from "react";
import ZoomChart, { type ZLevel, type ZLine, type ZMark } from "@/components/admin/spyengine/ZoomChart";
import { fromCompact, nyClock, nyParts, type Bar } from "@/lib/spyengine/core";
import { sessionAggregate, barEnd } from "@/lib/spyengine/setup15";
import { confluence, horizons, isFormingBar, periodPivots, readTf, type Horizon, type Pattern, type Setup, type TfRead, type Zone } from "@/lib/spyengine/htfTa";
import { usePersistedState } from "@/lib/spyengine/usePersistedState";

const toneCls = { bull: "border-emerald-500/50 text-emerald-300", bear: "border-rose-500/50 text-rose-300", neutral: "border-slate-600/60 text-slate-300", warn: "border-amber-400/50 text-amber-300" } as const;
const dirCls = (d: number) => (d > 0 ? "border-emerald-500/60 text-emerald-300" : d < 0 ? "border-rose-500/60 text-rose-300" : "border-amber-400/60 text-amber-300");
const arrow = (d: number) => (d > 0 ? "▲" : d < 0 ? "▼" : "◆");
const f2 = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(2));

type Ov = "ema" | "bb" | "ichi" | "st" | "fib" | "zz" | "pat" | "sr" | "avwap" | "vp" | "sig";
const OV: { k: Ov; label: string; hint: string }[] = [
  { k: "ema", label: "EMA", hint: "EMA20 beyaz · EMA50 mavi · EMA200 turuncu" },
  { k: "bb", label: "Bollinger", hint: "Bollinger (20,2) bandı" },
  { k: "ichi", label: "Ichimoku", hint: "bulut (Senkou A/B, 26 mum ileri) + Kijun" },
  { k: "st", label: "Supertrend", hint: "ATR(10)×3 iz çizgisi" },
  { k: "fib", label: "Fibonacci", hint: "ana salınımın düzeltme / uzatma seviyeleri" },
  { k: "zz", label: "Yapı", hint: "zigzag salınımları + HH/HL/LH/LL etiketleri" },
  { k: "pat", label: "Formasyon", hint: "bulunan formasyonların çizimi, boyun / trend çizgileri" },
  { k: "sr", label: "Destek/Direnç", hint: "kümelenmiş seviyeler (sağda puan)" },
  { k: "avwap", label: "AVWAP", hint: "ana dipten (yeşil) ve ana tepeden (kırmızı) çapalı VWAP" },
  { k: "vp", label: "Hacim profili", hint: "fiyat düzeyine göre hacim (POC/VAH/VAL)" },
  { k: "sig", label: "İşaretler", hint: "mum formasyonları + uyumsuzluk çizgileri" },
];
const OV_DEFAULT: Ov[] = ["ema", "zz", "pat", "sr", "sig"];

function dateLbl(t: number, tf: string) {
  const p = nyParts(t);
  return tf === "1w" ? p.ymd.slice(0, 7) : `${p.ymd.slice(5)} ${nyClock(t)}`;
}

function HtfChart({ r, ov, show }: { r: TfRead; ov: Set<Ov>; show: number }) {
  const s = r.s;
  const bars = s.bars;
  const n = bars.length;
  const weekly = r.tf === "1w";
  const last = bars[n - 1];
  const gap = weekly ? 7 * 86400 : 4 * 3600;
  /** i = mum sırası; son mumdan sonrası (Ichimoku bulutu, formasyon uzantısı) geleceğe yazılır */
  const tOf = (i: number) => (i < n ? bars[Math.max(0, i)].time : last.time + (i - n + 1) * gap);
  const at = (v: (number | null)[]) => v.map((x, i) => ({ t: tOf(i), v: x }));
  const lines: ZLine[] = [];
  const levels: ZLevel[] = [];
  const marks: ZMark[] = [];
  if (ov.has("ema")) lines.push({ pts: at(s.ema20), color: "#e2e8f0" }, { pts: at(s.ema50), color: "#60a5fa" }, { pts: at(s.ema200), color: "#fb923c", width: 2 });
  if (ov.has("bb")) lines.push({ pts: at(s.bbUp), color: "#3b6ea8" }, { pts: at(s.bbLo), color: "#3b6ea8" }, { pts: at(s.bbMid), color: "#3b6ea8", style: "dot" });
  if (ov.has("ichi")) lines.push({ pts: at(s.spanA), color: "#166534" }, { pts: at(s.spanB), color: "#991b1b" }, { pts: at(s.kijun), color: "#c084fc" });
  if (ov.has("st")) lines.push({ pts: s.st.map((v, i) => ({ t: tOf(i), v, c: s.stDir[i] > 0 ? "#22c55e" : "#ef4444" })), color: "#22c55e", width: 2 });
  if (ov.has("avwap")) lines.push({ pts: at(s.avwapLo), color: "#34d399", style: "dash" }, { pts: at(s.avwapHi), color: "#fb7185", style: "dash" });
  if (ov.has("fib") && r.fib) for (const l of r.fib.levels) levels.push({ price: l.price, label: `Fib ${(l.r * 100).toFixed(1)}%`, color: "#ca8a04", style: "dot" });
  if (ov.has("sr")) for (const l of r.levels) levels.push({ price: l.price, label: `${l.kind} ·${l.score}`, color: l.kind === "R" ? "#f43f5e" : "#10b981", strong: l.score >= 6 });
  if (ov.has("vp") && r.profile) levels.push({ price: r.profile.poc, label: "POC", color: "#f59e0b", style: "solid" }, { price: r.profile.vah, label: "VAH", color: "#64748b", style: "dot" }, { price: r.profile.val, label: "VAL", color: "#64748b", style: "dot" });
  if (ov.has("zz")) {
    lines.push({ pts: r.pivots.map((p) => ({ t: tOf(p.i), v: p.price })), color: "#a78bfa" });
    for (const p of r.pivots) marks.push({ t: tOf(p.i), pos: p.hi ? "above" : "below", shape: "circle", size: 0.3, text: `${p.tag}${p.tentative ? "?" : ""}`, color: p.tag === "HH" || p.tag === "HL" ? "#4ade80" : p.tag === "LH" || p.tag === "LL" ? "#f87171" : "#94a3b8" });
    if (r.structure.event) marks.push({ t: tOf(r.structure.event.i), pos: "above", shape: "square", size: 0.5, color: "#f0abfc", text: r.structure.event.kind });
  }
  if (ov.has("pat")) {
    r.patterns.slice(0, 2).forEach((p: Pattern, k) => {
      for (const ln of p.lines) lines.push({ pts: ln.pts.map(([i, v]) => ({ t: tOf(i), v })), color: ln.kind === "neck" ? "#facc15" : ln.kind === "shape" ? (p.dir > 0 ? "#4ade80" : p.dir < 0 ? "#f87171" : "#fbbf24") : "#38bdf8", width: ln.kind === "shape" ? 2 : 1, style: ln.kind === "neck" ? "dash" : "solid" });
      if (k === 0) levels.push({ price: p.trigger, label: "tetik", color: "#facc15", strong: true }, { price: p.target, label: "hedef", color: p.dir >= 0 ? "#22c55e" : "#ef4444", style: "solid", strong: true });
    });
  }
  if (ov.has("sig")) {
    for (const g of r.signals) {
      if (g.pts) {
        const line = { pts: g.pts.map(([i, v]) => ({ t: tOf(i), v })), color: g.dir > 0 ? "#4ade80" : "#f87171", style: "dash" as const };
        lines.push(line);
        if (g.ind === "rsi") lines.push({ ...line, pts: g.pts.map(([i]) => ({ t: tOf(i), v: s.rsi[i] })), pane: 1 });
      } else if (g.dir !== 0) marks.push({ t: tOf(g.i), pos: g.dir > 0 ? "below" : "above", shape: g.dir > 0 ? "arrowUp" : "arrowDown", color: g.dir > 0 ? "#4ade80" : "#f87171", size: 0.7 });
    }
  }
  lines.push({ pts: at(s.rsi), color: "#e879f9", pane: 1, title: "RSI" }, { pts: at(s.macdHist), color: "#64748b", pane: 2, hist: true, title: "MACD" });
  return (
    <ZoomChart bars={bars} lines={lines} levels={levels} marks={marks} step={weekly ? 7 * 86400 : 1} axis={weekly ? "date" : "intraday"} height={520} initialBars={show}
      viewKey={`${r.tf}|${show}`} label={`${r.name} grafik`} title={<b className="font-sans text-[12.5px] text-slate-100">{r.name}</b>} />
  );
}

function SetupCard({ x }: { x: Setup }) {
  const col = x.dir > 0 ? "border-emerald-500/50 bg-emerald-500/[0.06]" : x.dir < 0 ? "border-rose-500/50 bg-rose-500/[0.06]" : "border-amber-400/50 bg-amber-400/[0.06]";
  return (
    <div className={`rounded border px-2 py-1 ${col}`}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <b className="text-[11.5px] text-slate-100">{x.title}</b>
        <span className="font-mono text-[9.5px] text-slate-400">{x.strength}{x.trigger != null ? ` · tetik ${x.trigger.toFixed(2)}` : ""}{x.target != null ? ` · hedef ${x.target.toFixed(2)}` : ""}{x.stop != null ? ` · iptal ${x.stop.toFixed(2)}` : ""}{x.rr != null ? ` · R/R ${x.rr}` : ""}</span>
      </div>
      <div className="text-[10.5px] leading-snug text-slate-400">{x.text}</div>
    </div>
  );
}

function PatternCard({ p }: { p: Pattern }) {
  const st = p.status === "TEYİTLİ" ? "border-emerald-400/60 text-emerald-300" : p.status === "BOZULDU" ? "border-slate-500/60 text-slate-400" : "border-amber-400/60 text-amber-300";
  return (
    <div className={`rounded border px-2 py-1 ${p.dir > 0 ? "border-emerald-500/40" : p.dir < 0 ? "border-rose-500/40" : "border-slate-600/50"}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <b className="text-[11.5px] text-slate-100">{arrow(p.dir)} {p.name}</b>
        <span className={`rounded border px-1 py-px font-mono text-[9px] font-bold ${st}`}>{p.status}</span>
        <span className="font-mono text-[9.5px] text-slate-400">tetik {f2(p.trigger)} · hedef {f2(p.target)} · iptal {f2(p.invalid)}</span>
      </div>
      <div className="text-[10.5px] leading-snug text-slate-400">{p.text}</div>
    </div>
  );
}

export function TfPanel({ r, ovKey }: { r: TfRead | null; ovKey: string }) {
  const [ovList, setOvList] = usePersistedState<Ov[]>(`htf_ui_ov_${ovKey}`, OV_DEFAULT);
  const [show, setShow] = usePersistedState<number>(`htf_ui_show_${ovKey}`, ovKey === "1w" ? 156 : 150);
  const ov = useMemo(() => new Set(ovList), [ovList]);
  if (!r) return <div className="rounded border border-[#1a2433] px-3 py-8 text-center text-[12px] text-slate-500">Yeterli mum yok.</div>;
  const v = r.verdict;
  const toggle = (k: Ov) => setOvList((cur) => (cur.includes(k) ? cur.filter((z) => z !== k) : [...cur, k]));
  const showOpts = r.tf === "1w" ? [52, 104, 156, 260, 520] : [60, 120, 200, 300, 500];
  const R = r.levels.filter((l) => l.kind === "R").sort((a, b) => b.price - a.price);
  const S = r.levels.filter((l) => l.kind === "S").sort((a, b) => b.price - a.price);
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded border border-[#1a2433] p-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[12px] font-black uppercase tracking-[0.14em] text-slate-200">{r.tf === "4h" ? "4H" : r.tf === "1w" ? "HAFTALIK" : "GÜNLÜK"}</span>
        <span className={`rounded border px-1.5 py-px font-mono text-[11px] font-black ${dirCls(v.dir)}`} title={v.reasons.join(" · ")}>{arrow(v.dir)} {v.word} ({v.score > 0 ? "+" : ""}{v.score})</span>
        {v.live && v.live.dir !== v.dir && (
          <span className={`rounded border border-dashed px-1.5 py-px font-mono text-[11.5px] ${dirCls(v.live.dir)}`} title="yön sözü son kapanmış mumdan verilir; oluşan mum kapanınca güncellenir">
            oluşan mum {arrow(v.live.dir)} {v.live.word.toLocaleLowerCase("tr")} ({v.live.score > 0 ? "+" : ""}{v.live.score}) · kapanışta teyit
          </span>
        )}
        <span className="font-mono text-[10px] text-slate-500">{v.strength}</span>
        {r.stage && <span className={`rounded border px-1.5 py-px font-mono text-[10px] font-bold ${r.stage.n === 2 ? "border-emerald-500/50 text-emerald-300" : r.stage.n === 4 ? "border-rose-500/50 text-rose-300" : "border-amber-400/50 text-amber-300"}`} title={r.stage.text}>EVRE {r.stage.n}</span>}
        {r.forming && <span className="font-mono text-[9.5px] text-slate-600">son mum oluşuyor (içi boş)</span>}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {OV.map((o) => (
          <button key={o.k} type="button" onClick={() => toggle(o.k)} title={o.hint}
            className={`rounded border px-1.5 py-px font-mono text-[10px] ${ov.has(o.k) ? "border-sky-400/70 bg-sky-500/15 text-sky-200" : "border-slate-700 text-slate-500 hover:text-slate-300"}`}>{o.label}</button>
        ))}
        <span className="ml-1 font-mono text-[10px] text-slate-600">mum</span>
        {showOpts.map((k) => (
          <button key={k} type="button" onClick={() => setShow(k)} className={`rounded border px-1 py-px font-mono text-[10px] ${show === k ? "border-slate-300 text-white" : "border-slate-700 text-slate-500 hover:text-slate-300"}`}>{k}</button>
        ))}
      </div>
      <HtfChart r={r} ov={ov} show={show} />
      <div className="flex flex-wrap gap-1">
        {r.chips.map((k) => (
          <span key={k.label} className={`rounded border bg-slate-500/[0.05] px-1.5 py-px font-mono text-[10px] ${toneCls[k.tone]}`} title={k.hint}>{k.label} <b>{k.value}</b></span>
        ))}
      </div>
      <div className={`rounded border px-2 py-1 text-[10.5px] ${dirCls(r.structure.trend)}`}>
        <b className="font-mono text-[9.5px] uppercase tracking-wider text-slate-400">Piyasa yapısı · </b>{r.structure.text}
      </div>
      <div className="text-[10.5px] leading-snug text-slate-500">Yön gerekçesi: {v.reasons.join(" · ") || "işaretler dengede"}{r.stage ? ` · ${r.stage.text}` : ""}{r.pos52 ? ` · 52 hafta aralığı ${r.pos52.lo.toFixed(2)}–${r.pos52.hi.toFixed(2)} (%${r.pos52.pct.toFixed(0)})` : ""}</div>

      <div className="mt-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">Formasyonlar</div>
      {r.patterns.length ? <div className="flex flex-col gap-1">{r.patterns.map((p, k) => <PatternCard key={`${p.key}${k}`} p={p} />)}</div>
        : <div className="text-[10.5px] text-slate-500">Taranan formasyonlardan (ikili/üçlü tepe-dip, OBO/TOBO, üçgen, takoz, kanal, bant, megafon, bayrak) şu an geçerli olan yok.</div>}

      <div className="mt-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">Setuplar</div>
      {r.setups.length ? <div className="flex flex-col gap-1">{r.setups.map((x, k) => <SetupCard key={`${x.key}${k}`} x={x} />)}</div>
        : <div className="text-[10.5px] text-slate-500">Yakın setup yok — fiyat seviyeler arasında.</div>}

      <div className="mt-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">Dönüş işaretleri</div>
      {r.signals.length ? (
        <div className="flex flex-col gap-0.5">
          {r.signals.slice(0, 10).map((g, k) => (
            <div key={k} className="text-[10.5px] leading-snug text-slate-400">
              <span className={`mr-1 rounded border px-1 py-px font-mono text-[9.5px] font-bold ${dirCls(g.dir)}`}>{arrow(g.dir)} {g.kind}</span>
              <span className="font-mono text-[9.5px] text-slate-600">{dateLbl(r.s.bars[g.i].time, r.tf)} · </span>{g.text}{g.strong ? " · güçlü" : ""}
            </div>
          ))}
        </div>
      ) : <div className="text-[10.5px] text-slate-500">Son mumlarda dönüş işareti yok.</div>}

      <div className="mt-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">Destek / direnç (puan = kaynak ağırlığı)</div>
      <div className="grid grid-cols-1 gap-px overflow-hidden rounded border border-[#1a2433] bg-[#1a2433] text-[10.5px]">
        {[...R, null, ...S].map((l, k) => l ? (
          <div key={k} className="flex items-center gap-2 bg-[#0b111b] px-2 py-0.5">
            <b className={`w-[64px] font-mono ${l.kind === "R" ? "text-rose-300" : "text-emerald-300"}`}>{l.kind} {l.price.toFixed(2)}</b>
            <span className="w-[52px] font-mono text-[9.5px] text-slate-500">{l.dist >= 0 ? "+" : ""}{l.dist.toFixed(2)}%</span>
            <span className="w-[34px] font-mono text-[9.5px] text-amber-300">{l.score}</span>
            <span className="truncate text-slate-400">{l.src.join(" · ")}</span>
          </div>
        ) : (
          <div key="px" className="bg-blue-600/20 px-2 py-0.5 font-mono text-[10.5px] font-bold text-blue-200">fiyat {r.price.toFixed(2)}</div>
        ))}
      </div>
    </div>
  );
}

function HorizonCard({ h }: { h: Horizon }) {
  return (
    <div className={`flex flex-col gap-0.5 rounded border px-2 py-1.5 ${dirCls(h.dir)} bg-slate-500/[0.04]`}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">{h.title}</span>
        <span className="font-mono text-[9.5px] text-slate-500">{h.tf}</span>
      </div>
      <b className="font-mono text-[13px]">{arrow(h.dir)} {h.word} <span className="text-[10.5px] font-normal text-slate-500">({h.score > 0 ? "+" : ""}{h.score})</span></b>
      <div className="text-[10.5px] leading-snug text-slate-400">{h.points.join(" · ")}</div>
      <div className="font-mono text-[10px] text-slate-500">üst seviye <b className="text-rose-300">{f2(h.up)}</b> · alt seviye <b className="text-emerald-300">{f2(h.dn)}</b></div>
    </div>
  );
}

function Zones({ zones, price }: { zones: Zone[]; price: number }) {
  if (!zones.length) return null;
  const up = zones.filter((z) => z.kind === "R"), dn = zones.filter((z) => z.kind === "S");
  const row = (z: Zone, k: number) => (
    <div key={k} className="flex items-center gap-2 bg-[#0b111b] px-2 py-0.5 text-[10.5px]" title={z.src.join(" · ")}>
      <b className={`w-[120px] font-mono ${z.kind === "R" ? "text-rose-300" : "text-emerald-300"}`}>{z.lo === z.hi ? z.mid.toFixed(2) : `${z.lo.toFixed(2)}–${z.hi.toFixed(2)}`}</b>
      <span className="w-[52px] font-mono text-[9.5px] text-slate-500">{z.dist >= 0 ? "+" : ""}{z.dist.toFixed(2)}%</span>
      <span className="w-[40px] font-mono text-[9.5px] font-bold text-amber-300">{z.score}</span>
      <span className="truncate text-slate-400">{z.src.slice(0, 8).join(" · ")}{z.src.length > 8 ? ` +${z.src.length - 8}` : ""}</span>
    </div>
  );
  return (
    <div className="flex flex-col gap-1">
      <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">Birleşik dönüş bölgeleri — 4h + günlük + haftalık seviyelerin üst üste bindiği yerler (puan yüksek = güçlü tepki beklenir)</div>
      <div className="grid grid-cols-1 gap-px overflow-hidden rounded border border-[#1a2433] bg-[#1a2433]">
        {up.map(row)}
        <div className="bg-blue-600/20 px-2 py-0.5 font-mono text-[10.5px] font-bold text-blue-200">fiyat {price.toFixed(2)}</div>
        {dn.map(row)}
      </div>
    </div>
  );
}

interface HtfData { h1: Bar[]; d1: Bar[]; w1: Bar[] }

export default function HtfAnalysis({ symbol, only }: { symbol: string; only?: "4h" | "1w" }) {
  const [data, setData] = useState<HtfData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/admin/engine/${symbol}/htfta`, { credentials: "include", cache: "no-store" });
        const j = await res.json();
        if (cancelled) return;
        if (j.ok) { setData({ h1: fromCompact(j.h1), d1: fromCompact(j.d1), w1: fromCompact(j.w1) }); setErr(null); setNow(Math.floor(Date.now() / 1000)); }
        else setErr(j.error ?? "veri alınamadı");
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
    const id = setInterval(load, 5 * 60 * 1000);
    return () => { cancelled = true; clearInterval(id); };
  }, [symbol]);
  const reads = useMemo(() => {
    if (!data) return null;
    const h4 = sessionAggregate(data.h1, 240);
    const ext = periodPivots(data.d1);
    const last4 = h4[h4.length - 1];
    const r4 = readTf(h4, "4h", ext, !!last4 && barEnd(last4.time, 240) > now);
    const ld = data.d1[data.d1.length - 1], lw = data.w1[data.w1.length - 1];
    const rd = readTf(data.d1, "1d", ext, !!ld && isFormingBar("1d", ld.time, now));
    const rw = readTf(data.w1, "1w", [], !!lw && isFormingBar("1w", lw.time, now));
    const price = r4?.price ?? rd?.price ?? rw?.price ?? 0;
    return { r4, rd, rw, hz: horizons(r4, rd, rw), zones: confluence([r4, rd, rw], price), price };
  }, [data, now]);
  if (!reads) return <div className="px-3 py-8 text-center text-[12px] text-slate-500">{err ? `4h / haftalık veri alınamadı: ${err}` : "4h / haftalık veri yükleniyor…"}</div>;
  return (
    <div className="flex flex-col gap-2 p-2">
      {!only && (
        <>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3">{reads.hz.map((h) => <HorizonCard key={h.key} h={h} />)}</div>
          <Zones zones={reads.zones} price={reads.price} />
        </>
      )}
      <div className={`grid grid-cols-1 gap-2 ${only ? "" : "2xl:grid-cols-2"}`}>
        {only !== "1w" && <TfPanel r={reads.r4} ovKey="4h" />}
        {only !== "4h" && <TfPanel r={reads.rw} ovKey="1w" />}
      </div>
      <div className="text-[10px] leading-snug text-slate-600">
        4h mumlar seans hizalı (09:30–13:30 · 13:30–16:00, yalnız normal seans); haftalık ~10 yıl, günlük ~3 yıl (orta vade + seviyeler). Veri 5 dk&apos;da bir yenilenir.
        Yön puanı: EMA20/50/200 dizilimi, EMA200, tepe-dip yapısı, MACD, RSI, Supertrend, Ichimoku, CMF, OBV (±4 ve üstü yön). Yön sözü son kapanmış
        mumdan ve histerezisle verilir (puan 1&apos;in altına dönmeden yön değişmez) — oluşan mumun farklı okuması ayrıca not edilir. Formasyonlar ATR zigzag salınımlarından;
        ölçülü hedefler kitap ölçüsüdür, garanti değildir. Bu sekme teknik görüştür — işlem tetiği yalnız Takip Sistemi&apos;nden.
      </div>
    </div>
  );
}
