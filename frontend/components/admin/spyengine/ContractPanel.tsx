"use client";

/**
 * v3.40 (2026-12-16) — 1m ALIM: erken uyarı/tetikte kontratın prim grafiği (PremChart), tetik priminin %12 altına limit, 3 dk geri sayım,
 * dolmazsa piyasadan (ölçüm: optionTrack.ts). SPY kayıtları gerçek Tradier primiyle (applyReal); +%30/40/50 kutuları; prim arşivi sayfası.
 *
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

import type { ChefNow } from "@/components/admin/spyengine/FollowPanel";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Bar } from "@/lib/spyengine/core";
import { isTradingDay, nyClock, nyParts, rthCloseMinOf } from "@/lib/spyengine/core";
import type { OptionLadder } from "@/lib/spyengine/optionFetch";
import { midOf, pickContract, realizedVol, type OptSide, type PickResult } from "@/lib/spyengine/optionPick";
import Link from "next/link";
import { ArmCard, BuyTicket, type SysRow, useOrderDesk } from "@/components/admin/spyengine/OrderDesk";
import AccountsHub from "@/components/admin/spyengine/AccountsHub";
import ContractTabs from "@/components/admin/spyengine/ContractTabs";
import PremChart, { type PremLevel } from "@/components/admin/spyengine/PremChart";
import {
  applyReal, OPT_CHIEF_FROM, resultOf, withChief, type ChiefFill, carryGate, entryCheck, limitOf, modelPick, cutDue, holdRead, OPT_CARRY_PCT, OPT_SMART_SYMS, OPT_CUT_MAX, OPT_CUT_MIN, OPT_SQ_MIN, OPT_LIMIT_MIN, OPT_LIMIT_PCT, OPT_LIMIT_SYMS, OPT_TRIGGER_SYMS, OPT_TP_MORE, OPT_TP_PCT, offsetOf, premAt, summarizeOpt, tpEstimates, tpHit, trackOption,
  usesCarry, usesCheck, usesLimit, usesRealPrem, type OptRec, type PremBar, type TpEstimate,
} from "@/lib/spyengine/optionTrack";
import { dteLabel, halfDayCfg, type TrackAlert, type TrackCfg, type TrackRead } from "@/lib/spyengine/tracker";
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
  if (r?.noonStop) return null; // 12:00'ye kadar işlem açılmadı → öneri yok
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
const HOLD_CLS = {
  exit: "border-amber-400 bg-amber-400/20 text-amber-100",
  warn: "border-amber-500/50 bg-amber-500/10 text-amber-100",
  good: "border-emerald-500/50 bg-emerald-500/10 text-emerald-100",
  info: "border-sky-500/50 bg-sky-500/10 text-sky-100",
} as const;
/** verilen çıkış önerisi sonradan düzelen veriyle geri alınmaz */
const lockOf = (r: OptRec | undefined) => (r?.cut ? { t: r.cut.t, why: r.cut.why } : null);
const STATUS_CLS: Record<string, string> = {
  "AÇIK": "border-sky-500/50 text-sky-300", "TP ALINDI": "border-emerald-500/60 bg-emerald-500/10 text-emerald-300",
  STOP: "border-rose-500/60 bg-rose-500/10 text-rose-300", KAPANDI: "border-slate-500/50 text-slate-300",
};

/** v3.27 senaryo kartları: "dayanak şu seviyeye gelirse → prim şu olur" (alış limitine göre) — tablo yerine eşit kartlar, satır kırılmaz */
const SCEN_TEXT: Record<string, { title: string; help: string }> = {
  h1: { title: "+1R hedefi", help: "motorun ilk hedefi" },
  h2: { title: "+2R hedefi", help: "motorun ikinci hedefi" },
  em: { title: "Güçlü gün (1σ)", help: "seansın kalanında olağan en geniş hareket — tavan değil" },
  theta: { title: "Fiyat yerinde sayarsa", help: "yalnız zaman kaybı" },
};

function ScenarioCards({ rows, sym, side }: { rows: TpEstimate[]; sym: string; side: OptSide }) {
  const arrow = side === "CALL" ? "≥" : "≤";
  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {rows.map((e) => {
        const t = SCEN_TEXT[e.key] ?? { title: e.label, help: "" };
        const tone = e.pct >= OPT_TP_PCT - 0.005 ? "text-emerald-300" : e.pct >= 0 ? "text-amber-200" : "text-rose-300";
        return (
          <div key={e.key} title={e.note} className="flex min-w-0 flex-col gap-0.5 rounded-md border border-[#1c2635] bg-[#0b1019] px-2.5 py-2">
            <div className="truncate text-[12.5px] font-semibold text-slate-300">{t.title}</div>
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
/** onToggle verilirse başlık aç/kapa düğmesi olur (v3.79) */
function SectionHead({ n, title, sub, right, open, onToggle }: { n: number; title: string; sub?: string; right?: ReactNode; open?: boolean; onToggle?: () => void }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
      <div className="min-w-0">
        <div className="text-[13px] font-semibold text-slate-200">
          {onToggle ? (
            <button type="button" onClick={onToggle} aria-expanded={open} className="font-semibold hover:text-white"><span className="mr-1.5">{open ? "▾" : "▸"}</span><span className="mr-1.5 text-slate-500">{n}.</span>{title}</button>
          ) : <><span className="mr-1.5 text-slate-500">{n}.</span>{title}</>}
        </div>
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

const TP_ALL = [OPT_TP_PCT, ...OPT_TP_MORE];
const tpName = (q: number) => `+%${Math.round(q * 100)}`;
const keyOf = (c: { side: OptSide; strike: number; expiry: string }) => `${c.side}|${c.strike}|${c.expiry}`;
const round2 = (v: number) => Math.round(v * 100) / 100;

/** +%30 / +%40 / +%50 kutucukları — değdiyse yeşil ve saati, değmediyse hedef prim */
function TpBoxes({ r }: { r: OptRec }) {
  return (
    <span className="inline-flex gap-1">
      {OPT_TP_MORE.map((q) => {
        const hit = tpHit(r, q), v = f2(r.buy.prem * (1 + q));
        return (
          <span key={q} title={`${tpName(q)} = $${v} · ${hit ? `değdi${hit.clock ? ` ${hit.clock}` : " (saat kaydı yok)"}` : "değmedi"}`}
            className={`inline-flex min-w-[58px] flex-col items-center rounded border px-1 py-px leading-tight ${hit ? "border-emerald-400 bg-emerald-500/20 text-emerald-200" : "border-[#1c2635] text-slate-500"}`}>
            <span className="font-sans text-[11.5px] font-bold">{hit ? "✓ " : ""}{tpName(q)}</span>
            <span className="text-[11.5px]">{hit?.clock ?? `$${v}`}</span>
          </span>
        );
      })}
    </span>
  );
}

interface PremFeed { contracts: Record<string, { bars: PremBar[]; quote: { bid: number | null; ask: number | null; last: number | null } | null }> }

export default function ContractPanel({
  symbol, track, cfg, price, nowSec, m5, m1, replay, prewarn, chef, idle, onAlarm, onRecs, onPopLive,
}: {
  /** v3.69 BOGA Şef'in şu anki sözü (yalnız SPY canlı): varsa durum satırı onu gösterir */
  chef?: ChefNow | null;
  /** v3.97: motor açık sayıyor ama Şef'in elinde işlem yok */ idle?: boolean;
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
  /** v3.58: canlı takibi ayrı pencerede aç */
  onPopLive?: (key?: string) => void;
  /** sesli uyarı (TP +%20 KAPAT · yön değişti) — ses düğmesinden bağımsız çalar */
  onAlarm?: (kind: "fired" | "imminent" | "cash", text: string) => void;
  /** bugünün opsiyon takip kayıtları — Önerilen İşlemler aynı kayıtla TP +%20 başarısını gösterir (tek kaynak) */
  onRecs?: (recs: OptRec[]) => void;
}) {
  const [open, setOpen] = usePersistedState("spyengine_ui_contracts", true);
  const [showLadder, setShowLadder] = useState(false);
  const [showArch, setShowArch] = useState(false);
  // v3.79 (kullanıcı isteği): kontrat takibi, bugünkü takip ve açıklamalar varsayılan kapalı
  const [showContracts, setShowContracts] = useState(false);
  const [showToday, setShowToday] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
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
  const real = usesRealPrem(symbol) && !replay;
  const baseRecs = useMemo<OptRec[]>(() => {
    if (!track || !nowSec || !dayOk || dayOk.iv == null) return [];
    // her zaman sayfanın kendi motor işlemleri (sunucu oynatması saatleri kaydırabilir); biten sayfa kaydı sunucudan, donmuş
    const iv = dayOk.iv;
    const fz = new Map(dayOk.recs.filter((r) => r.end != null && r.by !== "server" && (!real || r.src === "tradier")).map((r) => [r.tradeId, r]));
    // 2026-12-09: kullanıcının arşivden sildiği işlem gösterilmez (motor üretse de)
    const del = new Set(dayOk.deleted ?? []);
    const lk = new Map(dayOk.recs.map((r) => [r.tradeId, lockOf(r)]));
    return trades.filter((t) => !del.has(`${today}|${t.id}`)).map((t) => fz.get(t.id) ?? trackOption({ date: today, sym: symbol, trade: t, pick: modelPick(t, cfg, today, iv), steps: track.steps, fine: m1, nowSec, lock: lk.get(t.id) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track, dayOk, closedSlot, today, symbol, real]);

  // ── v3.40 gerçek prim: bugünkü kayıtların ve önerilen kontratın 1m mumları + canlı alış/satış (4 sn; sunucu önbellekli) ──
  const selPick = picks.find((p) => p.dte === sel || p.target === sel) ?? null;
  const recDte = daily ? (dteNow ?? (zeroOpen ? 0 : cfg.dteAfterCutoff)) : ladderDtes[0];
  const recPick = picks.find((p) => p.target === recDte) ?? picks[0] ?? null;
  const rb = recPick?.best ?? null;
  const recKey = ctx && rb && recPick?.expiry ? keyOf({ side: ctx.side, strike: rb.strike, expiry: recPick.expiry }) : null;
  const [prem, setPrem] = useState<PremFeed["contracts"]>({});
  /** art arda başarısız okuma — gerçek prim yoksa kayıt model primle yazılır (kapanışta sunucu düzeltir) */
  const [premFail, setPremFail] = useState(0);
  const wantKeys = [...new Set([...(recKey ? [recKey] : []), ...baseRecs.filter((r) => r.src !== "tradier").reverse().map(keyOf)])].slice(0, 8).join(",");
  useEffect(() => {
    if (!real || !wantKeys) return;
    let alive = true;
    const load = async () => {
      try {
        const j = await (await fetch(`/api/admin/engine/${symbol}/optprem?c=${encodeURIComponent(wantKeys)}`, { credentials: "include", cache: "no-store" })).json();
        if (!alive) return;
        if (j.ok && j.live) { setPrem((old) => ({ ...old, ...(j.live as PremFeed).contracts })); setPremFail(0); } else setPremFail((n) => n + 1);
      } catch { if (alive) setPremFail((n) => n + 1); }
    };
    void load();
    const id = setInterval(() => {
      const m = nyParts(Math.floor(Date.now() / 1000)).minutes;
      if (m >= 570 && m <= 16 * 60 + 16) void load();
    }, 4000);
    return () => { alive = false; clearInterval(id); };
  }, [real, wantKeys, symbol]);
  const under = useMemo(() => new Map((m1 ?? []).map((b) => [b.time, b])), [m1]);
  const allRecs = useMemo(() => baseRecs.map((r) => {
    if (!real || r.src === "tradier") return r;
    const p = prem[keyOf(r)];
    return (p && applyReal(r, p.bars, nowSec, under, lockOf(dayOk?.recs.find((x) => x.tradeId === r.tradeId && x.src === "tradier")))) ?? r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [baseRecs, prem, closedSlot, real]);
  /** SPY'de gerçek prim henüz okunmadı — model primiyle alarm/emir fiyatı verilmez */
  const unread = (r: OptRec) => real && r.src !== "tradier" && premFail < 5;
  /** v3.52 taşıma kapısı: takipteki kontrat +%30'a değmeden yeni kontrat açılmaz (21 Ara'dan) */
  const gated = useMemo(() => carryGate(allRecs), [allRecs]);
  /** emir bekliyor: limit konuldu, dolmadı, 3 dk geçmedi */
  const waiting = gated.find((r) => r.pending) ?? null;
  /** motorun ham kaydı: arşive bu yazılır */
  const rawRecs = useMemo(() => gated.filter((r) => !r.pending && !r.skip), [gated]);
  /** v3.98: SPY'de gösterilen kayıt Şef'in alış ve satışlarıyla aynıdır */
  const chiefOn = symbol === "SPY" && !replay && today >= OPT_CHIEF_FROM;
  const [fills, setFills] = useState<ChiefFill[]>([]);
  useEffect(() => {
    if (!chiefOn) return;
    let alive = true;
    const load = () => void fetch(`/api/admin/spyengine/v2/follow?date=${today}`, { credentials: "include", cache: "no-store" })
      .then((r) => r.json()).then((j) => { if (alive && j.ok) setFills((j.items ?? []) as ChiefFill[]); }).catch(() => { /* sonraki denemede */ });
    load();
    const id = setInterval(load, 4000);
    return () => { alive = false; clearInterval(id); };
  }, [chiefOn, today]);
  const seenRecs = useMemo(() => (chiefOn ? rawRecs.map((r) => withChief(r, fills)) : rawRecs), [rawRecs, chiefOn, fills]);
  const recs = useMemo(() => seenRecs.filter((r) => !r.skip), [seenRecs]);
  /** v3.52: alınmayan tetikler (3. dakika teyidi geçmedi · taşıma kapısı) — arşive yazılmaz, tabloda bilgi satırı */
  const skipped = useMemo(() => [...gated, ...(chiefOn ? seenRecs : [])].filter((r) => r.skip), [gated, chiefOn, seenRecs]);
  const checkOn = usesCheck(symbol, today, 0);

  useEffect(() => { onRecs?.(recs); }, [recs, onRecs]);

  // canlı prim — gerçek kayıtta canlı alış/satış ortası (yoksa son 1m kapanış), modelde kaydın kendi modeli
  const liveOf = (r: OptRec) => {
    if (spot == null || replay) return null;
    if (r.src === "tradier") {
      const p = prem[keyOf(r)], q = p?.quote;
      const v = q?.bid != null && q.ask != null && q.bid > 0 ? (q.bid + q.ask) / 2 : p?.bars.at(-1)?.[4];
      return v != null ? { now: round2(v) } : null;
    }
    return { now: round2(premAt(r.side, r, spot, nowSec)) };
  };

  // ── uyarılar: TP +%20 KAPAT (canlı prim TP'ye değince ya da kapanmış mumda TP) · yön değişti (takip bitti) — her biri bir kez ──
  const alarmed = useRef<Set<string> | null>(null);
  /** çıkış önerisi gelen açık kontratlar — geldiği saniye uyarı çalsın */
  const dueN = recs.filter((r) => cutDue(r, nowSec)).length;
  useEffect(() => {
    if (replay || !onAlarm || !recs.length) return;
    const store = `${symbol}_opt_alarms_${today}`;
    if (!alarmed.current) {
      try { alarmed.current = new Set(JSON.parse(sessionStorage.getItem(store) ?? "[]")); } catch { alarmed.current = new Set(); }
    }
    const seen = alarmed.current;
    for (const r of recs) {
      if (unread(r) || r.chief) continue; // Şef'in alış/satış sesleri FollowPanel'de
      const name = ctrName(symbol, r.side, r.strike, r.expiry, dteLabel(r.dte, cfg));
      const live = r.status === "AÇIK" ? liveOf(r) : null;
      if (r.fill && !seen.has(`${r.id}|FILL`)) {
        seen.add(`${r.id}|FILL`);
        if (nowSec - r.buy.t < 240) onAlarm("fired", r.fill === "limit" ? `LİMİT DOLDU · ${name} · alış $${f2(r.buy.prem)}` : `${OPT_LIMIT_MIN} DK DOLDU — PİYASADAN AL · ${name} · yaklaşık $${f2(r.buy.prem)}`);
      }
      const tpNow = r.tp != null && r.status === "TP ALINDI" ? r.tp.prem : live && live.now >= r.tpPrem ? live.now : null;
      if (tpNow != null && !seen.has(`${r.id}|TP`)) {
        seen.add(`${r.id}|TP`);
        // takip yeni açılan sekmede eski TP'yi çalmasın (yalnız son 10 dk)
        if (!r.tp || nowSec - r.tp.t < 600) onAlarm("cash", `TP +%${Math.round(OPT_TP_PCT * 100)} — KAPAT · ${name} · prim $${f2(tpNow)} (alış $${f2(r.buy.prem)})`);
      }
      // v3.52: her kâr hedefinde (+%30 · +%40 · +%50) yazar kasa sesi — her biri bir kez
      for (const q of OPT_TP_MORE) {
        const n = Math.round(q * 100), lvl = r.buy.prem * (1 + q), e = r.tps?.[String(n) as "30" | "40" | "50"] ?? null;
        const hitNow = e ? e.prem : live && live.now >= lvl ? live.now : null;
        if (hitNow == null || seen.has(`${r.id}|TP${n}`)) continue;
        seen.add(`${r.id}|TP${n}`);
        if (!e || nowSec - e.t < 600) onAlarm("cash", `+%${n} KÂR HEDEFİ · ${name} · prim $${f2(hitNow)} (alış $${f2(r.buy.prem)})`);
      }
      const why = tpNow == null ? cutDue(r, nowSec) : null;
      if (why && !seen.has(`${r.id}|CUT`)) {
        seen.add(`${r.id}|CUT`);
        if (nowSec - (r.cut?.t ?? nowSec) < 600) onAlarm("imminent", `ÇIKIŞ ÖNERİSİ (${why === "sıkışma" ? "fiyat sıkıştı" : "süre doldu"}) · ${name} · +%20 gelmedi${r.cut ? ` · prim $${f2(r.cut.prem)} (${pct(r.cut.pct)})` : live ? ` · prim $${f2(live.now)} (${pct(live.now / r.buy.prem - 1)})` : ""}`);
      }
      if (r.end && r.end.reason.startsWith("15m") && !seen.has(`${r.id}|END`)) {
        seen.add(`${r.id}|END`);
        if (nowSec - r.end.t < 600) onAlarm("imminent", `YÖN DEĞİŞTİ — ${name} takibi bitti · ${r.end.reason} · prim $${f2(r.end.prem)} (${pct(r.end.pct)})`);
      }
    }
    for (const r of skipped) {
      const sk = r.skip;
      if (!sk || seen.has(`${r.id}|SKIP`)) continue;
      seen.add(`${r.id}|SKIP`);
      const name = ctrName(symbol, r.side, r.strike, r.expiry, dteLabel(r.dte, cfg));
      if (nowSec - sk.t < 240) onAlarm("imminent", sk.by === "teyit" ? `ALMA — ${OPT_LIMIT_MIN}. DK KONTROLÜ GEÇMEDİ · ${name} · ${sk.why}` : `YENİ İŞLEM AÇMA · ${name} · ${sk.why}`);
    }
    try { sessionStorage.setItem(store, JSON.stringify([...seen])); } catch { /* depolama yok */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recs, skipped, slot30, ladder, dueN]);

  // ── arşiv: değişen kayıtlar sunucuya (yalnız canlı gün) ──
  const posted = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    if (replay || !rawRecs.length || !dayOk) return;
    const changed = rawRecs.filter((r) => {
      if (unread(r)) return false; // gerçek prim bekleniyor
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
  }, [rawRecs, replay, symbol, dayOk, real, premFail]);

  useEffect(() => {
    if (!open || !showArch) return;
    let alive = true;
    void fetch(`/api/admin/engine/${symbol}/optarchive?days=250`, { credentials: "include", cache: "no-store" })
      .then((r) => r.json()).then((j) => { if (alive && j.ok) setArch(j.days); }).catch(() => { /* arşiv yok */ });
    return () => { alive = false; };
  }, [open, showArch, symbol, archTick]);

  /** 1m alım (v3.40): yalnız ölçülen motorlarda ve 0DTE'de; diğerlerinde alış tetik primiyle */
  const limitOn = recPick?.target === 0 && usesLimit(symbol, today, 0);
  const buyPlan = rb ? (limitOn ? limitOf(rb.prem) : round2(rb.prem)) : null;
  const tpEst = useMemo(() => {
    if (!ctx || !rb || buyPlan == null || !recPick?.expiry || !nowSec) return [];
    const d = ctx.side === "CALL" ? 1 : -1;
    const rPts = Math.abs(ctx.entry - ctx.stop);
    const off = offsetOf(ctx.side, rb.strike, recPick.expiry, rb.iv, rb.prem, ctx.entry, tEval);
    return tpEstimates({ side: ctx.side, pick: { strike: rb.strike, expiry: recPick.expiry, iv: rb.iv, offset: off }, buyPrem: buyPlan, spot: ctx.entry, nowSec: tEval, h1: ctx.entry + d * rPts, h2: ctx.entry + d * 2 * rPts, rv });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, rb?.strike, buyPlan, recPick?.expiry, slot30, rv]);

  // erken uyarı durumu — her zaman görünür
  const cur = track?.current ?? null;
  const earlyX = cur?.earlyX && cur.earlyX.includes("yönünde") ? cur.earlyX : null;
  // v3.26: erken uyarı aynı 5m mumda kaybolursa (koşul bozuldu) kart bunu söyler — sessizce eski hâline dönmez
  const [lastPw, setLastPw] = useState<TrackAlert | null>(null);
  if (prewarn && prewarn.key !== lastPw?.key) setLastPw(prewarn);
  const pwLeft = prewarn ? Math.max(0, prewarn.t + 300 - nowSec) : null;
  const pwGone = !prewarn && lastPw && nowSec < lastPw.t + 300 ? lastPw : null;
  const stage: { cls: string; text: string } | null = !ctx ? null
    : chef ? { cls: chef.hold ? "border-orange-400 bg-orange-500/15 text-orange-200" : chef.step === "AL" ? "animate-pulse border-green-400 bg-green-500/20 text-green-200" : "border-sky-500/60 bg-sky-500/10 text-sky-200", text: `ŞEF · ${chef.label} · ${chef.name} · ${chef.text}` }
    : prewarn ? { cls: "animate-pulse border-green-400 bg-green-500/20 text-green-200", text: `⚡ ERKEN UYARI · ${prewarn.side} · 5m böyle kapanırsa ${prewarn.clock}'de TETİK — emri şimdi hazırla · kapanışa ${pwLeft} sn` }
    : pwGone && !cur?.pos ? { cls: "border-slate-500/60 bg-slate-500/10 text-slate-300", text: `Erken uyarı geri çekildi (${pwGone.side} · ${pwGone.clock}) — mum koşulu bozdu, emri gönderme; kapanışı bekle` }
    : cur?.pos && idle ? { cls: "border-slate-500/60 bg-slate-500/10 text-slate-300", text: `Şef'in açık işlemi yok · aşağıdaki ${cur.pos.side} yalnız motorun kaydıdır` }
    : cur?.pos ? { cls: "border-sky-500/60 bg-sky-500/10 text-sky-200", text: `AÇIK ${cur.pos.side} — opsiyon takibi aşağıda` }
    : track?.armed ? { cls: "animate-pulse border-amber-400 bg-amber-400/15 text-amber-200", text: `HAZIR ${track.armed.side} · 5m ${f2(track.armed.trigger)} ${track.armed.side === "CALL" ? "üstünde" : "altında"} kapanırsa TETİK — emri hazırla` }
    : earlyX ? { cls: "border-amber-500/60 bg-amber-500/10 text-amber-200", text: `ERKEN UYARI · ${earlyX}` }
    : { cls: "border-[#1c2635] bg-[#0b1019] text-slate-300", text: ctx.kind };

  // ── v3.40 emir planı: bekleyen emir › açık kontrat › önerilen kontrat ──
  const openRec = cur?.pos ? recs.filter((r) => !r.end).at(-1) ?? null : null;
  const focus = waiting ?? openRec;
  /** v3.52: son 5 dakikada alınmayan tetik · şu an yeni kontratı tutan taşınan kontrat · bekleyen limitin canlı 3. dakika kontrolü */
  const skipNow = !replay ? skipped.filter((r) => r.skip && nowSec - r.skip.t < 300).at(-1) ?? null : null;
  const carryBlock = usesCarry(symbol, today, 0) && !replay ? recs.find((r) => !r.end && !tpHit(r, OPT_CARRY_PCT)) ?? null : null;
  const liveCheck = checkOn && waiting && !replay ? entryCheck(waiting.side, (t) => under.get(t), (waiting.trig ?? waiting.buy).t, Math.floor(nowSec / 60) * 60 - 60) : null;
  const plan = (() => {
    if (!ctx) return null;
    if (focus) {
      if (unread(focus)) return null;
      const trig = focus.trig ?? focus.buy;
      const common = { rec: focus as OptRec | null, side: focus.side, trigT: trig.t as number | null, until: focus.limit != null ? trig.t + OPT_LIMIT_MIN * 60 : null };
      const rel = (waiting ? focus.limit ?? trig.prem : focus.buy.prem) / trig.prem;
      // model kayıtta (QQQ, IWM… ya da Tradier kesintisi) emir fiyatı model priminden değil canlı zincirden: oran kayıttan, taban zincirden
      const fp = focus.src !== "tradier" ? picks.find((p) => p.target === focus.dte && p.expiry && p.best) : null;
      if (fp?.best && fp.expiry) {
        const b = fp.best, expiry = fp.expiry;
        const off = offsetOf(focus.side, b.strike, expiry, b.iv, b.prem, ctx.entry, tEval);
        return {
          ...common, name: ctrName(symbol, focus.side, b.strike, expiry, dteLabel(focus.dte, cfg)), key: keyOf({ side: focus.side, strike: b.strike, expiry }),
          trigPrem: round2(b.prem), buy: round2(b.prem * rel), stopPrem: b.premStop, mdl: (S: number, t: number) => premAt(focus.side, { strike: b.strike, expiry, iv: b.iv, offset: off }, S, t),
        };
      }
      return {
        ...common, name: ctrName(symbol, focus.side, focus.strike, focus.expiry, dteLabel(focus.dte, cfg)), key: keyOf(focus),
        trigPrem: trig.prem, buy: round2(trig.prem * rel), stopPrem: focus.stopPrem, mdl: (S: number, t: number) => premAt(focus.side, focus, S, t),
      };
    }
    if (!rb || !recPick?.expiry || buyPlan == null) return null;
    const expiry = recPick.expiry, side = ctx.side;
    const off = offsetOf(side, rb.strike, expiry, rb.iv, rb.prem, ctx.entry, tEval);
    return {
      rec: null, side, name: ctrName(symbol, side, rb.strike, expiry, recPick.target === 0 ? "0DTE" : `${recPick.target}DTE`), key: keyOf({ side, strike: rb.strike, expiry }), trigPrem: round2(rb.prem), buy: buyPlan, stopPrem: rb.premStop,
      trigT: null, until: null, mdl: (S: number, t: number) => premAt(side, { strike: rb.strike, expiry, iv: rb.iv, offset: off }, S, t),
    };
  })();
  const planBars = useMemo<PremBar[]>(() => {
    if (!plan) return [];
    const from = plan.trigT != null ? Math.min(plan.trigT - 15 * 60, nowSec - 30 * 60) : nowSec - 40 * 60;
    const got = (prem[plan.key]?.bars ?? []).filter((b) => b[0] >= from);
    if (got.length) return got.slice(-120);
    // gerçek mum yoksa (QQQ, IWM…) dayanak 1m mumundan model prim
    const up = plan.side === "CALL";
    return (m1 ?? []).filter((b) => b.time >= from).slice(-120).map((b): PremBar => [
      b.time, plan.mdl(b.open, b.time), plan.mdl(up ? b.high : b.low, b.time + 30), plan.mdl(up ? b.low : b.high, b.time + 30), plan.mdl(b.close, b.time + 60), 0,
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.key, plan?.trigT, prem, closedSlot]);
  const planReal = !!plan && !!prem[plan.key]?.bars.length;
  const planQuote = plan ? prem[plan.key]?.quote ?? null : null;
  const planAsk = planQuote?.ask != null && planQuote.ask > 0 ? planQuote.ask : null;
  const waitLeft = waiting && plan?.until != null ? Math.max(0, plan.until - nowSec) : null;
  /** 3 dk yeni doldu ya da tetikte alış (v3.60): 2 dakika boyunca "piyasadan al" + canlı satış fiyatı gösterilir */
  const atTrig = !waiting && !!plan?.rec && !plan.rec.fill && OPT_TRIGGER_SYMS.has(symbol);
  const justMarket = !waiting && !!plan?.rec && (plan.rec.fill === "piyasa" || atTrig) && nowSec - plan.rec.buy.t < 120;
  const planLevels: PremLevel[] = plan ? [
    ...TP_ALL.map((q, i) => ({ v: round2(plan.buy * (1 + q)), label: tpName(q), color: ["#22c55e", "#4ade80", "#86efac", "#bbf7d0"][i], strong: i === 0 })),
    ...(Math.abs(plan.trigPrem - plan.buy) >= 0.01 ? [{ v: plan.trigPrem, label: "tetik primi", color: "#fbbf24", dash: true }] : []),
    { v: plan.buy, label: plan.rec && !waiting ? "alış" : limitOn || waiting ? "ALIŞ LİMİTİ" : "tahmini alış", color: "#38bdf8", strong: true },
  ] : [];
  const order = !plan ? null
    : waiting || justMarket ? (waitLeft != null && waitLeft > 0
      ? {
        head: "ALIŞ LİMİTİNİ GÖNDER", price: plan.buy, cls: "border-sky-400 bg-sky-500/20 text-sky-100",
        text: (planAsk == null ? "Kovalama, limitin dolmasını bekle."
          : planAsk <= plan.buy ? "Satış fiyatı limite geldi, emir dolmuş olmalı."
          : `Şu an satış $${f2(planAsk)}, limit %${Math.round((1 - plan.buy / planAsk) * 100)} aşağıda. Kovalama, dolmasını bekle.`)
          + (checkOn ? ` ${OPT_LIMIT_MIN} dakikada dolmazsa 1m/5m/15m kontrolü: geçerse piyasadan al, geçmezse alma.` : ""),
      }
      : atTrig ? { head: symbol === "SPY" ? "TETİK GELDİ, ŞEF'İN SÖZÜNÜ BEKLE" : "TETİK GELDİ, ŞİMDİ PİYASADAN AL", price: planAsk ?? plan.buy, cls: "border-green-400 bg-green-500/20 text-green-100", text: symbol === "SPY" ? `Tetik primi $${f2(plan.buy)}, sistem kaydı bu fiyattan yazıldı. Alış zamanını Şef söyler.` : `Tetik primi $${f2(plan.buy)}. Bekleme, şu anki satış fiyatından al.` }
      : { head: checkOn ? "SÜRE DOLDU, KONTROL GEÇTİ — PİYASADAN AL" : "SÜRE DOLDU, PİYASADAN AL", price: planAsk ?? planBars.at(-1)?.[4] ?? plan.trigPrem, cls: "border-amber-400 bg-amber-400/20 text-amber-100", text: checkOn ? `Limit ${OPT_LIMIT_MIN} dakikada dolmadı; 1m, 5m ve 15m yön işlemle uyumlu. Limiti iptal et, şu anki satış fiyatından al.` : `Limit ${OPT_LIMIT_MIN} dakikada dolmadı. Limiti iptal et, şu anki satış fiyatından al.` })
    : plan.rec ? {
      head: "ALINDI", price: plan.buy, cls: "border-emerald-500/60 bg-emerald-500/10 text-emerald-100",
      text: plan.rec.fill === "limit" ? `${plan.rec.buy.clock}'de limitten (tetik primi $${f2(plan.trigPrem)}).` : plan.rec.fill === "piyasa" ? `${plan.rec.buy.clock}'de piyasadan, limit dolmadı.` : `${plan.rec.buy.clock}'de tetik primiyle.`,
    }
    : {
      head: !limitOn ? "ALIŞ FİYATI (TETİKTE)" : prewarn || track?.armed ? "EMRİ HAZIRLA: ALIŞ LİMİTİ" : "TAHMİNİ ALIŞ LİMİTİ", price: plan.buy,
      cls: prewarn ? "border-green-400 bg-green-500/20 text-green-100" : "border-sky-500/50 bg-sky-500/10 text-sky-100",
      text: limitOn ? `Tetikte prim yaklaşık $${f2(plan.trigPrem)} olur; limiti bunun %${Math.round(OPT_LIMIT_PCT * 100)} altına koy. Fiyat tetik gelince kesinleşir.` : symbol === "SPY" ? "Tetik gelince Şef AL deyince alınır." : "Tetik gelince beklemeden piyasadan al.",
    };

  // ── v3.42 emir masası (Tradier sandbox · yalnız admin · yalnız gerçek primli motor) ──
  const desk = useOrderDesk(symbol, real && open);
  const planC = plan ? { side: plan.key.split("|")[0] as OptSide, strike: Number(plan.key.split("|")[1]), expiry: plan.key.split("|")[2] } : null;

  /** alış düğmesi neden kapalı (null = açık); sunucu aynı saat kuralını ayrıca denetler */
  const closeMin = rthCloseMinOf(today);
  const hhmm = (x: number) => `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
  const deskHours = nowMin >= 570 && nowMin < closeMin - 5 ? null : `Alış emri 09:30–${hhmm(closeMin - 5)} ET arasında gönderilir${closeMin < 960 ? " (bugün erken kapanış 13:00)" : ""}.`;
  /** öneri yokken form örnek kontratla görünür (fiyata en yakın strike, sıradaki vade), alış düğmesi kapalıdır */
  const sample = (() => {
    const px = ladder?.spot ?? spot;
    const x = ladder?.expiries.find((e) => e.expiry > today || (e.expiry === today && nowMin < closeMin));
    if (!x || px == null) return null;
    const side: OptSide = ctx?.side ?? "CALL";
    const q = (side === "CALL" ? x.calls : x.puts).filter((c) => (midOf(c) ?? c.last ?? 0) > 0).sort((a, b) => Math.abs(a.strike - px) - Math.abs(b.strike - px))[0];
    return q ? { side, strike: q.strike, expiry: x.expiry, limit: usesLimit(symbol, today, 0) ? limitOf((midOf(q) ?? q.last) as number) : round2((midOf(q) ?? q.last) as number), qty: 2, ask: q.ask != null && q.ask > 0 ? q.ask : null, src: null } : null;
  })();

  const sumAll = useMemo(() => (arch ? summarizeOpt(arch.flatMap((d) => d.recs)) : null), [arch]);
  /** son giriş saatinden sonra (açık pozisyon yoksa) emir hazırlığı gösterilmez — 15:55'te $0,02'lik öneri anlamsızdı */
  const trackEnd = halfDayCfg(cfg, today).trackEnd;
  const lateNoEntry = !!nowSec && !cur?.pos && nowMin > trackEnd && nowMin < 20 * 60;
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
        <th className={TH} title="Bilgi: alıştan sonra bu seviyelere değdi mi">+%30 · +%40 · +%50</th>
        <th className={`${TH} text-right`} title={`Başarı: ${tpPctTxt}'ye değdiyse ${tpPctTxt}; değmediyse takip sonu / şimdiki prim`}>Sonuç</th>
        <th className={`${TH} text-right`} title="Açık kontratın şimdiki primi; kapananda çıkış primi (kâr alındıysa kâr al fiyatı)">Şimdi / çıkış</th>
        <th className={`${TH} text-right`}>Zirve</th><th className={`${TH} text-right`}>Dip</th><th className={TH}>Durum</th>
      </tr>
    </thead>
  );
  /** önerilen kontrat sayısı (Takip işlemi · yoksa 2) — bugünkü işlemler; arşiv günlerinde bilinmez */
  const ctrOf = new Map(trades.map((t) => [t.id, t.contracts ?? 2]));
  /** bir opsiyon kaydı satırı — bugünkü takip ve arşiv aynı biçimde (arşivde canlı prim/tahmin yok) */
  const rowOf = (r: OptRec, isLive: boolean) => {
    const nCtr = isLive ? ctrOf.get(r.tradeId) ?? null : null;
    const live = isLive && !r.end && !r.tp && !replay ? liveOf(r) : null;
    const out = r.chief ? r.end : r.tp ?? r.end;
    const nowP = out ? out.prem : live?.now ?? null;
    /** şimdiki / çıkış primi, alışa göre — v3.60: kâr alındıysa pozisyon o fiyattan kapandı, taşınmaz */
    const carry = nowP != null ? nowP / r.buy.prem - 1 : null;
    const tpLive = !r.chief && !r.tp && !r.end && live != null && live.now >= r.tpPrem;
    // başarı kriteri: TP +%20 değdiyse +%20 (kâr alındı) · değmediyse taşıma (açıkken şimdiki)
    const res = r.chief ? r.resultPct ?? carry : r.tp || tpLive ? OPT_TP_PCT : carry;
    const est = isLive && !r.tp && !r.end && spot != null && !replay
      ? tpEstimates({ side: r.side, pick: r, buyPrem: r.buy.prem, spot, nowSec, h1: r.buy.under + (r.side === "CALL" ? 1 : -1) * Math.abs(r.buy.under - r.stopUnder), h2: null, rv }).find((e) => e.key === "tp20")
      : null;
    const stLabel = tpLive ? "KAPAT — KÂR AL" : r.status === "TP ALINDI" || (r.chief && (r.resultPct ?? 0) > 0) ? "✓ KÂR ALINDI" : r.fix ? `${pct(r.resultPct ?? 0)}'TE KAPATILDI` : r.status === "KAPANDI" ? "TP'SİZ BİTTİ" : r.status === "AÇIK" ? "AÇIK" : r.status;
    const stCls = tpLive ? STATUS_CLS["TP ALINDI"] : STATUS_CLS[r.status];
    const sold = r.chief?.sells.map((s) => `${s.clock} ${s.n} × $${f2(s.prem)} (${s.why})`).join(" · ");
    const note = r.chief ? `${sold ? `Satış: ${sold}` : "Henüz satış yok"}${r.end ? "." : ` · kalan ${r.chief.n - r.chief.sells.reduce((a, s) => a + s.n, 0)} kontrat.`}`
      : r.tp ? `Kâr ${r.tp.clock}'de alındı (${tpPctTxt}), pozisyon kapandı.`
      : r.fix ? `${r.end?.clock}'te kapatıldı. ${r.fix.note} Sistemin asıl sonucu: ${r.fix.orig.end?.clock} ${pct(r.fix.orig.resultPct ?? 0)}.`
      : r.end ? `${tpPctTxt}'ye değmedi; ${r.end.clock}'de ${r.end.reason} (${pct(r.end.pct)}).`
      : tpLive ? `Prim kâr al seviyesinde — KAPAT.`
      : est ? `Kâr al için ${symbol} ${r.side === "CALL" ? "≥" : "≤"} ${f2(est.under)} gerekli (${est.note ?? ""}).` : "Kâr al seviyesi bekleniyor.";
    return (
      <Fragment key={r.id}>
        <tr className={`border-t border-[#1c2635] ${tpLive ? "animate-pulse bg-emerald-500/15" : ""}`}>
          <td className="whitespace-nowrap px-2 pt-1.5 text-slate-300">{(r.trig ?? r.buy).clock} <b className={sideCls(r.side)}>{r.side}</b></td>
          <td className="whitespace-nowrap px-2 pt-1.5 text-slate-100" title={`${r.label} · ${r.src === "tradier" ? "gerçek prim (Tradier 1m)" : "model prim"}`}>{ctrName(symbol, r.side, r.strike, r.expiry, dteLabel(r.dte, cfg))}{nCtr != null && <b className="ml-1.5 rounded border border-sky-500/50 bg-sky-500/10 px-1.5 py-px font-sans text-[11.5px] text-sky-200">{nCtr} kontrat</b>}</td>
          <td className="whitespace-nowrap px-2 pt-1.5 text-right text-sky-200">${f2(r.buy.prem)}<span className={`block font-sans text-[11.5px] ${r.src === "tradier" ? "text-emerald-400" : "text-slate-500"}`}>{r.src === "tradier" ? "gerçek" : "model"}</span></td>
          <td className="whitespace-nowrap px-2 pt-1.5 text-right text-emerald-300">${f2(r.tpPrem)}{r.tp && <b className="ml-1">✓ {r.tp.clock}</b>}</td>
          <td className="whitespace-nowrap px-2 pt-1.5"><TpBoxes r={r} /></td>
          <td className={`whitespace-nowrap px-2 pt-1.5 text-right font-bold ${res == null ? "text-slate-500" : res >= OPT_TP_PCT - 0.005 ? "text-emerald-300" : res >= 0 ? "text-amber-200" : "text-rose-300"}`}>{res != null ? pct(res) : "—"}</td>
          <td className={`whitespace-nowrap px-2 pt-1.5 text-right ${carry == null ? "text-slate-500" : carry >= 0 ? "text-emerald-200" : "text-rose-200"}`}>{nowP != null ? `$${f2(nowP)}` : "—"}{carry != null && <b className="ml-1">{pct(carry)}</b>}{out && <span className="ml-1 text-[11.5px] text-slate-500">{out.clock}</span>}</td>
          <td className="whitespace-nowrap px-2 pt-1.5 text-right text-emerald-200" title={r.peak ? `dayanak ${f2(r.peak.under)}` : ""}>{r.peak ? <>${f2(r.peak.prem)} <b>{pct(r.peak.pct)}</b> <span className="text-[11.5px] text-slate-500">{r.peak.clock}</span></> : "—"}</td>
          <td className="whitespace-nowrap px-2 pt-1.5 text-right text-rose-200" title={r.low ? `${r.low.clock} · dayanak ${f2(r.low.under)}` : ""}>{r.low ? <>${f2(r.low.prem)} <b>{pct(r.low.pct)}</b></> : "—"}</td>
          <td className="whitespace-nowrap px-2 pt-1.5"><span className={`rounded border px-2 py-0.5 font-sans text-[11.5px] font-bold ${stCls}`}>{stLabel}</span></td>
        </tr>
        <tr className={tpLive ? "bg-emerald-500/15" : ""}>
          <td colSpan={10} className="px-2 pb-1.5 pt-0.5 font-sans text-[12.5px] leading-snug text-slate-400">
            {r.fill && r.trig && <span className="text-sky-300">{r.fill === "limit" ? `Limit ${r.buy.clock}'de doldu` : `Limit ${OPT_LIMIT_MIN} dk'da dolmadı, ${r.buy.clock}'de piyasadan alındı`} (tetik primi ${f2(r.trig.prem)}, {pct(r.buy.prem / r.trig.prem - 1)}). </span>}
            {note} <span className="text-slate-600">· motor stopunda prim ${f2(r.stopPrem)} (bilgi)</span>
          </td>
        </tr>
      </Fragment>
    );
  };

  /** v3.60: Canlı takip sekmesi = bu tablonun aynı kayıtları; adet de tablodaki motor önerisi (emir masasındaki fişin adedi değil) */
  const sysRows: SysRow[] = replay ? [] : recs.slice().sort((a, b) => (b.trig ?? b.buy).t - (a.trig ?? a.buy).t).map((r) => {
    const out = r.chief ? r.end : r.tp ?? r.end, now = out ? out.prem : liveOf(r)?.now ?? null;
    return {
      id: r.id, name: ctrName(symbol, r.side, r.strike, r.expiry, dteLabel(r.dte, cfg)), side: r.side, trig: (r.trig ?? r.buy).clock,
      n: ctrOf.get(r.tradeId) ?? 2,
      buy: r.buy.prem, buyClock: r.buy.clock, real: r.src === "tradier", tp: r.tpPrem, tpClock: r.tp?.clock ?? null, now, nowClock: out?.clock ?? null,
      res: resultOf(r) ?? (now != null ? now / r.buy.prem - 1 : null), st: r.tp || (r.chief && (r.resultPct ?? 0) > 0) ? "KÂR ALINDI" : r.end ? "BİTTİ" : "AÇIK",
    };
  });

  /** v3.52: alınmayan tetik satırı (3. dakika teyidi · taşıma kapısı) */
  const skipRow = (r: OptRec) => (
    <tr key={r.id} className="border-t border-[#1c2635]">
      <td className="whitespace-nowrap px-2 py-1.5 text-slate-400">{(r.trig ?? r.buy).clock} <b className={sideCls(r.side)}>{r.side}</b></td>
      <td className="whitespace-nowrap px-2 py-1.5 text-slate-400">{ctrName(symbol, r.side, r.strike, r.expiry, dteLabel(r.dte, cfg))}</td>
      <td colSpan={7} className="px-2 py-1.5 font-sans text-[12.5px] leading-snug text-slate-400">
        {r.skip?.by === "teyit" ? `Limit ${OPT_LIMIT_MIN} dk'da dolmadı; ${r.skip.clock} kontrolü geçmedi (${r.skip.why}), alınmadı.` : `Yeni kontrat açılmadı: ${r.skip?.why}.`}
        <span className="text-slate-600"> · tetik primi ${f2((r.trig ?? r.buy).prem)}</span>
      </td>
      <td className="whitespace-nowrap px-2 py-1.5"><span className="rounded border border-slate-500/50 px-2 py-0.5 font-sans text-[11.5px] font-bold text-slate-400">ALINMADI</span></td>
    </tr>
  );

  /** 2026-12-10: bugünkü takibin sermaye özeti — önerilen kontrat sayısıyla (Takip işlemi · yoksa 2), 1 kontrat = 100 hisse.
   *  Maliyet = alış primi · +%20 sonucu = tablodaki "Sonuç" sütunu (kâr alınan kontrat kapanmış sayılır) */
  const cap = (() => {
    if (!recs.length) return null;
    let cost = 0, nCtr = 0, openCost = 0, openVal = 0, openCtr = 0;
    const tps = TP_ALL.map((q) => ({ q, usd: 0, n: 0 }));
    for (const r of recs) {
      const n = ctrOf.get(r.tradeId) ?? 2;
      const c = r.buy.prem * 100 * n;
      const live = !r.end ? liveOf(r) : null;
      const nowP = r.end ? r.end.prem : live?.now ?? null;
      const carry = nowP != null ? nowP / r.buy.prem - 1 : 0;
      for (const x of tps) {
        const hit = !!tpHit(r, x.q) || (!r.end && live != null && carry >= x.q);
        x.usd += c * (hit ? x.q : carry);
        if (hit) x.n++;
      }
      const v = nowP != null ? nowP * 100 * n : c;
      cost += c; nCtr += n;
      if (!r.end && !r.tp) { openCost += c; openVal += v; openCtr += n; }
    }
    return { cost, nCtr, tps, openCost, openVal, openCtr };
  })();
  /** v3.41 canlı pozisyon takibi: motor pozisyonu kapanmış olsa da kontrat açıkken, +%20'ye ya da takip sonuna kadar görünür (yalnız yönlendirme) */
  const cutCards = replay ? [] : recs.filter((r) => r.cutAt != null && !r.tp && !r.end && !unread(r)).flatMap((r) => {
    const live = liveOf(r)?.now ?? null, bid = r.src === "tradier" ? prem[keyOf(r)]?.quote?.bid ?? null : null;
    if (live != null && live >= r.tpPrem) return [];
    const g = holdRead({ r, prem: live, spot, m1: m1 ?? [], m5, nowSec });
    if (!g) return [];
    const due = g.state === "ÇIKIŞ ÖNERİSİ";
    return [{ r, g, due, left: Math.max(0, g.next - nowSec), now: due && bid ? bid : live ?? r.cut?.prem ?? null }];
  });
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
          {daily && <span className={`whitespace-nowrap rounded border px-2 py-0.5 font-semibold ${zeroOpen ? "border-emerald-500/50 text-emerald-300" : "border-rose-500/50 text-rose-300"}`}>{nowMin >= 570 && nowMin < closeMin && isTradingDay(nyParts(nowSec).ymd) ? (zeroOpen ? "0DTE açık" : "0DTE kapalı (12:00)") : "piyasa kapalı"}</span>}
          {rv != null && <span className="whitespace-nowrap rounded border border-[#1c2635] px-2 py-0.5 text-slate-400" title="Gerçekleşen oynaklık (bugünkü 5m)">oynaklık %{Math.round(rv * 100)}</span>}
          <span className="whitespace-nowrap rounded border border-[#1c2635] px-2 py-0.5 text-slate-400" title={err ?? ""}>{chainTxt}</span>
          <span className="w-4 text-center text-slate-400">{open ? "▾" : "▸"}</span>
        </span>
      </button>
      {open && (
        <div className="flex flex-col gap-4 p-3">
          {cutCards.map((c) => (
            <div key={c.r.id} className={`flex flex-col gap-2 rounded-md border-2 px-3 py-2 ${HOLD_CLS[c.g.tone]}`}>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                <div>
                  <div className="text-[12.5px] font-extrabold">{c.g.state}</div>
                  <div className="font-mono text-[28px] font-extrabold leading-none text-white">{c.due ? (c.now != null ? `$${f2(c.now)}` : "—") : `${Math.floor(c.left / 60)}:${String(Math.floor(c.left % 60)).padStart(2, "0")}`}</div>
                  {!c.due && <div className="text-[11.5px] opacity-80">{nyClock(c.g.next)} değerlendirmesine kalan</div>}
                </div>
                <div className="min-w-[220px] flex-1 text-[13px] font-semibold leading-snug">
                  <span className="font-mono">{ctrName(symbol, c.r.side, c.r.strike, c.r.expiry, dteLabel(c.r.dte, cfg))}</span> · alış ${f2(c.r.buy.prem)}{c.now != null && <> · şimdi ${f2(c.now)} ({pct(c.now / c.r.buy.prem - 1)})</>} · hedef ${f2(c.r.tpPrem)}{c.r.src !== "tradier" && <span className="font-normal opacity-70"> · model prim</span>}
                  <div className="font-normal">{c.g.text}</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {c.g.facts.map((x) => (
                  <span key={x.k} className={`rounded border px-2 py-0.5 text-[11.5px] ${x.ok == null ? "border-white/15 text-slate-300" : x.ok ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-200" : "border-rose-500/50 bg-rose-500/10 text-rose-200"}`}><span className="opacity-75">{x.k}:</span> <b>{x.v}</b></span>
                ))}
              </div>
            </div>
          ))}
          {real && <AccountsHub symbol={symbol} desk={desk} dir={stage} rows={sysRows} onPopout={onPopLive} refPrem={planAsk ?? sample?.ask ?? null} />}
          {/* ── 1. EMİR HAZIRLIĞI ── */}
          <section className="flex flex-col gap-2">
            <SectionHead n={1} title="Emir hazırlığı" sub={limitOn ? `5m tetik yönü verir; emir tetik priminin %${Math.round(OPT_LIMIT_PCT * 100)} altına limit konur, ${OPT_LIMIT_MIN} dakikada dolmazsa ${checkOn ? "1m/5m/15m kontrolü geçerse " : ""}piyasadan alınır` : symbol === "SPY" ? "Tetik gelince alınacak kontrat — alış ve satış zamanını BOGA Şef söyler" : "Tetik gelince gönderilecek emir — tetik mumu kapanınca beklemeden piyasadan alınır"} />
            {track?.noonStop && !focus ? (
              <div className="rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-3 text-[12.5px] text-slate-400">12:00&apos;ye kadar işlem açılmadı, bugün yeni işlem yok.</div>
            ) : lateNoEntry ? (
              <div className="rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-3 text-[12.5px] text-slate-400">Bugün yeni giriş yok — son giriş saati {hhmm(trackEnd)} ET geçti{closeMin < 960 ? " (erken kapanış günü)" : ""}. Açılan kontratların takibi aşağıda.</div>
            ) : !ctx ? (
              <div className="rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-3 text-[12.5px] text-slate-400">Takip Sistemi şu an yön vermiyor (15m belirsiz) — kontrat önerisi yok. Erken uyarı gelince bu bölüm emri hazırlar.</div>
            ) : (
              <div className={`flex flex-col gap-2.5 rounded-md border-2 p-2.5 ${stage?.cls ?? ""}`}>
                <div className="text-[13px] font-bold leading-snug">{stage?.text}</div>
                {skipNow && (
                  <div className="rounded-md border-2 border-rose-400/70 bg-rose-500/15 px-3 py-2 text-[13px] font-semibold leading-snug text-rose-100">
                    {skipNow.skip!.by === "teyit"
                      ? <>ALINMADI · {(skipNow.trig ?? skipNow.buy).clock} {skipNow.side}: limit {OPT_LIMIT_MIN} dakikada dolmadı, {skipNow.skip!.clock} kontrolü geçmedi ({skipNow.skip!.why}). Limiti iptal et, düşene giriş yok.</>
                      : <>ALINMADI · {(skipNow.trig ?? skipNow.buy).clock} {skipNow.side}: {skipNow.skip!.why}. Yeni kontrat açma.</>}
                  </div>
                )}
                {!skipNow && carryBlock && (
                  <div className="rounded-md border border-amber-400/60 bg-amber-500/10 px-3 py-2 text-[12.5px] font-semibold leading-snug text-amber-100">
                    YENİ İŞLEM YOK · taşınan {(carryBlock.trig ?? carryBlock.buy).clock} {carryBlock.side} henüz +%{Math.round(OPT_CARRY_PCT * 100)}&apos;a ulaşmadı{carryBlock.peak ? ` (zirve ${pct(carryBlock.peak.pct)})` : ""}. Bu kontrat +%{Math.round(OPT_CARRY_PCT * 100)}&apos;a değene ya da takibi bitene kadar yeni tetikte kontrat açılmaz.
                  </div>
                )}
                {waiting && liveCheck && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
                    <span className="text-slate-300">{OPT_LIMIT_MIN}. dakika kontrolü (şu an):</span>
                    {liveCheck.facts.map((x) => <span key={x.k} className={`rounded border px-2 py-0.5 ${x.ok ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-200" : "border-rose-500/50 bg-rose-500/10 text-rose-200"}`}>{x.ok ? "✓" : "✗"} {x.k}</span>)}
                  </div>
                )}
                {rb && recPick?.expiry ? (
                  <>
                    {focus && !plan && <div className="rounded-md border border-sky-500/50 bg-sky-500/10 px-3 py-3 text-[13px] font-semibold text-sky-100">Tetik geldi, kontratın gerçek primi okunuyor…</div>}
                    {plan && order && (
                      <>
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                          <span className={`whitespace-nowrap font-mono text-[16px] font-extrabold ${sideCls(plan.side)}`}>{plan.name}</span>
                          {!plan.rec && <span className="whitespace-nowrap text-[12.5px] text-slate-400">{rb.label} · delta {Math.abs(rb.delta).toFixed(2)} · IV %{Math.round(rb.iv * 100)}{rb.ivSrc === "model" ? " (model)" : ""}{rb.mid != null && !planReal ? ` · zincir ortası $${f2(rb.mid)}` : ""}</span>}
                          {planQuote?.bid != null && planAsk != null && <span className="whitespace-nowrap font-mono text-[12.5px] text-slate-300">alış ${f2(planQuote.bid)} · satış ${f2(planAsk)}</span>}
                          <span className={`whitespace-nowrap text-[11.5px] ${planReal ? "text-emerald-400" : "text-slate-500"}`}>{planReal ? "grafik: gerçek prim (Tradier)" : "grafik: model prim"}</span>
                        </div>
                        <div className={`flex flex-wrap items-center gap-x-5 gap-y-1 rounded-md border-2 px-3 py-2 ${order.cls}`}>
                          <div>
                            <div className="text-[12.5px] font-extrabold">{order.head}</div>
                            <div className="font-mono text-[34px] font-extrabold leading-none text-white">${f2(order.price)}</div>
                          </div>
                          {waitLeft != null && waitLeft > 0 && (
                            <div className="w-[150px]">
                              <div className="font-mono text-[19px] font-bold">{Math.floor(waitLeft / 60)}:{String(Math.floor(waitLeft % 60)).padStart(2, "0")} <span className="font-sans text-[11.5px] font-normal">kaldı</span></div>
                              <div className="mt-1 h-1.5 rounded bg-white/15"><div className="h-full rounded bg-sky-300" style={{ width: `${Math.min(100, (waitLeft / (OPT_LIMIT_MIN * 60)) * 100)}%` }} /></div>
                            </div>
                          )}
                          <div className="min-w-[200px] flex-1 text-[13px] font-semibold leading-snug">{order.text}</div>
                        </div>
                        {planC && !replay && <ArmCard desk={desk} seed={{ ...planC, qty: (plan.rec && ctrOf.get(plan.rec.tradeId)) || cur?.pos?.contracts || 2, ask: planAsk }} prewarn={prewarn ? { t: prewarn.t, side: prewarn.side, clock: prewarn.clock } : null}
                          trig={plan.rec ? { tradeId: plan.rec.tradeId, t0: (plan.rec.trig ?? plan.rec.buy).t } : null} nowSec={nowSec} block={deskHours} />}
                        {planC && <BuyTicket desk={desk} seed={{ ...planC, limit: Math.max(0.01, plan.buy), qty: (plan.rec && ctrOf.get(plan.rec.tradeId)) || cur?.pos?.contracts || 2, ask: planAsk, src: plan.rec?.tradeId ?? null }} block={deskHours} />}
                        <PremChart bars={planBars} levels={planLevels} quote={planQuote} trigT={plan.trigT} until={plan.until} buy={plan.rec && !waiting ? { t: plan.rec.buy.t, prem: plan.buy } : null} cutAt={plan.rec && !waiting && !plan.rec.tp ? plan.rec.cutAt : null} cut={plan.rec?.src === "tradier" ? plan.rec.cut : null} title={`${plan.name} primi, 1 dakikalık`} />
                        <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
                          {TP_ALL.map((q, i) => {
                            const hit = plan.rec && !waiting ? tpHit(plan.rec, q) : null;
                            const e = !plan.rec ? tpEst.find((x) => x.key === `tp${Math.round(q * 100)}`) : null;
                            return (
                              <Tile key={q} label={`${i === 0 ? "Kâr al" : "TP"} (${tpName(q)})${hit ? " ✓" : ""}`} value={`$${f2(plan.buy * (1 + q))}`}
                                sub={hit ? `değdi ${hit.clock ?? ""}` : e ? `${symbol} ${plan.side === "CALL" ? "≥" : "≤"} ${f2(e.under)}` : "prim hedefi"}
                                cls={hit ? "border-emerald-400 bg-emerald-500/25 text-emerald-100" : i === 0 ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-200" : "border-emerald-500/30 bg-emerald-500/5 text-emerald-200"} />
                            );
                          })}
                          <Tile label="Motor stopunda prim" value={`$${f2(plan.stopPrem)}`} sub={`${symbol} ${f2(plan.rec ? plan.rec.stopUnder : ctx.stop)} · ${pct(plan.stopPrem / plan.buy - 1)}`} cls="border-rose-500/40 bg-rose-500/10 text-rose-200" />
                        </div>
                      </>
                    )}
                    {rb.expensive.length > 0 && <div className="text-[12.5px] text-amber-300">⚠ {rb.expensive.join(" · ")}</div>}
                    {!plan?.rec && tpEst.length > 0 && (
                      <div className="flex flex-col gap-1.5">
                        <div className="text-[12.5px] font-semibold text-slate-300">Senaryolar — {symbol} bu seviyeye gelirse prim ne olur <span className="font-normal text-slate-500">(alış ${f2(buyPlan ?? rb.prem)}&apos;a göre, zaman kaybı dahil)</span></div>
                        <ScenarioCards rows={tpEst.filter((e) => !e.key.startsWith("tp"))} sym={symbol} side={ctx.side} />
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-[12.5px] text-slate-400">{recPick?.why ?? "kontrat hesaplanıyor"}</div>
                )}
              </div>
            )}
            {(lateNoEntry || !ctx || (!plan && !focus)) && sample && <BuyTicket desk={desk} seed={sample} sample block={deskHours ?? "Motor kontrat önerince alış düğmesi açılır."} />}
          </section>

          {/* ── 2. KONTRAT TAKİBİ VE ARŞİVİ (v3.48: sekmeler + 1 dk grafik) ── */}
          {!replay && today && (
            <section className="flex flex-col gap-2">
              <SectionHead n={2} open={showContracts} onToggle={() => setShowContracts((v) => !v)} title="Kontrat takibi ve arşivi" sub={`Her kontrat ayrı sekmede, ${real ? "gerçek 1 dakikalık prim" : "model prim"} grafiğiyle; arşiv 17.12.2026'dan itibaren gün gün`} />
              {showContracts && <ContractTabs symbol={symbol} today={today} recs={recs} feed={prem} liveOf={liveOf} nameOf={(r) => ctrName(symbol, r.side, r.strike, r.expiry, dteLabel(r.dte, cfg))} real={real} m1={m1 ?? []} m5={m5} />}
            </section>
          )}

          {/* ── 3. BUGÜNKÜ OPSİYON TAKİBİ ── */}
          {(recs.length > 0 || skipped.length > 0) && (
            <section className="flex flex-col gap-2">
              <SectionHead
                n={replay ? 2 : 3}
                open={showToday}
                onToggle={() => setShowToday((v) => !v)}
                title="Bugünkü opsiyon takibi"
                sub={chiefOn ? "1 kontrat +%20'de, daha çoğu +%20/30/40/50 kademelerinde satılır; kâr koruma açık. Şef ile aynı kayıt" : `${tpPctTxt}'de kâr alınır ve pozisyon kapanır; +%30/40/50 kutuları ve zirve yalnız bilgi`}
                right={
                  <span className="flex flex-wrap gap-1.5 text-[12.5px]">
                    <span className="whitespace-nowrap rounded border border-[#1c2635] px-2 py-0.5 text-slate-300">{recs.length} işlem</span>
                    <span className="whitespace-nowrap rounded border border-emerald-500/50 bg-emerald-500/10 px-2 py-0.5 font-semibold text-emerald-300">kâr al {todayTp}/{recs.length}</span>
                    {avgTodayPeak != null && <span className="whitespace-nowrap rounded border border-[#1c2635] px-2 py-0.5 text-emerald-200">ort. zirve {pct(avgTodayPeak)}</span>}
                  </span>
                }
              />
              {showToday && cap && (
                <div className="flex flex-col gap-1">
                  <div className="grid grid-cols-2 gap-2">
                    <Tile label="Günlük maliyet" value={usd(cap.cost)} sub={`${cap.nCtr} kontrat · ${recs.length} işlem`} cls="border-sky-500/40 bg-sky-500/10 text-sky-200" />
                    <Tile label="Anlık maliyet (açık)" value={usd(cap.openCost)} sub={cap.openCtr ? `${cap.openCtr} kontrat · şimdi ${usd(cap.openVal)}` : "açık kontrat yok"} cls="border-[#1c2635] bg-[#0b1019] text-slate-200" />
                  </div>
                  <div className="mt-1 grid grid-cols-2 gap-2 lg:grid-cols-4">
                    {cap.tps.map((x) => <Tile key={x.q} label={`${tpName(x.q)}'de kâr realizasyonu`} value={usdS(x.usd)} sub={`${pct(cap.cost ? x.usd / cap.cost : 0)} · değen ${x.n}/${recs.length}`} cls={sgnCls(x.usd)} />)}
                  </div>
                  <div className="text-[11.5px] text-slate-500">Önerilen kontrat sayısıyla (1 kontrat = 100 hisse) · her kutu: tüm işlemler o seviyede satılsaydı; değmeyen işlem şimdiki / takip sonu primiyle · yaklaşık değer, komisyon hariç</div>
                </div>
              )}
              {showToday && (
                <div className="overflow-x-auto rounded-md border border-[#1c2635]">
                  <table className="w-full min-w-[1000px] border-collapse text-[12.5px]">
                    {optHead}
                    <tbody className="font-mono">
                      {[...recs, ...skipped].sort((a, b) => (b.trig ?? b.buy).t - (a.trig ?? a.buy).t).map((r) => (r.skip ? skipRow(r) : rowOf(r, true)))}
                    </tbody>
                  </table>
                </div>
              )}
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
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <button type="button" onClick={() => setShowArch((v) => !v)} className="text-[12.5px] font-semibold text-slate-300 hover:text-white">
                {showArch ? "▾" : "▸"} Arşiv — öneriler, takip ve sonuçlar <span className="font-normal text-slate-500">(tüm kayıtlar, gün gün)</span>
              </button>
              {usesRealPrem(symbol) && <Link href="/admin/spyengine/prim-arsivi" className="rounded border border-sky-500/50 bg-sky-500/10 px-2 py-0.5 text-[12.5px] font-semibold text-sky-200 hover:bg-sky-500/20">Prim arşivi: alınan kontratların 1 dk fiyatları →</Link>}
            </div>
            {showArch && (
              !arch ? <div className="text-[12.5px] text-slate-500">yükleniyor…</div> : !arch.length ? <div className="text-[12.5px] text-slate-500">Henüz kayıt yok — kayıtlar canlı sayfa açıkken her tetikte yazılır.</div> : (
                <>
                  {sumAll && (
                    <div className="flex flex-wrap gap-1.5 text-[12.5px]">
                      <span className="rounded border border-[#1c2635] px-2 py-0.5 text-slate-300">{sumAll.n} öneri · {sumAll.done} sonuçlandı</span>
                      <span className="rounded border border-emerald-500/50 bg-emerald-500/10 px-2 py-0.5 font-semibold text-emerald-300">kâr al {tpPctTxt}: {sumAll.tp} (%{sumAll.done ? Math.round((100 * sumAll.tp) / sumAll.done) : 0})</span>
                      {OPT_TP_MORE.map((q) => { const all = arch.flatMap((d) => d.recs), n = all.filter((r) => tpHit(r, q)).length; return <span key={q} className="rounded border border-emerald-500/30 px-2 py-0.5 text-emerald-300">{tpName(q)}: {n} (%{all.length ? Math.round((100 * n) / all.length) : 0})</span>; })}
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
                              {OPT_TP_MORE.map((q) => <span key={q} className="whitespace-nowrap rounded border border-emerald-500/30 px-2 py-0.5 text-emerald-300">{tpName(q)} {dr.filter((r) => tpHit(r, q)).length}/{dr.length}</span>)}
                              {avgPk != null && <span className="whitespace-nowrap rounded border border-[#1c2635] px-2 py-0.5 text-emerald-200">ort. zirve {pct(avgPk)}</span>}
                            </span>
                          </div>
                          <div className="overflow-x-auto rounded-md border border-[#1c2635]">
                            <table className="w-full min-w-[1000px] border-collapse text-[12.5px]">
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
          <button type="button" onClick={() => setShowNotes((v) => !v)} aria-expanded={showNotes} className="self-start border-t border-[#1c2635] pt-2 text-[12.5px] font-semibold text-slate-300 hover:text-white">
            {showNotes ? "▾" : "▸"} Açıklamalar
          </button>
          {showNotes && <ul className="list-disc space-y-0.5 pl-5 text-[11.5px] leading-snug text-slate-500">
            <li>{OPT_TRIGGER_SYMS.has(symbol) ? "Sistem kaydında alış: TETİK mumunun kapanışında, o anki primle. 30 Aralık'tan itibaren Şef ile aynı alış: 1m, 15m, VIX ve direnç/destek onayından en az 2'si uygunsa hemen, değilse en geç 3 dk içinde alınır; onay işlemi engellemez." : OPT_LIMIT_SYMS.has(symbol) ? `Alış (0DTE): tetik priminin %${Math.round(OPT_LIMIT_PCT * 100)} altına limit; ${OPT_LIMIT_MIN} dakikada dolmazsa piyasadan. Kayıtlarda 17 Aralık'tan itibaren geçerli; önceki kayıtlarda ve diğer vadelerde alış tetik primiyle.` : "Alış: TETİK mumunun kapanışındaki prim. Erken uyarıda emri hazırla, tetikte gönder."}</li>
            {OPT_LIMIT_SYMS.has(symbol) && !OPT_TRIGGER_SYMS.has(symbol) && <li>21 Aralık&apos;tan (0DTE): limit {OPT_LIMIT_MIN} dakikada dolmazsa 3. dakikanın kapanışında kontrol — son 1m mum işlem yönüne ters kapanmamış, fiyat oluşan 5m ve 15m mumun açılışının işlem tarafında olmalı; biri tutmazsa alınmaz (düşene giriş yok). Ölçüm: 194 işlem (19 Kas–15 Ara) toplam −%182 → +%332, {tpPctTxt} isabeti %77 → %81; şimdiki motorla 92 işlem (10–17 Ara) +%421 → +%565. Alınmayanlar tabloda &quot;ALINMADI&quot; satırıdır, arşive yazılmaz.</li>}
            {symbol === "SPY" && <li>Yeni işlem (SPY, 17 Aralık 12:00 ET&apos;den): önceki tetikten sonra yeni bir 15m mum kapanmadan ve o mum işlem yönünde olmadan yeni tetik önerilmez.</li>}
            <li>Kâr al {tpPctTxt}: prim alışın %{Math.round(OPT_TP_PCT * 100)} üstüne değince sesli &quot;KAPAT&quot;. Sistem kaydı orada kapanır; sonrası (zirve, +%30/40/50) yalnız bilgi olarak izlenir.{symbol === "SPY" && " 30 Aralık'tan itibaren kayıt Şef ile aynıdır: 1 kontrat +%20'de, daha çoğu +%20/30/40/50'de kademeli satılır. +%5 gören işlem korunur: 10 dk yeni tepe gelmez ve kâr geri verilirse ya da 15m trend bozulup 1m mum ters kapanırsa kârdayken satılır; 20 dk dolunca 15m trend yoksa kapatılır; dirençte/destekte takılırsa +%5'te satılır. 15m yön dönünce hepsi kapanır."} Değmezse 15m yön dönünce ya da {hhmm(closeMin - 5)}&apos;te biter; prim stopu yok, &quot;motor stopunda prim&quot; yalnız bilgi.</li>
            {OPT_LIMIT_SYMS.has(symbol) && <li>Canlı yönlendirme (0DTE, 17 Aralık&apos;tan): kayıtta tek kural {tpPctTxt} kâr al. Çıkış önerisi, kârı alabilirsin, sıkışıyor ve zayıfladı yalnız bilgidir; kaydı kapatmaz, emir göndermez. Çıkış önerisi {OPT_SMART_SYMS.has(symbol) ? `${OPT_SQ_MIN} dakikalık sıkışmada ya da ${OPT_CUT_MIN}. dakikada 5m kapanış yönü desteklemiyorsa (en geç ${OPT_CUT_MAX}. dakikada)` : `${OPT_CUT_MIN}. dakikada ${tpPctTxt} gelmediyse`} gelir.</li>}
            <li>{usesRealPrem(symbol) ? "16 Aralık'tan itibaren primler gerçek 1 dk opsiyon işlemleridir (Tradier, \"gerçek\" etiketi). Önceki günler Black-Scholes modelidir ve çoğunlukla gerçeğin altındadır; ikisini doğrudan karşılaştırma." : "Primler Black-Scholes modeli, günün sabit IV'siyle — emir öncesi zinciri kontrol et."} Seçim: delta hedefine en yakın strike (0DTE 0,50 · 1–10 gün 0,55 · 11+ gün 0,60); spread &gt; %12 ya da IV/RV ≥ 1,5 olan seçilmez.</li>
            {!OPT_TRIGGER_SYMS.has(symbol) && <li>Ölçüm (18 seans 1m, 194 işlem, SPY + QQQ + IWM): limit + 3. dakikada piyasa kuralı {tpPctTxt} isabetini %70&apos;ten %77&apos;ye çıkardı. Geçmiş sonuç, gelecek için garanti değildir.</li>}
          </ul>}
        </div>
      )}
    </div>
  );
}
