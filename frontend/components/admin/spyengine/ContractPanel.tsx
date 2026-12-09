"use client";

/**
 * v3.20 (2026-12-03) — ODAKLI KONTRAT PANELİ: üstte tek kart "EMİR HAZIRLIĞI" (erken uyarı her zaman görünür: HAZIRLAN ön okuması ·
 * HAZIR kurulum · EMA×VWAP erken uyarısı → önerilen kontrat, alış limiti, kovalama sınırı, +%20 TP primi ve dayanak seviyesi, stop
 * primi, Greeks TP tahminleri). Altında OPSİYON TAKİBİ (lib/spyengine/optionTrack.ts: her TETİK'te seçilen kontrat yön değişene kadar
 * izlenir, +%20'de "KAPAT" uyarısı sesli) ve ARŞİV (shared_store `{sembol}engine_optarchive`). Vade merdiveni açılır bölümde.
 *
 * v3.17 (2026-12-02) — KONTRAT PANELİ: vade merdiveni (0 · 3 · 7 · 14 · 21 · 30 DTE) + OTM5 → ITM2 strike seçimi (Greeks) +
 * pahalı kontrat uyarısı + strike bazlı kontrat takibi. Yön/giriş vermez: bağlam Takip Sistemi'nin pozisyonu, HAZIR kurulumu ya da
 * 15m yönüdür (tracker.ts). 0DTE satırı 12:00'ye kadar 0DTE işlemi olmadıysa kapalı görünür (motor kuralı).
 * Zincir: /api/admin/engine/{SEMBOL}/optladder (Yahoo, 60 sn önbellek; gecikmeli olabilir). Zincir yoksa model (gerçekleşen oynaklık).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { Bar } from "@/lib/spyengine/core";
import { nyParts } from "@/lib/spyengine/core";
import type { OptionLadder } from "@/lib/spyengine/optionFetch";
import { pickContract, realizedVol, type OptSide, type PickResult } from "@/lib/spyengine/optionPick";
import { modelPick, OPT_CHASE_PCT, OPT_TP_PCT, offsetOf, premAt, summarizeOpt, tpEstimates, trackOption, type OptRec, type TpEstimate } from "@/lib/spyengine/optionTrack";
import { dteLabel, type TrackAlert, type TrackCfg, type TrackRead } from "@/lib/spyengine/tracker";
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

/**
 * v3.22 (2026-12-07): opsiyon takibi tamamen deterministik — kontrat işlemden türetilir (optionTrack.modelPick), IV günün sabit
 * IV'si (sunucu, optArchiveStore.dayIv), prim yalnız model (zincir/yerel kayıt yok). Biten kayıt ve kilitli gün sunucudan okunur:
 * aynı işlem her açılışta aynı strike/prim, aynı kontrat aynı anda her satırda aynı fiyat. (v3.21'deki zincir sabitlemesi kaldırıldı.)
 */
interface OptDay { date: string; recs: OptRec[]; iv: number | null; frozen: boolean }

const sideCls = (s: OptSide) => (s === "CALL" ? "text-emerald-300" : "text-rose-300");
const ctrName = (sym: string, s: OptSide, strike: number, expiry: string, dteTxt: string) =>
  `${sym} ${dteTxt} ${strike}${s === "CALL" ? "C" : "P"} ${expiry.slice(5).split("-").reverse().join(".")}`;
const STATUS_CLS: Record<string, string> = {
  "AÇIK": "border-sky-500/50 text-sky-300", "TP ALINDI": "border-emerald-500/60 bg-emerald-500/10 text-emerald-300",
  "TAŞINIYOR": "border-emerald-400 bg-emerald-500/20 text-emerald-200",
  STOP: "border-rose-500/60 bg-rose-500/10 text-rose-300", KAPANDI: "border-slate-500/50 text-slate-300",
};

/** v3.26 okunaklı TP tahmini: her satır "dayanak şuraya gelirse → prim şu olur" (alış limitine göre) */
function TpTable({ rows, sym, side, buy }: { rows: TpEstimate[]; sym: string; side: OptSide; buy: number }) {
  const arrow = side === "CALL" ? "≥" : "≤";
  return (
    <table className="w-full max-w-[640px] border-collapse font-mono text-[11px]">
      <thead>
        <tr className="text-left text-[9px] uppercase tracking-wider text-slate-500">
          <th className="px-1.5 py-0.5 font-normal">Senaryo</th><th className="px-1.5 font-normal">{sym} gelirse</th>
          <th className="px-1.5 text-right font-normal">Prim</th><th className="px-1.5 text-right font-normal">Kâr (alış ${f2(buy)})</th><th className="px-1.5 font-normal">Süre</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((e) => {
          const main = e.key === "tp20";
          return (
            <tr key={e.key} title={e.note} className={`border-t border-[#1c2635] ${main ? "bg-emerald-500/10 text-emerald-100" : "text-slate-300"}`}>
              <td className={`px-1.5 py-0.5 ${main ? "font-bold" : ""}`}>{main ? "🎯 " : ""}{e.label}</td>
              <td className="px-1.5">{e.key === "theta" ? `yerinde (${f2(e.under)})` : `${arrow} ${f2(e.under)}`}</td>
              <td className="px-1.5 text-right font-bold">${f2(e.prem)}</td>
              <td className={`px-1.5 text-right font-bold ${e.pct >= OPT_TP_PCT - 0.005 ? "text-emerald-300" : e.pct >= 0 ? "text-amber-200" : "text-rose-300"}`}>{pct(e.pct)}</td>
              <td className="max-w-[260px] truncate px-1.5 text-slate-500">{e.note ?? ""}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default function ContractPanel({
  symbol, track, cfg, price, nowSec, m5, m1, replay, prewarn, onAlarm, onRecs,
}: {
  symbol: string;
  track: TrackRead | null;
  cfg: TrackCfg;
  price: number | null;
  nowSec: number;
  m5: Bar[];
  /** 1m mumlar — opsiyon takibinde mum içi sıra (TP / stop hangisi önce) */
  m1?: Bar[];
  replay: boolean;
  /** sayfanın canlı ön okuması (HAZIRLAN · kapanışa ≤ cfg.alertPrewarnSec) */
  prewarn?: TrackAlert | null;
  /** sesli uyarı (TP +%20 KAPAT · yön değişti) — ses düğmesinden bağımsız çalar */
  onAlarm?: (kind: "fired" | "imminent", text: string) => void;
  /** bugünün opsiyon takip kayıtları — Önerilen İşlemler aynı kayıtla TP +%20 başarısını gösterir (tek kaynak) */
  onRecs?: (recs: OptRec[]) => void;
}) {
  const [open, setOpen] = usePersistedState("spyengine_ui_contracts", true);
  const [showLadder, setShowLadder] = usePersistedState("spyengine_ui_ladder", false);
  const [showArch, setShowArch] = usePersistedState("spyengine_ui_optarch", false);
  const [sel, setSel] = useState<number | null>(null);
  const [ladder, setLadder] = useState<OptionLadder | null>(null);
  const [err, setErr] = useState<string | null>(null);
  /** günün sabit IV'si + sunucuda donmuş kayıtlar */
  const [optDay, setOptDay] = useState<OptDay | null>(null);
  const [arch, setArch] = useState<{ date: string; recs: OptRec[] }[] | null>(null);
  const [archTick, setArchTick] = useState(0);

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
  /** v3.26: seans açılmadan (09:30 ET öncesi) emir hazırlığı primleri açılış anına göre — gece saatlerinin zaman değeri alış limitini
   *  şişiriyordu, TP tahminleri ise açılıştan sayılıyordu (ikisi tutarsızdı) */
  const nowMin = nowSec ? nyParts(nowSec).minutes : 570;
  const tEval = nowMin < 570 ? nowSec + (570 - nowMin) * 60 : nowSec;
  const picks = useMemo<PickResult[]>(() => {
    if (!ctx || spot == null || !nowSec) return [];
    const rPts = Math.abs(ctx.entry - ctx.stop);
    const d = ctx.side === "CALL" ? 1 : -1;
    return ladderDtes.map((dte) => {
      const ex = ladder?.expiries.find((e) => e.target === dte) ?? null;
      return pickContract({
        side: ctx.side, spot: ladder?.spot ?? spot, entry: ctx.entry, stop: ctx.stop, target: ctx.entry + d * rPts,
        nowSec: tEval, rv, strikeStep: cfg.strikeStep, dte: ex?.dte ?? dte, expiry: ex,
      }, today);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, ladder, rv, slot30, today]);

  const trades = useMemo(() => track?.trades ?? [], [track]);
  useEffect(() => {
    if (!today) return;
    let alive = true;
    const load = () => void fetch(`/api/admin/engine/${symbol}/optarchive?date=${today}`, { credentials: "include", cache: "no-store" })
      .then((r) => r.json()).then((j) => { if (alive && j.ok && j.day) setOptDay(j.day as OptDay); }).catch(() => { /* sonraki denemede */ });
    load();
    // IV henüz yoksa (veri gecikti) ya da seans sürerken kilitlenmeyi yakalamak için 5 dk'da bir
    const id = setInterval(load, 5 * 60_000);
    return () => { alive = false; clearInterval(id); };
  }, [symbol, today, archTick]);

  // ── opsiyon takibi: her işlem için deterministik kontrat (modelPick, günün sabit IV'si) → trackOption; donmuş kayıt sunucudan ──
  const closedSlot = Math.floor(nowSec / 60);
  const dayOk = optDay && optDay.date === today ? optDay : null;
  const recs = useMemo<OptRec[]>(() => {
    if (!track || !nowSec || !dayOk || dayOk.iv == null) return [];
    // her zaman sayfanın kendi motor işlemleri (sunucu oynatması saatleri kaydırabilir); biten sayfa kaydı sunucudan, donmuş
    const iv = dayOk.iv;
    const fz = new Map(dayOk.recs.filter((r) => r.end != null && r.by !== "server").map((r) => [r.tradeId, r]));
    return trades.map((t) => fz.get(t.id) ?? trackOption({ date: today, sym: symbol, trade: t, pick: modelPick(t, cfg, today, iv), steps: track.steps, fine: m1, nowSec }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track, dayOk, closedSlot, today, symbol]);

  useEffect(() => { onRecs?.(recs); }, [recs, onRecs]);

  // canlı prim — kaydın kendi modeliyle (günün sabit IV'si), tablodaki diğer primlerle tutarlı
  const liveOf = (r: OptRec) => {
    if (spot == null || replay) return null;
    return { now: Math.round(premAt(r.side, r, spot, nowSec) * 100) / 100, src: "model" as const };
  };

  // ── uyarılar: TP +%20 KAPAT (canlı prim TP'ye değince ya da kapanmış mumda TP) · yön değişti (takip bitti) — her biri bir kez ──
  const alarmed = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (replay || !onAlarm || !recs.length) return;
    const store = `${symbol}_opt_alarms_${today}`;
    if (!alarmed.current) {
      try { alarmed.current = new Set(JSON.parse(sessionStorage.getItem(store) ?? "[]")); } catch { alarmed.current = new Set(); }
    }
    const seen = alarmed.current;
    for (const r of recs) {
      const name = ctrName(symbol, r.side, r.strike, r.expiry, dteLabel(r.dte, cfg));
      const live = r.status === "AÇIK" ? liveOf(r) : null;
      const tpNow = r.tp != null && r.status === "TP ALINDI" ? r.tp.prem : live && live.now >= r.tpPrem ? live.now : null;
      if (tpNow != null && !seen.has(`${r.id}|TP`)) {
        seen.add(`${r.id}|TP`);
        // takip yeni açılan sekmede eski TP'yi çalmasın (yalnız son 10 dk)
        if (!r.tp || nowSec - r.tp.t < 600) onAlarm("fired", `TP +%${Math.round(OPT_TP_PCT * 100)} — KAPAT · ${name} · prim $${f2(tpNow)} (alış $${f2(r.buy.prem)})`);
      }
      if (r.end && r.end.reason.startsWith("15m") && !seen.has(`${r.id}|END`)) {
        seen.add(`${r.id}|END`);
        if (nowSec - r.end.t < 600) onAlarm("imminent", `YÖN DEĞİŞTİ — ${name} takibi bitti · ${r.end.reason} · prim $${f2(r.end.prem)} (${pct(r.end.pct)})`);
      }
    }
    try { sessionStorage.setItem(store, JSON.stringify([...seen])); } catch { /* depolama yok */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recs, slot30, ladder]);

  // ── arşiv: değişen kayıtlar sunucuya (yalnız canlı gün) ──
  const posted = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    if (replay || !recs.length || !dayOk) return;
    const changed = recs.filter((r) => {
      const sig = JSON.stringify({ ...r, updatedAt: 0 });
      return posted.current.get(r.id) !== sig;
    });
    if (!changed.length) return;
    void fetch(`/api/admin/engine/${symbol}/optarchive`, {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recs: changed }),
    }).then((res) => {
      if (!res.ok) return;
      for (const r of changed) posted.current.set(r.id, JSON.stringify({ ...r, updatedAt: 0 }));
      setArchTick((x) => x + 1);
    }).catch(() => { /* kayıt ana akışı etkilemesin */ });
  }, [recs, replay, symbol, dayOk]);

  useEffect(() => {
    if (!open || !showArch) return;
    let alive = true;
    void fetch(`/api/admin/engine/${symbol}/optarchive?days=60`, { credentials: "include", cache: "no-store" })
      .then((r) => r.json()).then((j) => { if (alive && j.ok) setArch(j.days); }).catch(() => { /* arşiv yok */ });
    return () => { alive = false; };
  }, [open, showArch, symbol, archTick]);

  const selPick = picks.find((p) => p.dte === sel || p.target === sel) ?? null;
  const recDte = daily ? (dteNow ?? (zeroOpen ? 0 : cfg.dteAfterCutoff)) : ladderDtes[0];
  const recPick = picks.find((p) => p.target === recDte) ?? picks[0] ?? null;
  const rb = recPick?.best ?? null;
  const tpEst = useMemo(() => {
    if (!ctx || !rb || !recPick?.expiry || !nowSec) return [];
    const d = ctx.side === "CALL" ? 1 : -1;
    const rPts = Math.abs(ctx.entry - ctx.stop);
    const off = offsetOf(ctx.side, rb.strike, recPick.expiry, rb.iv, rb.prem, ctx.entry, tEval);
    return tpEstimates({ side: ctx.side, pick: { strike: rb.strike, expiry: recPick.expiry, iv: rb.iv, offset: off }, buyPrem: rb.prem, spot: ctx.entry, nowSec: tEval, h1: ctx.entry + d * rPts, h2: ctx.entry + d * 2 * rPts, rv });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, rb?.strike, rb?.prem, recPick?.expiry, slot30, rv]);

  // erken uyarı durumu — her zaman görünür
  const cur = track?.current ?? null;
  const earlyX = cur?.earlyX && cur.earlyX.includes("yönünde") ? cur.earlyX : null;
  // v3.26: erken uyarı aynı 5m mumda kaybolursa (koşul bozuldu) kart bunu söyler — sessizce eski hâline dönmez
  const [lastPw, setLastPw] = useState<TrackAlert | null>(null);
  if (prewarn && prewarn.key !== lastPw?.key) setLastPw(prewarn);
  const pwLeft = prewarn ? Math.max(0, prewarn.t + 300 - nowSec) : null;
  const pwGone = !prewarn && lastPw && nowSec < lastPw.t + 300 ? lastPw : null;
  const stage: { cls: string; text: string } | null = !ctx ? null
    : prewarn ? { cls: "animate-pulse border-green-400 bg-green-500/20 text-green-200", text: `⚡ ERKEN UYARI · ${prewarn.side} · 5m böyle kapanırsa ${prewarn.clock}'de TETİK — emri şimdi hazırla · kapanışa ${pwLeft} sn` }
    : pwGone && !cur?.pos ? { cls: "border-slate-500/60 bg-slate-500/10 text-slate-300", text: `Erken uyarı geri çekildi (${pwGone.side} · ${pwGone.clock}) — mum koşulu bozdu, emri gönderme; kapanışı bekle` }
    : cur?.pos ? { cls: "border-sky-500/60 bg-sky-500/10 text-sky-200", text: `AÇIK ${cur.pos.side} — opsiyon takibi aşağıda` }
    : track?.armed ? { cls: "animate-pulse border-amber-400 bg-amber-400/15 text-amber-200", text: `HAZIR ${track.armed.side} · 5m ${f2(track.armed.trigger)} ${track.armed.side === "CALL" ? "üstünde" : "altında"} kapanırsa TETİK — emri hazırla` }
    : earlyX ? { cls: "border-amber-500/60 bg-amber-500/10 text-amber-200", text: `ERKEN UYARI · ${earlyX}` }
    : { cls: "border-[#1f2a3a] text-slate-400", text: ctx.kind };

  const sumAll = useMemo(() => (arch ? summarizeOpt(arch.flatMap((d) => d.recs)) : null), [arch]);

  return (
    <div className="overflow-hidden rounded-lg border border-[#1f2a3a] bg-[#0b111b]">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full flex-wrap items-center justify-between gap-2 border-b border-[#1f2a3a] px-3 py-1.5 text-left">
        <span className="font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-slate-300">
          Kontrat · Opsiyon Takibi <span className="font-normal normal-case tracking-normal text-slate-500">· emir hazırlığı · TP +%{Math.round(OPT_TP_PCT * 100)} · yön değişene kadar takip · arşiv</span>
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
          {/* ── EMİR HAZIRLIĞI (tek kart) ── */}
          {!ctx ? (
            <div className="px-1 py-2 text-[12px] text-slate-500">Takip Sistemi yön vermiyor (15m belirsiz) — kontrat önerisi yok. Erken uyarı gelince bu kart emri hazırlar.</div>
          ) : (
            <div className={`rounded-md border-2 p-2 ${stage?.cls ?? ""}`}>
              <div className="mb-1 text-[12.5px] font-bold">{stage?.text}</div>
              {rb && recPick?.expiry ? (
                <div className="flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 font-mono text-[12px] text-slate-200">
                    <span className={`text-[14px] font-extrabold ${sideCls(ctx.side)}`}>{ctrName(symbol, ctx.side, rb.strike, recPick.expiry, recPick.target === 0 ? "0DTE" : `${recPick.target}DTE`)}</span>
                    <span className="text-slate-400">{rb.label} · Δ {Math.abs(rb.delta).toFixed(2)} · IV %{Math.round(rb.iv * 100)}{rb.ivSrc === "model" ? "*" : ""}{rb.mid != null ? ` · şimdi $${f2(rb.mid)}` : ""}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 font-mono text-[11.5px] sm:grid-cols-4">
                    <div className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-1"><div className="text-[9.5px] uppercase tracking-wider text-sky-300/80">Alış limiti (tetikte)</div><b className="text-[14px] text-sky-200">${f2(rb.prem)}</b> <span className="text-slate-400">@ {f2(ctx.entry)}</span></div>
                    <div className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1"><div className="text-[9.5px] uppercase tracking-wider text-amber-300/80">Kovalama sınırı</div><b className="text-[14px] text-amber-200">${f2(rb.prem * (1 + OPT_CHASE_PCT))}</b> <span className="text-slate-400">üstünde alma</span></div>
                    <div className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1"><div className="text-[9.5px] uppercase tracking-wider text-emerald-300/80">TP +%{Math.round(OPT_TP_PCT * 100)} · kapat</div><b className="text-[14px] text-emerald-200">${f2(rb.prem * (1 + OPT_TP_PCT))}</b> <span className="text-slate-400">{(() => { const e = tpEst.find((x) => x.key === "tp20"); return e ? `@ ${f2(e.under)}` : ""; })()}</span></div>
                    <div className="rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1"><div className="text-[9.5px] uppercase tracking-wider text-rose-300/80">Stop (dayanak {f2(ctx.stop)})</div><b className="text-[14px] text-rose-200">${f2(rb.premStop)}</b> <span className="text-slate-400">{pct(-rb.lossPct)}</span></div>
                  </div>
                  {tpEst.length > 0 && <div><div className="mb-0.5 font-mono text-[9.5px] uppercase tracking-[0.14em] text-slate-500">TP hedef tahmini — {symbol} bu seviyeye gelirse prim ne olur (Black-Scholes, zaman kaybı dahil)</div><TpTable rows={tpEst} sym={symbol} side={ctx.side} buy={rb.prem} /></div>}
                  {rb.expensive.length > 0 && <div className="text-[11px] text-amber-300">⚠ {rb.expensive.join(" · ")}</div>}
                </div>
              ) : (
                <div className="text-[11.5px] text-slate-400">{recPick?.why ?? "kontrat hesaplanıyor"}</div>
              )}
            </div>
          )}

          {/* ── OPSİYON TAKİBİ: bugünün önerileri, yön değişene kadar ── */}
          {recs.length > 0 && (
            <div className="overflow-x-auto">
              <div className="mb-0.5 font-mono text-[9.5px] uppercase tracking-[0.14em] text-slate-500">Opsiyon takibi · TP +%{Math.round(OPT_TP_PCT * 100)}&apos;de kâr alınır ve işaretlenir, kontrat 15m yön dönene kadar TAŞINIR — taşısaydık ne olurdu görülür (model prim{m1 && m1.length ? ", 1m sıra" : ""})</div>
              <table className="w-full min-w-[960px] border-collapse font-mono text-[11px]">
                <thead>
                  <tr className="text-left text-[9.5px] uppercase tracking-wider text-slate-500">
                    <th className="px-1.5">Tetik</th><th className="px-1.5">Kontrat</th><th className="px-1.5 text-right">Alış</th>
                    <th className="px-1.5 text-right">TP +%{Math.round(OPT_TP_PCT * 100)}</th><th className="px-1.5 text-right" title="Başarı kriteri: TP +%20'ye değdiyse +%20 (kâr alındı); değmediyse takip sonu / şimdiki prim">Sonuç</th>
                    <th className="px-1.5 text-right" title="Kâr alındıktan sonra da taşınan kontratın şimdiki (ya da takip sonundaki) primi">Şimdi · taşıma</th>
                    <th className="px-1.5 text-right">Zirve</th><th className="px-1.5 text-right">Dip</th><th className="px-1.5 text-right" title="Motorun dayanak stopunda primin değeri — bilgi, opsiyon takibinde stop yok">Stop</th>
                    <th className="px-1.5">Durum</th><th className="px-1.5">Not</th>
                  </tr>
                </thead>
                <tbody>
                  {recs.slice().reverse().map((r) => {
                    const live = !r.end && !replay ? liveOf(r) : null;
                    const nowP = r.end ? r.end.prem : live?.now ?? null;
                    /** taşıma: şimdiki / takip sonu prim, alışa göre (TP alındıktan sonra da) */
                    const carry = nowP != null ? nowP / r.buy.prem - 1 : null;
                    const tpLive = !r.tp && !r.end && live != null && live.now >= r.tpPrem;
                    // başarı kriteri: TP +%20 değdiyse +%20 (kâr alındı) · değmediyse taşıma (açıkken şimdiki)
                    const res = r.tp || tpLive ? OPT_TP_PCT : carry;
                    const carrying = !!r.tp && !r.end;
                    const est = !r.tp && !r.end && spot != null && !replay
                      ? tpEstimates({ side: r.side, pick: r, buyPrem: r.buy.prem, spot, nowSec, h1: r.buy.under + (r.side === "CALL" ? 1 : -1) * Math.abs(r.buy.under - r.stopUnder), h2: null, rv }).find((e) => e.key === "tp20")
                      : null;
                    const stLabel = tpLive ? "TP — KAPAT" : carrying ? "TP ✓ TAŞINIYOR" : r.status;
                    const stCls = tpLive ? STATUS_CLS["TP ALINDI"] : carrying ? STATUS_CLS["TAŞINIYOR"] : STATUS_CLS[r.status];
                    const note = r.tp && r.end
                      ? `kâr alındı ${r.tp.clock} · taşısaydık ${r.end.clock}: ${pct(r.end.pct)} (${r.end.reason}) · zirve ${r.peak ? `${pct(r.peak.pct)} ${r.peak.clock}` : "—"}`
                      : carrying ? `kâr alındı ${r.tp!.clock} (+%${Math.round(OPT_TP_PCT * 100)}) · taşınıyor ${carry != null ? pct(carry) : ""} — 15m yön dönene kadar`
                      : r.end ? `${r.end.reason} · TP'ye değmedi`
                      : tpLive ? "prim TP'de — KAPAT (kâr al, taşıma izlenir)"
                      : est ? `TP için ${symbol} ${r.side === "CALL" ? "≥" : "≤"} ${f2(est.under)} (${est.note ?? ""})` : "TP bekleniyor";
                    return (
                      <tr key={r.id} className={`border-t border-[#1c2635] ${tpLive ? "animate-pulse bg-emerald-500/15" : carrying ? "bg-emerald-500/[0.06]" : ""}`}>
                        <td className="px-1.5 py-0.5 text-slate-300">{r.buy.clock} <b className={sideCls(r.side)}>{r.side}</b></td>
                        <td className="px-1.5 text-slate-200">{ctrName(symbol, r.side, r.strike, r.expiry, dteLabel(r.dte, cfg))} <span className="text-slate-500">{r.label}{r.src === "model" ? "*" : ""}</span></td>
                        <td className="px-1.5 text-right text-sky-200">${f2(r.buy.prem)}</td>
                        <td className="px-1.5 text-right text-emerald-300">${f2(r.tpPrem)}{r.tp ? <b> ✓{r.tp.clock}</b> : ""}</td>
                        <td className={`px-1.5 text-right font-bold ${res == null ? "" : res >= OPT_TP_PCT - 0.005 ? "text-emerald-300" : res >= 0 ? "text-amber-200" : "text-rose-300"}`}>{res != null ? pct(res) : "—"}{(r.tp || tpLive) && " ✓"}</td>
                        <td className={`px-1.5 text-right ${carry == null ? "text-slate-500" : carry >= 0 ? "text-emerald-200" : "text-rose-200"}`}>{nowP != null ? `$${f2(nowP)}` : "—"} {carry != null && <b>{pct(carry)}</b>} <span className="text-slate-500">{r.end ? r.end.clock : ""}</span></td>
                        <td className="px-1.5 text-right text-emerald-200" title={r.peak ? `${r.peak.clock} · dayanak ${f2(r.peak.under)}` : ""}>{r.peak ? <>${f2(r.peak.prem)} <b>{pct(r.peak.pct)}</b> <span className="text-slate-500">{r.peak.clock}</span></> : "—"}</td>
                        <td className="px-1.5 text-right text-rose-200" title={r.low ? `${r.low.clock} · dayanak ${f2(r.low.under)}` : ""}>{r.low ? `$${f2(r.low.prem)} ${pct(r.low.pct)}` : "—"}</td>
                        <td className="px-1.5 text-right text-rose-300/70">${f2(r.stopPrem)}</td>
                        <td className="px-1.5"><span className={`whitespace-nowrap rounded border px-1.5 py-px text-[10px] font-bold ${stCls}`}>{stLabel}</span></td>
                        <td className="max-w-[320px] truncate px-1.5 text-slate-400" title={note}>{note}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* ── vade merdiveni (açılır) ── */}
          {ctx && (
            <div>
              <button type="button" onClick={() => setShowLadder((v) => !v)} className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500 hover:text-slate-300">
                {showLadder ? "▾" : "▸"} Tüm vadeler · strike merdiveni (0 · 3 · 7 · 14 · 21 · 30 DTE)
              </button>
              {showLadder && (
                <div className="mt-1 flex flex-col gap-2">
                  <div className="flex flex-wrap items-baseline gap-x-3 text-[11.5px] text-slate-400">
                    <b className={sideCls(ctx.side)}>{ctx.kind}</b>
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
                </div>
              )}
            </div>
          )}

          {/* ── arşiv ── */}
          <div>
            <button type="button" onClick={() => setShowArch((v) => !v)} className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500 hover:text-slate-300">
              {showArch ? "▾" : "▸"} Arşiv · öneriler, takip ve sonuçlar (son 60 gün)
            </button>
            {showArch && (
              <div className="mt-1 overflow-x-auto">
                {!arch ? <div className="text-[11px] text-slate-500">yükleniyor…</div> : !arch.length ? <div className="text-[11px] text-slate-500">Henüz kayıt yok — kayıtlar canlı sayfa açıkken her tetikte yazılır.</div> : (
                  <>
                    {sumAll && (
                      <div className="mb-1 flex flex-wrap gap-x-4 font-mono text-[11px] text-slate-300">
                        <span>{sumAll.n} öneri · {sumAll.done} sonuçlandı</span>
                        <span className="text-emerald-300">TP +%{Math.round(OPT_TP_PCT * 100)}: {sumAll.tp} ({sumAll.done ? Math.round((100 * sumAll.tp) / sumAll.done) : 0}%)</span>
                        <span className="text-rose-300">stop: {sumAll.stop}</span>
                        {sumAll.avgPct != null && <span>ort. sonuç {pct(sumAll.avgPct)}</span>}
                        {sumAll.avgPeak != null && <span className="text-emerald-200">ort. tepe {pct(sumAll.avgPeak)}</span>}
                        {sumAll.avgLow != null && <span className="text-rose-200">ort. dip {pct(sumAll.avgLow)}</span>}
                      </div>
                    )}
                    <table className="w-full min-w-[820px] border-collapse font-mono text-[10.5px]">
                      <thead>
                        <tr className="text-left text-[9px] uppercase tracking-wider text-slate-500">
                          <th className="px-1">Tarih</th><th className="px-1">Tetik</th><th className="px-1">Kontrat</th><th className="px-1 text-right">Alış</th><th className="px-1 text-right">TP</th>
                          <th className="px-1 text-right">Stop</th><th className="px-1 text-right">Tepe</th><th className="px-1 text-right">Dip</th><th className="px-1">Bitiş</th><th className="px-1">Durum</th><th className="px-1 text-right">Sonuç</th>
                        </tr>
                      </thead>
                      <tbody>
                        {arch.flatMap((d) => d.recs.slice().sort((a, b) => b.buy.t - a.buy.t)).map((r) => (
                          <tr key={r.id} className="border-t border-[#1c2635]">
                            <td className="px-1 py-0.5 text-slate-400">{r.date.slice(5).split("-").reverse().join(".")}</td>
                            <td className="px-1 text-slate-300">{r.buy.clock} <b className={sideCls(r.side)}>{r.side}</b></td>
                            <td className="px-1 text-slate-200">{r.dte === 0 ? "0DTE" : `${r.dte}DTE`} {r.strike}{r.side === "CALL" ? "C" : "P"} <span className="text-slate-500">{r.label}{r.src === "model" ? "*" : ""}</span></td>
                            <td className="px-1 text-right">${f2(r.buy.prem)}</td>
                            <td className="px-1 text-right text-emerald-300">{r.tp ? `✓ ${r.tp.clock}` : "—"}</td>
                            <td className="px-1 text-right text-rose-300">{r.stop ? `✗ ${r.stop.clock}` : "—"}</td>
                            <td className="px-1 text-right text-emerald-200">{r.peak ? `${pct(r.peak.pct)} ${r.peak.clock}` : "—"}</td>
                            <td className="px-1 text-right text-rose-200">{r.low ? `${pct(r.low.pct)} ${r.low.clock}` : "—"}</td>
                            <td className="max-w-[200px] truncate px-1 text-slate-400" title={r.end?.reason}>{r.end ? `${r.end.clock} ${r.end.reason}` : "takipte"}</td>
                            <td className="px-1"><span className={`rounded border px-1 py-px text-[9.5px] font-bold ${STATUS_CLS[r.status]}`}>{r.status}</span></td>
                            <td className={`px-1 text-right font-bold ${r.resultPct == null ? "text-slate-500" : r.resultPct >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{r.resultPct != null ? pct(r.resultPct) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="text-[10px] leading-snug text-slate-600">
            Alış TETİK mumunun kapanışında (o anki prim = limit); erken uyarıda emir hazır tutulur. Ölçüm (1m, 17–21 seans): tetikten sonra prim dibini
            beklemek (0,25R geri çekilme limiti) SPY/QQQ/IWM&apos;de toplam sonucu düşürdü — geri çekilmeden giden işlemler çoğunlukla kazananlar.
            Prim kovalama sınırının üstündeyse alma. TP +%{Math.round(OPT_TP_PCT * 100)}: prim alışın %{Math.round(OPT_TP_PCT * 100)} üstüne değince sesli &quot;KAPAT&quot;;
            opsiyon takibinde stop yok — işlem 15m yön dönene ya da 15:55&apos;e kadar izlenir, bu sürede +%{Math.round(OPT_TP_PCT * 100)}&apos;ye değdiyse TP alındı (Stop sütunu
            yalnız motor stopunda primin değeri, bilgi). Takip primleri Black-Scholes modeli, günün sabit IV&apos;siyle — emir öncesi zinciri kontrol et. * = zincir yok, model. Seçim: delta hedefine en yakın strike (0DTE Δ 0,50 · 1–10 gün 0,55 · 11+ gün 0,60);
            spread &gt; %12 ya da IV/RV ≥ 1,5 olan seçilmez.
          </div>
        </div>
      )}
    </div>
  );
}
