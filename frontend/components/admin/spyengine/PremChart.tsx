"use client";

/** v3.40 — kontratın 1m prim grafiği: mumlar, canlı satış fiyatı, seviye çizgileri (limit, tetik, kâr al) ve alış işareti. Ortak etkileşimli grafik (ZoomChart). */

import { useMemo } from "react";
import { nyClock } from "@/lib/spyengine/core";
import type { PremBar } from "@/lib/spyengine/optionTrack";
import ZoomChart, { type ZLevel, type ZMark } from "@/components/admin/spyengine/ZoomChart";

export interface PremLevel { v: number; label: string; color: string; strong?: boolean; dash?: boolean }

export default function PremChart({ bars, levels, quote, trigT, until, buy, cutAt, cut, height = 260, title, focus }: {
  bars: PremBar[];
  levels: PremLevel[];
  quote?: { bid: number | null; ask: number | null } | null;
  /** tetik anı · limitin geçerli olduğu son an */
  trigT?: number | null;
  until?: number | null;
  buy?: { t: number; prem: number } | null;
  /** süre sınırı: kapatma anı · gerçekleşen kapanış */
  cutAt?: number | null;
  cut?: { t: number; prem: number } | null;
  height?: number;
  title?: string;
  /** ilk görünüm aralığı (verilmezse tüm mumlar) */
  focus?: [number, number] | null;
}) {
  const candles = useMemo(() => bars.map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume })), [bars]);
  const ask = quote?.ask != null && quote.ask > 0 ? quote.ask : null;
  const lv: ZLevel[] = [
    ...levels.map((l) => ({ price: l.v, label: l.label, color: l.color, strong: l.strong, style: (l.dash ? "dash" : "solid") as "dash" | "solid" })),
    ...(ask != null ? [{ price: ask, label: "şu an satış", color: "#f8fafc", style: "dot" as const }] : []),
  ];
  const marks: ZMark[] = [];
  if (trigT != null) marks.push({ t: trigT, pos: "above", shape: "arrowDown", color: "#fbbf24", text: "TETİK" });
  if (buy) marks.push({ t: buy.t, pos: "below", shape: "arrowUp", color: "#38bdf8", text: "ALIŞ", size: 1.6 });
  if (trigT != null && until != null) marks.push({ t: until, pos: "above", shape: "square", color: "#38bdf8", text: "limit sonu" });
  const ct = cutAt ?? cut?.t;
  if (ct != null) marks.push({ t: ct, pos: "above", shape: "circle", color: "#f59e0b", text: `${cut ? "ÇIKIŞ ÖNERİSİ" : "20. DK"} ${nyClock(ct)}` });

  if (!bars.length) return <div className="rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-6 text-center text-[12.5px] text-slate-500">Kontratın 1 dakikalık primi bekleniyor.</div>;
  return (
    <ZoomChart bars={candles} step={60} viewKey={`${title ?? "prim"}|${bars[0][0]}`} height={height} levels={lv} marks={marks} focus={focus}
      until={Math.max(until ?? 0, cutAt ?? 0) || null} label={title ?? "Kontrat primi, 1 dakikalık"}
      title={<b className="font-sans text-[12.5px] text-slate-100">{title ?? "Kontrat primi · 1m"}</b>} />
  );
}
