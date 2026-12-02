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
import { nyClock } from "@/lib/spyengine/core";
import { techRead, type Scenario, type TechRead } from "@/lib/spyengine/techAnalysis";

const W = 820, PH = 270, VH = 48, IH = 58, GAP = 6, RM = 92;
const H = PH + GAP + VH + GAP + IH;
const toneCls = { bull: "border-emerald-500/50 text-emerald-300", bear: "border-rose-500/50 text-rose-300", neutral: "border-slate-600/60 text-slate-300", warn: "border-amber-400/50 text-amber-300" } as const;

function Chart({ r, show }: { r: TechRead; show: number }) {
  const s = r.s;
  const n = s.bars.length;
  const from = Math.max(0, n - show);
  const idx = Array.from({ length: n - from }, (_, k) => from + k);
  const bars = idx.map((i) => s.bars[i]);
  const main = r.scenarios.find((x) => x.strength !== "ZAYIF") ?? r.scenarios[0] ?? null;
  let hi = Math.max(...bars.map((b) => b.high)), lo = Math.min(...bars.map((b) => b.low));
  for (const i of idx) { const u = s.bbUp[i], l = s.bbLo[i]; if (u != null) hi = Math.max(hi, u); if (l != null) lo = Math.min(lo, l); }
  if (main) for (const v of [main.trigger, main.target, main.invalid]) if (v != null) { hi = Math.max(hi, v); lo = Math.min(lo, v); }
  const pad = (hi - lo) * 0.04 || 0.5;
  hi += pad; lo -= pad;
  const cw = (W - RM) / Math.max(1, bars.length);
  const x = (k: number) => k * cw + cw / 2;
  const y = (p: number) => ((hi - p) / (hi - lo)) * PH;
  const line = (vals: (number | null)[]) => vals.map((v, k) => (v == null ? null : `${x(k).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean).join(" ");
  const vMax = Math.max(1, ...bars.map((b) => b.volume || 0));
  const vTop = PH + GAP;
  const iTop = vTop + VH + GAP;
  const mh = idx.map((i) => s.macdHist[i]);
  const mMax = Math.max(1e-6, ...mh.map((v) => Math.abs(v)));
  const iMid = iTop + IH / 2;
  const cmf = idx.map((i) => s.cmf[i]);
  const bbPoly = (() => {
    const upP = idx.map((i, k) => (s.bbUp[i] == null ? null : `${x(k).toFixed(1)},${y(s.bbUp[i] as number).toFixed(1)}`)).filter(Boolean);
    const loP = idx.map((i, k) => (s.bbLo[i] == null ? null : `${x(k).toFixed(1)},${y(s.bbLo[i] as number).toFixed(1)}`)).filter(Boolean).reverse();
    return [...upP, ...loP].join(" ");
  })();
  const lastX = x(bars.length - 1);
  const lvls = r.levels.filter((l) => l.price <= hi && l.price >= lo);
  const tickEvery = Math.max(1, Math.round(bars.length / 6));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${r.tf} teknik grafik`}>
      <rect x={0} y={0} width={W} height={H} fill="#070b12" />
      {/* Bollinger bandı */}
      <polygon points={bbPoly} fill="#60a5fa" opacity={0.07} />
      <polyline points={line(idx.map((i) => s.bbUp[i]))} fill="none" stroke="#60a5fa" strokeWidth={0.8} opacity={0.6} />
      <polyline points={line(idx.map((i) => s.bbLo[i]))} fill="none" stroke="#60a5fa" strokeWidth={0.8} opacity={0.6} />
      <polyline points={line(idx.map((i) => s.bbMid[i]))} fill="none" stroke="#60a5fa" strokeWidth={0.6} strokeDasharray="3 3" opacity={0.5} />
      {/* destek / direnç */}
      {lvls.map((l, k) => (
        <g key={`${l.price}${k}`}>
          <line x1={0} x2={W - RM} y1={y(l.price)} y2={y(l.price)} stroke={l.kind === "R" ? "#f43f5e" : "#10b981"} strokeWidth={l.touches >= 3 || l.ext ? 1 : 0.7} strokeDasharray={l.ext ? "6 3" : "2 3"} opacity={0.55} />
          <text x={W - RM + 3} y={y(l.price) + 3} fontSize={8.5} fill={l.kind === "R" ? "#fda4af" : "#6ee7b7"} fontFamily="monospace">{`${l.kind} ${l.price.toFixed(2)}`}</text>
        </g>
      ))}
      {/* ortalamalar */}
      <polyline points={line(idx.map((i) => s.vwap[i]))} fill="none" stroke="#f59e0b" strokeWidth={1.4} />
      <polyline points={line(idx.map((i) => s.ema8[i]))} fill="none" stroke="#22d3ee" strokeWidth={1} />
      <polyline points={line(idx.map((i) => s.ema20[i]))} fill="none" stroke="#e2e8f0" strokeWidth={1.1} />
      <polyline points={line(idx.map((i) => s.ema50[i]))} fill="none" stroke="#94a3b8" strokeWidth={0.9} strokeDasharray="4 2" />
      {/* mumlar */}
      {bars.map((b, k) => {
        const upc = b.close >= b.open;
        const col = upc ? "#22c55e" : "#ef4444";
        const yo = y(Math.max(b.open, b.close)), yc = y(Math.min(b.open, b.close));
        return (
          <g key={b.time}>
            <line x1={x(k)} x2={x(k)} y1={y(b.high)} y2={y(b.low)} stroke={col} strokeWidth={0.9} />
            <rect x={x(k) - cw * 0.33} y={yo} width={cw * 0.66} height={Math.max(0.8, yc - yo)} fill={col} />
          </g>
        );
      })}
      {/* sıkışma noktaları */}
      {idx.map((i, k) => <circle key={`q${i}`} cx={x(k)} cy={PH - 3} r={1.6} fill={s.squeeze[i] ? "#ef4444" : "#334155"} />)}
      {/* senaryo çizimi: tetik / hedef / iptal + yön oku */}
      {main && main.trigger != null && (
        <g>
          <line x1={lastX} x2={W - RM} y1={y(main.trigger)} y2={y(main.trigger)} stroke="#facc15" strokeWidth={1.2} strokeDasharray="5 3" />
          {main.target != null && <line x1={lastX} x2={W - RM} y1={y(main.target)} y2={y(main.target)} stroke={main.dir >= 0 ? "#22c55e" : "#ef4444"} strokeWidth={1.2} />}
          {main.invalid != null && <line x1={lastX} x2={W - RM} y1={y(main.invalid)} y2={y(main.invalid)} stroke="#64748b" strokeWidth={1} strokeDasharray="2 2" />}
          {main.target != null && (
            <line x1={lastX + 4} y1={y(r.price)} x2={W - RM - 6} y2={y(main.target)} stroke={main.dir >= 0 ? "#22c55e" : "#ef4444"} strokeWidth={1.6} markerEnd={`url(#arr${r.tf})`} opacity={0.8} />
          )}
          <text x={lastX + 4} y={y(main.trigger) - 3} fontSize={8.5} fill="#fde047" fontFamily="monospace">{`tetik ${main.trigger.toFixed(2)}`}</text>
          {main.target != null && <text x={W - RM + 3} y={y(main.target) - 4} fontSize={8.5} fill={main.dir >= 0 ? "#86efac" : "#fca5a5"} fontFamily="monospace">{`hedef ${main.target.toFixed(2)}`}</text>}
          {main.invalid != null && <text x={W - RM + 3} y={y(main.invalid) + 10} fontSize={8.5} fill="#94a3b8" fontFamily="monospace">{`iptal ${main.invalid.toFixed(2)}`}</text>}
        </g>
      )}
      <defs>
        <marker id={`arr${r.tf}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="#e2e8f0" />
        </marker>
      </defs>
      {/* fiyat etiketi */}
      <line x1={0} x2={W - RM} y1={y(r.price)} y2={y(r.price)} stroke="#3b82f6" strokeWidth={0.6} opacity={0.6} />
      <rect x={W - RM + 1} y={y(r.price) - 7} width={RM - 4} height={13} fill="#2563eb" rx={2} />
      <text x={W - RM + 4} y={y(r.price) + 3} fontSize={9.5} fill="#fff" fontFamily="monospace" fontWeight={700}>{r.price.toFixed(2)}</text>
      {/* hacim */}
      {bars.map((b, k) => {
        const h = ((b.volume || 0) / vMax) * VH;
        const rv = s.rvol[idx[k]];
        return <rect key={`v${b.time}`} x={x(k) - cw * 0.33} y={vTop + VH - h} width={cw * 0.66} height={h} fill={b.close >= b.open ? "#22c55e" : "#ef4444"} opacity={rv != null && rv >= 1.5 ? 0.95 : 0.4} />;
      })}
      <text x={W - RM + 3} y={vTop + 10} fontSize={8.5} fill="#64748b" fontFamily="monospace">hacim</text>
      {/* MACD hist + CMF */}
      <line x1={0} x2={W - RM} y1={iMid} y2={iMid} stroke="#1e293b" strokeWidth={0.8} />
      {mh.map((v, k) => {
        const h = (Math.abs(v) / mMax) * (IH / 2 - 2);
        return <rect key={`m${k}`} x={x(k) - cw * 0.3} y={v >= 0 ? iMid - h : iMid} width={cw * 0.6} height={h} fill={v >= 0 ? "#22c55e" : "#ef4444"} opacity={0.55} />;
      })}
      <polyline points={cmf.map((v, k) => (v == null ? null : `${x(k).toFixed(1)},${(iMid - Math.max(-1, Math.min(1, v / 0.4)) * (IH / 2 - 2)).toFixed(1)}`)).filter(Boolean).join(" ")} fill="none" stroke="#a78bfa" strokeWidth={1.2} />
      <text x={W - RM + 3} y={iTop + 10} fontSize={8.5} fill="#64748b" fontFamily="monospace">MACD</text>
      <text x={W - RM + 3} y={iTop + 22} fontSize={8.5} fill="#a78bfa" fontFamily="monospace">CMF</text>
      {/* saat ekseni */}
      {bars.map((b, k) => (k % tickEvery === 0 ? <text key={`t${b.time}`} x={x(k)} y={H - 2} fontSize={8} fill="#475569" textAnchor="middle" fontFamily="monospace">{nyClock(b.time)}</text> : null))}
    </svg>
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

function TfBlock({ r, show }: { r: TechRead | null; show: number }) {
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
      <Chart r={r} show={show} />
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

export default function TechAnalysis({ bars5, bars15, levels, only }: { bars5: Bar[]; bars15: Bar[]; levels: { price: number; label: string }[]; only?: "5m" | "15m" }) {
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
        {only !== "15m" && <TfBlock r={r5} show={only ? 140 : 90} />}
        {only !== "5m" && <TfBlock r={r15} show={only ? 120 : 80} />}
      </div>
      <div className="text-[10px] leading-snug text-slate-600">
        Çizgiler: VWAP sarı · EMA8 camgöbeği · EMA20 beyaz · EMA50 kesikli gri · Bollinger mavi bant · kırmızı/yeşil kesikli = direnç/destek (uzun kesik = pivot/POC gibi dış seviye) ·
        alt sıra noktalar kırmızı = sıkışma (BB Keltner içinde) · sağda sarı kesikli tetik, renkli hedef, gri iptal · hacimde parlak çubuk RVOL ≥ 1,5 · alt panel MACD histogramı + CMF (mor).
      </div>
    </div>
  );
}
