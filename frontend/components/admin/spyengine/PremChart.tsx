"use client";

/** v3.40 — kontratın 1m prim grafiği: mumlar, canlı satış fiyatı, seviye çizgileri (limit, tetik, kâr al) ve alış işareti. */

import { useEffect, useRef, useState } from "react";
import { nyClock } from "@/lib/spyengine/core";
import type { PremBar } from "@/lib/spyengine/optionTrack";

export interface PremLevel { v: number; label: string; color: string; strong?: boolean; dash?: boolean }

export default function PremChart({ bars, levels, quote, trigT, until, buy, cutAt, cut, height = 260, title }: {
  bars: PremBar[];
  levels: PremLevel[];
  quote?: { bid: number | null; ask: number | null } | null;
  /** tetik anı · limitin geçerli olduğu son an — arası gölgelenir */
  trigT?: number | null;
  until?: number | null;
  buy?: { t: number; prem: number } | null;
  /** süre sınırı: kapatma anı (dikey çizgi) · gerçekleşen kapanış */
  cutAt?: number | null;
  cut?: { t: number; prem: number } | null;
  height?: number;
  title?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (!bars.length) return <div ref={box} className="rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-6 text-center text-[12.5px] text-slate-500">Kontratın 1 dakikalık primi bekleniyor.</div>;

  const narrow = w < 560;
  const R = narrow ? 112 : 150, L = 6, T = 12, B = 20;
  const t0 = bars[0][0], t1 = Math.max(bars[bars.length - 1][0] + 60, until ?? 0, cutAt ?? 0);
  const ask = quote?.ask != null && quote.ask > 0 ? quote.ask : null;
  const vals = [...bars.flatMap((b) => [b[2], b[3]]), ...levels.map((l) => l.v), ...(ask != null ? [ask] : [])];
  const hi0 = Math.max(...vals), lo0 = Math.min(...vals), pad = Math.max((hi0 - lo0) * 0.06, 0.02);
  const hi = hi0 + pad, lo = Math.max(0, lo0 - pad);
  const x = (t: number) => L + ((t - t0) / Math.max(60, t1 - t0)) * (w - R - L);
  const y = (v: number) => T + ((hi - v) / (hi - lo)) * (height - T - B);
  const cw = Math.max(1, Math.min(9, ((w - R - L) / Math.max(1, (t1 - t0) / 60)) * 0.68));

  // etiketler üst üste binmesin: fiyata göre sırala, en az 15 px aralık bırak, alta taşarsa yukarı it
  const tags = [...levels, ...(ask != null ? [{ v: ask, label: "şu an satış", color: "#f8fafc", strong: true }] : [])]
    .map((l) => ({ ...l, ly: y(l.v) })).sort((a, b) => a.ly - b.ly);
  for (let i = 1; i < tags.length; i++) tags[i].ly = Math.max(tags[i].ly, tags[i - 1].ly + 15);
  for (let i = tags.length - 1, max = height - B; i >= 0; i--) { tags[i].ly = Math.min(tags[i].ly, max); max = tags[i].ly - 15; }

  const spanMin = (t1 - t0) / 60;
  const step = [5, 10, 15, 30, 60, 90].find((s) => spanMin / s <= (narrow ? 4 : 9)) ?? 120;
  const ticks: number[] = [];
  for (let t = Math.ceil(t0 / (step * 60)) * step * 60; t < t1; t += step * 60) ticks.push(t);

  return (
    <div ref={box} className="rounded-md border border-[#1c2635] bg-[#070b12]">
      <svg width={w} height={height} role="img" aria-label={title ?? "Kontrat primi, 1 dakikalık"} style={{ display: "block", maxWidth: "100%" }}>
        {trigT != null && until != null && <rect x={x(trigT)} y={T} width={Math.max(2, x(until) - x(trigT))} height={height - T - B} fill="#38bdf8" opacity={0.12} />}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={T} y2={height - B} stroke="#141c28" />
            <text x={Math.max(16, x(t))} y={height - 6} fontSize={11} fill="#64748b" textAnchor="middle">{nyClock(t)}</text>
          </g>
        ))}
        {levels.map((l) => <line key={l.label} x1={L} x2={w - R} y1={y(l.v)} y2={y(l.v)} stroke={l.color} strokeWidth={l.strong ? 2 : 1} strokeDasharray={l.dash ? "4 4" : undefined} opacity={l.strong ? 1 : 0.6} />)}
        {bars.map(([t, o, h, lw, c]) => {
          const col = c >= o ? "#4ade80" : "#f87171", cx = x(t + 30);
          return (
            <g key={t}>
              <line x1={cx} x2={cx} y1={y(h)} y2={y(lw)} stroke={col} />
              <rect x={cx - cw / 2} y={y(Math.max(o, c))} width={cw} height={Math.max(1, Math.abs(y(o) - y(c)))} fill={col} />
            </g>
          );
        })}
        {trigT != null && <line x1={x(trigT)} x2={x(trigT)} y1={T} y2={height - B} stroke="#fbbf24" strokeDasharray="3 3" />}
        {ask != null && <line x1={L} x2={w - R} y1={y(ask)} y2={y(ask)} stroke="#f8fafc" strokeDasharray="2 3" />}
        {(cutAt ?? cut?.t) != null && (
          <g>
            <line x1={x((cutAt ?? cut?.t)!)} x2={x((cutAt ?? cut?.t)!)} y1={T} y2={height - B} stroke="#f59e0b" strokeWidth={2} />
            <text x={x((cutAt ?? cut?.t)!) - 5} y={T + 11} fontSize={12} fontWeight={700} fill="#fbbf24" textAnchor="end">{cut ? "ÇIKIŞ ÖNERİSİ" : "20. DK"} {nyClock((cutAt ?? cut?.t)!)}</text>
          </g>
        )}
        {cut && <circle cx={x(cut.t)} cy={y(cut.prem)} r={6} fill="#f59e0b" stroke="#f8fafc" strokeWidth={2} />}
        {buy && (
          <g>
            <circle cx={x(buy.t)} cy={y(buy.prem)} r={6} fill="#38bdf8" stroke="#f8fafc" strokeWidth={2} />
            <text x={Math.min(x(buy.t) + 10, w - R - 40)} y={Math.min(y(buy.prem) + 18, height - B - 4)} fontSize={12} fontWeight={700} fill="#7dd3fc">ALIŞ</text>
          </g>
        )}
        {tags.map((l) => (
          <g key={l.label}>
            <line x1={w - R} x2={w - R + 8} y1={y(l.v)} y2={l.ly} stroke={l.color} opacity={0.7} />
            <text x={w - R + 11} y={l.ly + 4} fontSize={narrow ? 11 : 12.5} fontWeight={l.strong ? 700 : 500} fill={l.color}>${l.v.toFixed(2)} {l.label}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}
