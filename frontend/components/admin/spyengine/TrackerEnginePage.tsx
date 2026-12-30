"use client";

/**
 * Takip Sistemi motorları — ortak sayfa: SPY · QQQ · IWM · NVDA · AAPL · TSLA · AMZN (/admin/{sembol}engine/v1 → symbol).
 * Yedi sayfa birebir aynı tasarım ve aynı motor (lib/spyengine/tracker.ts) ile çalışır; sembol başına uçlar, renk ve Takip ayarı
 * tek kayıtta: lib/spyengine/engines.ts (SPY = TRACK_CFG; diğerleri ölçülmüş küçük farklar). Üstteki geçiş çubuğu motorlar
 * arasında gezdirir; SPY'a özel bilgi panelleri (ES açılış tahmini + kapanış bandı) yalnız SPY'da.
 *
 * TEK KARAR KAYNAĞI: lib/spyengine/tracker.ts (2026-10-15, kullanıcı yapısı)
 *   15m yön teyidi (son 15m kapanış VWAP + EMA20 aynı tarafta) → 5m tetik (VWAP · EMA20 · hacim çubuğu · mum formasyonu;
 *   RVOL/RSI yalnız belirsizlikte) → stop son 2 mumun ucu → 1R'de yarısı + stop girişe → kalan yarı her 15m kapanışında
 *   15m dip/tepe ∓ tampon. Kazanç yön tahmininden değil bu düzenden gelir.
 * Üst bant, Takip paneli, sesli uyarı, harita senaryosu ve trend stop bölgesi hepsi aynı okumadan beslenir.
 * Kaldırıldı (çelişkili ikinci hüküm üretiyorlardı): Karar Merdiveni (bant, panel, ses, karar/işlem günlükleri),
 * Gün yönelimi + VWAP/EMA/hacim/defter kanıt kartları, eski açılış kararı günlüğü, 15m setup tahmini, 15m/5m grafikleri.
 * Mum yorumları yalnız bilgi amaçlıdır. 30m/1h/4h yalnız bilgi. Açılış Tahmini (ES fair value) seans öncesi bilgi olarak kalır.
 *
 * Yalnızca admin: /admin/** proxy.ts tarafından boga_auth ile korunur; API uçları da ayrıca satır içi kontrol yapar.
 */

import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { nextLevelOdds, pivotFrames, mtfPivotRead, type MtfPivotRead, type MtfLevel, type NextLevelOdds } from "@/lib/spyengine/mtfPivots";
import type { MapScenario } from "@/components/admin/spyengine/ForecastMap";
import MapTerminal from "@/components/admin/spyengine/MapTerminal";
import { read4h, comment4h, closed4h, lastVolRatio4h } from "@/lib/spyengine/htf4h";
import { sessionAggregate } from "@/lib/spyengine/setup15";
import TrackerPanel from "@/components/admin/spyengine/TrackerPanel";
import ContractPanel from "@/components/admin/spyengine/ContractPanel";
import OvernightPanel from "@/components/admin/spyengine/OvernightPanel";
import LearnPanel from "@/components/admin/spyengine/LearnPanel";
import type { LearnView } from "@/lib/spyengine/learnStore";
import GexCard from "@/components/admin/spyengine/GexCard";
import SessionGuard from "@/components/admin/spyengine/SessionGuard";
import DayStyleStrip from "@/components/admin/spyengine/DayStyleStrip";
import type { DayCtx } from "@/lib/spyengine/dayStyle";
import MarketBriefPanel from "@/components/admin/spyengine/MarketBrief";
import SpyMarketWatch, { type WatchQuote } from "@/components/admin/spyengine/SpyMarketWatch";
import TradeLogPanel from "@/components/admin/spyengine/TradeLogPanel";
import type { OptRec } from "@/lib/spyengine/optionTrack";
import { optIndexOf, tradeRow } from "@/lib/spyengine/tradeStats";
import { fmtR, trackerRead, trackPrewarnLive, FC_RULES, type D, type TrackRead, type TrackAlert, type TrackStep } from "@/lib/spyengine/tracker";
import { ENGINES, type EngineSymbol } from "@/lib/spyengine/engines";
import type { TrackerSummary } from "@/lib/spyengine/trackerStore";
import { mergeHourly } from "@/lib/spyengine/setup15";
import { usePersistedState } from "@/lib/spyengine/usePersistedState";
import { asChief, marketBrief, type ChiefDesk } from "@/lib/spyengine/marketState";
import {
  PhaseBadge, SURFACE, num, signed, tone,
  type SpotStats,
} from "@/components/admin/spyengine/panels";
import {
  fromCompact, nyClock, nyParts, nyDateTimeToEpoch, isRthBar, rthCloseMinOf, bucketAggregate, atr, lastNum, feedStaleAge, clipIsolatedSpikes,
  type Bar, type SessionInfo, type CompactBar,
} from "@/lib/spyengine/core";
import {
  daySeries, liveVwap, fmtVol, stopZones, openingRegime, buildForecastMap, emaByTime, commentAll, commentForming,
  type CandleComment, type Tone,
} from "@/lib/spyengine/openingMap";
import type { LevelRead, CloseForecast } from "@/lib/spyengine/levels";
import { flowRead, type FlowRead } from "@/lib/spyengine/flow";
import { optionLevelList, type OptionLevels } from "@/lib/spyengine/optionLevels";
import type { OpenForecastRead } from "@/lib/spyengine/openForecastFetch";
import type { RvolBase } from "@/lib/spyengine/ladder";
import { playCashRegister } from "@/lib/spyengine/cashSound";
import { AccountsPane, type AccTab } from "@/components/admin/spyengine/AccountsHub";
import FollowPanel, { type ChefHold, type ChefNow } from "@/components/admin/spyengine/FollowPanel";
import { liveTurnWarns } from "@/lib/spyengine/turnWarn";
import LiveCharts, { type ChartMark, type ChartPane } from "@/components/admin/spyengine/LiveCharts";

// ── Yanıt tipi (API değişmedi; kullanılan alanlar) ────────────────

interface StreamResponse {
  ok: boolean;
  error?: string;
  serverTime: number;
  full: boolean;
  session: SessionInfo;
  /** live: Yahoo canlı akış tick'i (~1 sn) — yoksa fiyat 1m grafik verisinden (~10 sn) */
  dataSource: { primary: string; overnight: string | null; live?: { price: number; time: number } | null; sanitized: number; errors: string[] };
  spot: SpotStats;
  bars: { m1: CompactBar[]; m5: CompactBar[]; m15: CompactBar[] };
  levels?: LevelRead;
  forecast?: CloseForecast | null;
  /** RVOL tabanı (son 20 seans, aynı saat; med = medyan — Takip Sistemi) */
  rvolBase?: RvolBase | null;
}

/** veri yoklama: her saniye · tam sayfa yenileme (reload): her 60 saniye */
const POLL_MS = 1000;
function mergeBars(prev: Bar[], incoming: Bar[], full: boolean): Bar[] {
  if (full) return incoming;
  if (!incoming.length) return prev;
  const map = new Map<number, Bar>();
  for (const b of prev) map.set(b.time, b);
  for (const b of incoming) map.set(b.time, b);
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

const SIDE_CHIP: Record<string, string> = {
  ABOVE: "border-[#22c55e]/40 bg-[#22c55e]/10 text-[#4ade80]",
  BELOW: "border-[#ef4444]/40 bg-[#ef4444]/10 text-[#f87171]",
  AT: "border-slate-600 bg-slate-700/20 text-slate-300",
};

const TONE_STYLE: Record<Tone, { ring: string; text: string; dot: string }> = {
  bull: { ring: "border-[#22c55e]/35 bg-[#22c55e]/[0.07]", text: "text-[#4ade80]", dot: "bg-[#22c55e]" },
  bear: { ring: "border-[#ef4444]/35 bg-[#ef4444]/[0.07]", text: "text-[#f87171]", dot: "bg-[#ef4444]" },
  neutral: { ring: "border-[#1c2635] bg-[#0f141d]", text: "text-slate-300", dot: "bg-slate-500" },
};

function CommentCard({ c, latest }: { c: CandleComment; latest: boolean }) {
  const st = TONE_STYLE[c.tone];
  return (
    <div className={`rounded border px-2 py-1.5 ${st.ring} ${c.forming ? "border-dashed" : ""} ${latest ? "ring-1 ring-[#eab308]/40" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="flex items-center gap-1.5">
          <span className={`h-1.5 w-1.5 rounded-full ${st.dot} ${c.forming ? "animate-pulse" : ""}`} />
          <span className="font-mono text-[12px] font-bold text-slate-200">{c.clock}</span>
          <span className="text-[10.5px] text-slate-500">{c.tf} {c.forming ? "oluşuyor" : "kapanış"} {num(c.close)}</span>
          {c.forming && <span className="rounded bg-sky-500/15 px-1 text-[9.5px] font-semibold text-sky-300">CANLI</span>}
          {latest && !c.forming && <span className="rounded bg-[#eab308]/15 px-1 text-[9.5px] font-semibold text-[#eab308]">SON</span>}
        </span>
        {c.vwapSide && (
          <span className={`rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-semibold ${SIDE_CHIP[c.vwapSide]}`}>
            {c.vwapSide === "ABOVE" ? "VWAP ÜSTÜ" : c.vwapSide === "BELOW" ? "VWAP ALTI" : "VWAP'TA"} {c.vwap != null && num(c.vwap)}
          </span>
        )}
      </div>
      <div className={`mt-0.5 text-[12px] font-semibold ${st.text}`}>{c.headline}</div>
      <div className="mt-0.5 flex flex-wrap gap-1 font-mono text-[10.5px] text-slate-400">
        <span className="rounded bg-[#0a0e17] px-1 py-0.5">üst fitil {num(c.upperWick)}</span>
        <span className="rounded bg-[#0a0e17] px-1 py-0.5">alt fitil {num(c.lowerWick)}</span>
        <span className="rounded bg-[#0a0e17] px-1 py-0.5">kapanış konumu %{Math.round(c.closePos * 100)}</span>
        <span className={`rounded bg-[#0a0e17] px-1 py-0.5 ${c.volRatio != null && c.volRatio >= 1.2 ? "text-sky-300" : c.volRatio != null && c.volRatio < 0.8 ? "text-amber-300" : ""}`}>
          hacim {fmtVol(c.volume)}{c.volRatio != null ? ` · yakın ort. ${c.volRatio.toFixed(2)}×` : ""}
        </span>
      </div>
      <ul className="mt-0.5 flex flex-col gap-0.5 text-[11px] leading-snug text-slate-400">
        {c.lines.map((l, i) => <li key={i}>• {l}</li>)}
      </ul>
    </div>
  );
}

function CommentFeed({ title, items, forming }: { title: string; items: CandleComment[]; forming: CandleComment | null }) {
  return (
    <div className={`${SURFACE} overflow-hidden`}>
      <div className="flex items-center justify-between border-b border-[#1c2635] px-3 py-1.5">
        <span className="text-[12px] font-semibold tracking-wide text-slate-300">{title}</span>
        <span className="font-mono text-[10.5px] text-slate-500">{items.length} kapanmış mum · en yeni üstte</span>
      </div>
      <div className="flex max-h-[520px] flex-col gap-1 overflow-y-auto p-1.5">
        {forming && <CommentCard c={forming} latest={false} />}
        {items.length === 0 && !forming && (
          <div className="px-2 py-4 text-center text-[12px] text-slate-500">
            Henüz kapanmış seans mumu yok — 09:30 ET&apos;den sonra ilk kapanışla yorumlar gelir.
          </div>
        )}
        {items.map((c, idx) => <CommentCard key={`${c.tf}-${c.time}`} c={c} latest={idx === 0} />)}
      </div>
    </div>
  );
}

/**
 * En üst bant — sayfanın TEK karar satırı (Takip Sistemi: 15m yön teyidi → 5m tetik → 1R'de yarısı → 15m izleyen stop).
 * Başka hiçbir bölüm yön/işlem hükmü vermez.
 */
function TopBar({ t, waiting, h1R, chef }: { t: TrackStep | null; waiting: boolean; h1R: number; /** BOGA Şef'in sözü: varsa başlık odur, motorun okuması altına iner */ chef?: ChefNow | null }) {
  if (!t) {
    return (
      <div className="rounded-lg border-2 border-slate-600 bg-slate-700/10 px-4 py-2.5 text-[15px] font-semibold text-slate-300">
        ◆ BEKLE · {waiting ? "09:35 ET ilk 5m kapanışı bekleniyor; yön teyidi 09:45 15m kapanışında." : "mum verisi bekleniyor."}
      </div>
    );
  }
  const col = chef ? (chef.hold ? "#fb923c" : chef.step === "SAT" ? "#fb7185" : chef.step === "HAZIRLAN" || chef.step === "BEKLE" ? "#eab308" : "#22c55e") : t.tone === "bull" ? "#22c55e" : t.tone === "bear" ? "#ef4444" : t.tone === "warn" ? "#eab308" : "#94a3b8";
  const dcol = t.dir > 0 ? "#4ade80" : t.dir < 0 ? "#f87171" : "#94a3b8";
  return (
    <div className="rounded-lg border-2 px-4 py-2.5" style={{ borderColor: col, backgroundColor: `${col}14` }}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className={`text-[20px] font-black tracking-wide ${t.setup?.status === "ARMED" ? "animate-pulse" : ""}`} style={{ color: col }}>{chef ? `ŞEF: ${chef.label} · ${chef.name}` : t.headline}</span>
        <span className="text-[15px] font-semibold leading-snug text-slate-100">· {chef ? chef.text : t.action}</span>
        <span className="ml-auto font-mono text-[11px] text-slate-500">{t.stageLabel} · son 5m kapanış {t.clock} ET</span>
      </div>
      {chef && <div className="mt-1 text-[12.5px] leading-snug text-slate-400"><b>Motorun okuması:</b> {t.headline}</div>}
      {!t.pre && (
        <div className="mt-1 text-[13px] leading-snug text-slate-300">
          <b className="text-slate-400">Yön:</b> <b style={{ color: dcol }}>{t.trend}</b> <span className="text-slate-500">(puan {t.score > 0 ? "+" : ""}{t.score}/6,5)</span>
          {t.fc.text && <span className="text-slate-400"> · {t.fc.text}</span>}
        </div>
      )}
      {!t.pre && t.setup && t.setup.status !== "OPEN" && (t.setup.missing.length > 0 || t.checklist.some((c) => c.key === "fresh" && !c.ok)) && (
        <div className="mt-0.5 text-[12px] leading-snug text-slate-400"><b>Tetik için eksik:</b> {t.setup.missing.join(" · ") || "taze tetik (yeni hiza ya da EMA20/VWAP'a geri çekilme)"}</div>
      )}
      <div className="mt-0.5 text-[10.5px] leading-snug text-slate-500">Kazanç yön tahmininden değil düzenden gelir: 15m teyitli 5m tetik · stop son 2 mumun ucu + tampon · {fmtR(h1R)}&apos;de yarısı + stop girişe · kalan yarı her 15m kapanışında 15m dip/tepe ∓ tampon.</div>
    </div>
  );
}

// ── Erken uyarı · likidite · akıllı para paneli ───────────────────

const EVENT_TAG: Record<FlowRead["events"][number]["kind"], string> = {
  SWEEP_HIGH: "TEPE SÜPÜRME",
  SWEEP_LOW: "DİP SÜPÜRME",
  ABSORB_BUY: "ALICI EMİLİMİ",
  ABSORB_SELL: "SATICI EMİLİMİ",
  PUSH_UP: "KURUMSAL ALIM",
  PUSH_DOWN: "KURUMSAL SATIŞ",
  DIV_BULL: "+ UYUMSUZLUK",
  DIV_BEAR: "− UYUMSUZLUK",
};

function FlowTile({ title, ask, headline, tone: tcol, children, note }: { title: string; ask: string; headline: ReactNode; tone?: string; children?: ReactNode; note?: string }) {
  return (
    <div className="flex flex-col gap-1 bg-[#0f141d] px-3 py-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{title}</div>
        <div className="text-[10px] text-slate-600">{ask}</div>
      </div>
      <div className="text-[14px] font-extrabold leading-snug" style={{ color: tcol ?? "#e2e8f0" }}>{headline}</div>
      {children}
      {note && <div className="mt-0.5 text-[10.5px] leading-snug text-slate-500">{note}</div>}
    </div>
  );
}

function KV({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-[#151c28] py-[3px] text-[11.5px] last:border-0">
      <span className="shrink-0 text-slate-500">{k}</span>
      <span className="min-w-0 text-right font-mono text-slate-200">{children}</span>
    </div>
  );
}

const SHOW_BTN = "rounded-md border border-sky-500/60 bg-sky-500/15 px-3 py-1 text-[12px] font-bold text-sky-300 shadow-sm hover:bg-sky-500/30";

function FlowPanel({ f, price, opt }: { f: FlowRead | null; price: number | null; opt: OptionLevels | null }) {
  const [open, setOpen] = usePersistedState("spyengine_ui_flow", false);
  const [optOpen, setOptOpen] = usePersistedState("spyengine_ui_flow_opt", false);
  const [tracesOpen, setTracesOpen] = usePersistedState("spyengine_ui_flow_traces", false);
  const [eventsOpen, setEventsOpen] = usePersistedState("spyengine_ui_flow_events", false);
  const head = (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setOpen((v) => !v)} className={SHOW_BTN}>{open ? "▴ gizle" : "▾ göster"}</button>
        <span className="text-[13px] font-semibold text-slate-200">Likidite · Akıllı Para · Hacim Profili</span>
        <span className="hidden text-[11px] text-slate-500 sm:inline">· gerekçe, karar vermez</span>
      </div>
    </div>
  );
  if (!f) {
    return (
      <div className={`${SURFACE} overflow-hidden`}>
        {head}
        {open && <div className="border-t border-[#1c2635] px-3 py-3 text-[12px] text-slate-500">Güncel veri yok; ilk 5m kapanışla başlar.</div>}
      </div>
    );
  }
  const w = f.warning;
  const px = price ?? 0;
  const prof = f.profile;
  const above = f.pools.filter((pl) => !pl.swept && pl.price > px).sort((a, b) => a.price - b.price).slice(0, 3);
  const below = f.pools.filter((pl) => !pl.swept && pl.price < px).sort((a, b) => b.price - a.price).slice(0, 3);
  const fmtD = (v: number) => `${v >= 0 ? "+" : "−"}${fmtVol(Math.abs(v))}`;
  const UPC2 = "#4ade80", DNC2 = "#f87171", NEU2 = "#94a3b8";

  // — okumalar (sonuç cümleleri) —
  const vaPos = !prof ? 0 : px > prof.vah ? 1 : px < prof.val ? -1 : 0;
  const vaHead = !prof ? "veri yok" : vaPos > 0 ? "Fiyat değer alanının ÜSTÜNDE" : vaPos < 0 ? "Fiyat değer alanının ALTINDA" : "Fiyat değer alanının İÇİNDE";
  const vaMean = !prof ? "" : vaPos > 0 ? "Yukarıda kabul görüyor — geri çekilmede alıcılar savunur." : vaPos < 0 ? "Aşağıda kabul görüyor — tepkiler satıcılara çarpar." : "Denge bölgesi — fiyat çoğunlukla POC'a doğru geri döner.";
  const dpct = f.deltaPct30;
  const dSide = dpct == null || Math.abs(dpct) < 0.12 ? 0 : dpct > 0 ? 1 : -1;
  const dHead = dSide > 0 ? "Son 30 dk: ALICILAR önde" : dSide < 0 ? "Son 30 dk: SATICILAR önde" : "Son 30 dk: alıcı ≈ satıcı";
  const dDay = f.cumDelta >= 0 ? "gün boyu alıcı ağırlıklı" : "gün boyu satıcı ağırlıklı";
  const compHead = f.compression.active ? "SIKIŞMA — kırılım yaklaşıyor" : f.accel.text ? f.accel.text : "Normal hareket";
  const compTone = f.compression.active ? "#fbbf24" : f.accel.text ? (f.accel.dir > 0 ? UPC2 : DNC2) : NEU2;
  const nearUp = above[0], nearDn = below[0];
  const poolHead = !nearUp && !nearDn ? "Yakında süpürülmemiş havuz yok"
    : nearUp && nearDn ? (nearUp.price - px <= px - nearDn.price ? `Önce ▲ ${num(nearUp.price)} yakın (+${num(nearUp.price - px)})` : `Önce ▼ ${num(nearDn.price)} yakın (−${num(px - nearDn.price)})`)
    : nearUp ? `▲ ${num(nearUp.price)} yakın (+${num(nearUp.price - px)})` : `▼ ${num(nearDn!.price)} yakın (−${num(px - nearDn!.price)})`;

  return (
    <div className={`${SURFACE} overflow-hidden`}>
      {head}
      {!open ? (
        <div className="border-t border-[#1c2635] px-3 py-1.5 text-[11.5px] text-slate-400">
          Ölçüm (karar vermez): POC {prof ? num(prof.poc) : "—"} · değer alanı {prof ? `${num(prof.val)}–${num(prof.vah)}` : "—"} · {dHead.replace("Son 30 dk: ", "30 dk ")}
        </div>
      ) : (
        <>
          {/* ölçüm kutucukları */}
          <div className="grid grid-cols-1 gap-px border-t border-[#1c2635] bg-[#1c2635] sm:grid-cols-2 xl:grid-cols-4">
            <FlowTile title="Hacim profili" ask="fiyat nerede kabul görüyor?" headline={vaHead} tone={vaPos > 0 ? UPC2 : vaPos < 0 ? DNC2 : NEU2} note={vaMean}>
              {prof && (
                <div>
                  <KV k="POC (en çok işlem)">{num(prof.poc)}</KV>
                  <KV k="Değer alanı">{num(prof.val)} – {num(prof.vah)}</KV>
                  <KV k="POC 1 saatte"><span className={prof.pocShift > 0 ? "text-[#4ade80]" : prof.pocShift < 0 ? "text-[#f87171]" : "text-slate-300"}>{signed(prof.pocShift)} {prof.pocShift > 0 ? "yukarı kayıyor" : prof.pocShift < 0 ? "aşağı kayıyor" : "sabit"}</span></KV>
                </div>
              )}
            </FlowTile>
            <FlowTile title="Alıcı / satıcı baskısı" ask="kim daha agresif?" headline={dHead} tone={dSide > 0 ? UPC2 : dSide < 0 ? DNC2 : NEU2} note="Kapanış konumundan tahmin (gerçek işlem tarafı değil). Fiyat yeni dip yaparken delta yükseliyorsa gizli alım vardır.">
              <div>
                <KV k="Seans toplamı"><span className={f.cumDelta >= 0 ? "text-[#4ade80]" : "text-[#f87171]"}>{fmtD(f.cumDelta)}</span> · {dDay}</KV>
                <KV k="Son 30 dk"><span className={f.delta30 >= 0 ? "text-[#4ade80]" : "text-[#f87171]"}>{fmtD(f.delta30)}</span>{dpct != null ? ` · %${Math.round(Math.abs(dpct) * 100)} ${dSide === 0 ? "dengede" : dSide > 0 ? "alıcı" : "satıcı"}` : ""}</KV>
              </div>
            </FlowTile>
            <FlowTile title="Sıkışma · ivme" ask="kırılım yaklaşıyor mu?" headline={compHead} tone={compTone}>
              <div>
                <KV k="Mum boyu">{f.compression.ratio != null ? `ortalamanın ${f.compression.ratio.toFixed(2)}×` : "—"}</KV>
                {f.compression.boxHigh != null && f.compression.boxLow != null && <KV k="Kutu">{num(f.compression.boxLow)} – {num(f.compression.boxHigh)}</KV>}
              </div>
            </FlowTile>
            <FlowTile title="Stop kümeleri" ask="fiyat nereye çekilir?" headline={poolHead} tone={NEU2} note="Fiyat bu seviyelere çekilir (stoplar orada). Fitille geçip geri dönerse = süpürme → dönüş sinyali.">
              <div className="flex flex-col gap-0.5 font-mono text-[11.5px]">
                {above.map((pl) => <div key={`a${pl.price}`} className="flex justify-between gap-2"><span className="text-[#4ade80]">▲ {num(pl.price)}</span><span className="truncate text-slate-400">{pl.label}</span><span className="text-slate-500">+{num(pl.price - px)}</span></div>)}
                {below.map((pl) => <div key={`b${pl.price}`} className="flex justify-between gap-2"><span className="text-[#f87171]">▼ {num(pl.price)}</span><span className="truncate text-slate-400">{pl.label}</span><span className="text-slate-500">−{num(px - pl.price)}</span></div>)}
              </div>
            </FlowTile>
          </div>

          {/* alıcı / satıcı izleri */}
          <div className="border-t border-[#1c2635] px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setTracesOpen((v) => !v)} className={SHOW_BTN}>{tracesOpen ? "▴ gizle" : "▾ göster"}</button>
              <span className="text-[12px] font-semibold text-slate-200">Alıcı / satıcı izleri <span className="font-normal text-slate-500">· kanıt</span></span>
            </div>
          </div>
          {tracesOpen && (
            <div className="grid grid-cols-1 gap-px border-t border-[#1c2635] bg-[#1c2635] md:grid-cols-2">
              {([["Alıcı izleri", w.bullWhy, UPC2], ["Satıcı izleri", w.bearWhy, DNC2]] as const).map(([t, list, c]) => (
                <div key={t} className="bg-[#0f141d] px-3 py-2">
                  <div className="mb-1 text-[12px] font-semibold" style={{ color: c }}>{t}</div>
                  {list.length === 0 ? <div className="text-[12px] text-slate-500">belirgin iz yok</div> : (
                    <ul className="flex flex-col gap-1 text-[12px] leading-snug text-slate-200">
                      {list.map((x, k) => <li key={k} className="flex gap-1.5"><span style={{ color: c }}>•</span><span>{x}</span></li>)}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* opsiyon seviyeleri */}
          <div className="border-t border-[#1c2635] px-3 py-2">
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setOptOpen((v) => !v)} className={SHOW_BTN}>{optOpen ? "▴ gizle" : "▾ göster"}</button>
              <span className="text-[12px] font-semibold text-slate-200">Opsiyon seviyeleri</span>
              <span className="text-[11px] text-slate-500">{opt ? (opt.isZeroDte ? "0DTE" : `vade ${opt.expiry} (0DTE yok)`) : "opsiyon zinciri alınamadı"} · yalnız seviye, yön vermez</span>
            </div>
            {optOpen && opt && (
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11.5px]">
                {opt.callWalls.map((cw, k) => (
                  <span key={`c${cw.strike}`} className="rounded border border-[#ef4444]/30 bg-[#ef4444]/10 px-1.5 py-0.5 text-[#f87171]" title="Dünkü açık pozisyon (OI) — fiyat yukarıdan bu seviyeye çarpma eğilimi">
                    call{k ? " 2" : ""} <b>{num(cw.strike)}</b> <span className="text-slate-500">{Math.round(cw.openInterest / 1000)}K · {num(cw.strike - (price ?? opt.spot))}</span>
                  </span>
                ))}
                {opt.putWalls.map((pw, k) => (
                  <span key={`p${pw.strike}`} className="rounded border border-[#22c55e]/30 bg-[#22c55e]/10 px-1.5 py-0.5 text-[#4ade80]" title="Dünkü açık pozisyon (OI) — fiyat aşağıdan bu seviyeye çarpma eğilimi">
                    put{k ? " 2" : ""} <b>{num(pw.strike)}</b> <span className="text-slate-500">{Math.round(pw.openInterest / 1000)}K · {num(pw.strike - (price ?? opt.spot))}</span>
                  </span>
                ))}
                {opt.maxPain != null && (
                  <span className="rounded border border-slate-600 bg-slate-700/20 px-1.5 py-0.5 text-slate-200" title="Vade sonunda opsiyon yazarlarının kaybını en aza indiren fiyat — gün sonuna doğru mıknatıs etkisi">
                    max pain <b>{num(opt.maxPain)}</b> <span className="text-slate-500">{num(opt.maxPain - (price ?? opt.spot))}</span>
                  </span>
                )}
                {opt.callPutOi != null && <span className="text-slate-500">C/P {opt.basis} {opt.callPutOi.toFixed(2)}</span>}
                {opt.basis === "hacim" && <span className="text-amber-300/90">· OI henüz yok (açılış öncesi) — son işlem günü hacmiyle</span>}
              </div>
            )}
            {optOpen && <div className="mt-1 text-[10.5px] leading-snug text-slate-500">
              OI dünkü kapanış değeridir (vade günü değişmez); açılış öncesi 0DTE OI henüz yayınlanmadığından son işlem günü hacmi kullanılır. ±%3 pencere; veri gecikmeli olabilir. Duvarlar fiyatı çeker/durdurur — yön vermez.
            </div>}
          </div>

          {/* olaylar */}
          {f.events.length > 0 && (
            <div className="border-t border-[#1c2635] px-3 py-2">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setEventsOpen((v) => !v)} className={SHOW_BTN}>{eventsOpen ? "▴ gizle" : "▾ göster"}</button>
                <span className="text-[12px] font-semibold text-slate-200">Akıllı para olayları <span className="font-normal text-slate-500">· en yeni üstte · {f.events.length} olay</span></span>
              </div>
              {eventsOpen && <div className="flex max-h-[170px] flex-col overflow-y-auto">
                {f.events.slice().reverse().slice(0, 12).map((e) => (
                  <div key={`${e.kind}${e.time}${e.price}`} className="grid grid-cols-[44px_118px_minmax(0,1fr)] items-baseline gap-2 border-b border-[#151c28] py-1 text-[12px] last:border-0">
                    <span className="font-mono text-slate-400">{e.clock}</span>
                    <span className={`rounded px-1.5 py-[1px] text-center font-mono text-[10.5px] font-semibold ${e.bias > 0 ? "bg-[#22c55e]/15 text-[#4ade80]" : "bg-[#ef4444]/15 text-[#f87171]"}`}>{EVENT_TAG[e.kind]}</span>
                    <span className="leading-snug text-slate-300">{e.text}</span>
                  </div>
                ))}
              </div>}
            </div>
          )}
          <div className="border-t border-[#1c2635] px-3 py-1 text-[10.5px] leading-snug text-slate-500">
            Alıcı/satıcı hacmi ve &quot;akıllı para&quot; etiketleri fiyat–hacim davranışından çıkarımdır, emir defteri verisi değildir. Bu olaylar karar vermez; karar yalnızca üst banttaki Takip Sistemi&apos;nden gelir.
          </div>
        </>
      )}
    </div>
  );
}

// ── Açılış tahmini paneli (04:00 Londra → 09:30 New York) ─────────

const pctTxt = (v: number | null) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);
const pctCls = (v: number | null) => (v == null ? "text-slate-500" : v > 0.02 ? "text-[#4ade80]" : v < -0.02 ? "text-[#f87171]" : "text-slate-300");

function Hideable({ title, open, onToggle, children }: { title: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  if (open) {
    return (
      <div className="flex flex-col gap-1">
        <button type="button" onClick={onToggle} className="self-end rounded-md border border-sky-500/60 bg-sky-500/15 px-3 py-1 text-[12px] font-bold text-sky-300 shadow-sm hover:bg-sky-500/30">▴ {title} gizle</button>
        {children}
      </div>
    );
  }
  return (
    <div className={`${SURFACE} flex items-center justify-between px-3 py-1.5`}>
      <span className="text-[12px] font-semibold text-slate-300">{title}</span>
      <button type="button" onClick={onToggle} className="rounded-md border border-sky-500/60 bg-sky-500/15 px-3 py-1 text-[12px] font-bold text-sky-300 shadow-sm hover:bg-sky-500/30">▾ göster</button>
    </div>
  );
}

function OpenForecastPanel({ r, compact }: { r: OpenForecastRead | null; compact: boolean }) {
  if (!r) {
    return (
      <div className={`${SURFACE} px-4 py-3 text-[12px] text-slate-400`}>
        <span className="font-semibold text-slate-200">Açılış Tahmini</span> — vadeli işlem verisi bekleniyor (ES · NQ · RTY · YM · VIX).
      </div>
    );
  }
  const f = r.now ?? [...r.checkpoints].reverse().find((c) => c.forecast)?.forecast ?? null;

  // Açılıştan sonra: tek satır sonuç
  if (compact) {
    const a = r.actual;
    return (
      <div className={`${SURFACE} flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-[12px]`}>
        <span className="font-semibold text-slate-200">Açılış Tahmini · {r.session}</span>
        {a ? (
          <>
            <span className="text-slate-400">son tahmin (09:25) <b className="font-mono text-slate-100">{a.lastForecast != null ? num(a.lastForecast) : "—"}</b></span>
            <span className="text-slate-400">gerçek açılış <b className="font-mono text-slate-100">{num(a.open)}</b></span>
            {a.error != null && (
              <span className={a.inBand ? "text-[#4ade80]" : "text-amber-300"}>
                hata {a.error >= 0 ? "+" : ""}{num(a.error)} puan · {a.inBand ? "%80 aralık içinde ✓" : "aralık dışında"}
              </span>
            )}
          </>
        ) : (
          <span className="text-slate-500">açılış verisi bekleniyor</span>
        )}
      </div>
    );
  }

  const col = f?.dir === "UP" ? "#22c55e" : f?.dir === "DOWN" ? "#ef4444" : "#eab308";
  const confCls =
    f?.confidence === "YÜKSEK" ? "border-[#22c55e]/40 bg-[#22c55e]/10 text-[#4ade80]"
    : f?.confidence === "ORTA" ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
    : "border-slate-600 bg-slate-700/20 text-slate-300";

  return (
    <div className={`${SURFACE} overflow-hidden`} style={{ borderColor: `${col}66` }}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c2635] px-4 py-2">
        <span className="text-[13px] font-semibold text-slate-200">
          Açılış Tahmini <span className="hidden text-[11px] font-normal text-slate-400 sm:inline">· {r.session} seansı · ES fair value (dünkü kapanış {num(r.prevClose)} × ES değişimi)</span>
        </span>
        <span className="flex flex-wrap gap-1 font-mono text-[11px]">
          {r.checkpoints.map((c) => (
            <span
              key={c.label}
              title={c.name}
              className={`rounded border px-1.5 py-0.5 ${c.forecast ? "border-[#1c2635] bg-[#0a0e17] text-slate-200" : "border-[#1c2635] text-slate-600"}`}
            >
              {c.label} {c.forecast ? `${num(c.forecast.center)} ±${num((c.forecast.hi - c.forecast.lo) / 2)}` : "—"}
            </span>
          ))}
        </span>
      </div>

      {!f ? (
        <div className="px-4 py-4 text-[12px] text-slate-400">Vadeli işlemlerde dünkü 16:00 referansı bulunamadı.</div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3" style={{ backgroundColor: `${col}10` }}>
            <div>
              <div className="text-[22px] font-extrabold leading-none tracking-wide" style={{ color: col }}>
                {f.dir === "UP" ? "▲ YUKARI AÇILIŞ" : f.dir === "DOWN" ? "▼ AŞAĞI AÇILIŞ" : "◆ YATAY AÇILIŞ"}
              </div>
              <div className="mt-1 text-[12px] text-slate-400">
                gap {f.gap >= 0 ? "+" : ""}{num(f.gap)} puan ({pctTxt(f.gapPct)}) · açılışa {f.minutesToOpen} dk
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">beklenen açılış</div>
              <div className="font-mono text-[26px] font-black leading-none text-slate-100">${num(f.center)}</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">%80 aralık</div>
              <div className="font-mono text-[16px] font-bold text-slate-200">{num(f.lo)} – {num(f.hi)}</div>
            </div>
            <div className={`rounded border px-2.5 py-1 text-[12px] font-semibold ${confCls}`}>
              güven {f.confidence} · geçmiş yön isabeti %{f.dirHitPct}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-px border-t border-[#1c2635] bg-[#1c2635] md:grid-cols-3">
            <div className="bg-[#0f141d] px-4 py-2">
              <div className="mb-1 text-[11px] font-semibold text-slate-300">Vadeliler (dünkü 16:00&apos;dan)</div>
              <div className="flex flex-wrap gap-1.5 font-mono text-[12px]">
                {(["ES", "NQ", "RTY", "YM", "VIX"] as const).map((k) => (
                  <span key={k} className="rounded bg-[#0a0e17] px-1.5 py-0.5">
                    <span className="text-slate-400">{k}</span> <b className={k === "VIX" ? "text-slate-200" : pctCls(f.changes[k])}>{pctTxt(f.changes[k])}</b>
                  </span>
                ))}
              </div>
              <div className="mt-1 text-[11px] text-slate-400">ES ile aynı yönde: {f.agree}/3 (NQ · RTY · YM)</div>
            </div>
            <div className="bg-[#0f141d] px-4 py-2">
              <div className="mb-1 text-[11px] font-semibold text-slate-300">ES eğilimi (bağlam)</div>
              <div className="flex flex-wrap gap-1.5 text-[12px]">
                {r.trend.map((t) => (
                  <span
                    key={t.tf}
                    title={t.text}
                    className={`rounded border px-1.5 py-0.5 ${t.dir === "UP" ? SIDE_CHIP.ABOVE : t.dir === "DOWN" ? SIDE_CHIP.BELOW : SIDE_CHIP.AT}`}
                  >
                    {t.tf} {t.dir === "UP" ? "▲ yukarı" : t.dir === "DOWN" ? "▼ aşağı" : "◆ yatay"}
                  </span>
                ))}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Tahmine girmez — yalnızca gece boyunca oluşan eğilim.</div>
            </div>
            <div className="bg-[#0f141d] px-4 py-2">
              <div className="mb-1 text-[11px] font-semibold text-slate-300">SPY premarket</div>
              <div className="font-mono text-[13px] text-slate-200">
                {f.spyPre != null ? <>son {num(f.spyPre)} · fair value&apos;dan {f.spyPrePremium != null && f.spyPrePremium >= 0 ? "+" : ""}{num(f.spyPrePremium)}</> : "henüz işlem yok"}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">Çapraz kontrol — premarket likiditesi ince; ölçümde ES daha isabetli.</div>
            </div>
          </div>

          <ul className="flex flex-col gap-0.5 border-t border-[#1c2635] px-4 py-2 text-[12px] leading-snug text-slate-300">
            {f.notes.map((n, i) => <li key={i}>• {n}</li>)}
          </ul>
          <div className="border-t border-[#1c2635] px-4 py-1.5 text-[11px] leading-snug text-slate-500">
            58 seans ölçümü (ES fair value): ort. hata 04:00 1,79 · 07:00 1,41 · 08:30 0,79 · 09:00 0,50 · 09:25 0,31 puan; gap yönü %74 → %100.
            Aralık bu ölçümün %80 kapsamasıdır. Açılış yönü işlem kararı değildir; işlem yönü Takip Sistemi&apos;nden gelir.
          </div>
        </>
      )}
    </div>
  );
}

const UPC = "#22c55e", DNC = "#ef4444";
const NEUTRAL = "#64748b";

// ── Pivot noktaları kartı: son kapanmış 4h mumun klasik pivotları + dünkü / bugünkü tepe-dip-kapanış ──

const KIND_COLOR: Record<MtfLevel["kind"], string> = { D: "#94a3b8", R: "#4ade80", S: "#f87171", P: "#facc15" };
const PIVOT_STATE_CLS: Record<string, string> = {
  "KIRILDI ▲": "border-[#22c55e]/50 bg-[#22c55e]/15 text-[#4ade80]",
  "KIRILDI ▼": "border-[#ef4444]/50 bg-[#ef4444]/15 text-[#f87171]",
  "TEST · TUTTU": "border-amber-500/50 bg-amber-500/15 text-amber-300",
  "ÜZERİNDE": "border-sky-500/50 bg-sky-500/15 text-sky-300",
  "DEĞMEDİ": "border-slate-700 text-slate-500",
};

function PivotCard({ p, price, odds }: { p: MtfPivotRead | null; price: number | null; odds: NextLevelOdds | null }) {
  if (!p) {
    return (
      <div className={`${SURFACE} px-3 py-2 text-[12px] text-slate-500`}>
        <span className="font-semibold text-slate-300">Pivot Noktaları</span> — güncel veri yok; 4h ve dünkü seans verisi bekleniyor.
      </div>
    );
  }
  const hcol = NEUTRAL;
  const maxAbs = Math.max(...p.ladder.map((l) => Math.abs(l.dist)), 0.5);
  const from = p.heading === "UP" ? p.below : p.heading === "DOWN" ? p.above : null;
  const prog = p.target && from && price != null ? Math.min(1, Math.max(0, (price - from.price) / (p.target.price - from.price))) : null;
  return (
    <div className={`${SURFACE} overflow-hidden`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c2635] px-3 py-1.5">
        <span className="text-[13px] font-semibold text-slate-200">
          Pivot Noktaları <span className="hidden text-[11px] font-normal text-slate-500 sm:inline">· 4h klasik pivot{p.anchor4h ? ` · ${p.anchor4h.date.slice(5)} ${p.anchor4h.clock} mumu Y ${num(p.anchor4h.H)} D ${num(p.anchor4h.L)} K ${num(p.anchor4h.C)}` : ""}{p.P != null ? ` · P ${num(p.P)}` : ""}{p.today ? ` · bugün ${num(p.today.lo)}–${num(p.today.hi)}` : ""}</span>
        </span>
        <span className="rounded border px-1.5 py-0.5 text-[11px] font-semibold" style={{ color: hcol, borderColor: `${hcol}66`, backgroundColor: `${hcol}14` }}>bölge {p.zone}</span>
      </div>
      <div className="grid grid-cols-1 gap-px bg-[#1c2635] lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="bg-[#0f141d] px-3 py-1.5">
          {p.ladder.map((l, i) => {
            const next = p.ladder[i + 1];
            const here = price != null && l.price >= price && (!next || next.price < price);
            const w = Math.round((Math.abs(l.dist) / maxAbs) * 100);
            const near = p.above?.price === l.price || p.below?.price === l.price;
            return (
              <Fragment key={`${l.price}${l.label}`}>
                <div className={`grid grid-cols-[minmax(0,118px)_62px_minmax(0,1fr)_auto] items-center gap-2 rounded px-1 py-[3px] ${near ? "bg-[#151c28]" : ""}`}>
                  <span className="truncate font-mono text-[11.5px] font-bold" style={{ color: KIND_COLOR[l.kind] }} title={l.keys.join(" · ")}>{l.label}{l.weight >= 4 ? " ★" : ""}</span>
                  <span className="font-mono text-[12.5px] text-slate-100">{num(l.price)}</span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-1.5 flex-1 overflow-hidden rounded bg-[#1c2635]">
                      <span className="block h-full rounded" style={{ width: `${w}%`, backgroundColor: l.dist <= 0 ? "#22c55e88" : "#ef444488" }} />
                    </span>
                    <span className={`w-12 text-right font-mono text-[11.5px] ${l.dist <= 0 ? "text-[#4ade80]" : "text-[#f87171]"}`} title="Seviyenin fiyata uzaklığı: + yukarıda, − aşağıda">{l.dist <= 0 ? "+" : "−"}{Math.abs(l.dist).toFixed(2)}</span>
                  </span>
                  <span className={`rounded border px-1.5 py-[1px] text-right text-[10.5px] font-semibold ${PIVOT_STATE_CLS[l.state] ?? ""}`}>{l.state}{l.touched ? ` · ${l.touched}` : ""}</span>
                </div>
                {here && (
                  <div className="my-0.5 flex items-center gap-1 text-[11px] font-semibold text-sky-300"><span className="h-px flex-1 bg-sky-400/70" />▶ fiyat {num(price!)}<span className="h-px flex-1 bg-sky-400/70" /></div>
                )}
              </Fragment>
            );
          })}
        </div>
        <div className="flex flex-col gap-2 bg-[#0f141d] px-3 py-2">
          <div>
            <div className="text-[11px] text-slate-500">Son 6 mum hareketi · seviye bilgisi</div>
            <div className="text-[17px] font-extrabold leading-tight" style={{ color: hcol }}>
              {p.heading === "UP" ? "▲" : p.heading === "DOWN" ? "▼" : "◆"} {p.target ? `sıradaki ${p.target.label} ${num(p.target.price)}` : p.heading === "FLAT" ? `${p.zone} arasında yatay` : "pivot dışı"}
            </div>
            <div className="mt-0.5 text-[12px] leading-snug text-slate-300">{p.text}</div>
          </div>
          {prog != null && from && p.target && (
            <div>
              <div className="flex justify-between font-mono text-[10.5px] text-slate-500"><span>{num(from.price)}</span><span>%{Math.round(prog * 100)}</span><span>{num(p.target.price)}</span></div>
              <div className="h-2 overflow-hidden rounded bg-[#1c2635]"><span className="block h-full rounded" style={{ width: `${Math.round(prog * 100)}%`, backgroundColor: hcol }} /></div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-1.5 font-mono text-[12px]">
            {([["alttaki pivot", p.below, DNC], ["üstteki pivot", p.above, UPC]] as const).map(([t, l, c]) => (
              <div key={t} className="rounded border px-2 py-1" style={{ borderColor: `${c}44`, backgroundColor: `${c}0d` }}>
                <div className="font-sans text-[10.5px] text-slate-500">{t}</div>
                {l ? (
                  <>
                    <div><b style={{ color: c }}>{num(l.price)}</b> <span className="text-slate-400">{l.dist >= 0 ? "−" : "+"}{Math.abs(l.dist).toFixed(2)}</span></div>
                    <div className="truncate font-sans text-[10.5px] text-slate-400">{l.keys.join(" · ")}</div>
                  </>
                ) : "—"}
              </div>
            ))}
          </div>
          {odds && (
            <div className="rounded border border-[#1c2635] bg-[#0a0e17] px-2 py-1 text-[11.5px] leading-snug text-slate-300">
              <div className="text-[10.5px] font-semibold text-slate-500">Önce hangi seviye? · mesafeye göre, yön tahmini değil</div>
              <span className="font-mono text-[#4ade80]">▲ {num(odds.up.price)} {odds.up.keys[0]} %{odds.upPct}</span>
              <span className="mx-2 text-slate-600">·</span>
              <span className="font-mono text-[#f87171]">▼ {num(odds.down.price)} {odds.down.keys[0]} %{odds.downPct}</span>
            </div>
          )}
          <div className="text-[10.5px] leading-snug text-slate-500">
            Turuncu = dünkü / bugünkü tepe · dip · kapanış. 4h pivotlar son kapanmış RTH 4h mumundan: P = (Y + D + K) / 3, R1 = 2P − D, S1 = 2P − Y, R2/S2 = P ± (Y − D), R3 = Y + 2(P − D), S3 = D − 2(Y − P). Pivotlar seans içinde bir kez, 13:30 kapanışında değişir.
            İki seviye aynı fiyata düşerse ★ (güçlü kesişim).
            TEST · TUTTU = değdi, aynı tarafta kaldı · KIRILDI = öbür tarafa geçti.
          </div>
        </div>
      </div>
    </div>
  );
}

// ── SPY anlık fiyat şeridi (yapışkan): fiyat · son 1 saat · gün · VWAP/EMA20 · en yakın pivotlar ──

interface HiLo { hi: number; lo: number; hiClock: string; loClock: string }

function RangeBar({ label, r, price }: { label: string; r: HiLo | null; price: number | null }) {
  const pos = r && price != null && r.hi > r.lo ? Math.min(1, Math.max(0, (price - r.lo) / (r.hi - r.lo))) : null;
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 text-[10.5px] text-slate-500">
        <span>{label}</span>
        {r && <span className="font-mono">aralık {num(r.hi - r.lo)}</span>}
      </div>
      {r ? (
        <>
          <div className="flex justify-between font-mono text-[11.5px]">
            <span className="text-[#f87171]" title={`dip ${r.loClock}`}>▼ {num(r.lo)} <span className="text-[10px] text-slate-500">{r.loClock}</span></span>
            <span className="text-[#4ade80]" title={`tepe ${r.hiClock}`}><span className="text-[10px] text-slate-500">{r.hiClock}</span> {num(r.hi)} ▲</span>
          </div>
          <div className="relative mt-0.5 h-1.5 rounded bg-gradient-to-r from-[#ef4444]/40 via-[#1c2635] to-[#22c55e]/40">
            {pos != null && <span className="absolute top-[-3px] h-3 w-1 rounded bg-slate-100" style={{ left: `calc(${Math.round(pos * 100)}% - 2px)` }} />}
          </div>
        </>
      ) : <div className="font-mono text-[11.5px] text-slate-500">—</div>}
    </div>
  );
}

function DistRow({ k, v, price }: { k: string; v: number | null; price: number | null }) {
  const x = v == null || price == null ? null : price - v;
  return (
    <div className="flex items-baseline justify-between gap-2 font-mono text-[11.5px]">
      <span className="font-sans text-[10.5px] text-slate-500">{k}</span>
      <span className="text-slate-300">{v != null ? num(v) : "—"}</span>
      <span className={x == null ? "text-slate-500" : x >= 0 ? "text-[#4ade80]" : "text-[#f87171]"}>{x == null ? "" : `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(2)}`}</span>
    </div>
  );
}

export function PriceStrip({ symbol, price, change, changePct, badge, hour, day, vwap, ema, piv }: {
  symbol: string;
  price: number | null;
  change: number | null;
  changePct: number | null;
  badge: ReactNode;
  hour: HiLo | null;
  day: HiLo | null;
  vwap: number | null;
  ema: number | null;
  piv: MtfPivotRead | null;
}) {
  return (
    <div className="-mx-2 mb-2 border-b border-[#1c2635] bg-[#0a0e17]/95 px-2 py-1.5 backdrop-blur sm:mx-0 sm:rounded-lg sm:border lg:sticky lg:top-0 lg:z-30">
      <div className="grid grid-cols-2 items-center gap-x-4 gap-y-1.5 sm:grid-cols-[auto_1fr_1fr_auto] lg:grid-cols-[auto_1fr_1fr_auto_minmax(200px,auto)]">
        <div className="col-span-2 flex flex-wrap items-baseline gap-x-2 sm:col-span-1">
          <span className="text-[11px] font-semibold tracking-wide text-slate-500">{symbol}</span>
          <span className="font-mono text-[26px] font-bold leading-none text-slate-50">{price == null ? "—" : `$${num(price)}`}</span>
          <span className={`font-mono text-[13px] font-semibold ${tone(changePct)}`}>
            {changePct == null ? "" : `${signed(change)} (${signed(changePct)}%)`}
          </span>
          <span className="ml-1">{badge}</span>
        </div>
        <RangeBar label="Son 1 saat" r={hour} price={price} />
        <RangeBar label="Gün (seans)" r={day} price={price} />
        <div className="min-w-[150px]">
          <DistRow k="VWAP" v={vwap} price={price} />
          <DistRow k="EMA20 5m" v={ema} price={price} />
        </div>
        <div className="col-span-2 min-w-0 sm:col-span-4 lg:col-span-1">
          {piv ? (
            <div className="font-mono text-[11.5px]">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-sans text-[10.5px] text-slate-500">Pivot · {piv.zone}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="truncate text-[#f87171]" title={piv.below?.keys.join(" · ")}>{piv.below ? `${piv.below.keys[0]} ${num(piv.below.price)} (−${Math.abs(piv.below.dist).toFixed(2)})` : "—"}</span>
                <span className="truncate text-[#4ade80]" title={piv.above?.keys.join(" · ")}>{piv.above ? `${piv.above.keys[0]} ${num(piv.above.price)} (+${Math.abs(piv.above.dist).toFixed(2)})` : "—"}</span>
              </div>
            </div>
          ) : <span className="text-[10.5px] text-slate-500">Pivot: 4h verisi bekleniyor</span>}
        </div>
      </div>
    </div>
  );
}

// ── Kayıt yardımcıları ─────────────────────────────────────────────

/* İşlem satırı + opsiyon kaydı eşlemesi: lib/spyengine/tradeStats.ts (tradeRow · optIndexOf) — haftalık sayfa ile ortak */

const LEVEL_CLS: Record<string, string> = {
  TETİK: "text-[#4ade80]", ÇIKIŞ: "text-amber-300", YÖNET: "text-sky-300", HAZIRLAN: "text-[#facc15]", İPTAL: "text-slate-500", KADEME: "text-slate-400",
  RED: "text-rose-400/80", DÜZELTME: "text-slate-300",
};

/** TETİK/İPTAL aynı giriş kararının iki sonucu (E), ÇIKIŞ ayrı karar (X) — aynı mum + kurulum + yön için tek "yuva" */
const decisionSlot = (a: { t: number; level: string; tag: string | null; side: string | null }) =>
  a.level === "TETİK" || a.level === "İPTAL" ? `E|${a.t}|${a.tag ?? ""}|${a.side ?? ""}` : a.level === "ÇIKIŞ" ? `X|${a.t}|${a.tag ?? ""}|${a.side ?? ""}` : null;

function AlertLog({ today, past, todayLabel }: { todayLabel: string; today: { date: string; clock: string; level: string; side: string | null; text: string }[]; past: { date: string; clock: string; level: string; side: string | null; text: string }[] }) {
  const todayDate = today[0]?.date;
  const rows = [...today, ...past.filter((a) => a.date !== todayDate)].sort((a, b) => (a.date === b.date ? b.clock.localeCompare(a.clock) : b.date.localeCompare(a.date)));
  return (
    <div className={`${SURFACE} overflow-hidden`}>
      <div className="flex items-center justify-between border-b border-[#1c2635] px-3 py-1.5">
        <span className="text-[13px] font-semibold text-slate-200">Uyarı Kaydı</span>
        <span className="font-mono text-[11px] text-slate-500">bugün + son 10 seans · {rows.length} uyarı</span>
      </div>
      <div className="max-h-[360px] overflow-auto">
        {rows.length === 0 ? <div className="px-3 py-4 text-center text-[12px] text-slate-500">Kayıtlı uyarı yok.</div> : (
          <table className="w-full text-[11.5px]">
            <tbody>
              {rows.map((a, i) => (
                <tr key={`${a.date}-${a.clock}-${a.level}-${i}`} className={`border-t border-[#151c28] ${a.date === todayDate ? "bg-sky-500/5" : ""}`}>
                  <td className="px-2 py-1 font-mono text-slate-400">{a.date === todayDate ? todayLabel : a.date.slice(5)}</td>
                  <td className="px-2 font-mono text-slate-300">{a.clock}</td>
                  <td className={`px-2 font-semibold ${LEVEL_CLS[a.level] ?? "text-slate-300"}`}>{a.level}</td>
                  <td className="px-2 text-slate-300">{a.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="border-t border-[#1c2635] px-3 py-1 text-[10.5px] text-slate-500">Bugünkü uyarılar canlı hesaptan; geçmiş günler her seans kapanışında Takip günlüğüne (Supabase) dondurulur. HAZIRLAN uyarıları canlı sayfadan kaydedilir.</div>
    </div>
  );
}

// ── Sayfa ─────────────────────────────────────────────────────────

export type { EngineSymbol };

/** Yedi motor arası geçiş çubuğu — tek kayıt: lib/spyengine/engines.ts */
/** v3.18 ÇOKLU EKRAN: sayfa bölümleri ayrı pencerelerde (?panes=a,b) açılır — her pencere aynı motoru canlı çalıştırır, başka ekrana sürüklenir */
const PANES: [string, string][] = [
  ["karar", "Karar satırı + piyasa durumu"], ["livecharts", "Canlı grafikler (1m + 5m)"], ["live1m", "Canlı grafik · yalnız 1m"], ["live5m", "Canlı grafik · yalnız 5m"],
  ["contracts", "Kontrat · canlı takip · vade merdiveni"], ["acc-genel", "Hesaplar · genel istatistik (SPY)"], ["acc-boga", "Boga Simülasyon (SPY)"], ["acc-sandbox", "Sandbox (SPY)"], ["acc-live", "Gerçek Hesap (SPY)"], ["map", "Tahmin Haritası"], ["wide", "Geniş Harita"],
  ["tech", "Teknik Analiz (5m + 15m)"], ["tech5", "Teknik Analiz · 5m grafik"], ["tech15", "Teknik Analiz · 15m grafik"],
  ["htf", "4H · Haftalık (vade durumu + iki grafik)"], ["htf4h", "4H · Haftalık · yalnız 4h grafik"], ["htf1w", "4H · Haftalık · yalnız haftalık grafik"],
  ["tracker", "Takip kartları"], ["pivot", "Pivot noktaları"], ["flow", "Likidite · akıllı para"], ["comments", "Mum yorumları"], ["log", "İşlem + uyarı kaydı"], ["learn", "Öğrenme (gözlem)"],
];
function openPaneWindow(symbol: string, list: string[]) {
  if (!list.length) return;
  const url = `${window.location.pathname}?panes=${list.join(",")}`;
  window.open(url, `eng_${symbol}_${list.join("_")}`, "popup=yes,width=1500,height=950");
}

function MultiScreen({ symbol, panes }: { symbol: string; panes: string[] | null }) {
  const [open, setOpen] = useState(false);
  const [sel, setSel] = usePersistedState<string[]>("spyengine_ui_multiscreen", ["tech5", "tech15"]);
  const toggle = (k: string) => setSel((v) => (v.includes(k) ? v.filter((x) => x !== k) : [...v, k]));
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} className={`rounded border px-2 py-1 text-[11px] font-semibold transition-colors ${open ? "border-sky-400/70 bg-sky-500/20 text-sky-200" : "border-[#1c2635] bg-[#111827] text-slate-300 hover:bg-[#1c2635]"}`} title="Bölümleri/grafikleri ayrı pencerelerde aç — çoklu ekranda yan yana izle">
        ⧉ Çoklu ekran{panes ? ` · ${panes.length}` : ""}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-1 w-[290px] rounded-lg border border-[#1f2a3a] bg-[#0b111b] p-2 shadow-xl">
          <div className="mb-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-slate-500">Gösterilecek bölümler</div>
          <div className="flex flex-col gap-0.5">
            {PANES.map(([k, l]) => (
              <label key={k} className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-[11.5px] text-slate-300 hover:bg-white/[0.04]">
                <input type="checkbox" checked={sel.includes(k)} onChange={() => toggle(k)} className="accent-sky-500" />
                {l}
                <button type="button" onClick={(e) => { e.preventDefault(); openPaneWindow(symbol, [k]); }} className="ml-auto rounded px-1 font-mono text-[10px] text-sky-300 hover:bg-sky-500/20" title="Yalnız bunu ayrı pencerede aç">⧉</button>
              </label>
            ))}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1">
            <button type="button" disabled={!sel.length} onClick={() => openPaneWindow(symbol, PANES.map(([k]) => k).filter((k) => sel.includes(k)))} className="rounded border border-sky-500/60 bg-sky-500/15 px-1.5 py-1 text-[10.5px] font-bold text-sky-200 hover:bg-sky-500/30 disabled:opacity-40" title="Seçilenler tek pencerede alt alta">Tek pencerede aç</button>
            <button type="button" disabled={!sel.length} onClick={() => sel.forEach((k) => openPaneWindow(symbol, [k]))} className="rounded border border-sky-500/60 bg-sky-500/15 px-1.5 py-1 text-[10.5px] font-bold text-sky-200 hover:bg-sky-500/30 disabled:opacity-40" title="Her seçilen ayrı pencerede — ekranlara dağıt">Her biri ayrı</button>
          </div>
          {panes && <a href={typeof window !== "undefined" ? window.location.pathname : "#"} className="mt-1.5 block text-center text-[10.5px] text-amber-300 hover:underline">↩ Bu pencerede tam sayfaya dön</a>}
          <div className="mt-1.5 text-[9.5px] leading-snug text-slate-600">Tarayıcı açılır pencereyi engellerse adres çubuğundan izin ver. Her pencere canlı akışı kendisi çeker.</div>
        </div>
      )}
    </div>
  );
}

/** başlıkta yalnız ana endeks/ETF'ler (kullanıcı kararı 2026-12-09; 2026-12-10 IBIT · GLD · DRAM · SPX eklendi — toplam 7) — diğer motorlar
 *  soldaki menüden; açık motor listede yoksa yine görünür */
const HEADER_ENGINES: EngineSymbol[] = ["SPY", "QQQ", "IWM", "IBIT", "GLD", "DRAM", "SPX"];

function EngineSwitcher({ current }: { current: EngineSymbol }) {
  const list = HEADER_ENGINES.includes(current) ? HEADER_ENGINES : [...HEADER_ENGINES, current];
  return (
    <nav className="flex flex-wrap items-center gap-1" aria-label="Motorlar">
      {list.map((s) => (
        s === current
          ? <span key={s} className="rounded-md border border-[#eab308] bg-[#eab308]/20 px-2 py-0.5 text-[11px] font-extrabold text-[#facc15]" aria-current="page">{s}</span>
          : <Link key={s} href={ENGINES[s].page} title={`${s} Engine · ${ENGINES[s].name}`} className="rounded-md border border-slate-600/60 bg-slate-500/10 px-2 py-0.5 text-[11px] font-bold text-slate-300 hover:border-slate-400 hover:bg-slate-500/25 hover:text-white">{s}</Link>
      ))}
      {(current === "SPY" || current === "QQQ" || current === "IWM") && <Link href="/admin/hunter" title="Hunter · SPY, QQQ ve IWM'de hızlı scalp simülasyonu" className="rounded-md border border-emerald-500/60 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-extrabold text-emerald-300 hover:bg-emerald-500/30 hover:text-white">🎯 Hunter</Link>}
      <Link href="/admin/spyopsiyon" title="SPY Opsiyon · ATM, OTM1 ve OTM2 CALL/PUT primleri canlı" className="rounded-md border border-sky-500/60 bg-sky-500/15 px-2 py-0.5 text-[11px] font-extrabold text-sky-300 hover:bg-sky-500/30 hover:text-white">SPY Opsiyon</Link>
    </nav>
  );
}

export default function TrackerEnginePage({ symbol }: { symbol: EngineSymbol }) {
  const E = ENGINES[symbol];
  const { stream, optlevels, openForecast, closeForecast } = E;
  const pollMs = POLL_MS;
  /** Tickerlar varsayılan GİZLİ — "göster" deyince görünür */
  const [showTickers, setShowTickers] = usePersistedState("spyengine_ui_tickers", false);
  const [showRules, setShowRules] = usePersistedState("spyengine_ui_rules", false);
  /** Açılış Tahmini / Tahmin Günlüğü varsayılan GİZLİ */
  const [showOpenFc, setShowOpenFc] = usePersistedState("spyengine_ui_openfc", false);
  /** Kayıt bölümleri (sayfa altı) — varsayılan gizli */
  const [showTrades, setShowTrades] = usePersistedState("spyengine_ui_trades", false);
  const [showLearn, setShowLearn] = usePersistedState("spyengine_ui_learn", true);
  const [showAlerts, setShowAlerts] = usePersistedState("spyengine_ui_alerts", false);
  const [showStops, setShowStops] = usePersistedState("spyengine_ui_stops", false);
  const [showHtfComments, setShowHtfComments] = usePersistedState("spyengine_ui_htfcomments", false);
  const [alertSound, setAlertSound] = usePersistedState("spyengine_ui_sound", true);
  const [replayDate, setReplayDate] = useState("");
  /** v3.18 çoklu ekran: adres çubuğunda ?panes=… varsa yalnız o bölümler gösterilir */
  const [panes, setPanes] = useState<string[] | null>(null);
  useEffect(() => {
    const qs = new URLSearchParams(window.location.search);
    const p = qs.get("panes");
    // geçmiş seans oynatma: tarih kutusu başlıktan kaldırıldı (2026-12-09) — adres çubuğunda ?date=YYYY-MM-DD ile açılır
    const qd = qs.get("date");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (qd && /^\d{4}-\d{2}-\d{2}$/.test(qd)) setReplayDate(qd);
    const list = p ? p.split(",").filter((k) => PANES.some(([x]) => x === k)) : [];
    // adres çubuğu yalnız istemcide okunabilir (prerender uyumu) — bir kez
    if (list.length) { setPanes(list); document.title = `${symbol} · ${list.map((k) => PANES.find(([x]) => x === k)?.[1] ?? k).join(" + ")}`; }
  }, [symbol]);
  // v3.64: tam sayfa yenileme KALDIRILDI (kullanıcı: "ekran kaçıyor") — tüm veriler kendi aralığında arka planda güncellenir
  /** SL tamponu çarpanı (ATR15 x): varsayılan motorun izleyen stop tamponu; diğerleri elle karşılaştırma */
  const engineStopMult = E.cfg.trailBufAtr15;
  const [stopMult, setStopMult] = usePersistedState(`${symbol}_ui_stop_mult`, engineStopMult);
  const stopMultOptions: readonly (readonly [number, string])[] = [
    [engineStopMult, "motor"],
    ...([[0.25, "normal"], [0.4, "yüksek vol."], [0.5, "veri günü"]] as const).filter(([m]) => m !== engineStopMult),
  ];
  /** işlem başı dolar riski — kontrat sayısı = risk ÷ (stop × Δ × 100). v3.26 (kullanıcı kararı 2026-12-09): sabit $1000 (motor ayarı
   *  TRACK_CFG.riskUsd), sayfadaki kutu kaldırıldı; eski tarayıcı kaydı ({riskKey}) artık okunmaz */
  const riskUsd = E.cfg.riskUsd;

  const [data, setData] = useState<StreamResponse | null>(null);
  const [m1Raw, setM1] = useState<Bar[]>([]);
  /** v3.28: Yahoo canlı 1m'deki doğrulanmamış tek mum iğneleri kırpılır (9 Ara 09:45 sahte STOP → 09:55 hayalet giriş) — motor, grafik, opsiyon takibi aynı temiz diziyi görür */
  const m1 = useMemo(() => clipIsolatedSpikes(m1Raw).bars, [m1Raw]);
  /** 1h geçmişi (~6 ay, RTH) — Takip Sistemi 1h/4h EMA20 yönü, günlük ATR ve 4h/1h pivotları için; 5 dk'da bir yenilenir */
  const [h1Hist, setH1Hist] = useState<Bar[]>([]);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/admin/spyengine/v2/htf?symbol=${symbol}`, { credentials: "include", cache: "no-store" });
        const json = await res.json();
        if (!cancelled && json.ok) setH1Hist(fromCompact(json.h1));
      } catch {
        // üst zaman geçmişi gelmezse 1m'den türetilen saatlikle devam edilir
      }
    };
    void load();
    const id = setInterval(load, 5 * 60 * 1000);
    return () => { cancelled = true; clearInterval(id); };
  }, [symbol]);

  const [quotes, setQuotes] = useState<WatchQuote[]>([]);
  const [quotesAt, setQuotesAt] = useState<number | null>(null);
  /** Açılış tahmini (04:00 → 09:30): ES fair value, 60 sn'de bir */
  const [openFc, setOpenFc] = useState<OpenForecastRead | null>(null);
  /** 0DTE opsiyon duvarları + max pain — yalnızca seviye (5 dk'da bir) */
  const [optLevelsLive, setOptLevels] = useState<OptionLevels | null>(null);
  const [forecastAccuracy, setForecastAccuracy] = useState<{ checked: number; hit: number } | null>(null);

  const [lastFetch, setLastFetch] = useState<number | null>(null);
  const [failures, setFailures] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /** 0'dan başlar (hydration uyumu); ilk gerçek değer ilk kalp atışında gelir */
  const [nowSec, setNowSec] = useState(0);

  const sinceRef = useRef<number | null>(null);
  const replayRef = useRef("");
  const inflightRef = useRef(false);
  const audioRef = useRef<AudioContext | null>(null);

  // ── Ana akış ────────────────────────────────────────────────────
  const poll = useCallback(async () => {
    if (inflightRef.current) return;
    inflightRef.current = true;
    try {
      const q = new URLSearchParams();
      if (sinceRef.current) q.set("since", String(sinceRef.current));
      if (replayRef.current) q.set("date", replayRef.current);
      const res = await fetch(`${stream}${q.size ? `?${q}` : ""}`, { credentials: "include", cache: "no-store" });
      const json: StreamResponse = await res.json();
      if (!json.ok) {
        setError(json.error || `HTTP ${res.status}`);
        setFailures((f) => f + 1);
        return;
      }
      setData(json);
      setM1((p) => mergeBars(p, fromCompact(json.bars.m1), json.full));

      const lasts = [json.bars.m1, json.bars.m5, json.bars.m15]
        .map((a) => (a.length ? a[a.length - 1][0] : null))
        .filter((v): v is number => v != null);
      if (lasts.length) sinceRef.current = Math.min(...lasts);

      setLastFetch(json.serverTime);
      setFailures(0);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setFailures((f) => f + 1);
    } finally {
      inflightRef.current = false;
    }
  }, [stream]);

  useEffect(() => {
    replayRef.current = replayDate;
    sinceRef.current = null;
    let cancelled = false;
    void (async () => {
      if (cancelled) return;
      await poll();
    })();
    const id = setInterval(() => { void poll(); }, pollMs);
    return () => { cancelled = true; clearInterval(id); };
  }, [poll, pollMs, replayDate]);

  useEffect(() => {
    const onVis = () => { if (document.visibilityState === "visible") poll(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
    };
  }, [poll]);

  // Ticker şeridi yalnızca GÖSTERİLİRKEN yüklenir (gizliyken istek atılmaz)
  useEffect(() => {
    if (!showTickers) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/admin/spyengine/v2/quotes?set=spy", { credentials: "include", cache: "no-store" });
        const json = await res.json();
        if (cancelled || !json.ok) return;
        setQuotes(json.quotes || []);
        setQuotesAt(json.serverTime);
      } catch {
        // şerit hatası ana akışı etkilemesin
      }
    };
    load();
    const id = setInterval(load, 15000);
    return () => { cancelled = true; clearInterval(id); };
  }, [showTickers]);

  // Referans 15m yönü (QQQ → SPY): canlıda 20 sn'de bir, geçmiş gün izlenirken bir kez
  const trackCfg = E.cfg;
  const refSym: EngineSymbol | null = trackCfg.refAlign15 !== "off" && symbol !== "SPY" ? "SPY" : null;
  const refDate = data?.session.date ?? "";
  const [refRaw, setRefRaw] = useState<[number, D][] | null>(null);
  useEffect(() => {
    if (!refSym || !refDate) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/admin/spyengine/v2/tracker?symbol=${symbol}&ref15=1&date=${refDate}`, { credentials: "include", cache: "no-store" });
        const json = await res.json();
        if (!cancelled && json.ok && Array.isArray(json.ref)) setRefRaw(json.ref as [number, D][]);
      } catch {
        // referans gelmezse giriş alınmaz (şart sağlanmamış sayılır)
      }
    };
    load();
    if (replayDate) return () => { cancelled = true; };
    const id = setInterval(load, 20000);
    return () => { cancelled = true; clearInterval(id); };
  }, [symbol, refSym, refDate, replayDate]);
  // v3.67 günün tarzı verisi (yalnız SPY): sunucuda 09:40 ET'de donar; gelene kadar 10 sn'de bir sorulur
  const [dayCtx, setDayCtx] = useState<DayCtx | null>(null);
  const dayCtxNow = dayCtx?.date === refDate ? dayCtx : null;
  const needDayCtx = trackCfg.roomRule && !!refDate && refDate >= trackCfg.roomFrom && !dayCtxNow;
  useEffect(() => {
    if (!needDayCtx) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/admin/spyengine/v2/tracker?symbol=${symbol}&dayctx=1&date=${refDate}`, { credentials: "include", cache: "no-store" });
        const json = await res.json();
        if (!cancelled && json.ok && json.ctx) setDayCtx(json.ctx as DayCtx);
      } catch { /* sonraki denemede */ }
    };
    load();
    const id = setInterval(load, 10000);
    return () => { cancelled = true; clearInterval(id); };
  }, [needDayCtx, symbol, refDate]);
  // v3.98 12:00 kuralının ölçüsü: Şef 12:00'ye kadar alış yaptı mı (canlıda dakikada bir)
  const [chiefDay, setChiefDay] = useState<{ date: string; v: boolean | null } | null>(null);
  const chiefNoon = chiefDay?.date === refDate ? chiefDay.v : null;
  useEffect(() => {
    if (!trackCfg.noonByChief || !refDate || refDate < trackCfg.noonStopFrom) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/admin/spyengine/v2/tracker?symbol=${symbol}&dayctx=1&date=${refDate}`, { credentials: "include", cache: "no-store" });
        const json = await res.json();
        if (!cancelled && json.ok) setChiefDay((p) => (p?.date === refDate && p.v === (json.chief ?? null) ? p : { date: refDate, v: json.chief ?? null }));
      } catch { /* sonraki denemede */ }
    };
    load();
    if (replayDate) return () => { cancelled = true; };
    const id = setInterval(load, 60000);
    return () => { cancelled = true; clearInterval(id); };
  }, [trackCfg, symbol, refDate, replayDate]);
  const refSide15 = useMemo(() => (refSym ? new Map(refRaw ?? []) : null), [refSym, refRaw]);
  const refSig = refRaw ? `${refRaw.length}:${refRaw.length ? refRaw[refRaw.length - 1].join(",") : ""}` : "";

  // v3.26 Önerilen İşlemler ↔ opsiyon takibi tek kaynak: bugün Kontrat panelinin kayıtları, geçmiş günler opsiyon arşivi (10 dk'da bir)
  const [todayOpt, setTodayOpt] = useState<OptRec[]>([]);
  const [pastOpt, setPastOpt] = useState<OptRec[]>([]);
  /** kullanıcının sildiği işlemler (`tarih|tradeId`, opsiyon arşivi) — Önerilen İşlemler'de gösterilmez, özetlere girmez */
  const [deletedIds, setDeletedIds] = useState<Set<string>>(() => new Set());
  // yalnız grafik penceresinde Kontrat paneli yok: +%20 işaretleri arşivden okunur
  const tradesVisible = showTrades || !!panes?.some((k) => k === "log" || k === "livecharts" || k === "live1m" || k === "live5m");
  useEffect(() => {
    if (!tradesVisible) return;
    let cancelled = false;
    const load = () => void fetch(`/api/admin/engine/${symbol}/optarchive?days=250`, { credentials: "include", cache: "no-store" })
      .then((r) => r.json()).then((j) => {
        if (cancelled || !j.ok) return;
        setPastOpt((j.days as { recs: OptRec[] }[]).flatMap((d) => d.recs));
        setDeletedIds(new Set(Array.isArray(j.deleted) ? (j.deleted as string[]) : []));
      })
      .catch(() => { /* arşiv yoksa opsiyon sütunları boş */ });
    load();
    const id = setInterval(load, 10 * 60 * 1000);
    return () => { cancelled = true; clearInterval(id); };
  }, [symbol, tradesVisible]);
  // 2026-12-18: silinen işlemler canlı takipte de görünmez — liste kapalıyken de silinenleri oku (5 dk'da bir, hafif istek)
  useEffect(() => {
    let cancelled = false;
    const load = () => void fetch(`/api/admin/engine/${symbol}/optarchive?days=1`, { credentials: "include", cache: "no-store" })
      .then((r) => r.json()).then((j) => { if (!cancelled && j.ok && Array.isArray(j.deleted)) setDeletedIds(new Set(j.deleted as string[])); })
      .catch(() => { /* sonraki denemede */ });
    load();
    const id = setInterval(load, 5 * 60 * 1000);
    return () => { cancelled = true; clearInterval(id); };
  }, [symbol]);

  const optIdx = useMemo(() => {
    const todayD = todayOpt[0]?.date;
    return optIndexOf([...pastOpt.filter((r) => r.date !== todayD), ...todayOpt]);
  }, [pastOpt, todayOpt]);

  // Takip Sistemi günlüğü: açılışta bir kez + 10 dk'da bir (sunucu biten seansları dondurur; özet döner)
  const [trackHist, setTrackHist] = useState<TrackerSummary | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/admin/spyengine/v2/tracker?symbol=${symbol}`, { credentials: "include", cache: "no-store" });
        const json = await res.json();
        if (!cancelled && json.ok) setTrackHist(json as TrackerSummary);
      } catch {
        // günlük ana akışı etkilemesin
      }
    };
    load();
    const id = setInterval(load, 10 * 60 * 1000);
    return () => { cancelled = true; clearInterval(id); };
  }, [symbol]);

  // v3.24 öğrenme (gözlem modu): açılışta + 5 dk'da bir — dersler motora uyarı olarak verilir (karar değişmez), panel saat sonu raporlarını gösterir
  const [learn, setLearn] = useState<LearnView | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/admin/engine/${symbol}/learn`, { credentials: "include", cache: "no-store" });
        const json = await res.json();
        if (!cancelled && json.ok) setLearn(json.learn as LearnView);
      } catch {
        // öğrenme ana akışı etkilemesin
      }
    };
    load();
    const id = setInterval(load, 5 * 60 * 1000);
    return () => { cancelled = true; clearInterval(id); };
  }, [symbol]);
  const lessons = learn?.lessons ?? null;
  const lessonSig = learn?.updatedAt ?? "";

  // Açılış tahmini: canlı modda 60 sn'de bir (sunucu 60 sn önbellekler); replay'de anlamsız
  useEffect(() => {
    if (replayDate || !openForecast) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(openForecast, { credentials: "include", cache: "no-store" });
        const json = await res.json();
        if (!cancelled && json.ok && json.read) setOpenFc(json.read as OpenForecastRead);
      } catch {
        // açılış tahmini ana akışı etkilemesin
      }
    };
    load();
    const id = setInterval(load, 60 * 1000);
    return () => { cancelled = true; clearInterval(id); };
  }, [replayDate, openForecast]);

  // Opsiyon seviyeleri: canlı modda 5 dk'da bir (sunucu da 5 dk önbellekler); replay'de güncel zincir anlamsız
  useEffect(() => {
    if (replayDate) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(optlevels, { credentials: "include", cache: "no-store" });
        const json = await res.json();
        if (!cancelled && json.ok && json.levels) setOptLevels(json.levels as OptionLevels);
      } catch {
        // opsiyon seviyeleri ana akışı etkilemesin
      }
    };
    load();
    const id = setInterval(load, 5 * 60 * 1000);
    return () => { cancelled = true; clearInterval(id); };
  }, [replayDate, optlevels]);

  // Kapanış tahmini kaydı + isabet oranı (V4 — sunucu 5 dk kovalara yuvarlıyor)
  const forecastKeyRef = useRef<string>("");
  useEffect(() => {
    const f = data?.forecast;
    const date = data?.session.date;
    if (!f || !date || replayDate || !closeForecast) return;
    const bucket = Math.floor((lastFetch ?? 0) / 300) * 300;
    const sessionOver = data ? !data.session.isLive || data.session.phase === "POST" || data.session.phase === "CLOSED" : false;
    const closeBar = sessionOver ? m1.find((b) => nyParts(b.time).ymd === date && nyParts(b.time).minutes === rthCloseMinOf(date) - 1) : null;
    const actualClose = closeBar?.close ?? (sessionOver ? data?.spot.regClose ?? null : null);
    const key = `${date}:${bucket}:${actualClose ?? ""}`;
    if (!bucket || key === forecastKeyRef.current) return;
    forecastKeyRef.current = key;
    void (async () => {
      try {
        await fetch(closeForecast, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            date,
            snapshot: f.remainingMin > 0 ? { at: bucket, remainingMin: f.remainingMin, low: f.low, high: f.high, mid: f.mid } : undefined,
            actualClose: actualClose ?? undefined,
          }),
        });
        const res = await fetch(closeForecast, { credentials: "include", cache: "no-store" });
        const json = await res.json();
        if (json.ok) setForecastAccuracy({ checked: json.checked, hit: json.hit });
      } catch {
        // tahmin kaydı ana akışı etkilemesin
      }
    })();
  }, [data, lastFetch, replayDate, closeForecast, m1]);

  // 1 sn kalp atışı
  useEffect(() => {
    const first = setTimeout(() => setNowSec(Math.floor(Date.now() / 1000)), 0);
    const id = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, []);

  // ── Türetilmiş ──────────────────────────────────────────────────
  const secondsSince = lastFetch && nowSec ? Math.max(0, nowSec - lastFetch) : null;
  const connection: "live" | "lagging" | "down" =
    failures >= 3 ? "down" : secondsSince != null && secondsSince > Math.max(12, (pollMs / 1000) * 4) ? "lagging" : "live";

  const date = data?.session.date ?? "";

  /** Değerlendirme "anı": replay'de sunucunun zamanı, canlıda saat */
  const evalNow = replayDate ? (data?.serverTime ?? 0) : (nowSec || data?.serverTime || 0);

  /** Haritanın "şimdi" çizgisi için dakikalık dilim */
  const minuteSlot = evalNow ? Math.floor(evalNow / 60) : 0;

  /** Analiz mumları 1m akıştan türetilir (1,2 sn taze) — Yahoo'nun 5m/15m serisine bağlı değil */
  const m5D = useMemo(() => bucketAggregate(m1, 5), [m1]);
  const m15D = useMemo(() => bucketAggregate(m1, 15), [m1]);
  /** 30m — açılış ve gün içi genel gidişat */
  const m30D = useMemo(() => bucketAggregate(m1, 30), [m1]);
  const lastM1Time = m1.length ? m1[m1.length - 1].time : null;
  /** Veri kaynağı 200 dönüp yeni mum vermiyorsa bağlantı canlı görünse de veri bayattır */
  const feedStaleSec = !replayDate && data ? feedStaleAge(lastM1Time, nowSec, data.session.phase, date) : null;
  const feedIsStale = feedStaleSec != null;
  /** EMA20 — çok günlük akıştan ısınmış (seansın ilk mumlarında da değer var) */
  const ema5 = useMemo(() => emaByTime(m5D), [m5D]);
  /** EMA9 (5m) — Tahmin Haritası çizgisi */
  const ema9m = useMemo(() => emaByTime(m5D, 9), [m5D]);
  const ema50m = useMemo(() => emaByTime(m5D, 50), [m5D]);
  const ema200m = useMemo(() => emaByTime(m5D, 200), [m5D]);
  const ema15 = useMemo(() => emaByTime(m15D), [m15D]);

  const analysis = useMemo(() => {
    if (!date || !evalNow) return null;
    const s5 = daySeries(m5D, "5m", date, evalNow, lastM1Time);
    const s15 = daySeries(m15D, "15m", date, evalNow, lastM1Time);
    const s30 = daySeries(m30D, "30m", date, evalNow, lastM1Time);
    const opening = openingRegime(s5, s15, ema5, s30, null, data?.levels?.prevClose ?? null);
    return { s5, s15, s30, opening };
    // her yeni kapanışta (lastClosed) yeniden hesaplanır
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m5D, m15D, m30D, ema5, ema15, date, lastM1Time, minuteSlot, data?.levels?.prevClose]);

  /** Mum yorumları: kapanmış mumlar (en yeni üstte) + oluşan canlı mum — yalnız bilgi, karar vermez */
  const comments = useMemo(() => {
    if (!analysis) return { c5: [] as CandleComment[], c15: [] as CandleComment[], f5: null as CandleComment | null, f15: null as CandleComment | null };
    const live = !replayDate && !!date && !!nowSec;
    return {
      c5: commentAll(analysis.s5, "5m", 40, ema5),
      c15: commentAll(analysis.s15, "15m", 40, ema15),
      f5: live ? commentForming(m5D, analysis.s5, "5m", date, nowSec, ema5) : null,
      f15: live ? commentForming(m15D, analysis.s15, "15m", date, nowSec, ema15) : null,
    };
    // oluşan mum saniyede bir yenilenir (nowSec)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis, m5D, m15D, ema5, ema15, date, replayDate, nowSec]);

  /** 15m yapı stopu: ATR15 yalnızca KAPANMIŞ seans 15m mumlarından */
  const stops = useMemo(() => {
    if (!analysis || !evalNow) return null;
    const closed = m15D.filter((b) => isRthBar(b) && b.time + 900 <= evalNow && (lastM1Time == null || lastM1Time >= b.time + 900));
    const a = closed.length >= 15 ? lastNum(atr(closed, 14)) : null;
    return stopZones(analysis.s15, a, stopMult);
  }, [analysis, m15D, evalNow, lastM1Time, stopMult]);

  const price = data?.spot.price ?? null;
  const vwapNow = useMemo(() => (date ? liveVwap(m5D, date) : null), [m5D, date]);

  /** Akış: hacim profili, likidite havuzları/süpürmeler, delta, akıllı para, erken uyarı */
  const flow = useMemo<FlowRead | null>(() => {
    if (!analysis || !date) return null;
    return flowRead({ m1, ymd: date, s5: analysis.s5, price, premarket: data?.levels?.premarket ?? null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis, m1, date, data?.levels?.premarket, minuteSlot]);

  /** 09:45 15m kapanışından sonra seans kartları açılır; öncesi tek satır + açılış tahmini */
  const sessionActive = !!analysis && analysis.opening.status !== "WAITING";

  /** Replay'de güncel zincir anlamsız — gizlenir */
  const optLevels = replayDate ? null : optLevelsLive;

  /** Ölçülmüş ek seviyeler (POC/VA, likidite, Fibonacci, opsiyon duvarları, ADR) — harita ortak kaynağı */
  const lvl = data?.levels ?? null;
  const extraLevels = useMemo(() => {
    if (!flow) return [] as { price: number; label: string }[];
    return [
      ...(flow.profile ? [{ price: flow.profile.poc, label: "POC" }, { price: flow.profile.vah, label: "VAH" }, { price: flow.profile.val, label: "VAL" }] : []),
      ...flow.pools.filter((p) => !p.swept).map((p) => ({ price: p.price, label: `${p.label} likiditesi` })),
      ...(flow.leg?.levels ?? []),
      ...optionLevelList(optLevels),
      ...(flow.adr ? [
        { price: flow.adr.downTo, label: `ADR alt potansiyeli (ort. ${flow.adr.avg.toFixed(2)} puan)` },
        { price: flow.adr.upTo, label: `ADR üst potansiyeli (ort. ${flow.adr.avg.toFixed(2)} puan)` },
      ] : []),
      ...(lvl ? [
        ...(lvl.premarket.high != null ? [{ price: lvl.premarket.high, label: "Premarket zirvesi" }] : []),
        ...(lvl.premarket.low != null ? [{ price: lvl.premarket.low, label: "Premarket dibi" }] : []),
        ...(lvl.rth.high != null ? [{ price: lvl.rth.high, label: "Gün zirvesi" }] : []),
        ...(lvl.rth.low != null ? [{ price: lvl.rth.low, label: "Gün dibi" }] : []),
      ] : []),
    ];
  }, [flow, optLevels, lvl]);

  /** Grafik/harita için bugünün RTH 5m mumları (oluşan dahil) + VWAP */
  const todayRth5 = useMemo(() => {
    if (!date) return { bars: [] as Bar[], vwap: [] as (number | null)[], ema: [] as (number | null)[], ema9: [] as (number | null)[] };
    const bars = m5D.filter((b) => isRthBar(b) && nyParts(b.time).ymd === date);
    let pv = 0, vol = 0;
    const vwap = bars.map((b) => {
      const v = b.volume || 0;
      pv += ((b.high + b.low + b.close) / 3) * v;
      vol += v;
      return vol > 0 ? pv / vol : null;
    });
    return { bars, vwap, ema: bars.map((b) => ema5.get(b.time) ?? null), ema9: bars.map((b) => ema9m.get(b.time) ?? null) };
  }, [m5D, ema5, ema9m, date]);


  /** Son 1 saat (1m, oluşan dahil) ve seans dip/tepesi — fiyat şeridi için */
  const hourHiLo = useMemo<HiLo | null>(() => {
    const t = replayDate ? lastM1Time ?? 0 : evalNow || lastM1Time || 0;
    const bs = m1.filter((b) => b.time > t - 3600 && b.time <= t);
    if (!bs.length) return null;
    let hi = bs[0], lo = bs[0];
    for (const b of bs) { if (b.high > hi.high) hi = b; if (b.low < lo.low) lo = b; }
    return { hi: hi.high, lo: lo.low, hiClock: nyClock(hi.time), loClock: nyClock(lo.time) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m1, minuteSlot, evalNow, replayDate, lastM1Time]);
  const dayHiLo = useMemo<HiLo | null>(() => {
    const bs = todayRth5.bars;
    if (!bs.length) return null;
    let hi = bs[0], lo = bs[0];
    for (const b of bs) { if (b.high > hi.high) hi = b; if (b.low < lo.low) lo = b; }
    return { hi: hi.high, lo: lo.low, hiClock: nyClock(hi.time), loClock: nyClock(lo.time) };
  }, [todayRth5]);
  // ── TAKİP SİSTEMİ: her 5m kapanışında tek okuma (lib/spyengine/tracker.ts) ──
  /** Bir mum yalnız 1m akışında bitişinden sonraki dakika görülünce kapanmış sayılır  */
  const trackNow = replayDate ? evalNow : lastM1Time != null ? Math.min(evalNow || lastM1Time, lastM1Time) : evalNow;
  const trackKey = trackNow ? Math.floor(trackNow / 300) : 0;
  /** Son kapanmış 5m mumun imzası — Takip yalnız yeni kapanışta (ya da kapanmış mum düzeltilince) yeniden hesaplanır */
  const trackSig = (() => {
    for (let k = m5D.length - 1; k >= 0; k--) if (m5D[k].time + 300 <= trackNow) return `${trackKey}:${m5D[k].close}:${m5D[k].volume}`;
    return `${trackKey}`;
  })();
  const h1Track = useMemo(() => (trackNow ? mergeHourly(h1Hist, m1, trackNow) : []),
    // yalnız yeni 5m kapanışında
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [h1Hist, trackKey]);
  /** bugünün silinen işlem id'leri (motor kararı aynı, yalnız gösterilmez) */
  const hiddenSig = date ? [...deletedIds].filter((k) => k.startsWith(`${date}|`)).sort().join(",") : "";
  const track = useMemo<TrackRead | null>(() => {
    if (!date || !trackNow) return null;
    const hidden = hiddenSig ? new Set(hiddenSig.split(",").map((k) => k.slice(date.length + 1))) : null;
    return trackerRead({
      date, m5: m5D, nowSec: trackNow, h1: h1Track, fine: m1,
      prevClose: data?.levels?.prevClose ?? null, rvol: data?.rvolBase ?? null, riskUsd, cfg: trackCfg, refSide15, lessons, learnMode: "warn", hidden, dayCtx: dayCtxNow, chiefNoon,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackSig, h1Track, date, data?.levels?.prevClose, data?.rvolBase, replayDate, riskUsd, trackCfg, refSig, lessonSig, hiddenSig, dayCtxNow, chiefNoon]);
  const trackCur = track?.current ?? null;

  /** Pivot noktaları: son kapanmış 4h mum + dünkü/bugünkü seans seviyeleri */
  const pivFrames = useMemo(() => pivotFrames(m5D.filter((b) => isRthBar(b) && b.time + 300 <= (trackNow || Infinity)), h1Hist, date ? { date, prevClose: data?.levels?.prevClose, close: data?.spot.regClose } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [trackKey, h1Hist, date, data?.levels?.prevClose, data?.spot.regClose]);
  const pivR = useMemo<MtfPivotRead | null>(() => {
    if (price == null || !trackNow) return null;
    return mtfPivotRead(pivFrames, analysis?.s5.bars ?? [], price, trackNow);
  }, [pivFrames, analysis?.s5, price, trackNow]);
  const pivotOdds = useMemo(
    () => (pivR && price != null ? nextLevelOdds(pivR.ladder, price, trackCur?.atr5 ?? null) : null),
    [pivR, price, trackCur?.atr5],
  );
  const c4h = useMemo(() => (trackNow ? comment4h(pivFrames, trackNow, 12) : []), [pivFrames, trackNow]);
  /** Geniş Harita girdileri: kapanmış RTH 15m (5m'den) + kapanmış 4h mumlar + pivot merdiveni */
  const wideIn = useMemo(() => {
    if (!trackNow) return null;
    const rth5 = m5D.filter((b) => isRthBar(b) && b.time + 300 <= trackNow);
    const bars15 = sessionAggregate(rth5, 15).filter((b) => b.time + 900 <= trackNow);
    return {
      symbol, t: trackNow, bars15, bars4h: closed4h(pivFrames, trackNow),
      levels: (pivR?.ladder ?? []).map((l) => ({ price: l.price, label: l.label })),
      volRatio4h: lastVolRatio4h(pivFrames, trackNow),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackKey, pivFrames, pivR, symbol]);
  /** v3.17 Teknik Analiz sekmesi: kapanmış RTH 5m/15m (çok günlü) + pivot merdiveni + hacim profili seviyeleri */
  const techIn = useMemo(() => {
    if (!trackNow) return null;
    const bars5 = m5D.filter((b) => isRthBar(b) && b.time + 300 <= trackNow);
    const bars15 = sessionAggregate(bars5, 15).filter((b) => b.time + 900 <= trackNow);
    const levels = [
      ...(pivR?.ladder ?? []).map((l) => ({ price: l.price, label: l.keys[0] ?? l.label })),
      ...(flow?.profile ? [{ price: flow.profile.poc, label: "POC" }, { price: flow.profile.vah, label: "VAH" }, { price: flow.profile.val, label: "VAL" }] : []),
    ];
    return { bars5, bars15, levels };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackKey, pivR, flow?.profile]);
  const h4Read = useMemo(() => (trackNow ? read4h(pivFrames, price, trackNow) : null), [pivFrames, price, trackNow]);
  const ema50Now = useMemo(() => { const bs = analysis?.s5.bars; return bs && bs.length ? ema50m.get(bs[bs.length - 1].time) ?? null : null; }, [analysis?.s5, ema50m]);
  const ema200Now = useMemo(() => { const bs = analysis?.s5.bars; return bs && bs.length ? ema200m.get(bs[bs.length - 1].time) ?? null : null; }, [analysis?.s5, ema200m]);
  const ema5Now = useMemo(() => {
    const bs = analysis?.s5.bars;
    return bs && bs.length ? ema5.get(bs[bs.length - 1].time) ?? null : null;
  }, [analysis?.s5, ema5]);

  /** Harita yönü = Takip Sistemi'nin 5m yön okuması (sayfada tek tahmin kaynağı) */
  const playBias = useMemo<{ bias: "UP" | "DOWN" | "FLAT"; text: string; alt: string[] } | null>(() => {
    const t = trackCur && !trackCur.pre ? trackCur : null;
    if (!t) return null;
    const score = `${t.score > 0 ? "+" : ""}${t.score}`;
    const alt = ["Yön değişimi için 15m kapanış VWAP ve EMA20'nin ters tarafına geçmeli."];
    if (t.dir > 0) return { bias: "UP", text: `Takip Sistemi ${t.clock}: ${t.trend} (yön puanı ${score}) → yükseliş senaryosu.`, alt };
    if (t.dir < 0) return { bias: "DOWN", text: `Takip Sistemi ${t.clock}: ${t.trend} (yön puanı ${score}) → düşüş senaryosu.`, alt };
    return { bias: "FLAT", text: `Takip Sistemi ${t.clock}: yön yok (puan ${score}) — aralık senaryosu.`, alt: ["Yön için 15m kapanış VWAP ve EMA20'nin aynı tarafında olmalı."] };
  }, [trackCur]);

  /** Haritanın ufku: şimdi + 90 dk (gün sonuna kadar uzanmaz) ve Takip Sistemi'nin 30 dk senaryoları */
  const mapEnd = evalNow ? Math.max(evalNow, (trackCur?.t ?? evalNow) + 300) + 90 * 60 : undefined;
  const scenarios = useMemo<MapScenario[] | undefined>(() => {
    const t = trackCur && !trackCur.pre ? trackCur : null;
    if (!t || price == null) return undefined;
    const t0 = t.t + 300;
    const lv = [...(pivR?.ladder ?? []).map((l) => ({ price: l.price, label: l.keys[0] })), ...(t.vwap != null ? [{ price: t.vwap, label: "VWAP" }] : [])];
    const next = (d: 1 | -1, from: number) => lv.filter((l) => d * (l.price - from) > 0.15).sort((a, b) => d * (a.price - b.price))[0] ?? null;
    if (t.fc.dir && t.fc.target != null && t.fc.invalid != null) {
      const d = t.fc.dir as 1 | -1;
      // ölçülmüş: 30 dk içinde hedefe iptalden önce değme oranı
      const pct = t.fc.rule ? FC_RULES[t.fc.rule].tHit ?? null : null;
      const beyond = next(d, t.fc.target);
      const main: MapScenario = {
        main: true, pct, color: d > 0 ? "#22c55e" : "#ef4444",
        pts: [{ t: t0, price: price, label: "şimdi" }, { t: t0 + 30 * 60, price: t.fc.target, label: `${d > 0 ? "▲" : "▼"} ${t.fc.target.toFixed(2)} ${t.fc.targetLabel}` },
          ...(beyond ? [{ t: t0 + 75 * 60, price: beyond.price, label: `devam ${beyond.price.toFixed(2)} ${beyond.label}` }] : [])],
      };
      const opp = next((-d) as 1 | -1, t.fc.invalid);
      const alt: MapScenario = {
        main: false, pct: null, color: "#94a3b8",
        pts: [{ t: t0, price: price, label: "şimdi" }, { t: t0 + 20 * 60, price: t.fc.invalid, label: `iptal ${t.fc.invalid.toFixed(2)}` },
          ...(opp ? [{ t: t0 + 55 * 60, price: opp.price, label: `iptal → ${opp.price.toFixed(2)} ${opp.label}` }] : [])],
      };
      return [alt, main];
    }
    const up = pivotOdds ? { price: pivotOdds.up.price, label: pivotOdds.up.keys[0] } : next(1, price);
    const dn = pivotOdds ? { price: pivotOdds.down.price, label: pivotOdds.down.keys[0] } : next(-1, price);
    return [
      ...(up ? [{ main: false, pct: pivotOdds?.upPct ?? null, color: "#22c55e", pts: [{ t: t0, price, label: "şimdi" }, { t: t0 + 40 * 60, price: up.price, label: `▲ ${up.price.toFixed(2)} ${up.label}${pivotOdds ? ` %${pivotOdds.upPct}` : ""}` }] }] : []),
      ...(dn ? [{ main: false, pct: pivotOdds?.downPct ?? null, color: "#ef4444", pts: [{ t: t0, price, label: "şimdi" }, { t: t0 + 40 * 60, price: dn.price, label: `▼ ${dn.price.toFixed(2)} ${dn.label}${pivotOdds ? ` %${pivotOdds.downPct}` : ""}` }] }] : []),
    ];
  }, [trackCur, price, pivR, pivotOdds]);

  const map = useMemo(() => {
    if (!analysis || price == null || !date) return null;
    return buildForecastMap({
      price, vwap: vwapNow, date, nowSec: evalNow,
      opening: analysis.opening, live: null,
      levels: data?.levels ?? null, forecast: data?.forecast ?? null,
      playBias,
      extra: extraLevels,
      pivots: pivR?.ladder.map((l) => ({ price: l.price, label: l.label })),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis, price, vwapNow, date, data?.levels, data?.forecast, extraLevels, playBias, pivR, minuteSlot]);

  // ── Sesli + titreşimli ön uyarı ─────────────────────────────────
  useEffect(() => {
    const unlock = () => {
      if (!audioRef.current) {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Ctx) audioRef.current = new Ctx();
      }
      audioRef.current?.resume().catch(() => {});
    };
    // ilk tıklamada sistem bildirimi izni istenir (bir kez; kalıcı) — yenilemeden sonra ses askıdayken uyarı bildirimle gelir
    const askNotify = () => {
      if (typeof Notification !== "undefined" && Notification.permission === "default") Notification.requestPermission().catch(() => {});
      window.removeEventListener("pointerdown", askNotify);
    };
    window.addEventListener("pointerdown", askNotify);
    // sayfa her yenilendiğinde ses bağlamı hemen kurulur (tarayıcı izin veriyorsa tıklamasız çalar; vermiyorsa ilk tıklamada açılır)
    unlock();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", askNotify);
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  const chime = useCallback((kind: "fired" | "imminent" | "cash", text?: string) => {
    const ctx = audioRef.current;
    // ses bağlamı askıdaysa (yenilemeden sonra tıklanmadı) sistem bildirimi — izni kalıcıdır, tıklama gerektirmez
    if ((!ctx || ctx.state !== "running") && text && typeof Notification !== "undefined" && Notification.permission === "granted") {
      try { new Notification(text.split(" · ").slice(0, 3).join(" · "), { body: text, tag: text.slice(0, 40), requireInteraction: kind === "fired" }); } catch { /* bildirim desteklenmiyor */ }
    }
    // v3.52: kâr hedefi — yazar kasa sesi
    if (ctx && kind === "cash") playCashRegister(ctx);
    else if (ctx) {
      const t0 = ctx.currentTime;
      const tones = kind === "fired" ? [1318.5, 1975.5] : [660, 880];
      tones.forEach((f, i) => {
        const at = t0 + (kind === "fired" ? 0 : i * 0.16);
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = kind === "fired" ? "triangle" : "sine";
        osc.frequency.value = f;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(kind === "fired" ? 0.22 : 0.16, at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + (kind === "fired" ? 0.55 : 0.15));
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.6);
      });
    }
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(kind === "fired" ? [90, 60, 90, 60, 90] : [70, 50, 70]);
    }
  }, []);

  // Bayat veri uyarısı: aynı son mum için bir kez; 60 sn'lik yenileme sonrası tekrar çalmaz
  useEffect(() => {
    if (!feedIsStale || lastM1Time == null || !date) return;
    const key = `${symbol}_stale_feed_${date}`;
    const value = String(lastM1Time);
    try {
      if (sessionStorage.getItem(key) === value) return;
      sessionStorage.setItem(key, value);
    } catch {
      // depolama yoksa uyarı yine verilir
    }
    if (alertSound) chime("fired", `VERİ BAYAT · ${symbol} · son mum ${nyClock(lastM1Time)} ET · yeni sinyal üretilmiyor`);
  }, [feedIsStale, lastM1Time, date, symbol, alertSound, chime]);

  // Takip Sistemi uyarıları: TETİK / YÖNET / ÇIKIŞ / İPTAL (kapanışta) + HAZIRLAN (kapanışa ≤ 180 sn, v3.26) — her biri bir kez
  const seenAlerts = useRef<Set<string> | null>(null);
  /** Duyurulmuş karar uyarıları (yuva → TETİK/İPTAL/ÇIKIŞ uyarısı). Kapanmış mum verisi düzelip motor kararı değişirse
   *  eski uyarı sessizce kaybolmaz: DÜZELTME uyarısı çalar ve kayda geçer (10 Kas 10:05: aynı mum için TETİK ve İPTAL birlikte görünmüştü). */
  const announced = useRef<{ date: string; map: Map<string, TrackAlert> } | null>(null);
  const [corrections, setCorrections] = useState<TrackAlert[]>([]);
  /** Erken uyarı: kapanışa ≤ cfg.alertPrewarnSec (180 sn) kala oluşan 5m mum şu anki haliyle kapanırsa motor giriş veriyor mu (2 sn'de bir ön okuma) */
  const prewarnSlot = Math.floor(nowSec / 2);
  /** v3.69 BOGA Şef'in şu anki sözü (yalnız SPY canlı) */
  const [chefSay, setChefSay] = useState<ChefNow | null>(null);
  /** v3.97 Şef'in elindeki işlemler: motor "açık" sayarken Şef'te yoksa ekranda "tut" yazılmaz */
  const [chefHold, setChefHold] = useState<ChefHold | null>(null);
  const setChef = useCallback((c: ChefNow | null, h: ChefHold | null) => { setChefSay(c); setChefHold(h); }, []);
  const chef = symbol === "SPY" && !replayDate ? chefSay : null;
  const prewarnRaw = useMemo<TrackAlert | null>(() => {
    if (replayDate || !nowSec || !track || !date) return null;
    const cur = m5D.length ? m5D[m5D.length - 1] : null;
    if (!cur || cur.time + 300 <= nowSec || nyParts(cur.time).ymd !== date) return null;
    return trackPrewarnLive({
      date, m5: m5D, nowSec: trackNow, h1: h1Track, fine: m1,
      prevClose: data?.levels?.prevClose ?? null, rvol: data?.rvolBase ?? null, riskUsd, cfg: trackCfg, refSide15, lessons, learnMode: "warn", dayCtx: dayCtxNow, chiefNoon,
    }, cur, nowSec);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track, prewarnSlot, replayDate, refSig]);
  /** v3.74: Şef'in aynı yönde açık işlemi varken (son kontrat taşınması hariç) yeni uyarı gösterilmez */
  const busyCall = !!chef?.busy?.includes("CALL"), busyPut = !!chef?.busy?.includes("PUT");
  const prewarn = prewarnRaw && ((busyCall && prewarnRaw.side === "CALL") || (busyPut && prewarnRaw.side === "PUT")) ? null : prewarnRaw;
  useEffect(() => {
    if (replayDate || !track || !data?.session.isLive) return;
    // veri düzeltmesi: daha önce duyurulan TETİK/İPTAL/ÇIKIŞ güncel okumada değiştiyse ya da kaybolduysa DÜZELTME üret
    const nowDecisions = new Map<string, TrackAlert>();
    for (const a of track.alerts) { const k = decisionSlot(a); if (k) nowDecisions.set(k, a); }
    const fixes: TrackAlert[] = [];
    if (announced.current && announced.current.date === track.date) {
      for (const [k, prev] of announced.current.map) {
        const cur = nowDecisions.get(k);
        if (cur && cur.level === prev.level) continue;
        const sd = prev.side ?? "";
        const text = prev.level === "TETİK"
          ? `DÜZELTME · ${prev.clock} ${sd} TETİK geçersiz — kapanmış mum verisi güncellendi, motor bu girişi artık vermiyor${cur ? ` (${cur.level})` : ""}. Bu sinyalle pozisyon açtıysan kendi stopunla yönet.`
          : prev.level === "İPTAL"
          ? `DÜZELTME · ${prev.clock} ${sd} İPTAL geçersiz — güncel veriyle giriş oluştu, motor pozisyonu AÇIK sayıyor${cur ? `: ${cur.text.replace(/^TETİK · /, "")}` : ""}`
          : `DÜZELTME · ${prev.clock} ${sd} ÇIKIŞ geçersiz — güncel veriyle motor pozisyonu hâlâ açık sayıyor`;
        fixes.push({ t: prev.t, clock: prev.clock, level: "DÜZELTME", tag: prev.tag, side: prev.side, text, key: `${track.date}|DÜZELTME|${k}|${cur?.level ?? "YOK"}` });
      }
    }
    // yeni yuvalar eklenir; değişen/kaybolan yuva güncel hâliyle değiştirilir (aynı düzeltme bir kez üretilir)
    if (!announced.current || announced.current.date !== track.date) announced.current = { date: track.date, map: new Map(nowDecisions) };
    else {
      for (const [k, a] of nowDecisions) announced.current.map.set(k, a);
      for (const k of [...announced.current.map.keys()]) if (!nowDecisions.has(k)) announced.current.map.delete(k);
    }
    // yalnız veri düzeltmesi olduğunda (nadir) çalışır; duyurulan uyarı geçmişi efektin kendi durumu olduğundan render'da türetilemez
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (fixes.length) setCorrections((c) => [...c.filter((x) => !fixes.some((f) => f.key === x.key)), ...fixes]);
    const all = [...track.alerts.filter((a) => a.level !== "KADEME"), ...fixes, ...(prewarn ? [prewarn] : [])];
    // görülen uyarılar sekme boyunca saklanır: 60 sn'lik tam yenilemeden sonra yeni uyarı sessize alınmaz
    const store = `${symbol}_track_seen_${track.date}`;
    if (seenAlerts.current == null) {
      let saved: string[] | null = null;
      try { saved = JSON.parse(sessionStorage.getItem(store) ?? "null"); } catch { /* depolama yok */ }
      // sekmede ilk açılış: 1 dk'dan eski uyarılar çalmaz, son kapanıştaki ve oluşan mumdaki çalar
      seenAlerts.current = new Set(saved ?? all.filter((a) => a.t + 300 < Date.now() / 1000 - 60).map((a) => a.key));
    }
    const fresh = all.filter((a) => !seenAlerts.current!.has(a.key));
    if (!fresh.length) return;
    for (const a of fresh) seenAlerts.current.add(a.key);
    try { sessionStorage.setItem(store, JSON.stringify([...seenAlerts.current])); } catch { /* depolama yok */ }
    // v3.20 (kullanıcı kuralı): ERKEN UYARI (HAZIRLAN) ses düğmesinden bağımsız her zaman çalar — emir önceden hazırlanır.
    // Düğme yalnız TETİK / ÇIKIŞ / DÜZELTME / YÖNET seslerini kapatır.
    const fired = alertSound ? fresh.find((a) => a.level === "TETİK" || a.level === "ÇIKIŞ" || a.level === "DÜZELTME") : undefined;
    const soon = fresh.find((a) => a.level === "HAZIRLAN" || (alertSound && a.level === "YÖNET"));
    if (fired && ((busyCall && fired.side === "CALL") || (busyPut && fired.side === "PUT"))) { /* Şef bu yönde önermiyor: ses yok */ }
    else if (fired) chime("fired", fired.text);
    else if (soon) chime("imminent", soon.text);
    void fetch(`/api/admin/spyengine/v2/tracker?symbol=${symbol}`, {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: track.date, alerts: fresh.map((a) => ({ t: a.t, clock: a.clock, level: a.level, tag: a.tag, side: a.side, text: a.text })) }),
    }).catch(() => { /* kayıt ana akışı etkilemesin */ });
  }, [track, prewarn, replayDate, data?.session.isLive, alertSound, chime, symbol, busyCall, busyPut]);

  // Cuma notu: yalnız NY saatiyle Cuma günleri (canlıda bugün, replay'de seçilen seans)
  const isFriday = evalNow > 0 && new Date(`${nyParts(evalNow).ymd}T12:00:00Z`).getUTCDay() === 5;

  // ── v3.57 canlı 1m/5m grafik işaretleri: erken uyarı · giriş · çıkış · opsiyon +%20 ──
  /** bu sayfada görülen erken uyarılar (ilk görüldüğü an) */
  const [warnSeen, setWarnSeen] = useState<(ChartMark & { key: string })[]>([]);
  if (prewarn && !replayDate && nowSec && !warnSeen.some((x) => x.key === prewarn.key)) {
    const side = prewarn.side === "CALL" || prewarn.side === "PUT" ? prewarn.side : null;
    setWarnSeen([...warnSeen, { key: prewarn.key, t: nowSec, kind: "warn" as const, side, text: prewarn.text }].slice(-80));
  }
  /** v4.00 dirençten/destekten dönüş uyarısı (yalnız SPY): işlem açmaz, emir paneline ve Şef'e gitmez */
  const turnAt = m1.at(-1)?.time ?? 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const turns = useMemo(() => (symbol === "SPY" && date ? liveTurnWarns(m1, date) : []), [symbol, date, turnAt, m1.length]);
  const turnLast = turns.at(-1), turnNow = !replayDate && turnLast && nowSec - turnLast.t < 300 && !(turnLast.side === "CALL" ? busyCall : busyPut) ? turnLast : null;
  const turnHeard = useRef(0);
  useEffect(() => {
    if (!turnNow || turnHeard.current === turnNow.t) return;
    turnHeard.current = turnNow.t;
    if (alertSound) chime("imminent", `${turnNow.text} · işlem değil, yalnız uyarı`);
  }, [turnNow, alertSound, chime]);
  const turnBar = turnNow && <div role="status" className="rounded-lg border-2 border-[#fb923c] bg-[#fb923c]/10 px-4 py-1.5 text-[14px] font-bold text-[#fdba74]">⚠ {nyClock(turnNow.t)} {turnNow.text} · işlem değil, yalnız uyarı</div>;
  /** kapanmış sayılan son 5m dilim (motorun okuması için 60 sn pay) */
  const barClock = Math.floor((evalNow - 60) / 300);
  const chartMarks = useMemo<ChartMark[]>(() => {
    if (!date) return [];
    const sd = (s: string | null | undefined) => (s === "CALL" || s === "PUT" ? s : null);
    const out: ChartMark[] = [];
    const warnAt = new Set<string>();
    const addWarn = (t: number, side: "CALL" | "PUT" | null, text: string) => {
      const k = `${side}|${Math.floor(t / 300)}`;
      if (warnAt.has(k)) return;
      warnAt.add(k);
      out.push({ t, kind: "warn", side, text });
    };
    for (const w of warnSeen) if (nyParts(w.t).ymd === date) addWarn(w.t, w.side, w.text);
    // sunucuya kaydedilen canlı erken uyarılar (sayfa yeniden açıldıysa): kapanışa kalan saniyeden uyarı anı
    for (const a of trackHist?.alertLog ?? []) {
      if (a.date !== date || a.level !== "HAZIRLAN") continue;
      const [hh, mm] = a.clock.split(":").map(Number);
      if (!Number.isFinite(hh) || !Number.isFinite(mm)) continue;
      const close = nyDateTimeToEpoch(date, hh * 60 + mm), left = Number(/(\d+) sn kaldı/.exec(a.text)?.[1] ?? 60);
      addWarn(close - Math.min(299, Math.max(1, left)), sd(a.side), a.text);
    }
    for (const a of track?.alerts ?? []) if (a.level === "HAZIRLAN") addWarn(a.t + 300, sd(a.side), a.text);
    if (prewarn && nowSec) addWarn(nowSec, sd(prewarn.side), prewarn.text);
    for (const t of track?.trades ?? []) {
      out.push({ t: t.entryTime + 299, kind: "entry", side: t.side, text: `${t.tag} giriş ${t.entry.toFixed(2)}` });
      if (t.exitTime != null) out.push({ t: t.exitTime + 299, kind: "exit", side: t.side, text: `çıkış ${t.exit?.toFixed(2) ?? ""} ${t.exitReason ?? ""}` });
    }
    for (const r of todayOpt.some((x) => x.date === date) ? todayOpt : pastOpt) if (r.date === date && r.tp) out.push({ t: r.tp.t, kind: "tp", side: r.side, text: "+%20" });
    // v3.99 (kullanıcı: "⚡ işaretinin yanında açıklama da yazsın"): uyarının sonucu işaretin yanında yazar
    const fired = new Set((track?.trades ?? []).map((t) => t.entryTime));
    for (const w of turns) out.push({ t: w.t - 1, kind: "turn", side: w.side, text: w.text });
    return out.map((m) => {
      if (m.kind !== "warn") return m;
      const bar = Math.floor(m.t / 300) * 300, s = m.side ? `${m.side} ` : "";
      return { ...m, label: fired.has(bar) ? `${s}uyarı, işlem açıldı` : barClock * 300 > bar ? `${s}uyarı, işlem açılmadı` : `${s}uyarı, mum kapanışı bekleniyor` };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, warnSeen, trackHist, track, todayOpt, prewarn?.key, barClock, turns]);

  const desk = useMemo<ChiefDesk | null>(() => (symbol !== "SPY" || replayDate || !chefHold ? null : {
    ...chefHold,
    word: chefSay ? { title: `ŞEF: ${chefSay.label} · ${chefSay.side} ${chefSay.name}`, text: `${chefSay.text}${chefHold.open.length ? "" : chefSay.step === "SAT" ? "" : " · Açık işlem yok."}`, tone: chefSay.hold || chefSay.step === "HAZIRLAN" || chefSay.step === "BEKLE" || chefSay.step === "SAT" ? "warn" : chefSay.side === "CALL" ? "bull" : "bear" } : null,
  }), [symbol, replayDate, chefHold, chefSay]);
  const trackShown = trackCur ? asChief(trackCur, desk) : null, trackView = track && trackShown !== trackCur ? { ...track, current: trackShown } : track;
  const brief = useMemo(() => marketBrief({
    desk,
    steps: track?.steps ?? [],
    prewarn,
    compressed: !!flow?.compression.active,
    odds: pivotOdds,
    stale: feedStaleSec != null && lastM1Time != null ? { ageSec: feedStaleSec, lastClock: nyClock(lastM1Time) } : null,
    h1R: E.cfg.h1R,
  }), [desk, track, prewarn, flow?.compression.active, pivotOdds, feedStaleSec, lastM1Time, E.cfg.h1R]);

  // ── v3.18 çoklu ekran: tek bölüm çizimi ──
  const mapProps = {
    map, date, bars: todayRth5.bars, vwapSeries: todayRth5.vwap, emaSeries: todayRth5.ema, ema9Series: todayRth5.ema9, ema50: ema50Now, ema200: ema200Now, h4: h4Read,
    htf: trackCur && !trackCur.pre ? trackCur.htf : null, wide: wideIn, tech: techIn, flow, optLevels, nowSec: evalNow, endSec: mapEnd, scenarios,
    fc: trackCur && !trackCur.pre ? trackCur.fc : null, odds: pivotOdds, accuracy: forecastAccuracy, ema: trackCur?.ema5 ?? ema5Now,
    htfSymbol: symbol,
    onPopout: (t: "map" | "wide" | "tech" | "htf") => openPaneWindow(symbol, [t]),
  };
  const popChart = (k: ChartPane) => openPaneWindow(symbol, [k]);
  const popLive = (key?: string) => openPaneWindow(symbol, [key ?? "contracts"]);
  const renderPane = (k: string): ReactNode => {
    switch (k) {
      case "karar": return (
        <Fragment key={k}>
          {symbol === "SPY" && !replayDate && <FollowPanel onAlarm={alertSound ? chime : undefined} onChef={setChef} />}
          {turnBar}
          <MarketBriefPanel brief={brief} />
          {trackCfg.roomRule && <DayStyleStrip t={track} />}
          <LiveCharts symbol={symbol} m1={m1} m5={m5D} date={date} marks={chartMarks} nowSec={evalNow} onPopout={popChart} />
          <TopBar t={trackShown} waiting={!analysis || !analysis.s5.bars.length} h1R={E.cfg.h1R} chef={chef} />
          {prewarn && !chef && <div className="animate-pulse rounded-lg border-2 border-[#eab308] bg-[#eab308]/10 px-4 py-1.5 text-[14px] font-bold text-[#facc15]">⚡ {prewarn.text}</div>}
        </Fragment>
      );
      case "livecharts": return <LiveCharts key={k} symbol={symbol} m1={m1} m5={m5D} date={date} marks={chartMarks} nowSec={evalNow} tall />;
      case "live1m": return <LiveCharts key={k} symbol={symbol} m1={m1} m5={m5D} date={date} marks={chartMarks} nowSec={evalNow} only="1m" tall />;
      case "live5m": return <LiveCharts key={k} symbol={symbol} m1={m1} m5={m5D} date={date} marks={chartMarks} nowSec={evalNow} only="5m" tall />;
      case "livedesk": // v3.58 penceresi: artık kontrat bölümünün sekmesi
      case "contracts": return (
        <Fragment key={k}>
          <ContractPanel symbol={symbol} track={track} idle={trackShown !== trackCur} cfg={trackCfg} price={price} nowSec={evalNow} m5={m5D} m1={replayDate ? undefined : m1} replay={!!replayDate} prewarn={prewarn} chef={chef} onAlarm={chime} onRecs={setTodayOpt} onPopLive={popLive} />
          <OvernightPanel symbol={symbol} />
        </Fragment>
      );
      case "acc-genel": case "acc-boga": case "acc-sandbox": case "acc-live": return symbol === "SPY" ? <AccountsPane key={k} tab={k.slice(4) as AccTab} /> : null;
      case "map": return <MapTerminal key={k} {...mapProps} forceTab="map" />;
      case "wide": return <MapTerminal key={k} {...mapProps} forceTab="wide" />;
      case "tech": return <MapTerminal key={k} {...mapProps} forceTab="tech" />;
      case "tech5": return <MapTerminal key={k} {...mapProps} forceTab="tech" techOnly="5m" />;
      case "tech15": return <MapTerminal key={k} {...mapProps} forceTab="tech" techOnly="15m" />;
      case "htf": return <MapTerminal key={k} {...mapProps} forceTab="htf" />;
      case "htf4h": return <MapTerminal key={k} {...mapProps} forceTab="htf" htfOnly="4h" />;
      case "htf1w": return <MapTerminal key={k} {...mapProps} forceTab="htf" htfOnly="1w" />;
      case "tracker": return <TrackerPanel key={k} r={trackView} nowSec={nowSec} live={!replayDate && !!data?.session.isLive} hist={trackHist} />;
      case "pivot": return <PivotCard key={k} p={pivR} price={price} odds={pivotOdds} />;
      case "flow": return <FlowPanel key={k} f={flow} price={price} opt={optLevels} />;
      case "comments": return (
        <div key={k} className="grid grid-cols-1 gap-1.5 lg:grid-cols-2">
          <CommentFeed title="15m Mum Yorumları — bilgi, karar vermez" items={comments.c15} forming={comments.f15} />
          <CommentFeed title="5m Mum Yorumları — bilgi, karar vermez" items={comments.c5} forming={comments.f5} />
        </div>
      );
      case "log": return (
        <Fragment key={k}>
          <TradeLogPanel today={(track?.trades ?? []).filter((a) => !deletedIds.has(`${date}|${a.id}`)).map((a) => tradeRow(date ?? "", a, optIdx))} past={(trackHist?.allTrades ?? []).filter((a) => !deletedIds.has(`${a.date}|${a.id}`)).map((a) => tradeRow(a.date, a, optIdx))} todayLabel={replayDate ? "seçilen gün" : "bugün"} date={date} symbol={symbol} />
          <AlertLog today={[...(track?.alerts ?? []).filter((a) => a.level !== "KADEME"), ...(replayDate ? [] : corrections.filter((x) => x.key.startsWith(`${track?.date}|`)))].sort((a, b) => a.t - b.t).map((a) => ({ date: date ?? "", clock: a.clock, level: a.level, side: a.side, text: a.text }))} past={trackHist?.alertLog ?? []} todayLabel={replayDate ? "seçilen gün" : "bugün"} />
        </Fragment>
      );
      case "learn": return <LearnPanel key={k} learn={learn} today={replayDate ? null : date} deleted={deletedIds} />;
      default: return null;
    }
  };

  // ── Render ──────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-[#0a0e17] p-2 text-slate-300">
      <SessionGuard />
      {isFriday && (
        <div className="mb-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-center text-[13px] font-semibold text-emerald-300">
          🕌 Bugün mübarek Cuma günü… Gerekmedikçe işlem açma.
        </div>
      )}
      {/* ── Başlık ── */}
      {/* erken uyarı (HAZIRLAN) varken başlık bandı yeşil yanıp söner — yedi motorda aynı */}
      <header className={`mb-2 flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${prewarn && !chef?.hold ? "animate-pulse rounded-md border-2 border-green-500 bg-green-500/20 px-2 pt-1 shadow-[0_0_18px_rgba(34,197,94,0.55)]" : "border-[#1c2635]"}`}>
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h1 className="flex flex-wrap items-center gap-2 text-[15px] font-semibold tracking-tight text-[#eab308]">{symbol} Engine · Takip Sistemi
              <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[11px] font-bold text-amber-200" title="Motor sürümü · yayın tarihi">
                {E.versionLabel} · {E.versionDate.split("-").reverse().join(".")}
              </span>
              <EngineSwitcher current={symbol} />
              {prewarn && chef?.hold && <span className="rounded-md bg-orange-400 px-2 py-0.5 text-[11px] font-extrabold text-[#0a0e17]">ŞEF: {chef.label} · {chef.side}</span>}
              {prewarn && !chef?.hold && <span className="rounded-md bg-green-500 px-2 py-0.5 text-[11px] font-extrabold text-[#0a0e17]">⚡ ERKEN UYARI · {prewarn.side} · {prewarn.clock}</span>}
            </h1>
            {showRules && <p className="text-[10.5px] text-slate-500">
              Ana karar: 15m yön teyidi (VWAP + EMA20) → 5m tetik (VWAP · EMA20 · hacim [yön rengi + RVOL ≥ 1] ya da formasyon){E.cfg.gapCounterBlock && (E.cfg.gapFillRelease ? ` · gap yönüne ters giriş yok (gap dolunca${E.cfg.gapSweepRelease ? " ya da seviye süpürülüp dönüş güçlenince" : ""}${E.cfg.gapVolBreak ? ", hacimli kırılımda ve 10:30'da" : ""} kalkar)` : " · gap yönüne ters giriş yok")}{E.cfg.revEntry && " · DÖNÜŞ ALIMI (09:45–10:30): günün yeni dibinden/tepesinden dönen, önceki mumu yutan hacimli 5m mum + VWAP ya da EMA8'i geçen 5m kapanış; 15m ve gap beklenmez"}{E.cfg.farVwapAtr5 > 0 && ` · UZAK TETİK (10:30'a kadar): fiyat VWAP’tan ≥ ${E.cfg.farVwapAtr5} ATR5 uzak ve RVOL < ${String(E.cfg.farRvol).replace(".", ",")} ise hemen girilmez, bir 5m teyit daha beklenir`}{E.cfg.trendDayRelax && " · TREND GÜNÜNDE (VWAP trend yönünde eğimli, fiyat açılışın ve VWAP’ın o tarafında, günün karşı ucundan ≥ "+String(E.cfg.trendDayMoveAtrD).replace(".",",")+" günlük ATR uzakta) o yönde "+(E.cfg.trendDayGates === "gap" ? "gap kapısı" : E.cfg.trendDayGates === "chop" ? "VWAP kesişim/testere kuralları" : "gap kapısı ve VWAP kesişim/testere kuralları")+" uygulanmaz — bunlar yatay/belirsiz gün tedbiri"} · SIÇRAMA: sert hacimli 5m mum (RVOL ≥ 1,5) VWAP + EMA20&apos;yi keserse erken uyarı, sonraki 5m aynı yönde kapanırsa 15m beklenmeden giriş{E.cfg.brkBiasAlign && " (seans öncesi eğilime ters değilse)"} ·12:00 sonrası net trend günü değilse RVOL ≥ 1,5 · kontrat = sabit dolar riski ÷ stop → {fmtR(E.cfg.h1R)}&apos;de yarısı, kalan 15m izleyen stop (tampon {String(E.cfg.trailBufAtr15).replace(".", ",")} ATR15) · {fmtR(E.cfg.earlyExitArmR)} sonrası 2 ters mumda çıkış
              {" · v3.17: red mumlu (ters fitil ≥ %"}{E.cfg.rejectWickPct}{") tetik alınmaz"}{E.cfg.fakeRvolMin > 0 && ` · RVOL < ${String(E.cfg.fakeRvolMin).replace(".", ",")} tetik alınmaz`}{" · 15m EMA20 eğimi tersse 2×5m teyit · EMA8/EMA20×VWAP erken uyarısı"}{E.cfg.x8Entry && " · EMA8×VWAP 15m teyitli girişi"}{E.cfg.optLabel === "0DTE" && " · 12:00'ye kadar işlem açılmadıysa o gün yeni işlem yok"}{E.cfg.reentry15 !== "off" && " · yeni tetik için önceki tetikten sonra yeni 15m kapanış şart"}{E.cfg.roomRule && " · sakin günde kalan yol stop riskinden kısaysa giriş yok"}{symbol === "SPY" && " · tetikten sonra alış ve satış zamanını BOGA Şef söyler"}
            </p>}
            {symbol !== "SPY" && <p className="text-[10.5px] font-semibold text-sky-300/90">{E.note}</p>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={`flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] ${
              feedIsStale ? "border-red-500/25 bg-red-500/10 text-red-300"
              : connection === "live" ? "border-green-500/25 bg-green-500/10 text-green-300"
              : connection === "lagging" ? "border-amber-500/25 bg-amber-500/10 text-amber-300"
              : "border-red-500/25 bg-red-500/10 text-red-300"
            }`}
            title={feedIsStale ? "API yanıt veriyor, veri kaynağından yeni mum gelmiyor" : error ?? "Akış sağlıklı"}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${feedIsStale ? "bg-red-400" : connection === "live" ? "animate-pulse bg-green-400" : connection === "lagging" ? "bg-amber-400" : "bg-red-400"}`} />
            {feedIsStale ? `VERİ BAYAT · ${Math.floor((feedStaleSec as number) / 60)} dk` : connection === "down" ? `BAĞLANTI YOK (${failures})` : connection === "lagging" ? "GECİKME" : data && !data.session.isLive ? "BAĞLI · PİYASA KAPALI" : "CANLI"}
            {!feedIsStale && secondsSince != null && ` · ${secondsSince}sn`}
          </span>
          <span className="rounded border border-[#1c2635] bg-[#111827] px-2 py-1 font-mono text-[11px] text-slate-400">
            {nowSec ? `${nyClock(nowSec, true)} ET` : "—"}
          </span>
          {replayDate && (
            <button type="button" onClick={() => { setReplayDate(""); try { const u = new URL(window.location.href); u.searchParams.delete("date"); window.history.replaceState(null, "", u.toString()); } catch { /* adres değişmez */ } }} className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300">
              {replayDate} · canlıya dön
            </button>
          )}
          <button
            type="button"
            onClick={() => setAlertSound((v) => !v)}
            className={`rounded border px-2 py-1 text-[11px] font-semibold transition-colors ${
              alertSound ? "border-amber-500/40 bg-amber-500/15 text-amber-300" : "border-[#1c2635] bg-[#111827] text-slate-500 hover:bg-[#1c2635]"
            }`}
            title="Takip Sistemi: TETİK / ÇIKIŞ / YÖNET sesleri. ERKEN UYARI (HAZIRLAN) ve opsiyon TP +%20 KAPAT sesi her zaman açık."
          >
            {alertSound ? "🔔 UYARI AÇIK" : "🔕 UYARI KAPALI (erken uyarı açık)"}
          </button>
          <MultiScreen symbol={symbol} panes={panes} />
          <button
            type="button"
            onClick={() => setShowTickers((v) => !v)}
            className={`rounded border px-2 py-1 text-[11px] font-semibold transition-colors ${
              showTickers ? "border-sky-500/60 bg-sky-500/15 text-sky-300 font-bold" : "border-sky-500/60 bg-sky-500/15 text-sky-300 font-bold hover:bg-sky-500/30"
            }`}
          >
            Piyasa takibi: {showTickers ? "gizle" : "göster"}
          </button>
          <button
            type="button"
            onClick={() => setShowRules((v) => !v)}
            className="rounded border border-[#1c2635] bg-[#111827] px-2 py-1 text-[11px] font-semibold text-slate-400 transition-colors hover:bg-[#1c2635]"
          >
            Kurallar: {showRules ? "gizle" : "göster"}
          </button>
        </div>
      </header>

      {/* SPY anlık fiyat şeridi — kaydırınca üstte sabit kalır */}
      <PriceStrip
        symbol={symbol}
        price={price}
        change={data?.spot.change ?? null}
        changePct={data?.spot.changePct ?? null}
        badge={data ? <PhaseBadge phase={data.session.phase} early={rthCloseMinOf(data.session.date) < 960} /> : null}
        hour={hourHiLo}
        day={dayHiLo}
        vwap={vwapNow}
        ema={trackCur?.ema5 ?? ema5Now}
        piv={pivR}
      />

      {/* Uyarılar */}
      {data && !data.session.isLive && data.session.note && (
        <div className="mb-2 flex items-center gap-2 rounded border border-amber-500/20 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300/90">
          <span>🕒</span><span>{data.session.note}</span>
        </div>
      )}
      {error && (
        <div className="mb-2 rounded border border-red-500/25 bg-red-500/10 px-2 py-1 text-[11px] text-red-300">
          Akış hatası: {error}{failures > 1 && ` · ardışık ${failures} deneme başarısız`}
        </div>
      )}
      {data && data.dataSource.errors.length > 0 && (
        <div className="mb-2 rounded border border-amber-500/20 bg-amber-500/5 px-2 py-1 text-[10.5px] text-amber-300/80">
          Veri kaynağı uyarısı: {data.dataSource.errors.join(" · ")} — eksik zaman dilimi için mum çizilmiyor.
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        {panes ? panes.map(renderPane) : <>
        {/* Piyasa Takibi — varsayılan gizli; düğmeye basınca hemen fiyat satırının altında açılır */}
        {showTickers && <SpyMarketWatch symbol={symbol} quotes={quotes} updatedAt={quotesAt} spot={data?.spot ?? null} phase={data?.session.phase ?? "CLOSED"} />}
        {symbol === "SPY" && !replayDate && <FollowPanel onAlarm={alertSound ? chime : undefined} onChef={setChef} />}
        {turnBar}
        <MarketBriefPanel brief={brief} />
        {trackCfg.roomRule && <DayStyleStrip t={track} />}
        {/* ── v3.57 canlı 1m + 5m grafik (mum formasyonu, hacim, VWAP, EMA8/20, RSI, uyarı/giriş/çıkış işaretleri) ── */}
        <LiveCharts symbol={symbol} m1={m1} m5={m5D} date={date} marks={chartMarks} nowSec={evalNow} onPopout={popChart} />
        {/* ── KARAR SATIRI — ekrandaki tek durum ── */}
        <TopBar t={trackShown} waiting={!analysis || !analysis.s5.bars.length} h1R={E.cfg.h1R} chef={chef} />
        {prewarn && !chef && (
          <div className="animate-pulse rounded-lg border-2 border-[#eab308] bg-[#eab308]/10 px-4 py-1.5 text-[14px] font-bold text-[#facc15]">⚡ {prewarn.text}</div>
        )}

        {/* ── v3.17 Kontrat · vade merdiveni (0/3/7/14/21/30 DTE, OTM5→ITM2, Greeks, pahalı uyarısı, strike takibi) ── */}
        <ContractPanel symbol={symbol} track={track} idle={trackShown !== trackCur} cfg={trackCfg} price={price} nowSec={evalNow} m5={m5D} m1={replayDate ? undefined : m1} replay={!!replayDate} prewarn={prewarn} chef={chef} onAlarm={chime} onRecs={setTodayOpt} onPopLive={popLive} />

        {/* ── v3.27 Gece gözlemi: 14:00–15:50 CALL + PUT 3DTE kaydı (yön önerisi yok) ── */}
        <OvernightPanel symbol={symbol} />

        {/* ── Tahmin haritası (terminal paneli, tüm motorlar) — Açılış Tahmini'nin üstünde ── */}
        <MapTerminal
          map={map} date={date} bars={todayRth5.bars} vwapSeries={todayRth5.vwap} emaSeries={todayRth5.ema} ema9Series={todayRth5.ema9} ema50={ema50Now} ema200={ema200Now} h4={h4Read} htf={trackCur && !trackCur.pre ? trackCur.htf : null} wide={wideIn} tech={techIn} flow={flow} optLevels={optLevels}
          nowSec={evalNow} endSec={mapEnd} scenarios={scenarios} fc={trackCur && !trackCur.pre ? trackCur.fc : null}
          odds={pivotOdds} accuracy={forecastAccuracy} ema={trackCur?.ema5 ?? ema5Now}
          onPopout={mapProps.onPopout} htfSymbol={symbol}
        />

        {/* ── 0) Açılış tahmini — seans öncesi büyük, açılıştan sonra tek satır sonuç ── */}
        {!replayDate && openForecast && <Hideable title="Açılış Tahmini" open={showOpenFc} onToggle={() => setShowOpenFc((v) => !v)}><OpenForecastPanel r={openFc} compact={sessionActive && !!openFc?.actual} /></Hideable>}

        {/* Seans kartları HER ZAMAN görünür; veri yokken kendi "güncel veri yok / bekleniyor" durumunu gösterir */}
        {!sessionActive && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-[12px] text-amber-200">
            <b>Güncel seans verisi yok</b> — {data?.session.isLive === false ? "piyasa kapalı" : "09:35 ET ilk 5m kapanışı bekleniyor"}. Kartlar aşağıda yerinde; veri gelince dolacak
            (09:35 ilk 5m okuması · 09:45 ilk 15m yön teyidi · sonra her 5m kapanışında tetik aranır).
          </div>
        )}

        <>
        {/* ── 1) TAKİP SİSTEMİ — açılış aşamaları + açılış trendi + 5 dk'lık yön/trend kartları (09:00 → 15:00) ── */}
        <TrackerPanel r={trackView} nowSec={nowSec} live={!replayDate && !!data?.session.isLive} hist={trackHist} />

        {/* ── 1b) Pivot noktaları ── */}
        <PivotCard p={pivR} price={price} odds={pivotOdds} />

        {/* ── 1c) Likidite · akıllı para · hacim profili (gerekçe) ── */}
        <FlowPanel f={flow} price={price} opt={optLevels} />

        {/* ── 1d) Gamma kaydı: yalnız SPY, karar vermez ── */}
        {symbol === "SPY" && !replayDate && <GexCard />}

        </>

        {/* ── 2b) 15m yapı stopu — trend taşırken stopu nereye çekeceğini gösterir ── */}
        <Hideable title="Trend Stop Bölgesi" open={showStops} onToggle={() => setShowStops((v) => !v)}>
        <div className={`${SURFACE} overflow-hidden`}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c2635] px-3 py-1.5">
            <span className="text-[12px] font-semibold tracking-wide text-slate-300">
              Trend Stop Bölgesi <span className="hidden text-[10.5px] font-normal text-slate-500 sm:inline">· Takip Sistemi&apos;nin kalan yarı için kullandığı kural: son kapanan 15m dip/tepe ∓ ATR15 tamponu (motor {String(engineStopMult).replace(".", ",")}) · her 15m kapanışta yenilenir, yalnız sıkılaşır</span>
            </span>
            <span className="flex items-center gap-1 font-mono text-[10.5px] text-slate-500">
              tampon çarpanı
              {stopMultOptions.map(([m, l]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setStopMult(m)}
                  className={`rounded px-1.5 py-0.5 transition-colors ${stopMult === m ? "bg-[#eab308]/20 text-[#eab308]" : "bg-[#111827] text-slate-500 hover:text-slate-300"}`}
                  title={`ATR₁₅ × ${m}`}
                >
                  {m} · {l}
                </button>
              ))}
            </span>
          </div>
          {!stops || !stops.long || !stops.short ? (
            <div className="px-3 py-4 text-[12px] text-slate-500">Güncel veri yok — ilk 15m mum 09:45 ET&apos;de kapanınca stop bölgesi oluşur.</div>
          ) : (
            <div className="grid grid-cols-1 gap-px bg-[#1c2635] lg:grid-cols-2">
              {([stops.long, stops.short] as const).map((z) => {
                const isLong = z.side === "LONG";
                const sd = trackCur && !trackCur.pre ? trackCur.side15 : 0;
                const dir = sd > 0 ? "UP" : sd < 0 ? "DOWN" : "MIXED";
                const active = dir === "MIXED" || (isLong ? dir === "UP" : dir === "DOWN");
                const col = isLong ? "#22c55e" : "#ef4444";
                const dist = price != null ? (isLong ? price - z.stop : z.stop - price) : null;
                const hit = dist != null && dist <= 0;
                const liveStops = (trackCur?.runners ?? []).filter((x) => x.side === (isLong ? "CALL" : "PUT"));
                return (
                  <div key={z.side} className={`bg-[#0f141d] px-3 py-2 ${active ? "" : "opacity-45"}`}>
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-bold" style={{ color: col }}>
                        {isLong ? "CALL taşıyorsan" : "PUT taşıyorsan"}
                        {active && dir !== "MIXED" && <span className="ml-1.5 rounded px-1 text-[9.5px] font-semibold" style={{ backgroundColor: `${col}22` }}>YÖN LEHİNE</span>}
                      </span>
                      <span className="font-mono text-[10.5px] text-slate-500">dayanak: {z.anchorClock} 15m {isLong ? "dip" : "zirve"} {num(z.anchor)}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
                      <span className="font-mono text-[22px] font-black" style={{ color: col }}>${num(z.stop)}</span>
                      <span className="font-mono text-[11px] text-slate-400">
                        SL alanı {num(z.zoneLo)} – {num(z.zoneHi)} · tampon {num(z.buffer)} (ATR₁₅ {stops.atr15 != null ? num(stops.atr15) : "—"} × {stops.mult})
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] leading-snug text-slate-400">
                      {dist != null && (
                        <span className={hit ? "font-semibold text-amber-300" : ""}>
                          {hit ? "⚠ Fiyat stop seviyesine ulaştı/geçti" : `Fiyata uzaklık ${num(dist)} puan (%${num((dist / (price as number)) * 100)})`}
                        </span>
                      )}
                      {z.move && z.prevStop != null && (
                        <span>
                          Önceki 15m stopu {num(z.prevStop)} →{" "}
                          {z.move === "UP" ? <b style={{ color: col }}>stopu {isLong ? "yukarı" : "aşağı"} çek ({num(z.stop)})</b>
                            : z.move === "DOWN" ? <b className="text-slate-300">yeni seviye geride — mevcut stopu KORU</b>
                            : <b className="text-slate-300">değişmedi</b>}
                        </span>
                      )}
                      {liveStops.map((x) => (
                        <b key={x.entryClock} className="text-sky-300">Motordaki aktif stop ({x.entryClock}): {num(x.stop)}</b>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <div className="border-t border-[#1c2635] px-3 py-1 text-[10.5px] leading-snug text-slate-500">
            Kural: stop yalnızca trend yönünde çekilir (CALL&apos;da yukarı, PUT&apos;ta aşağı), asla geri gevşetilmez. Yalnızca KAPANMIŞ 15m mum kullanılır; oluşan mumun fitili stopu oynatmaz.
          </div>
        </div>

        </Hideable>

        {/* ── Anlık mum yorumları (15m sol · 5m sağ) ── */}
        <div className="grid grid-cols-1 gap-1.5 lg:grid-cols-2">
          <CommentFeed title="15m Mum Yorumları — bilgi, karar vermez" items={comments.c15} forming={comments.f15} />
          <CommentFeed title="5m Mum Yorumları — bilgi, karar vermez" items={comments.c5} forming={comments.f5} />
        </div>

        {/* ── 30m ve 4h kapanış mum analizi — varsayılan gizli ── */}
        <Hideable title="30m ve 4h Mum Analizi" open={showHtfComments} onToggle={() => setShowHtfComments((v) => !v)}>
          <div className="grid grid-cols-1 gap-1.5 lg:grid-cols-2">
            <CommentFeed title="4h Mum Yorumları (kapanmış) — genel yönelim, karar vermez" items={c4h} forming={null} />
            <CommentFeed title="30m Mum Yorumları — bilgi, karar vermez" items={analysis ? commentAll(analysis.s30, "30m", 40) : []} forming={null} />
          </div>
        </Hideable>

        {/* ── Kayıtlar: Takip Sistemi'nin önerdiği işlemler (bugün canlı + arşiv) ve uyarılar ── */}
        <Hideable title="Önerilen İşlemler (kayıt)" open={showTrades} onToggle={() => setShowTrades((v) => !v)}>
          <TradeLogPanel
            today={(track?.trades ?? []).filter((a) => !deletedIds.has(`${date}|${a.id}`)).map((a) => tradeRow(date ?? "", a, optIdx))}
            past={(trackHist?.allTrades ?? []).filter((a) => !deletedIds.has(`${a.date}|${a.id}`)).map((a) => tradeRow(a.date, a, optIdx))}
            todayLabel={replayDate ? "seçilen gün" : "bugün"}
            date={date}
            symbol={symbol}
          />
        </Hideable>
        <Hideable title="Uyarı Kaydı" open={showAlerts} onToggle={() => setShowAlerts((v) => !v)}>
          <AlertLog today={[...(track?.alerts ?? []).filter((a) => a.level !== "KADEME"), ...(replayDate ? [] : corrections.filter((x) => x.key.startsWith(`${track?.date}|`)))].sort((a, b) => a.t - b.t).map((a) => ({ date: date ?? "", clock: a.clock, level: a.level, side: a.side, text: a.text }))} past={trackHist?.alertLog ?? []} todayLabel={replayDate ? "seçilen gün" : "bugün"} />
        </Hideable>
        {/* ── v3.24 Öğrenme (gözlem modu): saat sonu doğru/yanlış analizi + dersler — karar değişmez ── */}
        <Hideable title="Öğrenme (gözlem modu)" open={showLearn} onToggle={() => setShowLearn((v) => !v)}>
          <LearnPanel learn={learn} today={replayDate ? null : date} deleted={deletedIds} />
        </Hideable>
        </>}
      </div>

      <div className="mt-2 text-center font-mono text-[9.5px] text-slate-700">
        yoklama {pollMs / 1000}sn · fiyat {data?.dataSource.live ? "canlı akış (~1 sn)" : "1m grafik verisi (~10 sn)"} · sayfa yenilenmez · {m1.length} × 1m mum yüklü · son yanıt {lastFetch ? `${nyClock(lastFetch, true)} ET` : "—"}
      </div>
    </div>
  );
}
