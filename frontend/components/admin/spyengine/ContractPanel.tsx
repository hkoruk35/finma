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
 * Zincir: /api/admin/engine/{SEMBOL}/optladder (10 sn'de bir sorulur; SPY Tradier 8 sn önbellek, diğerleri Yahoo 60 sn). Zincir yoksa model (gerçekleşen oynaklık).
 */

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Bar } from "@/lib/spyengine/core";
import { nyParts } from "@/lib/spyengine/core";
import type { OptionLadder } from "@/lib/spyengine/optionFetch";
import { pickContract, realizedVol, type OptSide, type PickResult } from "@/lib/spyengine/optionPick";
import { modelPick, OPT_CHASE_PCT, OPT_TP_PCT, offsetOf, premAt, summarizeOpt, tpEstimates, trackOption, type OptRec, type TpEstimate } from "@/lib/spyengine/optionTrack";
import { dteLabel, type TrackAlert, type TrackCfg, type TrackRead } from "@/lib/spyengine/tracker";
import { usePersistedState } from "@/lib/spyengine/usePersistedState";
import { SURFACE } from "@/components/admin/spyengine/panels";

const f2 = (v: number) => v.toFixed(2);
const pct = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(Math.round(v * 100))}`;
const usd = (v: number) => `${v < 0 ? "−" : ""}$${Math.abs(Math.round(v)).toLocaleString("en-US")}`;
const usdS = (v: number) => `${v >= 0 ? "+" : "−"}$${Math.abs(Math.round(v)).toLocaleString("en-US")}`;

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
  return { side, entry: cur.price, stop: cur.price - d * rPts, kind: `15m yön ${d > 0 ? "yukarı ▲" : "aşağı ▼"} → ${side} tarafı hazır tutuluyor · tetik bekleniyor (stop varsayımı ≈ 1,2 ATR5)` };
}

/**
 * v3.22 (2026-12-07): opsiyon takibi tamamen deterministik — kontrat işlemden türetilir (optionTrack.modelPick), IV günün sabit
 * IV'si (sunucu, optArchiveStore.dayIv), prim yalnız model (zincir/yerel kayıt yok). Biten kayıt ve kilitli gün sunucudan okunur:
 * aynı işlem her açılışta aynı strike/prim, aynı kontrat aynı anda her satırda aynı fiyat. (v3.21'deki zincir sabitlemesi kaldırıldı.)
 */
interface OptDay { date: string; recs: OptRec[]; iv: number | null; frozen: boolean; deleted?: string[] }

const sideCls = (s: OptSide) => (s === "CALL" ? "text-emerald-300" : "text-rose-300");
const ctrName = (sym: string, s: OptSide, strike: number, expiry: string, dteTxt: string) =>
  `${sym} ${dteTxt} ${strike}${s === "CALL" ? "C" : "P"} ${expiry.slice(5).split("-").reverse().join(".")}`;
const STATUS_CLS: Record<string, string> = {
  "AÇIK": "border-sky-500/50 text-sky-300", "TP ALINDI": "border-emerald-500/60 bg-emerald-500/10 text-emerald-300",
  "TAŞINIYOR": "border-emerald-400 bg-emerald-500/20 text-emerald-200",
  STOP: "border-rose-500/60 bg-rose-500/10 text-rose-300", KAPANDI: "border-slate-500/50 text-slate-300",
};

/** v3.27 senaryo kartları: "dayanak şu seviyeye gelirse → prim şu olur" (alış limitine göre) — tablo yerine eşit kartlar, satır kırılmaz */
const SCEN_TEXT: Record<string, { title: string; help: string }> = {
  tp20: { title: "Kâr al (+%20)", help: "TP primine ulaşmak için gereken fiyat" },
  h1: { title: "+1R hedefi", help: "motorun ilk hedefi" },
  h2: { title: "+2R hedefi", help: "motorun ikinci hedefi" },
  em: { title: "Güçlü gün (1σ)", help: "seansın kalanında olağan en geniş hareket — tavan değil" },
  theta: { title: "Fiyat yerinde sayarsa", help: "yalnız zaman kaybı" },
};

function ScenarioCards({ rows, sym, side }: { rows: TpEstimate[]; sym: string; side: OptSide }) {
  const arrow = side === "CALL" ? "≥" : "≤";
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
      {rows.map((e) => {
        const main = e.key === "tp20";
        const t = SCEN_TEXT[e.key] ?? { title: e.label, help: "" };
        const tone = e.pct >= OPT_TP_PCT - 0.005 ? "text-emerald-300" : e.pct >= 0 ? "text-amber-200" : "text-rose-300";
        return (
          <div key={e.key} title={e.note} className={`flex min-w-0 flex-col gap-0.5 rounded-md border px-2.5 py-2 ${main ? "border-emerald-500/60 bg-emerald-500/10" : "border-[#1c2635] bg-[#0b1019]"}`}>
            <div className={`truncate text-[12.5px] font-semibold ${main ? "text-emerald-200" : "text-slate-300"}`}>{t.title}</div>
            <div className="truncate font-mono text-[12.5px] text-slate-400">{e.key === "theta" ? `${sym} ${f2(e.under)}'de kalırsa` : `${sym} ${arrow} ${f2(e.under)}`}</div>
            <div className="flex items-baseline gap-2 font-mono">
              <span className="text-[17px] font-bold text-slate-100">${f2(e.prem)}</span>
              <span className={`text-[13px] font-bold ${tone}`}>{pct(e.pct)}</span>
            </div>
            <div className="text-[11.5px] leading-snug text-slate-400">{e.key === "em" ? "seansın kalanında" : e.note ?? ""}</div>
            {t.help && <div className="text-[11.5px] leading-snug text-slate-500">{t.help}</div>}
          </div>
        );
      })}
    </div>
  );
}

/** başlık + açıklama — sayfanın diğer bölümleriyle aynı yazı düzeni */
function SectionHead({ n, title, sub, right }: { n: number; title: string; sub?: string; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
      <div className="min-w-0">
        <div className="text-[13px] font-semibold text-slate-200"><span className="mr-1.5 text-slate-500">{n}.</span>{title}</div>
        {sub && <div className="text-[11.5px] leading-snug text-slate-500">{sub}</div>}
      </div>
      {right}
    </div>
  );
}

function Tile({ label, value, sub, cls }: { label: string; value: string; sub: string; cls: string }) {
  return (
    <div className={`min-w-0 rounded-md border px-2.5 py-2 ${cls}`}>
      <div className="truncate text-[11.5px] font-semibold opacity-90">{label}</div>
      <div className="font-mono text-[19px] font-bold leading-tight">{value}</div>
      <div className="truncate font-mono text-[11.5px] text-slate-400">{sub}</div>
    </div>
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
    const id = setInterval(load, 10_000);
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
    // 2026-12-09: kullanıcının arşivden sildiği işlem gösterilmez (motor üretse de)
    const del = new Set(dayOk.deleted ?? []);
    return trades.filter((t) => !del.has(`${today}|${t.id}`)).map((t) => fz.get(t.id) ?? trackOption({ date: today, sym: symbol, trade: t, pick: modelPick(t, cfg, today, iv), steps: track.steps, fine: m1, nowSec }));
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
    void fetch(`/api/admin/engine/${symbol}/optarchive?days=250`, { credentials: "include", cache: "no-store" })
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
    : { cls: "border-[#1c2635] bg-[#0b1019] text-slate-300", text: ctx.kind };

  const sumAll = useMemo(() => (arch ? summarizeOpt(arch.flatMap((d) => d.recs)) : null), [arch]);
  /** son giriş saatinden sonra (açık pozisyon yoksa) emir hazırlığı gösterilmez — 15:55'te $0,02'lik öneri anlamsızdı */
  const lateNoEntry = !!nowSec && !cur?.pos && nowMin > cfg.trackEnd && nowMin < 20 * 60;
  const tpPctTxt = `+%${Math.round(OPT_TP_PCT * 100)}`;
  const todayTp = recs.filter((r) => r.tp).length;
  const todayPeak = recs.filter((r) => r.peak).map((r) => r.peak!.pct);
  const avgTodayPeak = todayPeak.length ? todayPeak.reduce((x, y) => x + y, 0) / todayPeak.length : null;
  const chainTxt = ladder
    ? `zincir ${new Date(ladder.fetchedAt * 1000).toLocaleTimeString("tr-TR", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" })} ET · ${ladder.source === "tradier" ? "Tradier" : symbol === "SPY" ? "Yahoo (yedek)" : "Yahoo"}`
    : replay ? "geçmiş gün · model fiyat" : err ? "zincir yok · model fiyat" : "zincir bekleniyor";
  const TH = "whitespace-nowrap px-2 py-1.5 text-[11.5px] font-semibold text-slate-500";
  const optHead = (
    <thead className="bg-[#0b1019]">
      <tr className="text-left">
        <th className={TH}>Tetik</th><th className={TH}>Kontrat</th><th className={`${TH} text-right`}>Alış</th>
        <th className={`${TH} text-right`}>Kâr al ({tpPctTxt})</th>
        <th className={`${TH} text-right`} title={`Başarı: ${tpPctTxt}'ye değdiyse ${tpPctTxt}; değmediyse takip sonu / şimdiki prim`}>Sonuç</th>
        <th className={`${TH} text-right`} title="Kâr alındıktan sonra da taşınan kontratın şimdiki (ya da takip sonundaki) primi">Şimdi / taşıma</th>
        <th className={`${TH} text-right`}>Zirve</th><th className={`${TH} text-right`}>Dip</th><th className={TH}>Durum</th>
      </tr>
    </thead>
  );
  /** önerilen kontrat sayısı (Takip işlemi · yoksa 2) — bugünkü işlemler; arşiv günlerinde bilinmez */
  const ctrOf = new Map(trades.map((t) => [t.id, t.contracts ?? 2]));
  /** bir opsiyon kaydı satırı — bugünkü takip ve arşiv aynı biçimde (arşivde canlı prim/tahmin yok) */
  const rowOf = (r: OptRec, isLive: boolean) => {
    const nCtr = isLive ? ctrOf.get(r.tradeId) ?? null : null;
    const live = isLive && !r.end && !replay ? liveOf(r) : null;
    const nowP = r.end ? r.end.prem : live?.now ?? null;
    /** taşıma: şimdiki / takip sonu prim, alışa göre (TP alındıktan sonra da) */
    const carry = nowP != null ? nowP / r.buy.prem - 1 : null;
    const tpLive = !r.tp && !r.end && live != null && live.now >= r.tpPrem;
    // başarı kriteri: TP +%20 değdiyse +%20 (kâr alındı) · değmediyse taşıma (açıkken şimdiki)
    const res = r.tp || tpLive ? OPT_TP_PCT : carry;
    const carrying = !!r.tp && !r.end;
    const est = isLive && !r.tp && !r.end && spot != null && !replay
      ? tpEstimates({ side: r.side, pick: r, buyPrem: r.buy.prem, spot, nowSec, h1: r.buy.under + (r.side === "CALL" ? 1 : -1) * Math.abs(r.buy.under - r.stopUnder), h2: null, rv }).find((e) => e.key === "tp20")
      : null;
    const stLabel = tpLive ? "KAPAT — KÂR AL" : carrying ? "✓ TAŞINIYOR" : r.status === "TP ALINDI" ? "✓ KÂR ALINDI" : r.status === "KAPANDI" ? "TP'SİZ BİTTİ" : r.status === "AÇIK" ? "AÇIK" : r.status;
    const stCls = tpLive ? STATUS_CLS["TP ALINDI"] : carrying ? STATUS_CLS["TAŞINIYOR"] : STATUS_CLS[r.status];
    const note = r.tp && r.end
      ? `Kâr ${r.tp.clock}'de alındı (${tpPctTxt}). Taşısaydık ${r.end.clock}'de ${pct(r.end.pct)} olurdu — ${r.end.reason}.`
      : carrying ? `Kâr ${r.tp!.clock}'de alındı (${tpPctTxt}). Kontrat taşınıyor${carry != null ? `, şu an ${pct(carry)}` : ""} — 15m yön dönene kadar izlenir.`
      : r.end ? `${tpPctTxt}'ye değmedi; ${r.end.clock}'de ${r.end.reason} (${pct(r.end.pct)}).`
      : tpLive ? `Prim kâr al seviyesinde — KAPAT. Sonrası taşıma olarak izlenir.`
      : est ? `Kâr al için ${symbol} ${r.side === "CALL" ? "≥" : "≤"} ${f2(est.under)} gerekli (${est.note ?? ""}).` : "Kâr al seviyesi bekleniyor.";
    return (
      <Fragment key={r.id}>
        <tr className={`border-t border-[#1c2635] ${tpLive ? "animate-pulse bg-emerald-500/15" : carrying ? "bg-emerald-500/[0.06]" : ""}`}>
          <td className="whitespace-nowrap px-2 pt-1.5 text-slate-300">{r.buy.clock} <b className={sideCls(r.side)}>{r.side}</b></td>
          <td className="whitespace-nowrap px-2 pt-1.5 text-slate-100" title={`${r.label}${r.src === "model" ? " · model fiyat" : ""}`}>{ctrName(symbol, r.side, r.strike, r.expiry, dteLabel(r.dte, cfg))}{nCtr != null && <b className="ml-1.5 rounded border border-sky-500/50 bg-sky-500/10 px-1.5 py-px font-sans text-[11.5px] text-sky-200">{nCtr} kontrat</b>}</td>
          <td className="whitespace-nowrap px-2 pt-1.5 text-right text-sky-200">${f2(r.buy.prem)}</td>
          <td className="whitespace-nowrap px-2 pt-1.5 text-right text-emerald-300">${f2(r.tpPrem)}{r.tp && <b className="ml-1">✓ {r.tp.clock}</b>}</td>
          <td className={`whitespace-nowrap px-2 pt-1.5 text-right font-bold ${res == null ? "text-slate-500" : res >= OPT_TP_PCT - 0.005 ? "text-emerald-300" : res >= 0 ? "text-amber-200" : "text-rose-300"}`}>{res != null ? pct(res) : "—"}</td>
          <td className={`whitespace-nowrap px-2 pt-1.5 text-right ${carry == null ? "text-slate-500" : carry >= 0 ? "text-emerald-200" : "text-rose-200"}`}>{nowP != null ? `$${f2(nowP)}` : "—"}{carry != null && <b className="ml-1">{pct(carry)}</b>}{r.end && <span className="ml-1 text-[11.5px] text-slate-500">{r.end.clock}</span>}</td>
          <td className="whitespace-nowrap px-2 pt-1.5 text-right text-emerald-200" title={r.peak ? `dayanak ${f2(r.peak.under)}` : ""}>{r.peak ? <>${f2(r.peak.prem)} <b>{pct(r.peak.pct)}</b> <span className="text-[11.5px] text-slate-500">{r.peak.clock}</span></> : "—"}</td>
          <td className="whitespace-nowrap px-2 pt-1.5 text-right text-rose-200" title={r.low ? `${r.low.clock} · dayanak ${f2(r.low.under)}` : ""}>{r.low ? <>${f2(r.low.prem)} <b>{pct(r.low.pct)}</b></> : "—"}</td>
          <td className="whitespace-nowrap px-2 pt-1.5"><span className={`rounded border px-2 py-0.5 font-sans text-[11.5px] font-bold ${stCls}`}>{stLabel}</span></td>
        </tr>
        <tr className={tpLive ? "bg-emerald-500/15" : carrying ? "bg-emerald-500/[0.06]" : ""}>
          <td colSpan={9} className="px-2 pb-1.5 pt-0.5 font-sans text-[12.5px] leading-snug text-slate-400">
            {note} <span className="text-slate-600">· motor stopunda prim ${f2(r.stopPrem)} (bilgi)</span>
          </td>
        </tr>
      </Fragment>
    );
  };

  /** 2026-12-10: bugünkü takibin sermaye özeti — önerilen kontrat sayısıyla (Takip işlemi · yoksa 2), 1 kontrat = 100 hisse.
   *  Maliyet = alış primi · +%20 sonucu = tablodaki "Sonuç" sütunu · taşıma = şimdiki (biten kontratta takip sonu) prim */
  const cap = (() => {
    if (!recs.length) return null;
    let cost = 0, nCtr = 0, tpUsd = 0, value = 0, openCost = 0, openVal = 0, openCtr = 0, tpN = 0;
    for (const r of recs) {
      const n = ctrOf.get(r.tradeId) ?? 2;
      const c = r.buy.prem * 100 * n;
      const live = !r.end ? liveOf(r) : null;
      const nowP = r.end ? r.end.prem : live?.now ?? null;
      const tpLive = !r.tp && !r.end && live != null && live.now >= r.tpPrem;
      const res = r.tp || tpLive ? OPT_TP_PCT : nowP != null ? nowP / r.buy.prem - 1 : 0;
      const v = nowP != null ? nowP * 100 * n : c;
      cost += c; nCtr += n; tpUsd += c * res; value += v;
      if (r.tp || tpLive) tpN++;
      if (!r.end) { openCost += c; openVal += v; openCtr += n; }
    }
    return { cost, nCtr, tpUsd, value, openCost, openVal, openCtr, tpN };
  })();
  const sgnCls = (v: number) => (v >= 0 ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200" : "border-rose-500/40 bg-rose-500/10 text-rose-200");

  return (
    <div className={`${SURFACE} overflow-hidden`}>
      {/* ── başlık (sayfanın diğer bölümleriyle aynı) ── */}
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full flex-wrap items-center justify-between gap-2 border-b border-[#1c2635] px-3 py-2 text-left hover:bg-white/[0.02]">
        <span className="min-w-0">
          <span className="block text-[13px] font-semibold text-slate-200">Opsiyon · Emir Hazırlığı ve Takip</span>
          <span className="block text-[11.5px] text-slate-500">Önerilen kontrat, kâr al ({tpPctTxt}) seviyesi ve bugün açılan kontratların takibi</span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          {daily && <span className={`whitespace-nowrap rounded border px-2 py-0.5 font-semibold ${zeroOpen ? "border-emerald-500/50 text-emerald-300" : "border-rose-500/50 text-rose-300"}`}>{zeroOpen ? "0DTE açık" : "0DTE kapalı (12:00)"}</span>}
          {rv != null && <span className="whitespace-nowrap rounded border border-[#1c2635] px-2 py-0.5 text-slate-400" title="Gerçekleşen oynaklık (bugünkü 5m)">oynaklık %{Math.round(rv * 100)}</span>}
          <span className="whitespace-nowrap rounded border border-[#1c2635] px-2 py-0.5 text-slate-400" title={err ?? ""}>{chainTxt}</span>
          <span className="w-4 text-center text-slate-400">{open ? "▾" : "▸"}</span>
        </span>
      </button>
      {open && (
        <div className="flex flex-col gap-4 p-3">
          {/* ── 1. EMİR HAZIRLIĞI ── */}
          <section className="flex flex-col gap-2">
            <SectionHead n={1} title="Emir hazırlığı" sub="Tetik gelince gönderilecek emir — alış limiti tetik mumunun kapanışındaki prim" />
            {lateNoEntry ? (
              <div className="rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-3 text-[12.5px] text-slate-400">Bugün yeni giriş yok — son giriş saati {String(Math.floor(cfg.trackEnd / 60)).padStart(2, "0")}:{String(cfg.trackEnd % 60).padStart(2, "0")} ET geçti. Açılan kontratların takibi aşağıda.</div>
            ) : !ctx ? (
              <div className="rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-3 text-[12.5px] text-slate-400">Takip Sistemi şu an yön vermiyor (15m belirsiz) — kontrat önerisi yok. Erken uyarı gelince bu bölüm emri hazırlar.</div>
            ) : (
              <div className={`flex flex-col gap-2.5 rounded-md border-2 p-2.5 ${stage?.cls ?? ""}`}>
                <div className="text-[13px] font-bold leading-snug">{stage?.text}</div>
                {rb && recPick?.expiry ? (
                  <>
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className={`whitespace-nowrap font-mono text-[16px] font-extrabold ${sideCls(ctx.side)}`}>{ctrName(symbol, ctx.side, rb.strike, recPick.expiry, recPick.target === 0 ? "0DTE" : `${recPick.target}DTE`)}</span>
                      <span className="whitespace-nowrap text-[12.5px] text-slate-400">{rb.label} · delta {Math.abs(rb.delta).toFixed(2)} · IV %{Math.round(rb.iv * 100)}{rb.ivSrc === "model" ? " (model)" : ""}{rb.mid != null ? ` · zincir ortası $${f2(rb.mid)}` : ""}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                      <Tile label="Alış limiti" value={`$${f2(rb.prem)}`} sub={`tetikte · ${symbol} ${f2(ctx.entry)}`} cls="border-sky-500/40 bg-sky-500/10 text-sky-200" />
                      <Tile label="Kovalama sınırı" value={`$${f2(rb.prem * (1 + OPT_CHASE_PCT))}`} sub="prim bunun üstündeyse alma" cls="border-amber-500/40 bg-amber-500/10 text-amber-200" />
                      <Tile label={`Kâr al (${tpPctTxt})`} value={`$${f2(rb.prem * (1 + OPT_TP_PCT))}`} sub={(() => { const e = tpEst.find((x) => x.key === "tp20"); return e ? `${symbol} ${ctx.side === "CALL" ? "≥" : "≤"} ${f2(e.under)}` : "prim hedefi"; })()} cls="border-emerald-500/40 bg-emerald-500/10 text-emerald-200" />
                      <Tile label="Motor stopunda prim" value={`$${f2(rb.premStop)}`} sub={`${symbol} ${f2(ctx.stop)} · ${pct(-rb.lossPct)}`} cls="border-rose-500/40 bg-rose-500/10 text-rose-200" />
                    </div>
                    {rb.expensive.length > 0 && <div className="text-[12.5px] text-amber-300">⚠ {rb.expensive.join(" · ")}</div>}
                    {tpEst.length > 0 && (
                      <div className="flex flex-col gap-1.5">
                        <div className="text-[12.5px] font-semibold text-slate-300">Senaryolar — {symbol} bu seviyeye gelirse prim ne olur <span className="font-normal text-slate-500">(alış ${f2(rb.prem)}&apos;a göre, zaman kaybı dahil)</span></div>
                        <ScenarioCards rows={tpEst} sym={symbol} side={ctx.side} />
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-[12.5px] text-slate-400">{recPick?.why ?? "kontrat hesaplanıyor"}</div>
                )}
              </div>
            )}
          </section>

          {/* ── 2. BUGÜNKÜ OPSİYON TAKİBİ ── */}
          {recs.length > 0 && (
            <section className="flex flex-col gap-2">
              <SectionHead
                n={2}
                title="Bugünkü opsiyon takibi"
                sub={`${tpPctTxt}'de kâr alınır ve işaretlenir; kontrat 15m yön dönene kadar taşınır — "taşısaydık" sonucu ayrıca görünür`}
                right={
                  <span className="flex flex-wrap gap-1.5 text-[12.5px]">
                    <span className="whitespace-nowrap rounded border border-[#1c2635] px-2 py-0.5 text-slate-300">{recs.length} işlem</span>
                    <span className="whitespace-nowrap rounded border border-emerald-500/50 bg-emerald-500/10 px-2 py-0.5 font-semibold text-emerald-300">kâr al {todayTp}/{recs.length}</span>
                    {avgTodayPeak != null && <span className="whitespace-nowrap rounded border border-[#1c2635] px-2 py-0.5 text-emerald-200">ort. zirve {pct(avgTodayPeak)}</span>}
                  </span>
                }
              />
              {cap && (
                <div className="flex flex-col gap-1">
                  <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                    <Tile label="Günlük maliyet" value={usd(cap.cost)} sub={`${cap.nCtr} kontrat · ${recs.length} işlem`} cls="border-sky-500/40 bg-sky-500/10 text-sky-200" />
                    <Tile label="Anlık maliyet (açık)" value={usd(cap.openCost)} sub={cap.openCtr ? `${cap.openCtr} kontrat · şimdi ${usd(cap.openVal)}` : "açık kontrat yok"} cls="border-[#1c2635] bg-[#0b1019] text-slate-200" />
                    <Tile label={`${tpPctTxt}'de kâr realizasyonu`} value={usdS(cap.tpUsd)} sub={`${pct(cap.cost ? cap.tpUsd / cap.cost : 0)} · kâr al ${cap.tpN}/${recs.length}`} cls={sgnCls(cap.tpUsd)} />
                    <Tile label="Taşıma — mevcut sermaye" value={usd(cap.value)} sub={`${usdS(cap.value - cap.cost)} · ${pct(cap.cost ? cap.value / cap.cost - 1 : 0)}`} cls={sgnCls(cap.value - cap.cost)} />
                  </div>
                  <div className="text-[11.5px] text-slate-500">Önerilen kontrat sayısıyla (1 kontrat = 100 hisse) · açık kontratlar anlık model primiyle, biten kontratlar takip sonu primiyle · yaklaşık değer, komisyon hariç</div>
                </div>
              )}
              <div className="overflow-x-auto rounded-md border border-[#1c2635]">
                <table className="w-full min-w-[800px] border-collapse text-[12.5px]">
                  {optHead}
                  <tbody className="font-mono">
                    {recs.slice().reverse().map((r) => rowOf(r, true))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* ── vade merdiveni (açılır) ── */}
          {ctx && (
            <section className="flex flex-col gap-2">
              <button type="button" onClick={() => setShowLadder((v) => !v)} className="self-start text-[12.5px] font-semibold text-slate-300 hover:text-white">
                {showLadder ? "▾" : "▸"} Tüm vadeler ve strike merdiveni <span className="font-normal text-slate-500">(0 · 3 · 7 · 14 · 21 · 30 gün)</span>
              </button>
              {showLadder && (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[12.5px] text-slate-400">
                    <b className={sideCls(ctx.side)}>{ctx.kind}</b>
                    <span className="font-mono">giriş {f2(ctx.entry)} · stop {f2(ctx.stop)} · +1R {f2(ctx.entry + (ctx.side === "CALL" ? 1 : -1) * Math.abs(ctx.entry - ctx.stop))}</span>
                    {daily && dteNow != null && <span className="text-amber-300">yeni giriş vadesi: {dteLabel(dteNow, cfg)}</span>}
                  </div>
                  <div className="overflow-x-auto rounded-md border border-[#1c2635]">
                    <table className="w-full min-w-[820px] border-collapse text-[12.5px]">
                      <thead className="bg-[#0b1019]">
                        <tr className="text-left">
                          <th className={TH}>Vade</th><th className={TH}>Önerilen</th><th className={`${TH} text-right`}>Prim</th><th className={`${TH} text-right`}>Delta</th>
                          <th className={`${TH} text-right`}>IV</th><th className={`${TH} text-right`}>+1R&apos;de</th><th className={`${TH} text-right`}>Stopta</th><th className={`${TH} text-right`}>Kazanç/kayıp</th>
                          <th className={`${TH} text-right`} title="Fiyat girişten stopa doğru %25 geri çekilirken alınırsa (limit emir)">Geri çekilme limiti</th><th className={TH}>Not</th>
                        </tr>
                      </thead>
                      <tbody className="font-mono">
                        {picks.map((p) => {
                          const closed = daily && p.target === 0 && !zeroOpen;
                          const rec = daily ? p.target === dteNow : false;
                          const b = p.best;
                          return (
                            <tr key={p.target} onClick={() => setSel(sel === p.target ? null : p.target)}
                              className={`cursor-pointer border-t border-[#1c2635] hover:bg-white/[0.03] ${closed ? "opacity-40" : ""} ${rec ? "bg-amber-400/[0.06]" : ""}`}>
                              <td className="whitespace-nowrap px-2 py-1 font-bold text-slate-200">{p.target === 0 ? "0DTE" : `${p.target}DTE`}<span className="ml-1 font-normal text-slate-500">{p.expiry?.slice(5).split("-").reverse().join(".")}{p.dte !== p.target ? ` (${p.dte}g)` : ""}</span>{rec && <span className="ml-1 text-amber-300">◀</span>}</td>
                              {closed ? <td colSpan={9} className="px-2 font-sans text-rose-300">kapalı — 12:00&apos;ye kadar 0DTE işlemi olmadı, bugün yeni 0DTE girişi yok</td> : !b ? <td colSpan={9} className="px-2 font-sans text-slate-500">{p.why}</td> : (
                                <>
                                  <td className={`whitespace-nowrap px-2 font-bold ${ctx.side === "CALL" ? "text-emerald-300" : "text-rose-300"}`}>{ctx.side === "CALL" ? "C" : "P"} {b.strike} <span className="font-normal text-slate-400">{b.label}</span></td>
                                  <td className="whitespace-nowrap px-2 text-right text-slate-100">${f2(b.prem)}</td>
                                  <td className="whitespace-nowrap px-2 text-right">{Math.abs(b.delta).toFixed(2)}</td>
                                  <td className={`whitespace-nowrap px-2 text-right ${b.tooExpensive ? "text-rose-300" : b.expensive.length ? "text-amber-300" : ""}`}>%{Math.round(b.iv * 100)}{b.ivSrc === "model" ? "*" : ""}</td>
                                  <td className="whitespace-nowrap px-2 text-right text-emerald-300">{pct(b.gainPct)}</td>
                                  <td className="whitespace-nowrap px-2 text-right text-rose-300">{pct(-b.lossPct)}</td>
                                  <td className="whitespace-nowrap px-2 text-right text-slate-200">{b.rr.toFixed(2)}</td>
                                  <td className="whitespace-nowrap px-2 text-right text-sky-300">{p.limit ? `$${f2(p.limit.prem)} @${f2(p.limit.under)}` : "—"}</td>
                                  <td className={`max-w-[240px] truncate px-2 font-sans ${b.expensive.length ? "text-amber-300" : "text-slate-500"}`} title={[p.why, ...b.expensive].join(" · ")}>{b.expensive.length ? `⚠ ${b.expensive.join(" · ")}` : p.live ? "uygun" : "model"}</td>
                                </>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {selPick && (
                    <div className="overflow-x-auto rounded-md border border-[#1c2635] bg-[#0b1019] p-2">
                      <div className="mb-1 text-[12.5px] font-semibold text-slate-300">{selPick.target === 0 ? "0DTE" : `${selPick.target}DTE`} · {selPick.expiry} · strike merdiveni <span className="font-normal text-slate-500">({selPick.why})</span></div>
                      <table className="w-full min-w-[820px] border-collapse text-[12.5px]">
                        <thead>
                          <tr className="text-left">
                            <th className={TH}>Strike</th><th className={`${TH} text-right`}>Alış/Satış</th><th className={`${TH} text-right`}>Prim</th><th className={`${TH} text-right`}>Delta</th><th className={`${TH} text-right`}>Gamma</th>
                            <th className={`${TH} text-right`}>Theta/gün</th><th className={`${TH} text-right`}>Vega</th><th className={`${TH} text-right`}>IV</th><th className={`${TH} text-right`}>+1R</th><th className={`${TH} text-right`}>Stop</th><th className={`${TH} text-right`}>K/K</th><th className={TH}>Uyarı</th>
                          </tr>
                        </thead>
                        <tbody className="font-mono">
                          {selPick.rows.map((r) => (
                            <tr key={r.strike} className={`border-t border-[#1c2635] ${selPick.best?.strike === r.strike ? "bg-emerald-500/[0.08]" : ""}`}>
                              <td className="whitespace-nowrap px-2 py-1 text-slate-200">{r.strike} <span className="text-slate-500">{r.label}</span>{selPick.best?.strike === r.strike && <b className="ml-1 text-emerald-300">★</b>}</td>
                              <td className="whitespace-nowrap px-2 text-right text-slate-400">{r.bid != null && r.ask != null ? `${f2(r.bid)}/${f2(r.ask)}` : "—"}</td>
                              <td className="whitespace-nowrap px-2 text-right text-slate-100">{f2(r.prem)}</td>
                              <td className="whitespace-nowrap px-2 text-right">{Math.abs(r.delta).toFixed(2)}</td>
                              <td className="whitespace-nowrap px-2 text-right">{r.gamma.toFixed(3)}</td>
                              <td className="whitespace-nowrap px-2 text-right">{f2(r.thetaDay)}</td>
                              <td className="whitespace-nowrap px-2 text-right">{f2(r.vega)}</td>
                              <td className="whitespace-nowrap px-2 text-right">%{Math.round(r.iv * 100)}</td>
                              <td className="whitespace-nowrap px-2 text-right text-emerald-300">{pct(r.gainPct)}</td>
                              <td className="whitespace-nowrap px-2 text-right text-rose-300">{pct(-r.lossPct)}</td>
                              <td className="whitespace-nowrap px-2 text-right">{r.rr.toFixed(2)}</td>
                              <td className="max-w-[220px] truncate px-2 font-sans text-amber-300" title={r.expensive.join(" · ")}>{r.expensive.join(" · ")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* ── arşiv ── */}
          <section className="flex flex-col gap-2">
            <button type="button" onClick={() => setShowArch((v) => !v)} className="self-start text-[12.5px] font-semibold text-slate-300 hover:text-white">
              {showArch ? "▾" : "▸"} Arşiv — öneriler, takip ve sonuçlar <span className="font-normal text-slate-500">(tüm kayıtlar, gün gün)</span>
            </button>
            {showArch && (
              !arch ? <div className="text-[12.5px] text-slate-500">yükleniyor…</div> : !arch.length ? <div className="text-[12.5px] text-slate-500">Henüz kayıt yok — kayıtlar canlı sayfa açıkken her tetikte yazılır.</div> : (
                <>
                  {sumAll && (
                    <div className="flex flex-wrap gap-1.5 text-[12.5px]">
                      <span className="rounded border border-[#1c2635] px-2 py-0.5 text-slate-300">{sumAll.n} öneri · {sumAll.done} sonuçlandı</span>
                      <span className="rounded border border-emerald-500/50 bg-emerald-500/10 px-2 py-0.5 font-semibold text-emerald-300">kâr al {tpPctTxt}: {sumAll.tp} (%{sumAll.done ? Math.round((100 * sumAll.tp) / sumAll.done) : 0})</span>
                      {sumAll.avgPct != null && <span className="rounded border border-[#1c2635] px-2 py-0.5 text-slate-300">ort. sonuç {pct(sumAll.avgPct)}</span>}
                      {sumAll.avgPeak != null && <span className="rounded border border-[#1c2635] px-2 py-0.5 text-emerald-200">ort. zirve {pct(sumAll.avgPeak)}</span>}
                      {sumAll.avgLow != null && <span className="rounded border border-[#1c2635] px-2 py-0.5 text-rose-200">ort. dip {pct(sumAll.avgLow)}</span>}
                    </div>
                  )}
                  <div className="flex max-h-[900px] flex-col gap-3 overflow-auto pr-1">
                    {arch.filter((d) => d.recs.length > 0).map((d) => {
                      const dr = d.recs.slice().sort((x, y) => x.buy.t - y.buy.t);
                      const tpN = dr.filter((r) => r.tp).length;
                      const pk = dr.filter((r) => r.peak).map((r) => r.peak!.pct);
                      const avgPk = pk.length ? pk.reduce((x, y) => x + y, 0) / pk.length : null;
                      const [yy, mm, dd] = d.date.split("-");
                      return (
                        <div key={d.date} className="flex flex-col gap-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[13px] font-semibold text-slate-200">{dd}.{mm}.{yy}{d.date === today && <span className="ml-1.5 font-normal text-slate-500">(bugün)</span>}</span>
                            <span className="flex flex-wrap gap-1.5 text-[12.5px]">
                              <span className="whitespace-nowrap rounded border border-[#1c2635] px-2 py-0.5 text-slate-300">{dr.length} işlem</span>
                              <span className="whitespace-nowrap rounded border border-emerald-500/50 bg-emerald-500/10 px-2 py-0.5 font-semibold text-emerald-300">kâr al {tpN}/{dr.length}</span>
                              {avgPk != null && <span className="whitespace-nowrap rounded border border-[#1c2635] px-2 py-0.5 text-emerald-200">ort. zirve {pct(avgPk)}</span>}
                            </span>
                          </div>
                          <div className="overflow-x-auto rounded-md border border-[#1c2635]">
                            <table className="w-full min-w-[800px] border-collapse text-[12.5px]">
                              {optHead}
                              <tbody className="font-mono">
                                {dr.slice().reverse().map((r) => rowOf(r, false))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )
            )}
          </section>

          {/* ── açıklama ── */}
          <ul className="list-disc space-y-0.5 border-t border-[#1c2635] pl-5 pt-2 text-[11.5px] leading-snug text-slate-500">
            <li>Alış: TETİK mumunun kapanışındaki prim (limit). Erken uyarıda emri hazırla, tetikte gönder; prim kovalama sınırının üstündeyse alma.</li>
            <li>Kâr al {tpPctTxt}: prim alışın %{Math.round(OPT_TP_PCT * 100)} üstüne değince sesli &quot;KAPAT&quot;. Kontrat sonra da 15m yön dönene ya da 15:55&apos;e kadar izlenir (taşıma); opsiyon takibinde stop yok, &quot;motor stopunda prim&quot; yalnız bilgi.</li>
            <li>Primler Black-Scholes modeli, günün sabit IV&apos;siyle — emir öncesi zinciri kontrol et. Seçim: delta hedefine en yakın strike (0DTE 0,50 · 1–10 gün 0,55 · 11+ gün 0,60); spread &gt; %12 ya da IV/RV ≥ 1,5 olan seçilmez.</li>
            <li>Ölçüm (1m, 17–21 seans): tetikten sonra prim dibini beklemek (0,25R geri çekilme) toplam sonucu düşürdü — geri çekilmeden giden işlemler çoğunlukla kazananlar.</li>
          </ul>
        </div>
      )}
    </div>
  );
}
