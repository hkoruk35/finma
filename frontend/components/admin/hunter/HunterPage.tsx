"use client";

/** HUNTER ana sayfası: açık işlemler, bugünün kaydı ve denetim burada; grafikler endeks sekmelerinde. Kararı sunucu verir (lib/hunter/store.ts). */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import SessionGuard from "@/components/admin/spyengine/SessionGuard";
import { HSYMS, pctOf, RULES, slPx, statOf, tpPx, usdOf, type HSym, type HTrade } from "@/lib/hunter/engine";
import type { HunterAct, HView } from "@/lib/hunter/store";
import { nyClock } from "@/lib/spyengine/core";
import { LIVE_WORD } from "@/lib/spyengine/orderDesk";
import { money, pct1 } from "./format";
import HunterReport from "./HunterReport";
import HunterSymbol, { ReadCard } from "./HunterSymbol";

type View = HView & { canWrite: boolean };
const TABS = ["Hunter", ...HSYMS, "Rapor"] as const;
type Tab = (typeof TABS)[number];
const BTN = "rounded-md border px-3 py-1.5 text-[12.5px] font-semibold disabled:cursor-not-allowed disabled:opacity-45";
const color = (v: number) => (v > 0 ? "text-emerald-300" : v < 0 ? "text-rose-300" : "text-slate-300");
const contract = (t: HTrade) => `${t.sym} ${t.strike} ${t.side} · ${t.expiry.slice(8)}.${t.expiry.slice(5, 7)}`;

function Stat({ k, v, c }: { k: string; v: string; c?: string }) {
  return <div><div className="text-[12.5px] text-slate-400">{k}</div><div className={`font-mono text-[17px] font-semibold ${c ?? "text-slate-100"}`}>{v}</div></div>;
}

const FILTERS = ["Tümü", ...HSYMS] as const;
type Filter = (typeof FILTERS)[number];
const TH = "px-2 py-1.5 text-right font-semibold first:px-3 first:text-left";
const TD = "px-2 py-1.5 text-right font-mono first:px-3 first:text-left first:font-sans first:font-semibold";

/** Endeks hesapları: her endeks kendi satırında (bugün + tüm günler). Satıra tıklayınca sayfa o endekse süzülür. */
function Accounts({ v, filter, pick }: { v: View; filter: Filter; pick: (f: Filter) => void }) {
  const rows = HSYMS.map((s) => { const day = v.trades.filter((t) => t.sym === s); return { s, day: statOf(day, v.fee), open: day.filter((t) => !t.out).length, all: v.accounts[s] }; });
  return (
    <section className="overflow-x-auto rounded-lg border border-[#1c2635] bg-[#0b1019]">
      <h2 className="border-b border-[#1c2635] px-3 py-2 text-[13px] font-semibold text-slate-100">Endeks hesapları</h2>
      <table className="w-full min-w-[760px] text-[12.5px] text-slate-300">
        <thead><tr className="text-slate-400"><th className={TH}>Endeks</th><th className={TH}>Bugün işlem</th><th className={TH}>Açık</th><th className={TH}>Kazanan</th><th className={TH}>Hedef</th><th className={TH}>Stop</th><th className={TH}>Bugün net</th><th className={TH}>Toplam işlem</th><th className={TH}>Toplam kazanan</th><th className={TH}>Toplam net</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.s} onClick={() => pick(filter === r.s ? "Tümü" : r.s)} className={`cursor-pointer border-t border-[#151c28] hover:bg-white/5 ${filter === r.s ? "bg-emerald-500/10" : ""}`}>
            <td className={TD}>{r.s}</td><td className={TD}>{r.day.n + r.open}</td><td className={TD}>{r.open}</td><td className={TD}>{r.day.n ? `${r.day.win} / ${r.day.n}` : "—"}</td><td className={TD}>{r.day.tp}</td><td className={TD}>{r.day.stop}</td>
            <td className={`${TD} font-bold ${color(r.day.net)}`}>{r.day.n ? money(r.day.net) : "—"}</td><td className={TD}>{r.all.n}</td><td className={TD}>{r.all.n ? `%${Math.round((100 * r.all.win) / r.all.n)}` : "—"}</td><td className={`${TD} font-bold ${color(r.all.net)}`}>{r.all.n ? money(r.all.net) : "—"}</td>
          </tr>))}</tbody>
      </table>
    </section>
  );
}

function Closed({ title, rows, fee }: { title: string; rows: HTrade[]; fee: number }) {
  const s = statOf(rows, fee);
  return (
    <section className="overflow-x-auto rounded-lg border border-[#1c2635] bg-[#0b1019]">
      <h2 className="flex flex-wrap items-baseline gap-x-3 border-b border-[#1c2635] px-3 py-2 text-[13px] font-semibold text-slate-100">{title}
        {s.n > 0 && <span className="text-[12.5px] font-normal text-slate-400">{s.n} işlem · {s.win} kazanan · hedef: {s.tp} · stop: {s.stop} · net <b className={`font-mono ${color(s.net)}`}>{money(s.net)}</b></span>}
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
  const [filter, setFilter] = useState<Filter>("Tümü");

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
  const syms: readonly HSym[] = filter === "Tümü" ? HSYMS : [filter];
  const inF = (x: { sym: HSym | null }) => filter === "Tümü" || x.sym === filter;
  const shownOpen = open.filter(inF), s = v ? statOf(done.filter(inF), v.fee) : null;
  const stale = !!v && open.length > 0 && v.now - v.feed.quoteAt > 20;
  return (
    <div className="mx-auto flex max-w-[1500px] flex-col gap-3 p-3 text-slate-200 md:p-4">
      <SessionGuard />
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c2635] pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[17px] font-semibold text-emerald-300">Hunter</h1>
          {v && <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[12.5px] text-emerald-200">v{v.version} · {v.versionDate.split("-").reverse().join(".")}</span>}
          {v && <span className={`rounded border px-1.5 py-0.5 text-[12.5px] font-semibold ${v.state.env === "live" ? "border-rose-500/60 bg-rose-500/20 text-rose-200" : "border-sky-500/40 bg-sky-500/10 text-sky-200"}`}>{v.state.env === "live" ? "GERÇEK PARA" : "Simülasyon · canlı Tradier fiyatı"}</span>}
          <nav className="flex gap-1" aria-label="Motorlar">{HSYMS.map((x) => <Link key={x} href={`/admin/${x.toLowerCase()}engine/v1`} className="rounded-md border border-slate-600/60 px-2 py-0.5 text-[12.5px] text-slate-300 hover:bg-white/5">{x} Engine</Link>)}</nav>
        </div>
        {v?.canWrite && <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[12.5px] text-slate-300" title={v.proof.ok ? "" : `Son ${v.proof.need} işlem net artıda bitince açılır`}>Kontrat
            <select value={v.state.qty} disabled={busy || !v.proof.ok} onChange={(e) => void act({ a: "qty", qty: Number(e.target.value) })} className="rounded border border-[#2a3648] bg-[#111827] px-1.5 py-1 text-[12.5px] disabled:opacity-60">{Array.from({ length: v.maxQty }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
          <button type="button" disabled={busy} onClick={() => void act({ a: "on", on: !v.state.on })} className={`${BTN} ${v.state.on ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200" : "border-slate-500 text-slate-200"}`}>{v.state.on ? "Açık · durdur" : "Durduruldu · başlat"}</button>
          <button type="button" disabled={busy || !open.length} onClick={() => void act({ a: "closeAll" })} className={`${BTN} border-rose-500/60 text-rose-200`}>Tümünü kapat</button>
        </div>}
      </header>

      <div className="flex flex-wrap gap-1" role="tablist">{TABS.map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => go(t)} className={`rounded-md px-3 py-1.5 text-[13px] font-semibold ${tab === t ? "bg-emerald-500/20 text-emerald-200" : "text-slate-300 hover:bg-white/5"}`}>{t}</button>)}</div>
      {(err || v?.feed.error || note || stale) && <p role="alert" className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200">{note ?? err ?? v?.feed.error ?? "Canlı fiyat gelmiyor; açık işlemler son fiyatla görünüyor"}</p>}
      {!v && !err && <p className="text-[13px] text-slate-400">Yükleniyor…</p>}

      {v && s && tab === "Hunter" && <>
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Endeks filtresi">
          <span className="text-[12.5px] text-slate-400">Göster:</span>
          {FILTERS.map((f) => <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={`rounded-md border px-3 py-1 text-[12.5px] font-semibold ${filter === f ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200" : "border-[#2a3648] text-slate-300 hover:bg-white/5"}`}>{f}</button>)}
        </div>
        <div className="flex flex-wrap gap-x-8 gap-y-2 rounded-lg border border-[#1c2635] bg-[#0b1019] px-4 py-3">
          <Stat k={filter === "Tümü" ? "Bugünkü işlem" : `${filter} bugünkü işlem`} v={String(v.trades.filter(inF).length)} />
          <Stat k="Net (bugün)" v={money(s.net)} c={color(s.net)} />
          <Stat k="Kazanan" v={s.n ? `${s.win} / ${s.n}` : "—"} />
          <Stat k="Hedefe ulaşan" v={String(s.tp)} />
          <Stat k="Stop" v={String(s.stop)} />
          <Stat k={`Test aşaması (${v.proof.need} işlem, yeni kurallar)`} v={`${Math.min(v.proof.n, v.proof.need)} / ${v.proof.need}`} />
          <Stat k="Test neti" v={money(v.proof.net)} c={color(v.proof.net)} />
        </div>
        <Accounts v={v} filter={filter} pick={setFilter} />
        <div className={`grid gap-2 ${filter === "Tümü" ? "lg:grid-cols-3" : ""}`}>{syms.map((x) => <ReadCard key={x} s={x} v={v} />)}</div>

        <section className="overflow-x-auto rounded-lg border border-[#1c2635] bg-[#0b1019]">
          <h2 className="border-b border-[#1c2635] px-3 py-2 text-[13px] font-semibold text-slate-100">Açık işlemler</h2>
          {shownOpen.length ? <table className="w-full min-w-[820px] text-[12.5px]"><tbody>{shownOpen.map((t) => { const bid = v.live[t.id], g = bid == null ? null : pctOf(t, bid); return (
            <tr key={t.id} className="border-b border-[#151c28] last:border-0">
              <td className="px-3 py-2 font-semibold"><span className={t.side === "CALL" ? "text-emerald-300" : "text-rose-300"}>{contract(t)}</span> <span className="text-slate-400">{t.qty} adet</span></td>
              <td className="px-2 font-mono">{nyClock(t.at, true)}</td>
              <td className="px-2 font-mono">{t.entry.toFixed(2)} → {bid?.toFixed(2) ?? "—"}</td>
              <td className={`px-2 font-mono text-[14px] font-bold ${color(g ?? 0)}`}>{g == null || bid == null ? "—" : `${pct1(g)} · ${money((bid - t.entry) * 100 * t.qty)}`}</td>
              <td className="px-2 text-slate-400">{t.regime === "TREND" ? "trend · " : t.regime === "NORMAL" ? "normal gün · " : ""}hedef {tpPx(t).toFixed(2)} · stop {slPx(t.entry).toFixed(2)} · {Math.max(0, Math.ceil(RULES.holdMin - (v.now - t.at) / 60))} dk kaldı</td>
              <td className="px-2 text-slate-300">{t.note}</td>
              <td className="px-2 text-right">{v.canWrite && <button type="button" disabled={busy} onClick={() => void act({ a: "close", id: t.id })} className={`${BTN} border-rose-500/50 text-rose-200`}>Kapat</button>}</td>
            </tr>); })}</tbody></table> : <p className="px-3 py-3 text-[12.5px] text-slate-400">Açık işlem yok.</p>}
        </section>

        {syms.map((x) => <Closed key={x} title={`${x} · bugün kapananlar`} rows={done.filter((t) => t.sym === x)} fee={v.fee} />)}

        <details className="rounded-lg border border-[#1c2635] bg-[#0b1019] px-3 py-2 text-[12.5px]" open>
          <summary className="cursor-pointer text-[13px] font-semibold text-slate-100">Karar günlüğü</summary>
          <div className="mt-2 flex max-h-72 flex-col gap-1 overflow-y-auto">{v.log.filter((l) => l.sym == null || inF(l)).reverse().map((l, i) => <div key={i} className="text-slate-300"><span className="mr-2 font-mono text-slate-400">{nyClock(l.t, true)}</span>{l.sym && <b className="mr-1.5 text-slate-100">{l.sym}</b>}{l.text}</div>)}{!v.log.filter((l) => l.sym == null || inF(l)).length && <span className="text-slate-400">Henüz kayıt yok.</span>}</div>
        </details>

        <section className="rounded-lg border border-[#1c2635] bg-[#0b1019] px-3 py-3 text-[12.5px] text-slate-300">
          <h2 className="text-[13px] font-semibold text-slate-100">Gerçek hesap bağlantısı</h2>
          {v.state.env === "live"
            ? <div className="mt-2 flex flex-wrap items-center gap-3"><span className="text-rose-200">Tradier gerçek hesabına bağlı.</span>{v.canWrite && <button type="button" disabled={busy || open.length > 0} onClick={() => void act({ a: "env", env: "sim" })} className={`${BTN} border-sky-500/60 text-sky-200`}>Simülasyona dön</button>}</div>
            : <div className="mt-2 flex flex-wrap items-center gap-3">
              <button type="button" disabled={busy || !v.canWrite || !v.proof.ok || !v.liveReady || open.length > 0} onClick={() => setLink(true)} className={`${BTN} border-rose-500/60 text-rose-200`}>Tradier gerçek hesaba bağla</button>
              <span className="text-slate-400">{!v.proof.ok ? `Kilitli: ${v.proof.need} simülasyon işlemi net artıda bitince açılır (şimdi ${v.proof.n} işlem, son ${v.proof.need} için ${money(v.proof.net)}).` : !v.liveReady ? "Gerçek hesap anahtarı sunucuda yok." : open.length ? "Önce açık işlemler kapanmalı." : "Test tamamlandı, bağlanabilir."}</span>
              {link && <span className="flex flex-wrap items-center gap-2"><input value={word} onChange={(e) => setWord(e.target.value)} placeholder={LIVE_WORD} aria-label={`Onay için ${LIVE_WORD} yaz`} className="rounded border border-rose-500/60 bg-[#111827] px-2 py-1 text-[12.5px]" /><button type="button" disabled={busy || word !== LIVE_WORD} onClick={() => void act({ a: "env", env: "live", word })} className={`${BTN} border-rose-500 bg-rose-500/20 text-rose-100`}>Onayla</button></span>}
            </div>}
        </section>
      </>}
      {v && (HSYMS as readonly string[]).includes(tab) && <HunterSymbol key={tab} s={tab as (typeof HSYMS)[number]} v={v} />}
      {v && tab === "Rapor" && <HunterReport closed={done.length} />}
    </div>
  );
}
