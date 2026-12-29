"use client";

/** OPSİYON ŞEFİ sayfası: karar, elle düğmeler, canlı prim grafiği ve kayıt. Kararı sunucu verir (lib/optchef/store.ts); grafik mumları SPY Opsiyon ucundan gelir. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import SessionGuard from "@/components/admin/spyengine/SessionGuard";
import OptChart, { createSync, type OptMark } from "@/components/admin/spyopt/OptChart";
import { money, pct1 } from "@/components/admin/hunter/format";
import { pctOf, usdOf } from "@/lib/hunter/engine";
import type { ChefAct, ChefView } from "@/lib/optchef/store";
import type { Side } from "@/lib/optchef/engine";
import { nyClock } from "@/lib/spyengine/core";
import { mergeLeg, toBars, type OptBar, type OptBoard } from "@/lib/spyopt/calc";

type View = ChefView & { canWrite: boolean };
const BTN = "rounded-md border px-3 py-1.5 text-[12.5px] font-semibold disabled:cursor-not-allowed disabled:opacity-45";
const BOX = "rounded-lg border border-[#1c2635] bg-[#0b1019]";
const color = (v: number) => (v > 0 ? "text-emerald-300" : v < 0 ? "text-rose-300" : "text-slate-300");
const sideCls = (s: Side) => (s === "CALL" ? "text-emerald-300" : "text-rose-300");
const f2 = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(2));

/** seçilen kontratın 1m prim mumları (SPY Opsiyon ucu; sayfa kapalıyken istek atılmaz) */
function usePremBars(side: Side, strike: number | null, occ: string | null): OptBar[] {
  const [bars, setBars] = useState<Record<string, OptBar[]>>({}), ref = useRef(bars);
  useEffect(() => {
    if (strike == null || !occ) return;
    let off = false, busy = false;
    const load = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const last = ref.current[occ]?.at(-1)?.[0], j = (await (await fetch(`/api/admin/spyopsiyon?${new URLSearchParams({ atm: String(strike), since: String(last ? last - 180 : 0), have: last ? occ : "" })}`, { credentials: "include", cache: "no-store" })).json()) as OptBoard & { ok: boolean };
        const leg = j.ok ? j.legs.find((l) => l.side === side && l.occ === occ) : null;
        if (off || !leg) return;
        ref.current = { ...ref.current, [occ]: mergeLeg(ref.current[occ], leg) };
        setBars(ref.current);
      } catch { /* sonraki denemede */ } finally { busy = false; }
    };
    void load();
    const id = setInterval(() => void load(), 5000);
    return () => { off = true; clearInterval(id); };
  }, [side, strike, occ]);
  return occ ? bars[occ] ?? [] : [];
}

/** tek cümle karar */
function wordOf(v: View): { step: string; cls: string; text: string } {
  const t = v.trades.find((x) => !x.out);
  if (t) return { step: "TUT", cls: "text-sky-300", text: `${t.side} ${t.strike} · ${t.note}` };
  if (!v.rth) return { step: "BEKLE", cls: "text-slate-300", text: "Seans kapalı. Açılınca kendiliğinden çalışır." };
  if (!v.state.on) return { step: "KAPALI", cls: "text-slate-300", text: "Otomasyon kapalı. Elle alış düğmeleri çalışır." };
  if (v.gate) return { step: "BEKLE", cls: "text-slate-300", text: `${v.gate[0].toLocaleUpperCase("tr")}${v.gate.slice(1)}.` };
  const near = v.read && v.spot != null ? (["CALL", "PUT"] as const).map((s) => v.read!.sides[s]).filter((s) => !s.wait).sort((a, b) => Math.abs(a.need - v.spot!) - Math.abs(b.need - v.spot!))[0] : null;
  if (!near) return { step: "BEKLE", cls: "text-slate-300", text: v.read ? "Şu an iki yönde de giriş yeri yok." : "1m mumlar bekleniyor." };
  return { step: "HAZIR", cls: "text-amber-300", text: `1m mum ${f2(near.need)} ${near.side === "CALL" ? "üstünde" : "altında"} kapanırsa ${near.side} alınır.` };
}

export default function OptChefPage() {
  const [v, setV] = useState<View | null>(null), [err, setErr] = useState<string | null>(null), [note, setNote] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<{ side: Side; strike: number; occ: string } | null>(null), [sync] = useState(createSync);

  const load = useCallback(async () => {
    try {
      const j = await (await fetch("/api/admin/opsiyonsefi", { credentials: "include", cache: "no-store" })).json();
      if (j.ok) { setV(j); setErr(null); } else setErr(j.error);
    } catch { setErr("Bağlantı yok, yeniden deneniyor"); }
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void load(), 0), id = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 2000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, [load]);
  const act = async (x: ChefAct) => {
    setBusy(true); setNote(null);
    try {
      const j = await (await fetch("/api/admin/opsiyonsefi", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(x) })).json();
      if (!j.ok) setNote(j.error);
    } catch { setNote("İşlem gönderilemedi"); }
    await load(); setBusy(false);
  };

  const open = v?.trades.find((t) => !t.out) ?? null, done = useMemo(() => (v?.trades.filter((t) => t.out) ?? []).sort((a, b) => b.out!.at - a.out!.at), [v]);
  const dflt = v?.legs.find((l) => l.side === "PUT" && l.otm === 0) ?? null;
  // seçim yoksa açık işlemin, o da yoksa son işlemin kontratı
  const auto = open ?? done[0] ?? dflt, shown = pick ?? (auto ? { side: auto.side, strike: auto.strike, occ: auto.occ } : null);
  const raw = usePremBars(shown?.side ?? "PUT", shown?.strike ?? null, shown?.occ ?? null), bars = useMemo(() => toBars(raw), [raw]);
  const marks = useMemo<OptMark[]>(() => (v?.trades ?? []).filter((t) => t.occ === shown?.occ).flatMap((t) => [...(t.part ? [] : [{ t: Math.floor(t.at / 60) * 60, buy: true, text: `AL ${f2(t.entry)}` }]), ...(t.out ? [{ t: Math.floor(t.out.at / 60) * 60, buy: false, text: `SAT ${f2(t.out.px)}` }] : [])]), [v, shown?.occ]);
  const w = v ? wordOf(v) : null, lv = open ? v?.live[open.id] : null, g = open && lv?.bid != null ? pctOf(open, lv.bid) : null;
  const today = done.reduce((a, t) => a + usdOf(t) - (v?.fee ?? 0) * 2 * t.qty, 0), stale = !!v?.rth && v.now - v.quoteAt > 20;

  return (
    <div className="mx-auto flex max-w-[1500px] flex-col gap-3 p-3 text-slate-200 md:p-4">
      <SessionGuard />
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c2635] pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[17px] font-semibold text-emerald-300">Opsiyon Şefi</h1>
          {v && <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[12.5px] text-emerald-200">v{v.version} · {v.versionDate.split("-").reverse().join(".")}</span>}
          <span className="rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 text-[12.5px] font-semibold text-sky-200">Simülasyon · canlı Tradier fiyatı</span>
          <nav className="flex gap-1" aria-label="Diğer sayfalar">{([["/admin/spyengine/v1", "SPY Engine"], ["/admin/hunter", "Hunter"], ["/admin/spyopsiyon", "SPY Opsiyon"]] as const).map(([h, n]) => <Link key={h} href={h} className="rounded-md border border-slate-600/60 px-2 py-0.5 text-[12.5px] text-slate-300 hover:bg-white/5">{n}</Link>)}</nav>
        </div>
        {v?.canWrite && <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-slate-300">
          <label className="flex items-center gap-1.5">Otomatik strike
            <select value={v.state.otm} disabled={busy} onChange={(e) => void act({ a: "otm", otm: Number(e.target.value) as 0 | 1 })} className="rounded border border-[#2a3648] bg-[#111827] px-1.5 py-1 text-[12.5px]"><option value={0}>ATM</option><option value={1}>OTM1</option></select></label>
          <label className="flex items-center gap-1.5">Kontrat
            <select value={v.state.qty} disabled={busy} onChange={(e) => void act({ a: "qty", qty: Number(e.target.value) })} className="rounded border border-[#2a3648] bg-[#111827] px-1.5 py-1 text-[12.5px]">{Array.from({ length: v.maxQty }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
          <button type="button" disabled={busy} onClick={() => void act({ a: "on", on: !v.state.on })} className={`${BTN} ${v.state.on ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200" : "border-slate-500 text-slate-200"}`}>{v.state.on ? "Otomasyon açık · durdur" : "Otomasyon kapalı · başlat"}</button>
        </div>}
      </header>

      {(note || err || v?.error || stale) && <p role="alert" className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200">{note ?? err ?? v?.error ?? "Canlı prim gelmiyor; son fiyatlar görünüyor"}</p>}
      {!v && !err && <p className="text-[13px] text-slate-400">Yükleniyor…</p>}

      {v && w && <>
        <section aria-label="Opsiyon Şefi kararı" className="flex flex-col gap-2.5 rounded-lg border border-sky-500/40 bg-[#0b1019] px-4 py-3">
          <p role="status" className={`text-[17px] font-semibold ${w.cls}`}>{w.step} · {w.text}</p>
          <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-[12.5px] text-slate-300">
            <span>SPY <b className="text-slate-100">{f2(v.spot)}</b></span>
            {v.read && <><span>VWAP {f2(v.read.vwap)}</span><span>EMA20 (1m) {f2(v.read.e20)}</span></>}
            {!open && v.rth && v.read && (["CALL", "PUT"] as const).map((s) => { const r = v.read!.sides[s]; return <span key={s} className="font-sans"><b className={sideCls(s)}>{s}</b> {r.wait ?? `${f2(r.need)} ${s === "CALL" ? "üstü" : "altı"} kapanış bekleniyor`}</span>; })}
          </div>
          {open && <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 rounded-md border border-[#1c2635] bg-black/30 px-3 py-2 text-[12.5px]">
            <b className={`text-[15px] ${sideCls(open.side)}`}>SPY {open.strike} {open.side} · {open.qty} kontrat</b>
            <span className="font-mono text-[15px]">{f2(open.entry)} → {f2(lv?.bid)}</span>
            {g != null && lv?.bid != null && <b className={`font-mono text-[19px] ${color(g)}`}>{pct1(g)} · {money((lv.bid - open.entry) * 100 * open.qty)}</b>}
            <span className="text-slate-400">{nyClock(open.at, true)} · satış tabanı {f2(lv?.out)}{open.stopPx != null ? ` · SPY sınırı ${f2(open.stopPx)}` : ""}</span>
          </div>}
          {v.canWrite && <div className="flex flex-wrap items-center gap-2">
            {v.legs.map((l) => <button key={`${l.side}${l.otm}`} type="button" disabled={busy || !!open || !v.rth || !l.ask} onClick={() => void act({ a: "buy", side: l.side, strike: l.strike })} className={`${BTN} ${l.side === "CALL" ? "border-emerald-500/70 bg-emerald-500/15 text-emerald-100" : "border-rose-500/70 bg-rose-500/15 text-rose-100"}`}>{l.side} al · {l.strike} {l.otm ? "OTM1" : "ATM"} · {f2(l.ask)}</button>)}
            <button type="button" disabled={busy || !open || open.qty >= v.maxQty} onClick={() => void act({ a: "add" })} className={`${BTN} border-sky-500/70 bg-sky-500/15 text-sky-100`}>+1 kontrat ekle</button>
            <button type="button" disabled={busy || !open || open.qty < 2} onClick={() => void act({ a: "half" })} className={`${BTN} border-amber-400/70 text-amber-100`}>Yarısını kapat</button>
            <button type="button" disabled={busy || !open} onClick={() => void act({ a: "close" })} className={`${BTN} border-rose-500/70 bg-rose-500/15 text-rose-100`}>Tüm pozisyonu kapat</button>
          </div>}
        </section>

        <section className={`${BOX} overflow-hidden`}>
          <div className="flex flex-wrap items-center gap-1.5 px-3 py-2">
            {pick && <button type="button" onClick={() => setPick(null)} className={`${BTN} border-slate-500 text-slate-200`}>Otomatik seç</button>}
            {v.legs.map((l) => <button key={l.occ} type="button" aria-pressed={shown?.occ === l.occ} onClick={() => setPick({ side: l.side, strike: l.strike, occ: l.occ })} className={`${BTN} ${shown?.occ === l.occ ? "border-sky-500/70 bg-sky-500/20 text-sky-100" : "border-[#2a3648] text-slate-300 hover:bg-white/5"}`}>{l.strike} {l.side}</button>)}
          </div>
          {shown && <OptChart bars={bars} sync={sync} marks={marks} viewKey={shown.occ} height={340} title={<b className="font-sans text-[12.5px] text-slate-100">SPY {shown.strike} {shown.side} primi · 1m</b>} label={`SPY ${shown.strike} ${shown.side} opsiyon primi, 1 dakikalık mumlar`} />}
        </section>

        <section className={`${BOX} overflow-x-auto`}>
          <h2 className="flex flex-wrap items-baseline gap-x-3 border-b border-[#1c2635] px-3 py-2 text-[13px] font-semibold text-slate-100">Bugün kapananlar{done.length > 0 && <span className="font-normal text-slate-400">net <b className={`font-mono ${color(today)}`}>{money(today)}</b></span>}</h2>
          {done.length ? <table className="w-full min-w-[820px] text-[12.5px] text-slate-300"><thead><tr className="text-left text-slate-400"><th className="px-3 py-1.5">Kontrat</th><th className="px-2">Giriş</th><th className="px-2">Çıkış</th><th className="px-2">Prim</th><th className="px-2">Sonuç</th><th className="px-2">En iyi</th><th className="px-2">Alış ve satış nedeni</th></tr></thead>
            <tbody>{done.map((t) => { const r = pctOf(t, t.out!.px); return <tr key={t.id} className="border-t border-[#151c28]">
              <td className={`px-3 py-1.5 font-semibold ${sideCls(t.side)}`}>{t.strike} {t.side} <span className="font-normal text-slate-400">{t.qty} adet</span></td><td className="px-2 font-mono">{nyClock(t.at, true)}</td><td className="px-2 font-mono">{nyClock(t.out!.at, true)}</td><td className="px-2 font-mono">{f2(t.entry)} → {f2(t.out!.px)}</td>
              <td className={`px-2 font-mono font-bold ${color(r)}`}>{pct1(r)} · {money(usdOf(t))}</td><td className="px-2 font-mono text-slate-400">{pct1(pctOf(t, t.hi))}</td><td className="px-2">{t.why}. <b className="text-slate-100">{t.out!.why}</b> {t.out!.text}</td></tr>; })}</tbody></table> : <p className="px-3 py-3 text-[12.5px] text-slate-400">Bugün kapanan işlem yok.</p>}
        </section>

        {v.days.length > 0 && <section className={`${BOX} overflow-x-auto`}>
          <h2 className="border-b border-[#1c2635] px-3 py-2 text-[13px] font-semibold text-slate-100">Günlük sonuçlar <span className="font-normal text-slate-400">toplam {v.account.n} işlem · net <b className={`font-mono ${color(v.account.net)}`}>{money(v.account.net)}</b></span></h2>
          <table className="w-full min-w-[420px] text-[12.5px] text-slate-300"><thead><tr className="text-left text-slate-400"><th className="px-3 py-1.5">Gün</th><th className="px-2">İşlem</th><th className="px-2">Kazanan</th><th className="px-2">Net</th></tr></thead><tbody>{v.days.slice(0, 30).map((d) => <tr key={d.date} className="border-t border-[#151c28]"><td className="px-3 py-1.5">{d.date.split("-").reverse().join(".")}</td><td className="px-2 font-mono">{d.n}</td><td className="px-2 font-mono">{d.win}</td><td className={`px-2 font-mono font-bold ${color(d.net)}`}>{money(d.net)}</td></tr>)}</tbody></table>
        </section>}

        <details className={`${BOX} px-3 py-2 text-[12.5px]`}><summary className="cursor-pointer text-[13px] font-semibold text-slate-100">Karar günlüğü</summary>
          <div className="mt-2 flex max-h-72 flex-col gap-1 overflow-y-auto">{[...v.log].reverse().map((l, i) => <div key={i} className="text-slate-300"><span className="mr-2 font-mono text-slate-400">{nyClock(l.t, true)}</span>{l.text}</div>)}{!v.log.length && <span className="text-slate-400">Henüz kayıt yok.</span>}</div></details>
        <details className={`${BOX} px-3 py-2 text-[12.5px]`}><summary className="cursor-pointer text-[13px] font-semibold text-slate-100">Kurallar</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-300">
            <li>Alış: 1m mum VWAP ve EMA20&apos;nin öbür tarafına geçer, son 5 kapanışı aşar; PUT için alçalan tepe, CALL için yükselen dip aranır. 15m yön ve hacim şartı yok.</li>
            <li>Kâr: +%20 görülünce en az +%12 kilitlenir. +%30&apos;dan sonra en iyi kârın %60&apos;ı korunur ve işlem taşınır.</li>
            <li>Zarar: prim −%30, SPY giriş yapısını bozarsa ya da 10 dakikada +%10 görülmezse satılır.</li>
            <li>Otomatik alış 09:40–15:00. 12:00&apos;ye kadar işlem açılmadıysa o gün otomatik alış yok. Aynı anda tek işlem.</li>
            <li>Elle alınan işlem de aynı kâr kilidi, stop ve süreyle izlenir; SPY sınırı yalnız otomatik alışta var.</li>
          </ul></details>
      </>}
    </div>
  );
}
