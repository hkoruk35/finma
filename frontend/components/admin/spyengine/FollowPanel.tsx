"use client";

/**
 * BOGA CANLI TAKİP paneli (2026-12-24, kullanıcı talebi): sıradaki TEK adım büyük yazıyla, altında 1m/5m/15m okuması ve adım günlüğü.
 * Kararı sunucu verir (lib/spyengine/followStore.ts); burada yalnız gösterilir. Emir göndermez.
 */
import { useEffect, useRef, useState } from "react";
import { nyClock } from "@/lib/spyengine/core";
import { fmtPct, FOLLOW_CFG, type Follow, type FollowRead, type FollowStep } from "@/lib/spyengine/follow";
import type { FollowView } from "@/lib/spyengine/followStore";

const TONE: Record<FollowStep, string> = {
  HAZIRLAN: "border-[#eab308] bg-[#eab308]/10 text-[#facc15]", BEKLE: "border-[#eab308] bg-[#eab308]/10 text-[#facc15]", AL: "border-emerald-400 bg-emerald-500/20 text-emerald-200",
  TUT: "border-sky-500 bg-sky-500/10 text-sky-200", "TAŞI": "border-emerald-400 bg-emerald-500/10 text-emerald-200", SAT: "border-rose-400 bg-rose-500/20 text-rose-200",
};
const usd = (v: number | null | undefined) => (v == null ? "—" : `$${v.toFixed(2).replace(".", ",")}`);
const name = (f: { strike: number; side: string }) => `${f.strike}${f.side === "CALL" ? "C" : "P"}`;
/** AL ve SAT adımı ekranda bu kadar kalır (sn) */
const HOLD_SEC = 45;

function Reading({ r, side, vix }: { r: FollowRead; side: "CALL" | "PUT"; vix: number | null }) {
  const d = side === "CALL" ? 1 : -1;
  const cell = (v: number, up = "yukarı", dn = "aşağı", flat = "yatay") => <td className={`px-2 py-1 text-[12.5px] font-semibold ${v === 0 ? "text-slate-500" : v * d > 0 ? "text-emerald-300" : "text-rose-300"}`}>{v === 0 ? flat : v > 0 ? `▲ ${up}` : `▼ ${dn}`}</td>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[420px] text-left">
        <thead><tr className="text-[11.5px] text-slate-400">{["", "Mum", "EMA 8/20", "VWAP", "RSI"].map((h) => <th key={h} className="px-2 py-1 font-medium">{h}</th>)}</tr></thead>
        <tbody>{r.tfs.map((t) => (
          <tr key={t.tf} className="border-t border-[#1c2635]">
            <th className="px-2 py-1 text-[12.5px] font-bold text-slate-200">{t.tf}</th>{cell(t.candle)}{cell(t.ema)}{cell(t.vwap, "üstünde", "altında")}{cell(t.rsi, `yukarı ${t.rsiVal ?? ""}`, `aşağı ${t.rsiVal ?? ""}`, `kararsız ${t.rsiVal ?? ""}`)}
          </tr>))}</tbody>
      </table>
      <div className="mt-1 px-2 text-[12.5px] text-slate-300">
        VIX {vix?.toFixed(2).replace(".", ",") ?? "—"} <span className={r.vix === 0 ? "text-slate-500" : -r.vix * d > 0 ? "text-emerald-300" : "text-rose-300"}>{r.vix === 0 ? "yatay" : r.vix > 0 ? "▲ yükseliyor" : "▼ düşüyor"}</span>
        <span className="mx-2 text-slate-600">|</span>{side} yönünü onaylayan: <b className="text-slate-100">{r.yes}/{r.total}</b>
      </div>
    </div>
  );
}

export default function FollowPanel({ onAlarm }: { onAlarm?: (kind: "fired" | "imminent" | "cash", text: string) => void }) {
  const [v, setV] = useState<FollowView | null>(null);
  const [err, setErr] = useState(false);
  const told = useRef<Set<string> | null>(null), alarm = useRef(onAlarm);
  useEffect(() => { alarm.current = onAlarm; }, [onAlarm]);

  useEffect(() => {
    let alive = true, busy = false;
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const j = await (await fetch("/api/admin/spyengine/v2/follow", { credentials: "include", cache: "no-store" })).json();
        if (!alive) return;
        setErr(!j.ok);
        if (j.ok) {
          setV(j as FollowView);
          const evs = (j as FollowView).items.flatMap((f) => f.events.map((e) => ({ k: `${f.id}|${e.t}|${e.step}`, f, e })));
          if (!told.current) told.current = new Set(evs.map((x) => x.k)); // sayfa açılışında eskiler çalmaz
          for (const x of evs) {
            if (told.current.has(x.k)) continue;
            told.current.add(x.k);
            if (x.e.step === "BEKLE") continue; // tetik sesi motorda zaten çalıyor
            alarm.current?.(x.e.step === "SAT" && (x.f.out?.pct ?? 0) > 0 ? "cash" : "fired", `BOGA TAKİP · ${name(x.f)} · ${x.e.step} · ${x.e.text}`);
          }
        }
      } catch { if (alive) setErr(true); } finally { busy = false; }
    };
    void load();
    const id = setInterval(() => void load(), 2000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  if (!v) return <section className="rounded-lg border border-[#1c2635] bg-[#0a0e17] px-3 py-2 text-[12.5px] text-slate-400">BOGA Canlı Takip {err ? "okunamadı, yeniden deneniyor" : "yükleniyor…"}</section>;
  const open = v.items.filter((f) => !f.out), last = v.items.at(-1) ?? null;
  const recent = last?.out && v.now - last.out.t <= HOLD_SEC ? last : null;
  const shown: Follow[] = open.length ? open : recent ? [recent] : [];
  const warn = v.warn, side = shown[0]?.side ?? warn?.side ?? null;
  const done = v.items.filter((f) => f.out && f !== recent), read = side ? v.read[side] : null;

  return (
    <section aria-label="BOGA Canlı Takip" className="flex flex-col gap-2 rounded-lg border border-[#1c2635] bg-[#0a0e17] px-3 py-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-[15px] font-bold text-slate-100">BOGA Canlı Takip</h2>
        <span className="text-[11.5px] text-slate-400">gerçek Tradier fiyatı · emir göndermez</span>
        {(err || v.error) && <span role="alert" className="text-[12.5px] font-semibold text-amber-300">{err ? "Bağlantı koptu, yeniden deneniyor" : v.error}</span>}
      </div>

      {shown.map((f) => {
        const q = v.prem[f.occ], e = f.events.at(-1), fresh = !!e && v.now - e.t <= HOLD_SEC;
        const step: FollowStep = f.out ? "SAT" : f.phase === "BEKLE" ? "BEKLE" : fresh && e.step === "AL" ? "AL" : f.phase === "TAŞI" ? "TAŞI" : "TUT";
        const pct = f.buy && q?.bid ? q.bid / f.buy.prem - 1 : null;
        const left = Math.max(0, f.trigAt + FOLLOW_CFG.waitSec - v.now);
        return (
          <div key={f.id} role="status" className={`rounded-lg border-2 px-3 py-2 ${TONE[step]}`}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-[22px] font-extrabold leading-tight">{step}</span>
              <span className="text-[15px] font-bold">{f.side} {name(f)}</span>
              <span className="font-mono text-[15px] font-bold">{f.out ? `${usd(f.out.prem)} (${fmtPct(f.out.pct)})` : f.buy ? `${usd(q?.bid)}${pct != null ? ` (${fmtPct(pct)})` : ""}` : usd(q?.ask)}</span>
              {f.phase === "BEKLE" && <span className="text-[12.5px]">en geç {left} sn sonra alır</span>}
            </div>
            <div className="mt-0.5 text-[13px] text-slate-200">{f.say}</div>
            <div className="mt-1 flex flex-wrap gap-x-4 text-[12.5px] text-slate-300">
              <span>Tetik <b>{usd(f.trig)}</b></span><span>Dip <b>{usd(f.low)}</b></span>
              {f.buy && <><span>Alış <b>{usd(f.buy.prem)}</b></span><span>+%20 hedef <b>{usd(f.buy.prem * (1 + FOLLOW_CFG.tpPct))}</b></span></>}
              {f.buy && f.floor != null && <span>Korunan kâr <b>{usd(f.buy.prem * (1 + f.floor))}</b></span>}
            </div>
          </div>
        );
      })}
      {!shown.length && warn && (
        <div role="status" className={`rounded-lg border-2 px-3 py-2 ${TONE.HAZIRLAN}`}>
          <div className="flex flex-wrap items-center gap-x-3"><span className="text-[22px] font-extrabold leading-tight">HAZIRLAN</span><span className="text-[15px] font-bold">{warn.side} {name(warn)}</span><span className="font-mono text-[15px] font-bold">{usd(v.prem[warn.occ]?.ask)}</span></div>
          <div className="mt-0.5 text-[13px] text-slate-200">Kontrat seçildi, prim izleniyor{warn.first != null ? ` (uyarıda ${usd(warn.first)})` : ""}. 5m mum {nyClock(warn.bar + 300)}&apos;de kapanınca tetik kesinleşir.</div>
        </div>
      )}
      {!shown.length && !warn && <div className="text-[13px] text-slate-400">{v.live ? "Uyarı bekleniyor. Uyarı gelince kontratı seçip izlemeye başlar." : "Seans kapalı. Seans açılınca kendiliğinden çalışır."}</div>}

      {read && side && <Reading r={read} side={side} vix={v.vix} />}

      {v.items.length > 0 && (
        <details open={shown.length > 0} className="text-[12.5px] text-slate-300">
          <summary className="cursor-pointer font-semibold text-slate-200">Bugünün adımları ({v.items.length} işlem{done.length ? `, biten ${done.map((f) => fmtPct(f.out?.pct ?? 0)).join(" ")}` : ""})</summary>
          <ul className="mt-1 max-h-56 overflow-y-auto">
            {v.items.slice().reverse().flatMap((f) => f.events.slice().reverse().map((e) => (
              <li key={`${f.id}${e.t}${e.step}`} className="flex gap-2 border-t border-[#151c28] py-1"><span className="font-mono text-slate-400">{nyClock(e.t, true)}</span><b className="whitespace-nowrap">{name(f)} {e.step}</b><span>{e.text}</span></li>
            )))}
          </ul>
        </details>
      )}
    </section>
  );
}
