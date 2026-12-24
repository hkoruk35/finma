"use client";

/** v3.67 — Günün tarzı ve beklenen yoldan kalan (tracker.ts dayRoom). Bilgi satırı; kararı motor verir. */

import { TRACK_ROOM_FROM } from "@/lib/spyengine/dayStyle";
import type { TrackRead } from "@/lib/spyengine/tracker";

const CLS = { "HAREKETLİ": "text-emerald-300", TREND: "text-emerald-300", "SAKİN": "text-amber-300" } as const;
const f1 = (v: number) => v.toFixed(1).replace(".", ",");

export default function DayStyleStrip({ t }: { t: TrackRead | null }) {
  // 09:45 kapanışından önce açılış hacmi eksik — tarz henüz söylenmez
  const early = (t?.current?.min ?? 0) < 585;
  const room = early ? null : t?.dayRoom;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-[#1c2635] bg-[#0b1019] px-3 py-2 text-[12.5px] text-slate-300">
      <span className="font-semibold text-slate-200">Günün tarzı</span>
      {!room ? <span className="text-slate-400">{t && t.date < TRACK_ROOM_FROM ? "24 Aralık seansından itibaren uygulanır" : early ? "09:45'te belli olur (açılış hacmi, vadeli, gap, VIX)" : "vadeli/VIX verisi yok — bu gün kural uygulanmıyor"}</span> : <>
        <b className={CLS[room.style]}>{room.style === "TREND" ? "TREND GÜNÜ" : room.style}</b>
        {room.signs.map((s, i) => <span key={i} className={s.ok ? "text-emerald-300" : "text-slate-400"}>{s.ok ? "✓" : "–"} {s.text}</span>)}
        <span>Beklenen yol <b className="font-mono text-slate-100">{f1(room.exp)}</b> puan · {room.side} yönünde kalan <b className={`font-mono ${room.left <= 0 ? "text-rose-300" : "text-slate-100"}`}>{f1(Math.max(0, room.left))}</b></span>
        <span className="text-slate-400">{room.style === "SAKİN" ? "Kalan yol stop riskinden azsa girilmez" : "Momentum girişleri açık"}</span>
      </>}
    </div>
  );
}
