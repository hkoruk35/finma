"use client";

/**
 * v3.17 (2026-12-02) — KONTRAT PANELİ: vade merdiveni (0 · 3 · 7 · 14 · 21 · 30 DTE) + OTM5 → ITM2 strike seçimi (Greeks) +
 * pahalı kontrat uyarısı + strike bazlı kontrat takibi. Yön/giriş vermez: bağlam Takip Sistemi'nin pozisyonu, HAZIR kurulumu ya da
 * 15m yönüdür (tracker.ts). 0DTE satırı 12:00'ye kadar 0DTE işlemi olmadıysa kapalı görünür (motor kuralı).
 * Zincir: /api/admin/engine/{SEMBOL}/optladder (Yahoo, 60 sn önbellek; gecikmeli olabilir). Zincir yoksa model (gerçekleşen oynaklık).
 */

import { useEffect, useMemo, useState } from "react";
import type { Bar } from "@/lib/spyengine/core";
import { nyParts } from "@/lib/spyengine/core";
import type { OptionLadder } from "@/lib/spyengine/optionFetch";
import { contractNow, pickContract, realizedVol, type OptSide, type PickResult } from "@/lib/spyengine/optionPick";
import { dteLabel, type TrackCfg, type TrackRead, type TrackTrade } from "@/lib/spyengine/tracker";
import { usePersistedState } from "@/lib/spyengine/usePersistedState";

const f2 = (v: number) => v.toFixed(2);
const pct = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(Math.round(v * 100))}`;

interface Ctx { side: OptSide; entry: number; stop: number; kind: string }

/** Takip Sistemi bağlamı: açık pozisyon › HAZIR kurulum › 15m yönü (tetik bekleniyor) */
function contextOf(r: TrackRead | null, C: TrackCfg): Ctx | null {
  const cur = r?.current;
  if (!cur || cur.pre) return null;
  if (cur.pos) return { side: cur.pos.side, entry: cur.pos.entry, stop: cur.pos.stop === cur.pos.entry ? cur.pos.entry - (cur.pos.side === "CALL" ? 1 : -1) * Math.abs(cur.pos.h1 - cur.pos.entry) / C.h1R : cur.pos.stop, kind: `AÇIK ${cur.pos.side}` };
  if (r?.armed && r.armed.stop != null) return { side: r.armed.side, entry: r.armed.trigger, stop: r.armed.stop, kind: `HAZIR ${r.armed.side} (tetik ${f2(r.armed.trigger)})` };
  const d = cur.side15 || cur.dir;
  if (!d || !cur.atr5) return null;
  const side: OptSide = d > 0 ? "CALL" : "PUT";
  const rPts = Math.max(C.minStopPts, C.minStopAtr5 * cur.atr5, cur.atr5 * 1.2);
  return { side, entry: cur.price, stop: cur.price - d * rPts, kind: `15m ${d > 0 ? "▲" : "▼"} · ${side} tarafı (tetik bekleniyor — stop ≈ 1,2 ATR5 varsayımı)` };
}

export default function ContractPanel({
  symbol, track, cfg, price, nowSec, m5, replay,
}: {
  symbol: string;
  track: TrackRead | null;
  cfg: TrackCfg;
  price: number | null;
  nowSec: number;
  m5: Bar[];
  replay: boolean;
}) {
  const [open, setOpen] = usePersistedState("spyengine_ui_contracts", true);
  const [sel, setSel] = useState<number | null>(null);
  const [ladder, setLadder] = useState<OptionLadder | null>(null);
  const [err, setErr] = useState<string | null>(null);
  /** kontrat takibi: işlem kimliği → girişte seçilen kontrat (strike sabit kalır) */
  const [held, setHeld] = usePersistedState<Record<string, { strike: number; expiry: string; entryPrem: number; iv: number }>>(`${symbol}_ui_heldcontracts`, {});

  useEffect(() => {
    if (replay || !open) return;
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch(`/api/admin/engine/${symbol}/optladder`, { credentials: "include", cache: "no-store" });
        const j = await res.json();
        if (!alive) return;
        if (j.ok && j.ladder) { setLadder(j.ladder as OptionLadder); setErr(null); } else setErr(j.error ?? "zincir alınamadı");
      } catch (e) {
        if (alive) setErr(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
    const id = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(id); };
  }, [symbol, replay, open]);

  const rv = useMemo(() => realizedVol(m5.filter((b) => { const m = nyParts(b.time).minutes; return m >= 570 && m < 960; })), [m5]);
  const today = track?.date ?? (nowSec ? nyParts(nowSec).ymd : "");
  const ctx = useMemo(() => contextOf(track, cfg), [track, cfg]);
  const daily = cfg.optLabel === "0DTE";
  const ladderDtes = daily ? cfg.dteLadder : cfg.dteLadder.filter((d) => d > 0);
  const zeroOpen = track?.zeroDteOpen !== false;
  const dteNow = track?.current?.dteNow ?? null;
  const spot = price ?? track?.current?.price ?? null;

  const slot30 = Math.floor(nowSec / 30);
  const picks = useMemo<PickResult[]>(() => {
    if (!ctx || spot == null || !nowSec) return [];
    const rPts = Math.abs(ctx.entry - ctx.stop);
    const d = ctx.side === "CALL" ? 1 : -1;
    return ladderDtes.map((dte) => {
      const ex = ladder?.expiries.find((e) => e.target === dte) ?? null;
      return pickContract({
        side: ctx.side, spot: ladder?.spot ?? spot, entry: ctx.entry, stop: ctx.stop, target: ctx.entry + d * rPts,
        nowSec, rv, strikeStep: cfg.strikeStep, dte: ex?.dte ?? dte, expiry: ex,
      }, today);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, ladder, rv, slot30, today]);

  // kontrat takibi: bugünün işlemlerine girişte kontrat sabitlenir
  const trades = track?.trades ?? [];
  useEffect(() => {
    if (replay || !ladder) return;
    const add: typeof held = {};
    for (const t of trades) {
      if (held[t.id]) continue;
      const tgt = t.dte ?? (daily ? 0 : ladderDtes[0]);
      const ex = ladder.expiries.find((e) => e.target === tgt) ?? ladder.expiries[0];
      if (!ex) continue;
      const p = pickContract({
        side: t.side, spot: ladder.spot, entry: t.entry, stop: t.stop0, target: t.entry + (t.side === "CALL" ? 1 : -1) * t.rPts,
        nowSec: t.entryTime + 300, rv, strikeStep: cfg.strikeStep, dte: ex.dte, expiry: ex,
      }, today);
      if (p.best) add[t.id] = { strike: p.best.strike, expiry: p.expiry ?? ex.expiry, entryPrem: p.best.prem, iv: p.best.iv };
    }
    // girişte bir kez sabitlenen kontrat yerel kayda yazılır (strike sonradan oynamaz)
    if (Object.keys(add).length) setHeld((h) => ({ ...h, ...add }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trades.length, ladder, replay]);

  const selPick = picks.find((p) => p.dte === sel || p.target === sel) ?? null;

  return (
    <div className="overflow-hidden rounded-lg border border-[#1f2a3a] bg-[#0b111b]">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full flex-wrap items-center justify-between gap-2 border-b border-[#1f2a3a] px-3 py-1.5 text-left">
        <span className="font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-slate-300">
          Kontrat · Vade Merdiveni <span className="font-normal normal-case tracking-normal text-slate-500">· OTM5 → ITM2 · Greeks · pahalı uyarısı · strike takibi</span>
        </span>
        <span className="flex items-center gap-2 font-mono text-[10.5px] text-slate-500">
          {daily && <span className={`rounded border px-1.5 py-px font-bold ${zeroOpen ? "border-emerald-500/50 text-emerald-300" : "border-rose-500/50 text-rose-300"}`}>{zeroOpen ? "0DTE AÇIK" : "0DTE KAPALI (12:00)"}</span>}
          {rv != null && <span>RV %{Math.round(rv * 100)}</span>}
          {ladder ? <span>zincir {new Date(ladder.fetchedAt * 1000).toLocaleTimeString("tr-TR", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" })} ET</span> : <span>{replay ? "geçmiş gün: model" : err ? `zincir yok (${err}) — model` : "zincir bekleniyor"}</span>}
          <span>{open ? "▾" : "▸"}</span>
        </span>
      </button>
      {open && (
        <div className="flex flex-col gap-2 p-2">
          {!ctx ? (
            <div className="px-1 py-2 text-[12px] text-slate-500">Takip Sistemi yön vermiyor (15m belirsiz) — kontrat önerisi yok.</div>
          ) : (
            <>
              <div className="flex flex-wrap items-baseline gap-x-3 text-[11.5px] text-slate-400">
                <b className={ctx.side === "CALL" ? "text-emerald-300" : "text-rose-300"}>{ctx.kind}</b>
                <span>giriş {f2(ctx.entry)} · stop {f2(ctx.stop)} · +1R {f2(ctx.entry + (ctx.side === "CALL" ? 1 : -1) * Math.abs(ctx.entry - ctx.stop))}</span>
                {daily && dteNow != null && <span className="text-amber-300">yeni giriş vadesi: {dteLabel(dteNow, cfg)}</span>}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse font-mono text-[11px]">
                  <thead>
                    <tr className="text-left text-[9.5px] uppercase tracking-wider text-slate-500">
                      <th className="px-1.5 py-1">Vade</th><th className="px-1.5">Önerilen</th><th className="px-1.5 text-right">Prim</th><th className="px-1.5 text-right">Δ</th>
                      <th className="px-1.5 text-right">IV</th><th className="px-1.5 text-right">+1R&apos;de</th><th className="px-1.5 text-right">Stopta</th><th className="px-1.5 text-right">R/R</th>
                      <th className="px-1.5 text-right" title="Fiyat girişten stopa doğru %25 geri çekilirken alınırsa (limit emir)">Limit alım</th><th className="px-1.5">Not</th>
                    </tr>
                  </thead>
                  <tbody>
                    {picks.map((p) => {
                      const closed = daily && p.target === 0 && !zeroOpen;
                      const rec = daily ? p.target === dteNow : false;
                      const b = p.best;
                      return (
                        <tr key={p.target} onClick={() => setSel(sel === p.target ? null : p.target)}
                          className={`cursor-pointer border-t border-[#1c2635] hover:bg-white/[0.03] ${closed ? "opacity-40" : ""} ${rec ? "bg-amber-400/[0.06]" : ""}`}>
                          <td className="px-1.5 py-1 font-bold text-slate-200">{p.target === 0 ? "0DTE" : `${p.target}DTE`}<span className="ml-1 font-normal text-slate-500">{p.expiry?.slice(5).split("-").reverse().join(".")}{p.dte !== p.target ? ` (${p.dte}g)` : ""}</span>{rec && <span className="ml-1 text-amber-300">◀</span>}</td>
                          {closed ? <td colSpan={9} className="px-1.5 text-rose-300">kapalı — 12:00&apos;ye kadar 0DTE işlemi olmadı, bugün yeni 0DTE girişi yok</td> : !b ? <td colSpan={9} className="px-1.5 text-slate-500">{p.why}</td> : (
                            <>
                              <td className={`px-1.5 font-bold ${ctx.side === "CALL" ? "text-emerald-300" : "text-rose-300"}`}>{ctx.side === "CALL" ? "C" : "P"} {b.strike} <span className="font-normal text-slate-400">{b.label}</span></td>
                              <td className="px-1.5 text-right text-slate-100">${f2(b.prem)}</td>
                              <td className="px-1.5 text-right">{Math.abs(b.delta).toFixed(2)}</td>
                              <td className={`px-1.5 text-right ${b.tooExpensive ? "text-rose-300" : b.expensive.length ? "text-amber-300" : ""}`}>%{Math.round(b.iv * 100)}{b.ivSrc === "model" ? "*" : ""}</td>
                              <td className="px-1.5 text-right text-emerald-300">{pct(b.gainPct)}</td>
                              <td className="px-1.5 text-right text-rose-300">{pct(-b.lossPct)}</td>
                              <td className="px-1.5 text-right text-slate-200">{b.rr.toFixed(2)}</td>
                              <td className="px-1.5 text-right text-sky-300">{p.limit ? `$${f2(p.limit.prem)} @${f2(p.limit.under)}` : "—"}</td>
                              <td className={`max-w-[260px] truncate px-1.5 ${b.expensive.length ? "text-amber-300" : "text-slate-500"}`} title={[p.why, ...b.expensive].join(" · ")}>{b.expensive.length ? `⚠ ${b.expensive.join(" · ")}` : p.live ? "uygun" : "model"}</td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {selPick && (
                <div className="overflow-x-auto rounded border border-[#1c2635] bg-[#070b12] p-1.5">
                  <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-slate-500">{selPick.target === 0 ? "0DTE" : `${selPick.target}DTE`} · {selPick.expiry} · strike merdiveni ({selPick.why})</div>
                  <table className="w-full min-w-[720px] border-collapse font-mono text-[10.5px]">
                    <thead>
                      <tr className="text-left text-[9px] uppercase tracking-wider text-slate-500">
                        <th className="px-1">Strike</th><th className="px-1 text-right">Alış/Satış</th><th className="px-1 text-right">Prim</th><th className="px-1 text-right">Δ</th><th className="px-1 text-right">Γ</th>
                        <th className="px-1 text-right">Θ/gün</th><th className="px-1 text-right">Vega</th><th className="px-1 text-right">IV</th><th className="px-1 text-right">+1R</th><th className="px-1 text-right">Stop</th><th className="px-1 text-right">R/R</th><th className="px-1">Uyarı</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selPick.rows.map((r) => (
                        <tr key={r.strike} className={`border-t border-[#1c2635] ${selPick.best?.strike === r.strike ? "bg-emerald-500/[0.08]" : ""}`}>
                          <td className="px-1 py-0.5 text-slate-200">{r.strike} <span className="text-slate-500">{r.label}</span>{selPick.best?.strike === r.strike && <b className="ml-1 text-emerald-300">★</b>}</td>
                          <td className="px-1 text-right text-slate-400">{r.bid != null && r.ask != null ? `${f2(r.bid)}/${f2(r.ask)}` : "—"}</td>
                          <td className="px-1 text-right text-slate-100">{f2(r.prem)}</td>
                          <td className="px-1 text-right">{Math.abs(r.delta).toFixed(2)}</td>
                          <td className="px-1 text-right">{r.gamma.toFixed(3)}</td>
                          <td className="px-1 text-right">{f2(r.thetaDay)}</td>
                          <td className="px-1 text-right">{f2(r.vega)}</td>
                          <td className="px-1 text-right">%{Math.round(r.iv * 100)}</td>
                          <td className="px-1 text-right text-emerald-300">{pct(r.gainPct)}</td>
                          <td className="px-1 text-right text-rose-300">{pct(-r.lossPct)}</td>
                          <td className="px-1 text-right">{r.rr.toFixed(2)}</td>
                          <td className="max-w-[220px] truncate px-1 text-amber-300" title={r.expensive.join(" · ")}>{r.expensive.join(" · ")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {/* strike bazlı kontrat takibi — bugünün önerilen işlemleri */}
          {trades.length > 0 && (
            <div className="overflow-x-auto">
              <div className="mb-0.5 font-mono text-[9.5px] uppercase tracking-[0.14em] text-slate-500">Kontrat takibi (girişte seçilen strike sabit)</div>
              <table className="w-full min-w-[640px] border-collapse font-mono text-[11px]">
                <thead>
                  <tr className="text-left text-[9.5px] uppercase tracking-wider text-slate-500">
                    <th className="px-1.5">Giriş</th><th className="px-1.5">Kontrat</th><th className="px-1.5 text-right">Giriş primi</th><th className="px-1.5 text-right">Şimdi / çıkış</th>
                    <th className="px-1.5 text-right">K/Z</th><th className="px-1.5 text-right">Stop primi</th><th className="px-1.5 text-right">+1R primi</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.slice().reverse().map((t: TrackTrade) => {
                    const h = held[t.id];
                    if (!h || spot == null) {
                      return (
                        <tr key={t.id} className="border-t border-[#1c2635] text-slate-500">
                          <td className="px-1.5 py-0.5">{t.entryClock} {t.side}</td><td className="px-1.5" colSpan={6}>{t.strike} — {replay ? "geçmiş gün: canlı prim yok" : "zincir gelince sabitlenir"}</td>
                        </tr>
                      );
                    }
                    const ex = ladder?.expiries.find((e) => e.expiry === h.expiry);
                    const q = ex ? (t.side === "CALL" ? ex.calls : ex.puts).find((x) => x.strike === h.strike) : null;
                    const closed = t.exit != null;
                    const d = t.side === "CALL" ? 1 : -1;
                    const cn = contractNow({
                      side: t.side, strike: h.strike, expiry: h.expiry, entryPrem: h.entryPrem, iv: h.iv,
                      spot: closed ? (t.exit as number) : spot, nowSec: closed ? (t.exitTime ?? nowSec) + 300 : nowSec,
                      stop: t.stop, target: t.entry + d * t.rPts, quote: closed ? null : q,
                    });
                    return (
                      <tr key={t.id} className="border-t border-[#1c2635]">
                        <td className="px-1.5 py-0.5 text-slate-300">{t.entryClock} <b className={t.side === "CALL" ? "text-emerald-300" : "text-rose-300"}>{t.side}</b></td>
                        <td className="px-1.5 text-slate-200">{dteLabel(t.dte, cfg)} {t.side === "CALL" ? "C" : "P"} {h.strike} <span className="text-slate-500">{h.expiry.slice(5).split("-").reverse().join(".")}</span></td>
                        <td className="px-1.5 text-right">${f2(h.entryPrem)}</td>
                        <td className="px-1.5 text-right text-slate-100">${f2(cn.now)} <span className="text-slate-500">{closed ? `çıkış ${t.exitClock}` : cn.src}</span></td>
                        <td className={`px-1.5 text-right font-bold ${cn.pnlPct >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{pct(cn.pnlPct)}</td>
                        <td className="px-1.5 text-right text-rose-300">{closed ? "—" : `$${f2(cn.premStop)}`}</td>
                        <td className="px-1.5 text-right text-emerald-300">{closed ? "—" : `$${f2(cn.premTarget)}`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="text-[10px] leading-snug text-slate-600">
            Seçim: delta hedefine en yakın strike (0DTE Δ 0,50 · 1–10 gün 0,55 · 11+ gün 0,60); spread &gt; %12 ya da IV/RV ≥ 1,5 (çok pahalı) olan seçilmez. Primler zincir alış/satış ortasından
            Black-Scholes Greeks&apos;iyle giriş/stop/+1R fiyatına taşınır (30 dk tutma varsayımı) — tahmindir, emir öncesi zinciri kontrol et. * = zincir fiyatı yok, model (gerçekleşen oynaklık).
            Limit alım: fiyat girişten stopa doğru %25 geri çekilirken primin değeri — ne kadar ucuza alınırsa kâr payı o kadar geniş.
          </div>
        </div>
      )}
    </div>
  );
}
