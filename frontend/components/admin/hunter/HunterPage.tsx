"use client";

/** HUNTER ana sayfası: açık işlemler, bugünün kaydı ve denetim burada; grafikler endeks sekmelerinde. Kararı sunucu verir (lib/hunter/store.ts). */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import SessionGuard from "@/components/admin/spyengine/SessionGuard";
import { holdOf, HSYMS, pctOf, RULES, statOf, tpPx, usdOf, type HTrade } from "@/lib/hunter/engine";
import type { HunterAct, HView } from "@/lib/hunter/store";
import { nyClock } from "@/lib/spyengine/core";
import { LIVE_WORD } from "@/lib/spyengine/orderDesk";
import { money, pct1 } from "./format";
import HunterReport from "./HunterReport";
import HunterSymbol, { ReadCard } from "./HunterSymbol";
import ExperienceBox from "../spyengine/ExperienceBox";

type View = HView & { canWrite: boolean };
const TABS = ["Hunter", ...HSYMS, "Rapor"] as const;
const STEP_CLS = { KAPALI: "text-slate-300", BEKLE: "text-slate-300", HAZIR: "text-amber-300", AL: "text-emerald-300", TUT: "text-sky-300", SAT: "text-rose-300" } as const;
const MARK = (v: number) => (v > 0 ? "▲" : v < 0 ? "▼" : "◆");
type Tab = (typeof TABS)[number];
const BTN = "rounded-md border px-3 py-1.5 text-[12.5px] font-semibold disabled:cursor-not-allowed disabled:opacity-45";
const color = (v: number) => (v > 0 ? "text-emerald-300" : v < 0 ? "text-rose-300" : "text-slate-300");
const contract = (t: HTrade) => `${t.sym} ${t.strike} ${t.side} · ${t.expiry.slice(8)}.${t.expiry.slice(5, 7)}`;

function Stat({ k, v, c }: { k: string; v: string; c?: string }) {
  return <div><div className="text-[12.5px] text-slate-400">{k}</div><div className={`font-mono text-[17px] font-semibold ${c ?? "text-slate-100"}`}>{v}</div></div>;
}

function Closed({ title, rows, fee }: { title: string; rows: HTrade[]; fee: number }) {
  const s = statOf(rows, fee);
  return (
    <section className="overflow-x-auto rounded-lg border border-[#1c2635] bg-[#0b1019]">
      <h2 className="flex flex-wrap items-baseline gap-x-3 border-b border-[#1c2635] px-3 py-2 text-[13px] font-semibold text-slate-100">{title}
        {s.n > 0 && <span className="text-[12.5px] font-normal text-slate-400">{s.n} işlem · {s.win} kazanan · hedef: {s.tp} · 15m stop: {s.stop} · net <b className={`font-mono ${color(s.net)}`}>{money(s.net)}</b></span>}
      </h2>
      {rows.length ? <table className="w-full min-w-[900px] text-[12.5px] text-slate-300">
        <thead><tr className="text-left text-slate-400"><th className="px-3 py-1.5">Kontrat</th><th className="px-2">Giriş</th><th className="px-2">Çıkış</th><th className="px-2">Prim</th><th className="px-2">Sonuç</th><th className="px-2">En iyi / en kötü</th><th className="px-2">Neden</th></tr></thead>
        <tbody>{rows.map((t) => { const g = pctOf(t, t.out!.px); return (
          <tr key={t.id} className="border-t border-[#151c28]">
            <td className={`px-3 py-1.5 font-semibold ${t.side === "CALL" ? "text-emerald-300" : "text-rose-300"}`}>{contract(t)}{t.mode === "live" && <span className="ml-1 text-rose-200">GERÇEK</span>}</td>
            <td className="px-2 font-mono">{nyClock(t.at, true)}</td><td className="px-2 font-mono">{nyClock(t.out!.at, true)}</td>
            <td className="px-2 font-mono">{t.entry.toFixed(2)} → {t.out!.px.toFixed(2)}</td>
            <td className={`px-2 font-mono font-bold ${color(g)}`}>{pct1(g)} · {money(usdOf(t))}</td>
            <td className="px-2 font-mono text-slate-400">{pct1(pctOf(t, t.hi))} / {pct1(pctOf(t, t.lo))}</td>
            <td className="px-2"><b className="text-slate-100">{t.out!.why}</b> <span className="text-slate-400">{t.out!.text}</span></td>
          </tr>); })}</tbody></table> : <p className="px-3 py-3 text-[12.5px] text-slate-400">Bugün kapanan işlem yok.</p>}
    </section>
  );
}

export default function HunterPage() {
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("Hunter");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [link, setLink] = useState(false);
  const [word, setWord] = useState("");

  const load = useCallback(async () => {
    try {
      const j = await (await fetch("/api/admin/hunter", { credentials: "include", cache: "no-store" })).json();
      if (j.ok) { setV(j); setErr(null); } else setErr(j.error);
    } catch { setErr("Bağlantı yok, yeniden deneniyor"); }
  }, []);
  useEffect(() => {
    const first = setTimeout(() => { const h = decodeURIComponent(window.location.hash.slice(1)); if ((TABS as readonly string[]).includes(h)) setTab(h as Tab); void load(); }, 0);
    const id = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 3000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, [load]);
  const go = (t: Tab) => { setTab(t); window.history.replaceState(null, "", t === "Hunter" ? window.location.pathname : `#${t}`); };
  const act = async (x: HunterAct) => {
    setBusy(true); setNote(null);
    try {
      const j = await (await fetch("/api/admin/hunter", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(x) })).json();
      if (!j.ok) setNote(j.error); else if (x.a === "env") { setLink(false); setWord(""); }
    } catch { setNote("İşlem gönderilemedi"); }
    await load(); setBusy(false);
  };

  const open = v?.trades.filter((t) => !t.out) ?? [], done = (v?.trades.filter((t) => t.out) ?? []).sort((a, b) => b.out!.at - a.out!.at);
  const s = v ? statOf(done, v.fee) : null;
  const stale = !!v && open.length > 0 && v.now - v.feed.quoteAt > 20;
  return (
    <div className="mx-auto flex max-w-[1500px] flex-col gap-3 p-3 text-slate-200 md:p-4">
      <SessionGuard />
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c2635] pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[17px] font-semibold text-emerald-300">Hunter</h1>
          {v && <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[12.5px] text-emerald-200">v{v.version} · {v.versionDate.split("-").reverse().join(".")}</span>}
          {v && <span className={`rounded border px-1.5 py-0.5 text-[12.5px] font-semibold ${v.state.env === "live" ? "border-rose-500/60 bg-rose-500/20 text-rose-200" : "border-sky-500/40 bg-sky-500/10 text-sky-200"}`}>{v.state.env === "live" ? "GERÇEK PARA" : "Simülasyon · canlı Tradier fiyatı"}</span>}
          <nav className="flex gap-1" aria-label="Motorlar">{HSYMS.map((x) => <Link key={x} href={`/admin/${x.toLowerCase()}engine/v1`} className="rounded-md border border-slate-600/60 px-2 py-0.5 text-[12.5px] text-slate-300 hover:bg-white/5">{x} Engine</Link>)}<Link href="/admin/spyopsiyon" className="rounded-md border border-sky-500/60 px-2 py-0.5 text-[12.5px] text-sky-300 hover:bg-sky-500/15">SPY Opsiyon</Link></nav>
        </div>
        {v?.canWrite && <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[12.5px] text-slate-300">Kontrat
            <select value={v.state.qty} disabled={busy} onChange={(e) => void act({ a: "qty", qty: Number(e.target.value) })} className="rounded border border-[#2a3648] bg-[#111827] px-1.5 py-1 text-[12.5px] disabled:opacity-60">{Array.from({ length: v.maxQty }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
          <button type="button" disabled={busy} onClick={() => void act({ a: "on", on: !v.state.on })} className={`${BTN} ${v.state.on ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200" : "border-slate-500 text-slate-200"}`}>{v.state.on ? "Otomasyon açık · durdur" : "Otomasyon kapalı · başlat"}</button>
          <button type="button" disabled={busy || !open.length} onClick={() => void act({ a: "closeAll" })} className={`${BTN} border-rose-500/60 text-rose-200`}>Sat</button>
        </div>}
      </header>

      <div className="flex flex-wrap gap-1" role="tablist">{TABS.map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => go(t)} className={`rounded-md px-3 py-1.5 text-[13px] font-semibold ${tab === t ? "bg-emerald-500/20 text-emerald-200" : "text-slate-300 hover:bg-white/5"}`}>{t}</button>)}</div>
      {(err || v?.feed.error || note || stale) && <p role="alert" className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200">{note ?? err ?? v?.feed.error ?? "Canlı fiyat gelmiyor; açık işlemler son fiyatla görünüyor"}</p>}
      {!v && !err && <p className="text-[13px] text-slate-400">Yükleniyor…</p>}

      {v && s && tab === "Hunter" && <>
        <section className="flex flex-col gap-2 rounded-lg border border-sky-500/40 bg-[#0b1019] px-4 py-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1"><h2 className="text-[14px] font-semibold text-slate-100">Hızlı Şef</h2><span className="text-[12.5px] text-slate-400">SPY · ATM · taşıma yok · 09:32–15:30 · art arda {RULES.maxLosses} zararda {v.state.env === "live" ? "otomasyon durur" : `${RULES.restMin} dk mola`}</span></div>
          <p className={`text-[17px] font-semibold ${STEP_CLS[v.chief.step]}`}>{v.chief.step} · {v.chief.text}</p>
          {v.chief.read && <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[12.5px] text-slate-300">
            {v.chief.read.tfs.map((t) => <span key={t.tf}><b className="text-slate-100">{t.tf}</b> mum {MARK(t.candle)} · EMA {MARK(t.ema)} · VWAP {MARK(t.vwap)} · RSI {t.rsiVal ?? "—"}</span>)}
            <span>VIX {MARK(v.chief.read.vix)}</span><span className="text-slate-400">okuma {v.chief.read.yes}/{v.chief.read.total} lehte (bilgi)</span>
          </div>}
          {v.canWrite && <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={busy || open.length > 0 || v.chief.step === "KAPALI"} onClick={() => void act({ a: "buy", side: "CALL" })} className={`${BTN} border-emerald-500/70 bg-emerald-500/15 text-emerald-100`}>CALL al · {v.state.qty} ATM</button>
            <button type="button" disabled={busy || open.length > 0 || v.chief.step === "KAPALI"} onClick={() => void act({ a: "buy", side: "PUT" })} className={`${BTN} border-rose-500/70 bg-rose-500/15 text-rose-100`}>PUT al · {v.state.qty} ATM</button>
            <button type="button" disabled={busy || !open.length || open.reduce((a, t) => a + (v.held[t.id] ?? t.qty), 0) >= v.maxQty} onClick={() => void act({ a: "add", id: open[0].id, qty: 1 })} className={`${BTN} border-sky-500/70 bg-sky-500/15 text-sky-100`}>+1 kontrat ekle</button>
            <button type="button" disabled={busy || !open.some((t) => (v.held[t.id] ?? t.qty) > 1)} onClick={() => void act({ a: "half" })} className={`${BTN} border-amber-400/70 text-amber-100`}>Yarısını kapat</button>
            <button type="button" disabled={busy || !open.length} onClick={() => void act({ a: "closeAll" })} className={`${BTN} border-rose-500/70 bg-rose-500/15 text-rose-100`}>Tüm pozisyonları kapat</button>
          </div>}
          <ExperienceBox who="hizli" />
        </section>
        <div className="flex flex-wrap gap-x-8 gap-y-2 rounded-lg border border-[#1c2635] bg-[#0b1019] px-4 py-3">
          <Stat k="Bugünkü işlem" v={String(v.trades.length)} />
          <Stat k="Net (bugün)" v={money(s.net)} c={color(s.net)} />
          <Stat k="Kazanan" v={s.n ? `${s.win} / ${s.n}` : "—"} />
          <Stat k="Hedefe ulaşan" v={String(s.tp)} />
          <Stat k="15m stop" v={String(s.stop)} />
          <Stat k="Toplam işlem" v={String(v.account.n)} />
          <Stat k="Toplam net" v={v.account.n ? money(v.account.net) : "—"} c={color(v.account.net)} />
        </div>
        {HSYMS.map((x) => <ReadCard key={x} s={x} v={v} />)}

        <section className="overflow-x-auto rounded-lg border border-[#1c2635] bg-[#0b1019]">
          <h2 className="border-b border-[#1c2635] px-3 py-2 text-[13px] font-semibold text-slate-100">Açık işlemler</h2>
          {open.length ? <table className="w-full min-w-[820px] text-[12.5px]"><tbody>{open.map((t) => { const bid = v.live[t.id], g = bid == null ? null : pctOf(t, bid), left = v.held[t.id] ?? t.qty; return (
            <tr key={t.id} className="border-b border-[#151c28] last:border-0">
              <td className="px-3 py-2 font-semibold"><span className={t.side === "CALL" ? "text-emerald-300" : "text-rose-300"}>{contract(t)}</span> <span className="text-slate-400">{left < t.qty ? `${t.qty} adet, elde ${left}` : `${t.qty} adet`}</span></td>
              <td className="px-2 font-mono">{nyClock(t.at, true)}</td>
              <td className="px-2 font-mono">{t.entry.toFixed(2)} → {bid?.toFixed(2) ?? "—"}</td>
              <td className={`px-2 font-mono text-[14px] font-bold ${color(g ?? 0)}`}>{g == null || bid == null ? "—" : `${pct1(g)} · ${money((bid - t.entry) * 100 * left)}`}</td>
              <td className="px-2 text-slate-400">{t.regime === "TREND" ? "trend · " : t.regime === "NORMAL" ? "normal gün · " : t.regime === "DÖNÜŞ" ? "dönüş · " : t.regime === "YATAY" ? "VWAP dönüşü · " : t.regime === "FORMASYON" ? "formasyon · " : t.regime === "ENGINE" ? "Engine · " : t.regime === "DÜZELTME" || t.regime === "EMA20" ? "düzeltme · " : ""}hedef {tpPx(t).toFixed(2)} · stop {t.regime === "DÖNÜŞ" && t.stopPx != null ? `SPY ${t.stopPx.toFixed(2)}` : "15m yön"} · {v.now - t.at < holdOf(t) * 60 ? `${Math.ceil(holdOf(t) - (v.now - t.at) / 60)} dk sonra +%5 ve üstündeyse satılır` : "+%5 olunca satılır"}</td>
              <td className="px-2 text-slate-300">{t.note}</td>
              <td className="px-2 text-right">{v.canWrite && <button type="button" disabled={busy} onClick={() => void act({ a: "close", id: t.id })} className={`${BTN} border-rose-500/50 text-rose-200`}>Kapat</button>}</td>
            </tr>); })}</tbody></table> : <p className="px-3 py-3 text-[12.5px] text-slate-400">Açık işlem yok.</p>}
        </section>

        <Closed title="Bugün kapananlar" rows={done} fee={v.fee} />

        <details className="rounded-lg border border-[#1c2635] bg-[#0b1019] px-3 py-2 text-[12.5px]" open>
          <summary className="cursor-pointer text-[13px] font-semibold text-slate-100">Karar günlüğü</summary>
          <div className="mt-2 flex max-h-72 flex-col gap-1 overflow-y-auto">{[...v.log].reverse().map((l, i) => <div key={i} className="text-slate-300"><span className="mr-2 font-mono text-slate-400">{nyClock(l.t, true)}</span>{l.sym && <b className="mr-1.5 text-slate-100">{l.sym}</b>}{l.text}</div>)}{!v.log.length && <span className="text-slate-400">Henüz kayıt yok.</span>}</div>
        </details>

        <section className="rounded-lg border border-[#1c2635] bg-[#0b1019] px-3 py-3 text-[12.5px] text-slate-300">
          <h2 className="text-[13px] font-semibold text-slate-100">Gerçek hesap bağlantısı</h2>
          {v.state.env === "live"
            ? <div className="mt-2 flex flex-wrap items-center gap-3"><span className="text-rose-200">Tradier gerçek hesabına bağlı. Her işlemde {v.state.qty} kontrat.</span>{v.canWrite && <button type="button" disabled={busy} onClick={() => void act({ a: "env", env: "sim" })} className={`${BTN} border-sky-500/60 text-sky-200`}>Bağlantıyı kapat (simülasyona dön)</button>}{open.some((t) => t.mode === "live") && <span className="text-slate-400">Bağlantıyı kapatırsan açık işlem satılmaz, hedef ya da 15m yönle bitene kadar izlenir.</span>}</div>
            : <div className="mt-2 flex flex-wrap items-center gap-3">
              <button type="button" disabled={busy || !v.canWrite || !v.liveReady} onClick={() => setLink(true)} className={`${BTN} border-rose-500/60 text-rose-200`}>Tradier gerçek hesaba bağla</button>
              <span className="text-slate-400">{!v.liveReady ? "Gerçek hesap anahtarı sunucuda yok." : `İstediğin zaman bağlanıp kapatabilirsin. Bağlanınca her işlem ${v.state.qty} kontrat ve gerçek para; otomasyonu ayrıca başlatman gerekir.`}</span>
              {link && <span className="flex flex-wrap items-center gap-2"><input value={word} onChange={(e) => setWord(e.target.value)} placeholder={LIVE_WORD} aria-label={`Onay için ${LIVE_WORD} yaz`} className="rounded border border-rose-500/60 bg-[#111827] px-2 py-1 text-[12.5px]" /><button type="button" disabled={busy || word !== LIVE_WORD} onClick={() => void act({ a: "env", env: "live", word })} className={`${BTN} border-rose-500 bg-rose-500/20 text-rose-100`}>Onayla</button></span>}
            </div>}
        </section>
      </>}
      {v && (HSYMS as readonly string[]).includes(tab) && <HunterSymbol key={tab} s={tab as (typeof HSYMS)[number]} v={v} />}
      {v && tab === "Rapor" && <HunterReport closed={done.length} />}
    </div>
  );
}
