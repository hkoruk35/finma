"use client";

/**
 * v3.19 (2026-12-02, kullanıcı talebi) — "4H · HAFTALIK" sekmesi (Teknik Analiz'in yanında; tüm motorlar).
 * Üstte kısa / orta / uzun vade durumu (4h · günlük · haftalık) ve birleşik dönüş bölgeleri; altta 4h ve haftalık
 * etkileşimli grafikler: katman düğmeleri (EMA · Bollinger · Ichimoku · Supertrend · Fibonacci · zigzag/yapı · formasyon ·
 * destek/direnç · çapalı VWAP · hacim profili), mum sayısı seçimi, artı imleç (OHLC + RSI). Her grafiğin altında piyasa yapısı,
 * formasyonlar, setuplar, dönüş işaretleri ve seviye tablosu. Hesaplar lib/spyengine/htfTa.ts. İŞLEM TETİĞİ VERMEZ.
 */

import { useEffect, useMemo, useRef, useState } from "react";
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

const W = 980, PH = 330, VH = 46, RH = 62, MH = 46, GAP = 6, RM = 104, TOPPAD = 4;
const H = TOPPAD + PH + GAP + VH + GAP + RH + GAP + MH + 14;

function dateLbl(t: number, tf: string) {
  const p = nyParts(t);
  return tf === "1w" ? p.ymd.slice(0, 7) : `${p.ymd.slice(5)} ${nyClock(t)}`;
}

function HtfChart({ r, ov, show }: { r: TfRead; ov: Set<Ov>; show: number }) {
  const s = r.s;
  const n = s.bars.length;
  const from = Math.max(0, n - show);
  const vis = s.bars.slice(from);
  const fut = ov.has("ichi") ? 26 : 8;
  const slots = vis.length + fut;
  const cw = (W - RM) / slots;
  const x = (i: number) => (i - from) * cw + cw / 2;
  let hi = Math.max(...vis.map((b) => b.high)), lo = Math.min(...vis.map((b) => b.low));
  const incl = (v: number | null | undefined) => { if (v != null && Number.isFinite(v)) { hi = Math.max(hi, v); lo = Math.min(lo, v); } };
  if (ov.has("bb")) for (let i = from; i < n; i++) { incl(s.bbUp[i]); incl(s.bbLo[i]); }
  const pad = (hi - lo) * 0.05 || 1;
  hi += pad; lo -= pad;
  const y = (p: number) => TOPPAD + ((hi - p) / (hi - lo)) * PH;
  const pl = (vals: (number | null)[], off = 0) => vals.map((v, k) => (v == null || !Number.isFinite(v) ? null : `${x(from + k + off).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean).join(" ");
  const sl = <T,>(a: T[]) => a.slice(from, n);
  const vTop = TOPPAD + PH + GAP, rTop = vTop + VH + GAP, mTop = rTop + RH + GAP;
  const vMax = Math.max(1, ...vis.map((b) => b.volume || 0));
  const mh = sl(s.macdHist);
  const mMax = Math.max(1e-9, ...mh.map((v) => Math.abs(v)));
  const ry = (v: number) => rTop + ((100 - v) / 100) * RH;
  const lastX = x(n - 1);
  const tickEvery = Math.max(1, Math.round(vis.length / 7));
  const svgRef = useRef<SVGSVGElement>(null);
  const [hov, setHov] = useState<number | null>(null);
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const el = svgRef.current;
    if (!el) return;
    const rc = el.getBoundingClientRect();
    const vx = ((e.clientX - rc.left) / rc.width) * W;
    const i = Math.round((vx - cw / 2) / cw) + from;
    setHov(i >= from && i < n ? i : null);
  };
  const pats = ov.has("pat") ? r.patterns.slice(0, 2) : [];
  const zz = r.pivots.filter((p) => p.i >= from);
  const prevZ = r.pivots.filter((p) => p.i < from).slice(-1);
  const hb = hov != null ? s.bars[hov] : null;
  const lvls = ov.has("sr") ? r.levels.filter((l) => l.price <= hi && l.price >= lo) : [];
  const clipId = `clip${r.tf}`;
  return (
    <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full select-none" role="img" aria-label={`${r.name} grafik`} onMouseMove={onMove} onMouseLeave={() => setHov(null)}>
      <defs>
        <clipPath id={clipId}><rect x={0} y={TOPPAD} width={W - RM} height={PH} /></clipPath>
        <marker id={`ha${r.tf}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#e2e8f0" /></marker>
      </defs>
      <rect x={0} y={0} width={W} height={H} fill="#070b12" />
      <g clipPath={`url(#${clipId})`}>
        {/* hacim profili */}
        {ov.has("vp") && r.profile && (() => {
          const bins = r.profile.bins;
          const vm = Math.max(...bins.map((b) => b.v)) || 1;
          const step = bins.length > 1 ? bins[1].p - bins[0].p : 1;
          const hgt = Math.max(1, Math.abs(y(0) - y(step)) - 1);
          return bins.map((b, k) => {
            const w = (b.v / vm) * (W - RM) * 0.22;
            const inVa = b.p >= r.profile!.val && b.p <= r.profile!.vah;
            return <rect key={`vp${k}`} x={W - RM - w} y={y(b.p) - hgt / 2} width={w} height={hgt} fill={b.p === r.profile!.poc ? "#f59e0b" : inVa ? "#64748b" : "#334155"} opacity={0.35} />;
          });
        })()}
        {/* Ichimoku bulutu */}
        {ov.has("ichi") && (() => {
          const out: React.ReactNode[] = [];
          for (let i = from; i < n + 25; i++) {
            const a0 = s.spanA[i], b0 = s.spanB[i], a1 = s.spanA[i + 1], b1 = s.spanB[i + 1];
            if (a0 == null || b0 == null || a1 == null || b1 == null) continue;
            out.push(<polygon key={`ic${i}`} points={`${x(i)},${y(a0)} ${x(i + 1)},${y(a1)} ${x(i + 1)},${y(b1)} ${x(i)},${y(b0)}`} fill={a0 >= b0 ? "#22c55e" : "#ef4444"} opacity={0.12} />);
          }
          return <>{out}<polyline points={pl(sl(s.kijun))} fill="none" stroke="#c084fc" strokeWidth={1} opacity={0.8} /></>;
        })()}
        {/* Bollinger */}
        {ov.has("bb") && (
          <>
            <polyline points={pl(sl(s.bbUp))} fill="none" stroke="#60a5fa" strokeWidth={0.8} opacity={0.6} />
            <polyline points={pl(sl(s.bbLo))} fill="none" stroke="#60a5fa" strokeWidth={0.8} opacity={0.6} />
            <polyline points={pl(sl(s.bbMid))} fill="none" stroke="#60a5fa" strokeWidth={0.6} strokeDasharray="3 3" opacity={0.5} />
          </>
        )}
        {/* Fibonacci */}
        {ov.has("fib") && r.fib && r.fib.levels.map((l) => (
          <g key={`fb${l.r}`}>
            <line x1={Math.max(0, x(r.fib!.fromI))} x2={W - RM} y1={y(l.price)} y2={y(l.price)} stroke="#eab308" strokeWidth={l.r === 0.618 || l.r === 0.5 ? 0.9 : 0.6} strokeDasharray="1 3" opacity={0.7} />
            <text x={Math.max(2, x(r.fib!.fromI)) + 2} y={y(l.price) - 2} fontSize={8} fill="#ca8a04" fontFamily="monospace">{`${(l.r * 100).toFixed(1)}% ${l.price.toFixed(2)}`}</text>
          </g>
        ))}
        {/* destek / direnç */}
        {lvls.map((l, k) => (
          <line key={`lv${k}`} x1={0} x2={W - RM} y1={y(l.price)} y2={y(l.price)} stroke={l.kind === "R" ? "#f43f5e" : "#10b981"} strokeWidth={l.score >= 6 ? 1.3 : l.score >= 3 ? 0.9 : 0.6} strokeDasharray="5 3" opacity={0.6} />
        ))}
        {/* ortalamalar */}
        {ov.has("ema") && (
          <>
            <polyline points={pl(sl(s.ema20))} fill="none" stroke="#e2e8f0" strokeWidth={1.1} />
            <polyline points={pl(sl(s.ema50))} fill="none" stroke="#60a5fa" strokeWidth={1.1} />
            <polyline points={pl(sl(s.ema200))} fill="none" stroke="#fb923c" strokeWidth={1.4} />
          </>
        )}
        {ov.has("avwap") && (
          <>
            <polyline points={pl(sl(s.avwapLo))} fill="none" stroke="#34d399" strokeWidth={1} strokeDasharray="6 2" />
            <polyline points={pl(sl(s.avwapHi))} fill="none" stroke="#fb7185" strokeWidth={1} strokeDasharray="6 2" />
          </>
        )}
        {ov.has("st") && sl(s.st).map((v, k) => {
          const i = from + k;
          if (k === 0 || s.stDir[i] !== s.stDir[i - 1]) return null;
          return <line key={`st${i}`} x1={x(i - 1)} x2={x(i)} y1={y(s.st[i - 1])} y2={y(v)} stroke={s.stDir[i] > 0 ? "#22c55e" : "#ef4444"} strokeWidth={1.3} opacity={0.85} />;
        })}
        {/* mumlar */}
        {vis.map((b, k) => {
          const i = from + k;
          const col = b.close >= b.open ? "#22c55e" : "#ef4444";
          const yo = y(Math.max(b.open, b.close)), yc = y(Math.min(b.open, b.close));
          const formingBar = r.forming && i === n - 1;
          return (
            <g key={b.time} opacity={formingBar ? 0.65 : 1}>
              <line x1={x(i)} x2={x(i)} y1={y(b.high)} y2={y(b.low)} stroke={col} strokeWidth={0.9} />
              <rect x={x(i) - cw * 0.34} y={yo} width={cw * 0.68} height={Math.max(0.8, yc - yo)} fill={formingBar ? "none" : col} stroke={col} strokeWidth={formingBar ? 0.8 : 0} />
            </g>
          );
        })}
        {/* zigzag + yapı etiketleri */}
        {ov.has("zz") && (
          <>
            <polyline points={[...prevZ, ...zz].map((p) => `${x(p.i).toFixed(1)},${y(p.price).toFixed(1)}`).join(" ")} fill="none" stroke="#a78bfa" strokeWidth={1} opacity={0.7} />
            {zz.map((p) => (
              <text key={`zz${p.i}${p.hi}`} x={x(p.i)} y={p.hi ? y(p.price) - 5 : y(p.price) + 11} fontSize={8.5} textAnchor="middle" fontFamily="monospace" fontWeight={700}
                fill={p.tag === "HH" || p.tag === "HL" ? "#4ade80" : p.tag === "LH" || p.tag === "LL" ? "#f87171" : "#94a3b8"} opacity={p.tentative ? 0.6 : 1}>{p.tag}{p.tentative ? "?" : ""}</text>
            ))}
            {r.structure.event && r.structure.event.i >= from && (
              <g>
                <line x1={x(r.structure.event.i) - 30} x2={x(r.structure.event.i) + 4} y1={y(r.structure.event.level)} y2={y(r.structure.event.level)} stroke="#f0abfc" strokeWidth={1} />
                <text x={x(r.structure.event.i) - 30} y={y(r.structure.event.level) - 3} fontSize={8} fill="#f0abfc" fontFamily="monospace">{r.structure.event.kind}</text>
              </g>
            )}
          </>
        )}
        {/* formasyon çizimleri */}
        {pats.map((p: Pattern, k) => (
          <g key={`pt${k}`}>
            {p.lines.map((ln, j) => (
              <polyline key={j} points={ln.pts.map(([i, v]) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")} fill="none"
                stroke={ln.kind === "neck" ? "#facc15" : ln.kind === "shape" ? (p.dir > 0 ? "#4ade80" : p.dir < 0 ? "#f87171" : "#fbbf24") : "#38bdf8"}
                strokeWidth={ln.kind === "shape" ? 1.6 : 1.2} strokeDasharray={ln.kind === "neck" ? "6 3" : undefined} opacity={0.9} />
            ))}
            {k === 0 && (
              <>
                <line x1={lastX} x2={W - RM} y1={y(p.trigger)} y2={y(p.trigger)} stroke="#facc15" strokeWidth={1.1} strokeDasharray="4 2" />
                <line x1={lastX} x2={W - RM} y1={y(p.target)} y2={y(p.target)} stroke={p.dir >= 0 ? "#22c55e" : "#ef4444"} strokeWidth={1.2} />
                <line x1={lastX + 3} y1={y(r.price)} x2={W - RM - 4} y2={y(p.target)} stroke={p.dir >= 0 ? "#22c55e" : "#ef4444"} strokeWidth={1.4} markerEnd={`url(#ha${r.tf})`} opacity={0.75} />
              </>
            )}
          </g>
        ))}
        {/* işaretler: mum formasyonları + uyumsuzluk */}
        {ov.has("sig") && r.signals.filter((g) => g.i >= from).map((g, k) => (
          <g key={`sg${k}`}>
            {g.pts && <line x1={x(g.pts[0][0])} y1={y(g.pts[0][1])} x2={x(g.pts[1][0])} y2={y(g.pts[1][1])} stroke={g.dir > 0 ? "#4ade80" : "#f87171"} strokeWidth={1.4} strokeDasharray="3 2" />}
            {!g.pts && g.dir !== 0 && (
              <path d={g.dir > 0 ? `M${x(g.i) - 4},${y(s.bars[g.i].low) + 12} l4,-6 l4,6 z` : `M${x(g.i) - 4},${y(s.bars[g.i].high) - 12} l4,6 l4,-6 z`} fill={g.dir > 0 ? "#4ade80" : "#f87171"} />
            )}
          </g>
        ))}
      </g>
      {/* sağ etiketler */}
      {(() => {
        // etiket çakışması: fiyat etiketine ve birbirine 10 px'ten yakın olanlar yazılmaz (çizgi kalır)
        const used: number[] = [y(r.price)];
        return [...lvls].sort((u, v) => v.score - u.score).map((l, k) => {
          const yy = y(l.price);
          if (used.some((u) => Math.abs(u - yy) < 10)) return null;
          used.push(yy);
          return <text key={`lt${k}`} x={W - RM + 3} y={yy + 3} fontSize={8.5} fill={l.kind === "R" ? "#fda4af" : "#6ee7b7"} fontFamily="monospace">{`${l.kind} ${l.price.toFixed(2)} ·${l.score}`}</text>;
        });
      })()}
      {pats[0] && pats[0].target <= hi && pats[0].target >= lo && <text x={W - RM + 3} y={y(pats[0].target) - 4} fontSize={8.5} fill={pats[0].dir >= 0 ? "#86efac" : "#fca5a5"} fontFamily="monospace">{`hedef ${pats[0].target.toFixed(2)}`}</text>}
      {pats[0] && pats[0].trigger <= hi && pats[0].trigger >= lo && <text x={W - RM + 3} y={y(pats[0].trigger) - 4} fontSize={8.5} fill="#fde047" fontFamily="monospace">{`tetik ${pats[0].trigger.toFixed(2)}`}</text>}
      <line x1={0} x2={W - RM} y1={y(r.price)} y2={y(r.price)} stroke="#3b82f6" strokeWidth={0.6} opacity={0.6} />
      <rect x={W - RM + 1} y={y(r.price) - 7} width={RM - 4} height={13} fill="#2563eb" rx={2} />
      <text x={W - RM + 4} y={y(r.price) + 3} fontSize={9.5} fill="#fff" fontFamily="monospace" fontWeight={700}>{r.price.toFixed(2)}</text>
      {/* hacim */}
      {vis.map((b, k) => {
        const i = from + k;
        const h = ((b.volume || 0) / vMax) * VH;
        const rv = s.rvol[i];
        return <rect key={`v${b.time}`} x={x(i) - cw * 0.34} y={vTop + VH - h} width={cw * 0.68} height={h} fill={b.close >= b.open ? "#22c55e" : "#ef4444"} opacity={rv != null && rv >= 1.5 ? 0.95 : 0.4} />;
      })}
      <text x={W - RM + 3} y={vTop + 10} fontSize={8.5} fill="#64748b" fontFamily="monospace">hacim</text>
      {/* RSI */}
      <rect x={0} y={ry(70)} width={W - RM} height={ry(30) - ry(70)} fill="#334155" opacity={0.18} />
      <line x1={0} x2={W - RM} y1={ry(50)} y2={ry(50)} stroke="#1e293b" strokeWidth={0.8} />
      <polyline points={sl(s.rsi).map((v, k) => `${x(from + k).toFixed(1)},${ry(v).toFixed(1)}`).join(" ")} fill="none" stroke="#e879f9" strokeWidth={1.1} />
      {ov.has("sig") && r.signals.filter((g) => g.ind === "rsi" && g.pts && g.pts[0][0] >= from).map((g, k) => (
        <line key={`rd${k}`} x1={x(g.pts![0][0])} x2={x(g.pts![1][0])} y1={ry(s.rsi[g.pts![0][0]])} y2={ry(s.rsi[g.pts![1][0]])} stroke={g.dir > 0 ? "#4ade80" : "#f87171"} strokeWidth={1.3} strokeDasharray="3 2" />
      ))}
      <text x={W - RM + 3} y={rTop + 10} fontSize={8.5} fill="#e879f9" fontFamily="monospace">{`RSI ${s.rsi[n - 1].toFixed(0)}`}</text>
      <text x={W - RM + 3} y={ry(70) + 3} fontSize={7.5} fill="#475569" fontFamily="monospace">70</text>
      <text x={W - RM + 3} y={ry(30) + 3} fontSize={7.5} fill="#475569" fontFamily="monospace">30</text>
      {/* MACD */}
      <line x1={0} x2={W - RM} y1={mTop + MH / 2} y2={mTop + MH / 2} stroke="#1e293b" strokeWidth={0.8} />
      {mh.map((v, k) => {
        const h = (Math.abs(v) / mMax) * (MH / 2 - 2);
        return <rect key={`m${k}`} x={x(from + k) - cw * 0.3} y={v >= 0 ? mTop + MH / 2 - h : mTop + MH / 2} width={cw * 0.6} height={h} fill={v >= 0 ? "#22c55e" : "#ef4444"} opacity={0.55} />;
      })}
      <text x={W - RM + 3} y={mTop + 10} fontSize={8.5} fill="#64748b" fontFamily="monospace">MACD</text>
      {/* tarih ekseni */}
      {vis.map((b, k) => (k % tickEvery === 0 ? <text key={`t${b.time}`} x={x(from + k)} y={H - 3} fontSize={8} fill="#475569" textAnchor="middle" fontFamily="monospace">{dateLbl(b.time, r.tf)}</text> : null))}
      {/* artı imleç */}
      {hb && hov != null && (
        <g pointerEvents="none">
          <line x1={x(hov)} x2={x(hov)} y1={TOPPAD} y2={H - 12} stroke="#94a3b8" strokeWidth={0.6} strokeDasharray="2 2" />
          <rect x={4} y={TOPPAD + 2} width={430} height={15} fill="#0b111b" opacity={0.92} rx={2} />
          <text x={8} y={TOPPAD + 12} fontSize={9} fill="#cbd5e1" fontFamily="monospace">
            {`${dateLbl(hb.time, r.tf)}  A ${hb.open.toFixed(2)}  Y ${hb.high.toFixed(2)}  D ${hb.low.toFixed(2)}  K ${hb.close.toFixed(2)}  ${hov > 0 ? `${(((hb.close - s.bars[hov - 1].close) / s.bars[hov - 1].close) * 100).toFixed(2)}%` : ""}  RSI ${s.rsi[hov].toFixed(0)}  hac ${((hb.volume || 0) / 1e6).toFixed(1)}M`}
          </text>
        </g>
      )}
    </svg>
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
