"use client";

/** ROBINHOOD — bağlantı, bakiye, açık pozisyonların canlı kâr/zararı ve emir geçmişi (/admin/robinhood). Yalnız izler: emir düğmesi yoktur. Engine, Şef ve Hunter'dan bağımsızdır. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import SessionGuard from "@/components/admin/spyengine/SessionGuard";
import OptChart, { createSync, type OptMark, type Sync } from "@/components/admin/spyopt/OptChart";
import { isOpenOrder, openPnl, STATES, type RhOption, type RhOrder, type RhStock, type RhView } from "@/lib/robinhood/calc";
import { nyClock, nyParts } from "@/lib/spyengine/core";

const API = "/api/admin/robinhood";
const dollars = (v: number | null | undefined) => (v == null ? "—" : `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const signed = (v: number | null | undefined) => (v == null ? "—" : `${v > 0.004 ? "+" : v < -0.004 ? "−" : ""}${dollars(Math.abs(v))}`);
const ratio = (v: number | null | undefined) => (v == null ? "" : `${v > 0 ? "+" : v < 0 ? "−" : ""}%${Math.abs(v * 100).toFixed(1).replace(".", ",")}`);
const tone = (v: number | null | undefined) => (v == null || Math.abs(v) < 0.005 ? "text-slate-300" : v > 0 ? "text-[#4ade80]" : "text-[#f87171]");
const px = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(2));
const day = (ymd: string) => ymd.slice(5).split("-").reverse().join(".");
const BTN = "rounded-md border px-3 py-1 text-[13px] disabled:opacity-50";
const TH = "px-2 py-1 text-left font-normal text-slate-500", TD = "px-2 py-1 whitespace-nowrap";

function Tile({ k, v, sub, cls = "text-slate-100" }: { k: string; v: string; sub?: string; cls?: string }) {
  return <div className="rounded-md border border-[#1c2635] bg-black px-3 py-2"><div className="text-[12.5px] text-slate-500">{k}</div><div className={`font-mono text-[17px] font-semibold ${cls}`}>{v}</div>{sub && <div className="text-[12.5px] text-slate-500">{sub}</div>}</div>;
}

async function act(a: "connect" | "disconnect"): Promise<{ url?: string }> {
  const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ a }) });
  const j = (await r.json().catch(() => null)) as { ok?: boolean; error?: string; url?: string } | null;
  if (!j?.ok) throw new Error(j?.error ?? `HTTP ${r.status}`);
  return j;
}

function OptionCard({ p, orders, sync, today }: { p: RhOption; orders: RhOrder[]; sync: Sync; today: string }) {
  const pnl = openPnl(p, p.mark), prev = p.prev, dayUsd = p.mark != null && prev != null ? (p.mark - prev) * p.qty * p.mult * (p.long ? 1 : -1) : null;
  const marks = useMemo<OptMark[]>(() => orders.flatMap((o) => (o.optId === p.id && o.filledAt != null && o.done > 0 ? [{ t: o.filledAt, buy: o.buy, text: `${o.buy ? "Alış" : "Satış"} ${o.done} × ${px(o.px)}`, label: `${o.done}×${px(o.px)}` }] : [])), [orders, p.id]);
  const lines = useMemo(() => (p.avg > 0 ? [{ px: p.avg, text: "maliyet" }] : []), [p.avg]);
  const name = `${p.sym} ${p.strike || "?"} ${p.side}`;
  return (
    <section className={`min-w-0 rounded-md border bg-black ${p.side === "CALL" ? "border-emerald-500/40" : "border-rose-500/40"}`} aria-label={name}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2">
        <div>
          <span className={`text-[17px] font-semibold ${p.side === "CALL" ? "text-emerald-300" : "text-rose-300"}`}>{name}</span>
          <span className="ml-2 text-[13px] text-slate-400">{p.expiry === today ? "bugün bitiyor" : `vade ${day(p.expiry)}`} · {p.qty} kontrat{p.long ? "" : " (satılmış)"}</span>
        </div>
        <div className={`font-mono text-[17px] font-semibold ${tone(pnl?.usd)}`}>{signed(pnl?.usd)} <span className="text-[13px]">{ratio(pnl?.pct)}</span></div>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 px-3 pb-2 font-mono text-[13px] text-slate-300">
        <span><span className="text-slate-500">Maliyet</span> {px(p.avg)}</span>
        <span><span className="text-slate-500">Şimdi</span> {px(p.mark)}</span>
        <span><span className="text-slate-500">Alış / Satış</span> {px(p.bid)} / {px(p.ask)}</span>
        <span><span className="text-slate-500">Değer</span> {dollars(p.mark == null ? null : p.mark * p.qty * p.mult)}</span>
        {dayUsd != null && p.openedAt != null && nyParts(p.openedAt).ymd !== today && <span><span className="text-slate-500">Bugün</span> <span className={tone(dayUsd)}>{signed(dayUsd)}</span></span>}
        {p.openedAt != null && <span><span className="text-slate-500">Açılış</span> {nyParts(p.openedAt).ymd === today ? "" : `${day(nyParts(p.openedAt).ymd)} `}{nyClock(p.openedAt)}</span>}
        {p.pendingSell > 0 && <span className="text-amber-300">{p.pendingSell} kontrat satış emrinde</span>}
      </div>
      <OptChart bars={p.bars} sync={sync} marks={marks} lines={lines} viewKey={`${p.id}|${today}`} title="1 dk prim" label={`${name} 1 dakikalık prim grafiği`} />
    </section>
  );
}

function Stocks({ rows }: { rows: RhStock[] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-[#1c2635] bg-black">
      <table className="w-full font-mono text-[13px]">
        <thead><tr>{["Hisse", "Adet", "Maliyet", "Şimdi", "Değer", "Bugün", "Kâr/Zarar"].map((h) => <th key={h} className={TH}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((s) => {
          const r = openPnl(s, s.px), d = s.px != null && s.prev != null ? (s.px - s.prev) * s.qty : null;
          return <tr key={s.sym} className="border-t border-[#151c28]"><td className={`${TD} font-semibold text-slate-100`}>{s.sym}</td><td className={TD}>{+s.qty.toFixed(4)}</td><td className={TD}>{px(s.avg)}</td><td className={TD}>{px(s.px)}</td><td className={TD}>{dollars(s.px == null ? null : s.px * s.qty)}</td><td className={`${TD} ${tone(d)}`}>{signed(d)}</td><td className={`${TD} ${tone(r?.usd)}`}>{signed(r?.usd)} {ratio(r?.pct)}</td></tr>;
        })}</tbody>
      </table>
    </div>
  );
}

function Orders({ rows, today }: { rows: RhOrder[]; today: string }) {
  if (!rows.length) return <p className="px-1 text-[13px] text-slate-500">Bu aralıkta opsiyon emri yok.</p>;
  return (
    <div className="overflow-x-auto rounded-md border border-[#1c2635] bg-black">
      <table className="w-full font-mono text-[13px]">
        <thead><tr>{["Saat", "Kontrat", "Yön", "Adet", "Fiyat", "Tutar", "Durum"].map((h) => <th key={h} className={TH}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((o) => {
          const d = nyParts(o.t).ymd, partial = o.done > 0 && o.done < o.qty;
          return (
            <tr key={o.id} className="border-t border-[#151c28]">
              <td className={TD}>{d === today ? "" : `${day(d)} `}{nyClock(o.t)}</td>
              <td className={`${TD} text-slate-100`}>{o.sym} {o.name}</td>
              <td className={`${TD} ${o.buy ? "text-sky-300" : "text-amber-300"}`}>{o.buy ? "Alış" : "Satış"}</td>
              <td className={TD}>{partial ? `${o.done}/${o.qty}` : o.qty}</td>
              <td className={TD}>{o.px == null ? (o.type === "market" ? "piyasa" : "—") : px(o.px)}</td>
              <td className={TD}>{dollars(o.usd)}</td>
              <td className={`${TD} ${isOpenOrder(o.state) ? "text-amber-300" : o.state === "filled" ? "text-slate-200" : "text-slate-500"}`}>{STATES[o.state] ?? o.state}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

const H2 = ({ children }: { children: React.ReactNode }) => <h2 className="mb-2 mt-4 px-1 text-[14px] font-semibold text-slate-200">{children}</h2>;

export default function RobinhoodPage() {
  const [v, setV] = useState<RhView | null>(null), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [acc, setAcc] = useState<string | null>(null), [days, setDays] = useState(1), [ask, setAsk] = useState(false), [back, setBack] = useState<string | null>(null);
  const [sync] = useState(createSync), seq = useRef(0);

  // Robinhood'dan dönüşte gelen hata bir kez gösterilir, adres temizlenir
  useEffect(() => {
    const h = new URLSearchParams(window.location.search).get("hata");
    if (!h) return;
    window.history.replaceState(null, "", window.location.pathname);
    const t = setTimeout(() => setBack(h.slice(0, 160)), 0);
    return () => clearTimeout(t);
  }, []);

  const load = useCallback(async (signal?: AbortSignal) => {
    const n = ++seq.current;
    try {
      const r = await fetch(`${API}?days=${days}${acc ? `&acc=${acc}` : ""}`, { cache: "no-store", signal }), j = (await r.json()) as RhView & { ok: boolean; error: string | null };
      if (n !== seq.current) return; // eski yanıt
      if (!j.ok) { setErr(j.error ?? `HTTP ${r.status}`); return; }
      setV(j); setErr(j.error);
    } catch (e) { if (n === seq.current && !signal?.aborted) setErr(e instanceof Error ? e.message : "Bağlantı koptu"); }
  }, [acc, days]);

  const on = v?.connected ?? false;
  useEffect(() => {
    const c = new AbortController();
    let t: ReturnType<typeof setTimeout>;
    const run = async () => {
      if (document.visibilityState === "visible") await load(c.signal);
      if (!c.signal.aborted) t = setTimeout(() => void run(), on ? 3000 : 15_000);
    };
    t = setTimeout(() => void run(), 0);
    return () => { clearTimeout(t); c.abort(); };
  }, [load, on]);

  const press = async (a: "connect" | "disconnect") => {
    setBusy(true); setBack(null);
    try {
      const j = await act(a);
      if (a === "connect" && j.url) { window.location.assign(j.url); return; }
      setAsk(false); setAcc(null); await load();
    } catch (e) { setBack(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };

  const today = v ? nyParts(v.now).ymd : "", opts = v?.options, orders = useMemo(() => v?.orders ?? [], [v]);
  const open = opts?.reduce<number | null>((s, p) => { const x = openPnl(p, p.mark); return s == null || !x ? null : s + x.usd; }, 0) ?? null;
  const cur = v?.accounts.find((a) => a.id === v.acc), stale = v != null && err != null, wait = acc != null && v?.acc !== acc;
  return (
    <div className="min-h-screen bg-[#0a0e17] p-2 text-slate-300">
      <SessionGuard />
      <header className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-[#1c2635] pb-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[17px] font-semibold text-sky-300">Robinhood</h1>
          <Link href="/admin/spyopsiyon" className="rounded-md border border-slate-600/60 px-2 py-0.5 text-[12.5px] text-slate-300 hover:bg-white/5">SPY Opsiyon</Link>
          {on && v && v.accounts.map((a) => (
            <button key={a.id} type="button" onClick={() => setAcc(a.id)} aria-pressed={(acc ?? v.acc) === a.id} className={`rounded-md border px-2 py-0.5 text-[12.5px] ${(acc ?? v.acc) === a.id ? "border-sky-400/60 bg-sky-400/10 text-sky-200" : "border-slate-600/60 text-slate-300 hover:bg-white/5"}`}>{a.name} ••{a.id}</button>
          ))}
        </div>
        {v && (
          <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
            <span className={!on ? "text-slate-500" : stale ? "text-amber-300" : "text-emerald-300"}>{!on ? "Bağlı değil" : stale ? "● Bağlı, veri gecikiyor" : "● Bağlı"}</span>
            {on && <span className="font-mono text-slate-500">{nyClock(v.now)} ET</span>}
            {on && !ask && <button type="button" onClick={() => setAsk(true)} className="rounded-md border border-slate-600/60 px-2 py-0.5 text-slate-300 hover:bg-white/5">Bağlantıyı kes</button>}
            {on && ask && <><button type="button" disabled={busy} onClick={() => void press("disconnect")} className="rounded-md border border-rose-500/60 px-2 py-0.5 text-rose-300">Evet, kes</button><button type="button" onClick={() => setAsk(false)} className="rounded-md border border-slate-600/60 px-2 py-0.5">Vazgeç</button></>}
          </div>
        )}
      </header>
      {(back ?? err) && <div role="alert" className="mb-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[13px] text-amber-200">{back ?? err}</div>}

      {!v && !err && <p className="px-1 text-[13px] text-slate-500">Yükleniyor…</p>}
      {v && !on && (
        <section className="mx-auto mt-10 max-w-md rounded-md border border-[#1c2635] bg-black p-5 text-center">
          <h2 className="text-[17px] font-semibold text-slate-100">Robinhood hesabını bağla</h2>
          <p className="mt-2 text-[13px] text-slate-400">Giriş ve izin Robinhood&apos;un kendi sayfasında yapılır. Şifren bu siteye gelmez. Bu sayfa yalnız izler, emir göndermez.</p>
          <button type="button" disabled={busy} onClick={() => void press("connect")} className={`${BTN} mt-4 border-emerald-500/60 bg-emerald-500/10 text-emerald-200`}>{busy ? "Açılıyor…" : "Robinhood'a bağlan"}</button>
        </section>
      )}
      {v && on && (
        <div className={wait ? "opacity-50" : ""}>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
            <Tile k="Hesap değeri" v={dollars(v.balance?.total)} />
            <Tile k="Alım gücü" v={dollars(v.balance?.power)} sub={v.balance ? `nakit ${dollars(v.balance.cash)}` : undefined} />
            <Tile k="Açık opsiyon kâr/zararı" v={signed(open)} cls={tone(open)} />
            <Tile k="Bugün kapanan kâr/zarar" v={signed(v.day?.pnl)} sub={v.day ? `${v.day.trades} kapanış` : undefined} cls={tone(v.day?.pnl)} />
            <Tile k="Ajan emirleri" v={!cur?.agentic ? "Kapalı" : v.approval == null ? "—" : v.approval ? "Onaylı" : "Onaysız"} sub={!cur?.agentic ? "bu hesap yalnız izlenir" : v.approval == null ? undefined : v.approval ? "her emir Robinhood uygulamasında onay ister" : "Robinhood uygulamasında onay istenmez"} />
          </div>
          <H2>Açık opsiyonlar</H2>
          {!opts ? <p className="px-1 text-[13px] text-slate-500">Pozisyonlar okunamadı.</p> : !opts.length ? <p className="px-1 text-[13px] text-slate-500">Açık opsiyon yok.</p>
            : <div className={`grid gap-2 ${opts.length > 1 ? "lg:grid-cols-2" : ""}`}>{opts.map((p) => <OptionCard key={`${p.id}${p.long}`} p={p} orders={orders} sync={sync} today={today} />)}</div>}
          {!!v.stocks?.length && <><H2>Hisseler</H2><Stocks rows={v.stocks} /></>}
          <div className="flex flex-wrap items-end justify-between gap-2"><H2>Opsiyon emirleri</H2>
            <div className="mb-2 flex gap-1">{([[1, "Bugün"], [7, "7 gün"], [30, "30 gün"]] as const).map(([n, t]) => <button key={n} type="button" onClick={() => setDays(n)} aria-pressed={days === n} className={`rounded-md border px-2 py-0.5 text-[12.5px] ${days === n ? "border-sky-400/60 text-sky-200" : "border-slate-600/60 text-slate-400"}`}>{t}</button>)}</div>
          </div>
          {v.orders ? <Orders rows={v.orders} today={today} /> : <p className="px-1 text-[13px] text-slate-500">Emirler okunamadı.</p>}
        </div>
      )}
    </div>
  );
}
