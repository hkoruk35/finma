"use client";

/**
 * v3.82 (2026-12-26, kullanıcı talebi) — HESAPLAR: Genel · 1 Boga Simülasyon · 2 Sandbox · 3 Gerçek Hesap, tek bölümde sekmeler (yalnız "admin", yalnız SPY).
 *  Boga simülasyonu: BOGA Şef'in tetikleri, canlı Tradier fiyatı; adet, kâr hedefi ve kâr koruma seçilir, elle al/sat yapılır (v3.84, emir gitmez). Sandbox: sanal para, eski hâliyle.
 *  Gerçek hesap: kontrat sayısı ve kâr hedefi seçilir (v3.87), kâr koruma Şef'te (v3.92), tek düğmeyle açılır/kapanır; alış ve satışı Şef yönetir. Kapalıyken hiçbir işlem izlenmez.
 *  Üç hesap aynı defterle raporlanır (lib/spyengine/ledger.ts); paraları birbirine EKLENMEZ.
 */
import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { nyClock } from "@/lib/spyengine/core";
import type { AccountsView } from "@/lib/spyengine/accountsStore";
import { avgBuy, avgSell, boughtN, broken, closed, costOf, ledgerStat, leftN, netOf, peakCapital, periods, soldN, type Account, type LTrade } from "@/lib/spyengine/ledger";
import { LIVE_MAX_QTY } from "@/lib/spyengine/orderDesk";
import { FOLLOW_CFG } from "@/lib/spyengine/follow";
import { SIM_MAX_QTY, SIM_TPS, type SimAction } from "@/lib/spyengine/simRules";
import { usePersistedState } from "@/lib/spyengine/usePersistedState";
import { AutoPanel, Balances, type Desk, DeskPositions, LiveBoard, ManualBar, Sure, type SysRow, TradierTab, useOrderDesk } from "./OrderDesk";
import PnlBars from "./PnlBars";
import { sumDays, useSideAccounts, type SideKey, type SideState } from "./useSideAccounts";
import Link from "next/link";

export type AccTab = "genel" | Account;
const TABS: [AccTab, string][] = [["genel", "Genel"], ["boga", "1 · Boga Simülasyon"], ["sandbox", "2 · Sandbox"], ["live", "3 · Gerçek Hesap"]];
const ACC: Record<Account, { name: string; money: string; cls: string }> = {
  boga: { name: "Boga Simülasyon", money: "canlı Tradier fiyatı, emir gitmez", cls: "border-sky-500/50" },
  sandbox: { name: "Sandbox", money: "sanal para, fiyatlar 15 dk gecikmeli", cls: "border-violet-400/50" },
  live: { name: "Gerçek Hesap", money: "GERÇEK PARA", cls: "border-rose-400/60" },
};
const usd = (v: number) => `$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const sgn = (v: number) => `${v < 0 ? "−" : "+"}${usd(v)}`;
const pct = (v: number) => `${v < 0 ? "−" : "+"}%${Math.abs(v * 100).toFixed(1).replace(".", ",")}`;
const tone = (v: number | null) => (v == null || Math.abs(v) < 0.005 ? "text-slate-200" : v > 0 ? "text-emerald-300" : "text-rose-300");
const dmy = (d: string) => d.split("-").reverse().join(".");
const AY = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
const perName = (k: string) => (k.length === 7 ? `${AY[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}` : dmy(k));
const nameOf = (t: LTrade) => `${t.strike}${t.side === "CALL" ? "C" : "P"} ${t.expiry.slice(8)}.${t.expiry.slice(5, 7)}`;
const BTN = "rounded border px-2.5 py-1 text-[12.5px] font-semibold disabled:opacity-40";
const PLAIN = "border-[#2a3648] bg-[#0f1623] text-slate-200 hover:border-slate-400";
const TH = "whitespace-nowrap px-2 py-1 text-right font-semibold text-slate-400 first:text-left";
const TD = "whitespace-nowrap px-2 py-1.5 text-right font-mono first:text-left";
const API = "/api/admin/spyengine/v2/accounts";

/** ilk açılışta bütün geçmiş, sonra yalnız bugün yenilenir */
function useAccounts(enabled: boolean) {
  const [past, setPast] = useState<AccountsView | null>(null);
  const [cur, setCur] = useState<AccountsView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [n, setN] = useState(0);
  const day = cur?.today ?? null, pastDay = past?.today ?? null, live = !!cur?.boga.live;
  useEffect(() => {
    if (!enabled) return;
    let alive = true, busy = false;
    const load = async (all: boolean) => {
      if (busy) return;
      busy = true;
      try {
        const j = await (await fetch(`${API}${all ? "?past=1" : ""}`, { credentials: "include", cache: "no-store" })).json();
        if (!alive) return;
        if (!j.ok) { setErr(j.error ?? "Hesaplar okunamadı"); return; }
        setErr(null); setCur(j as AccountsView); if (all) setPast(j as AccountsView);
      } catch { if (alive) setErr("Bağlantı yok, yeniden deneniyor"); } finally { busy = false; }
    };
    const need = pastDay == null || (day != null && pastDay !== day);
    if (need) void load(true);
    const id = setInterval(() => { if (document.visibilityState === "visible") void load(need); }, live ? 4000 : 30_000);
    return () => { alive = false; clearInterval(id); };
  }, [enabled, day, pastDay, live, n]);
  const v = useMemo(() => {
    if (!past || !cur) return null;
    const mix = (k: Account) => { const now = cur[k].trades.filter((t) => t.date === cur.today); return [...past[k].trades.filter((t) => t.date !== cur.today), ...now]; };
    return { ...cur, boga: { ...cur.boga, trades: mix("boga") }, sandbox: { ...cur.sandbox, trades: mix("sandbox") }, live: { ...cur.live, trades: mix("live") } };
  }, [past, cur]);
  /** simülasyon ayarı ya da elle işlem; hata metni döner */
  const post = useCallback(async (body: object): Promise<string | null> => {
    try {
      const j = await (await fetch(API, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
      if (!j.ok) return j.error ?? "İşlem yapılamadı";
      setCur(j as AccountsView); setN((x) => x + 1);
      return null;
    } catch { return "Sunucudan yanıt gelmedi. Yeniden basmadan önce listeye bak."; }
  }, []);
  return { v, err, post };
}
type View = NonNullable<ReturnType<typeof useAccounts>["v"]>;

function Stat({ k, v, c, sub }: { k: string; v: string; c?: string; sub?: string }) {
  return <div><div className="text-[12.5px] text-slate-400">{k}</div><div className={`font-mono text-[16px] font-bold ${c ?? "text-slate-100"}`}>{v}</div>{sub && <div className="text-[11.5px] text-slate-500">{sub}</div>}</div>;
}

function TradeTable({ ts, bids, today }: { ts: LTrade[]; /** açık kontratların şu anki alış fiyatı; yoksa açık sonuç yazılmaz */ bids: Record<string, number | null> | null; today: string }) {
  const list = (fs: LTrade["buys"]) => fs.map((x, i) => <span key={i} className="block">{nyClock(x.t, true)} · {x.n} × ${x.px.toFixed(2)}{x.why ? <span className="font-sans text-slate-500"> {x.why}</span> : null}</span>);
  return (
    <div className="overflow-x-auto rounded-md border border-[#1c2635]">
      <table className="w-full min-w-[820px] text-[12.5px] text-slate-200">
        <thead className="bg-[#0f1623]"><tr><th className={TH}>Tetik</th><th className={TH}>Kontrat</th><th className={`${TH} !text-left`}>Alış kademeleri</th><th className={`${TH} !text-left`}>Satış kademeleri</th><th className={TH}>Ort. alış → satış</th><th className={TH}>Elde</th><th className={TH}>Sermaye</th><th className={TH}>Net sonuç</th></tr></thead>
        <tbody>{ts.map((t) => {
          const net = t.buys.length ? netOf(t, bids?.[t.occ]) : null, bad = broken(t, today);
          return (
            <tr key={t.id} className="border-t border-[#1c2635] align-top">
              <td className={TD}>{t.date !== today && <span className="text-slate-500">{dmy(t.date).slice(0, 5)} </span>}{nyClock(t.at)} <b className={t.side === "CALL" ? "text-emerald-300" : "text-rose-300"}>{t.side}</b></td>
              <td className={TD}>{nameOf(t)}{t.manual && <span className="ml-1 font-sans text-slate-500">elle</span>}</td>
              {t.buys.length ? <>
                <td className={`${TD} !text-left`}>{list(t.buys)}</td>
                <td className={`${TD} !text-left`}>{t.sells.length ? list(t.sells) : <span className="font-sans text-slate-500">henüz yok</span>}</td>
                <td className={TD}>${avgBuy(t).toFixed(2)} → {soldN(t) ? `$${avgSell(t).toFixed(2)}` : "—"}</td>
                <td className={TD}>{leftN(t)}/{boughtN(t)}</td>
                <td className={TD}>{usd(costOf(t))}</td>
                <td className={`${TD} font-bold ${tone(bad ? null : net)}`}>{bad ? <span className="font-sans font-normal text-amber-200">sonucu eksik, sayılmaz</span> : net == null ? "açık" : <>{sgn(net)} <span className="font-normal">({pct(net / costOf(t))})</span>{leftN(t) > 0 && <span className="block font-sans text-[11.5px] font-normal text-sky-200">açık, canlı</span>}</>}</td>
              </> : <td colSpan={6} className="px-2 py-1.5 text-slate-400">{t.pass ? `Alınmadı: ${t.pass}` : "Alış bekleniyor"}</td>}
            </tr>);
        })}</tbody>
      </table>
    </div>
  );
}

/** günlük / aylık döküm; `capital` verilirse (simülasyon) dönem başı ve sonu sermayesi de yazılır */
function PeriodTable({ ts, len, capital }: { ts: LTrade[]; len: 10 | 7; capital: number | null }) {
  const ps = periods(ts, len, capital);
  if (!ps.length) return <Empty />;
  return (
    <div className="flex flex-col gap-2">
      <PnlBars items={ps.slice(-30).map((p) => ({ key: p.key, label: len === 7 ? AY[Number(p.key.slice(5)) - 1].slice(0, 3) : `${p.key.slice(8)}.${p.key.slice(5, 7)}`, a: p.stat.net, title: `${perName(p.key)}: ${sgn(p.stat.net)}, ${p.stat.n} işlem` }))} aLabel="Net sonuç, $" cumulative />
      <div className="overflow-x-auto rounded-md border border-[#1c2635]">
        <table className="w-full min-w-[760px] text-[12.5px] text-slate-200">
          <thead className="bg-[#0f1623]"><tr><th className={TH}>{len === 7 ? "Ay" : "Gün"}</th>{capital != null && <th className={TH}>Başlangıç sermayesi</th>}<th className={TH}>İşlem</th><th className={TH}>Kazanan</th>{len === 7 && <th className={TH}>Artı gün</th>}<th className={TH}>Kontrat</th><th className={TH} title="Aynı anda pozisyonda duran en yüksek tutar">En çok kullanılan</th><th className={TH}>Ücret</th><th className={TH}>Net sonuç</th><th className={TH}>{capital != null ? "Sermayeye göre" : "Alışlara göre"}</th>{capital != null && <th className={TH}>Bitiş sermayesi</th>}</tr></thead>
          <tbody>{ps.slice().reverse().map((p) => {
            const r = p.from != null ? (p.from > 0 ? p.stat.net / p.from : null) : p.stat.ret;
            return (
              <tr key={p.key} className="border-t border-[#1c2635]">
                <td className={TD}>{perName(p.key)}</td>{p.from != null && <td className={TD}>{usd(p.from)}</td>}
                <td className={TD}>{p.stat.n}</td><td className={TD}>{p.stat.n ? `${p.stat.win}/${p.stat.n}` : "—"}</td>{len === 7 && <td className={TD}>{p.winDays}/{p.days}</td>}
                <td className={TD}>{p.stat.ctr}</td><td className={`${TD} ${p.from != null && p.peak > p.from ? "text-amber-200" : ""}`}>{usd(p.peak)}{p.from != null && p.peak > p.from ? " ⚠" : ""}</td><td className={TD}>{usd(p.stat.fee)}</td>
                <td className={`${TD} font-bold ${tone(p.stat.net)}`}>{sgn(p.stat.net)}</td><td className={`${TD} ${tone(r)}`}>{r == null ? "—" : pct(r)}</td>{p.to != null && <td className={TD}>{usd(p.to)}</td>}
              </tr>);
          })}</tbody>
        </table>
      </div>
      {capital != null && ps.some((p) => p.from != null && p.peak > p.from) && <p className="text-[12.5px] text-amber-200">⚠ O gün alınan adetler eldeki sermayeyi aştı; gerçekte bu kadar kontrat alınamazdı.</p>}
    </div>
  );
}
const Empty = ({ text = "Henüz kapanan işlem yok." }: { text?: string }) => <div className="rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-3 text-[12.5px] text-slate-400">{text}</div>;

/** hesabın raporu: Bugün · Günlük · Aylık · Bütün işlemler */
function Report({ ts, today, capital, bids, fee, hideToday }: { ts: LTrade[]; today: string; capital: number | null; bids: Record<string, number | null> | null; fee: number; hideToday?: boolean }) {
  const [tab, setTab] = useState<"bugun" | "gun" | "ay" | "hepsi">(hideToday ? "gun" : "bugun");
  const s = ledgerStat(ts), now = ts.filter((t) => t.date === today).sort((a, b) => b.at - a.at), all = ts.slice().sort((a, b) => b.at - a.at);
  const tabs = ([["bugun", `Bugün (${now.length})`], ["gun", "Günlük"], ["ay", "Aylık"], ["hepsi", "Bütün işlemler"]] as const).filter(([k]) => !hideToday || k !== "bugun");
  return (
    <section className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-2 sm:flex sm:flex-wrap">
        <Stat k="Toplam net" v={s.n ? sgn(s.net) : "—"} c={tone(s.n ? s.net : null)} />
        <Stat k="Kapanan işlem" v={String(s.n)} />
        <Stat k="Kazanan" v={s.n ? `%${Math.round((100 * s.win) / s.n)}` : "—"} />
        <Stat k="Ort. kazanç" v={s.avgWin == null ? "—" : sgn(s.avgWin)} c="text-emerald-300" />
        <Stat k="Ort. kayıp" v={s.avgLoss == null ? "—" : sgn(s.avgLoss)} c="text-rose-300" />
        <Stat k="En derin düşüş" v={s.n ? usd(s.maxDd) : "—"} />
        <Stat k="Ücretler" v={usd(s.fee)} />
      </div>
      <div role="tablist" aria-label="Rapor" className="flex flex-wrap gap-1.5">{tabs.map(([k, t]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`${BTN} ${tab === k ? "border-sky-400 bg-sky-500/20 text-sky-100" : PLAIN}`}>{t}</button>)}</div>
      {tab === "bugun" ? (now.length ? <TradeTable ts={now} bids={bids} today={today} /> : <Empty text="Bugün işlem yok." />)
        : tab === "gun" ? <PeriodTable ts={ts} len={10} capital={capital} /> : tab === "ay" ? <PeriodTable ts={ts} len={7} capital={capital} />
          : all.length ? <TradeTable ts={all.slice(0, 200)} bids={bids} today={today} /> : <Empty />}
      <p className="text-[11.5px] leading-snug text-slate-500">Net sonuç, kontrat ve yön başına ${fee.toFixed(2)} ücret varsayımı düşülmüş hâlidir. Yalnız tamamı satılmış işlemler sayılır.</p>
    </section>
  );
}

const openNet = (ts: LTrade[], bids: Record<string, number | null> | null) => { const o = ts.filter((t) => t.buys.length && !t.done); let v: number | null = 0; for (const t of o) { const n = netOf(t, bids?.[t.occ]); v = n == null || v == null ? null : v + n; } return { n: o.length, v }; };

/** v3.96: Opsiyon Şefi ve Hunter kartları; tıklayınca kendi sayfası açılır. Başlangıç sermayesi Boga Simülasyon ile aynı varsayım. */
const SIDE: Record<SideKey, { name: string; cls: string }> = { opsefi: { name: "Opsiyon Şefi", cls: "border-amber-400/50" }, hunter: { name: "Hunter", cls: "border-emerald-400/50" } };
function SideCard({ k, s, today, capital }: { k: SideKey; s: SideState[SideKey]; today: string; capital: number }) {
  const box = `flex flex-1 flex-col gap-2 rounded-md border bg-[#0b1019] px-3 py-2.5 text-left ${SIDE[k].cls}`;
  if (!s || s === "hata") return <div className={box}><b className="text-[14px] text-slate-100">{SIDE[k].name}</b><span className="text-[12.5px] text-slate-400">{s ? "Kayıt okunamadı, yeniden deneniyor" : "Yükleniyor…"}</span></div>;
  const day = sumDays(s, today), mon = sumDays(s, today.slice(0, 7)), all = sumDays(s, "");
  return (
    <Link href={s.href} className={`${box} hover:bg-[#0f1623]`}>
      <span className="flex flex-wrap items-center gap-2"><b className="text-[14px] text-slate-100">{s.name}</b><span className={`rounded border px-1.5 py-0.5 text-[11.5px] font-bold ${s.on ? "border-emerald-400 bg-emerald-500/20 text-emerald-100" : "border-[#2a3648] text-slate-400"}`}>{s.on ? "OTOMASYON AÇIK" : "OTOMASYON KAPALI"}</span></span>
      <span className="text-[12.5px] text-slate-400">{s.real ? "GERÇEK PARA" : "canlı Tradier fiyatı, emir gitmez"} · sayfayı aç →</span>
      <span className="grid grid-cols-2 gap-x-4 gap-y-2">
        <Stat k={s.real ? "Bakiye" : "Sermaye"} v={s.real ? "—" : usd(capital + all.net)} sub={s.real ? "Gerçek Hesap kartında" : undefined} />
        <Stat k="Bugün net" v={day.n ? sgn(day.net) : "—"} c={tone(day.n ? day.net : null)} sub={s.openN ? `${s.openN} açık${s.openNet != null ? `, ${sgn(s.openNet)}` : ""}` : `${day.n} işlem`} />
        <Stat k="Bu ay net" v={mon.n ? sgn(mon.net) : "—"} c={tone(mon.n ? mon.net : null)} sub={`${mon.n} işlem`} />
        <Stat k="Toplam net" v={all.n ? sgn(all.net) : "—"} c={tone(all.n ? all.net : null)} sub={all.n ? `${all.win}/${all.n} kazanan` : "kayıt yok"} />
      </span>
    </Link>
  );
}

function Overview({ v, live, sandbox, go }: { v: View; live: Desk; sandbox: Desk; go: (t: AccTab) => void }) {
  const month = v.today.slice(0, 7), side = useSideAccounts(), sideDays = (k: SideKey) => { const s = side[k]; return s && s !== "hata" ? s.days : {}; };
  const card = (k: Account, state: { text: string; on: boolean }, balance: string, balLabel: string) => {
    const ts = v[k].trades, bids = k === "boga" ? v.boga.bids : null, day = ledgerStat(ts.filter((t) => t.date === v.today)), mon = ledgerStat(ts.filter((t) => t.date.startsWith(month))), all = ledgerStat(ts), op = openNet(ts.filter((t) => t.date === v.today), bids);
    return (
      <button key={k} type="button" onClick={() => go(k)} className={`flex flex-1 flex-col gap-2 rounded-md border bg-[#0b1019] px-3 py-2.5 text-left hover:bg-[#0f1623] ${ACC[k].cls}`}>
        <span className="flex flex-wrap items-center gap-2"><b className="text-[14px] text-slate-100">{ACC[k].name}</b><span className={`rounded border px-1.5 py-0.5 text-[11.5px] font-bold ${state.on ? "border-emerald-400 bg-emerald-500/20 text-emerald-100" : "border-[#2a3648] text-slate-400"}`}>{state.text}</span></span>
        <span className="text-[12.5px] text-slate-400">{ACC[k].money}</span>
        <span className="grid grid-cols-2 gap-x-4 gap-y-2">
          <Stat k={balLabel} v={balance} />
          <Stat k="Bugün net" v={day.n ? sgn(day.net) : "—"} c={tone(day.n ? day.net : null)} sub={op.n ? `${op.n} açık${op.v != null ? `, ${sgn(op.v)}` : ""}` : `${day.n} işlem`} />
          <Stat k="Bu ay net" v={mon.n ? sgn(mon.net) : "—"} c={tone(mon.n ? mon.net : null)} sub={`${mon.n} işlem`} />
          <Stat k="Toplam net" v={all.n ? sgn(all.net) : "—"} c={tone(all.n ? all.net : null)} sub={all.n ? `${all.win}/${all.n} kazanan` : "kayıt yok"} />
        </span>
      </button>);
  };
  const lb = live.state?.balances?.live, sb = (sandbox.state?.balances ?? live.state?.balances)?.sandbox, lOpen = live.state?.tickets.some((t) => !t.done && !(t.add && !t.auto?.t0));
  const days = [...new Set((["boga", "sandbox", "live"] as const).flatMap((k) => v[k].trades.filter(closed).map((t) => t.date)).concat(Object.keys(sideDays("opsefi")), Object.keys(sideDays("hunter"))))].sort().reverse().slice(0, 15);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 lg:flex-row">
        {card("boga", { text: v.boga.live ? "ÇALIŞIYOR" : "SEANS KAPALI", on: v.boga.live }, usd(v.boga.capital + ledgerStat(v.boga.trades).net), "Sermaye")}
        {card("sandbox", { text: v.sandbox.on ? "OTOMASYON AÇIK" : "OTOMASYON KAPALI", on: v.sandbox.on }, sb ? usd(sb.equity) : "—", "Bakiye")}
        {card("live", { text: v.live.on ? "AÇIK" : lOpen ? "KAPANIYOR" : "KAPALI", on: v.live.on }, lb ? usd(lb.equity) : "—", "Bakiye")}
      </div>
      <div className="flex flex-col gap-2 lg:flex-row">{(["opsefi", "hunter"] as const).map((k) => <SideCard key={k} k={k} s={side[k]} today={v.today} capital={v.boga.capital} />)}</div>
      {days.length > 0 ? (
        <div className="overflow-x-auto rounded-md border border-[#1c2635]">
          <table className="w-full min-w-[760px] text-[12.5px] text-slate-200">
            <thead className="bg-[#0f1623]"><tr><th className={TH}>Gün</th>{(["boga", "sandbox", "live"] as const).map((k) => <th key={k} className={TH}>{ACC[k].name}</th>)}{(["opsefi", "hunter"] as const).map((k) => <th key={k} className={TH}>{SIDE[k].name}</th>)}</tr></thead>
            <tbody>{days.map((d) => <tr key={d} className="border-t border-[#1c2635]"><td className={TD}>{dmy(d)}</td>{(["boga", "sandbox", "live"] as const).map((k) => { const s = ledgerStat(v[k].trades.filter((t) => t.date === d)); return <td key={k} className={`${TD} ${tone(s.n ? s.net : null)}`}>{s.n ? <><b>{sgn(s.net)}</b> <span className="text-slate-500">{s.win}/{s.n}</span></> : "—"}</td>; })}{(["opsefi", "hunter"] as const).map((k) => { const s = sideDays(k)[d]; return <td key={k} className={`${TD} ${tone(s ? s.net : null)}`}>{s ? <><b>{sgn(s.net)}</b> <span className="text-slate-500">{s.win}/{s.n}</span></> : "—"}</td>; })}</tr>)}</tbody>
          </table>
        </div>
      ) : <Empty />}
      <p className="text-[11.5px] leading-snug text-slate-500">Hesaplar ayrıdır, sonuçları toplanmaz. Sandbox fiyatları 15 dakika gecikmeli olduğu için aynı işlemde Boga Simülasyon ile farklı sonuç verebilir.</p>
    </div>
  );
}

/** v3.87: kâr hedefi ve kâr koruma seçenekleri — simülasyon ve gerçek hesap ortak */
function SaleOptions({ tp, lock, busy, set }: { tp: number | null; /** yok = koruma seçilmez, Şef'inki geçerli */ lock?: readonly number[]; busy: boolean; set: (x: { tp?: number | null; lock?: number[] }) => void }) {
  const pick = (on: boolean) => `${BTN} ${on ? "border-sky-400 bg-sky-500/20 text-sky-100" : PLAIN}`;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Kâr hedefi">
        <span className="w-[96px] text-[12.5px] text-slate-400">Kâr hedefi</span>
        <button type="button" aria-pressed={tp == null} disabled={busy} onClick={() => set({ tp: null })} className={pick(tp == null)}>Şef karar versin</button>
        {SIM_TPS.map((x) => <button key={x} type="button" aria-pressed={tp === x} disabled={busy} onClick={() => set({ tp: x })} className={pick(tp === x)}>+%{Math.round(x * 100)}</button>)}
      </div>
      {lock ? <div className="flex flex-wrap items-center gap-2">
        <span className="w-[96px] text-[12.5px] text-slate-400" title="+%5 gören işlem korunur: 10 dk yeni tepe gelmez ve kâr geri verilirse ya da 15m trend bozulup 1m mum ters kapanırsa kârdayken satılır (15m trend sürüyorsa 1 kontrat taşınır). 20 dk dolunca 15m trend yoksa kapatılır.">Kâr koruma</span>
        <button type="button" aria-pressed={!lock.length} disabled={busy} onClick={() => set({ lock: [] })} className={pick(!lock.length)}>Kapalı</button>
        {FOLLOW_CFG.lock.map(([a, c]) => { const on = lock.includes(a); return <button key={a} type="button" aria-pressed={on} disabled={busy} onClick={() => set({ lock: on ? lock.filter((x) => x !== a) : [...lock, a] })} className={pick(on)} title={`Kazanç +%${Math.round(a * 100)} gördükten sonra +%${Math.round(c * 100)}'e düşerse satar`}>{on ? "✓ " : ""}+%{Math.round(a * 100)} → +%{Math.round(c * 100)}</button>; })}
        <button type="button" disabled={busy || lock.length === FOLLOW_CFG.lock.length} onClick={() => set({ lock: FOLLOW_CFG.lock.map(([a]) => a) })} className={`${BTN} ${PLAIN}`}>Hepsini aç</button>
        <span className="w-full text-[12.5px] text-slate-400">İlk sayı görülen en iyi kazanç, ikincisi korunan kazanç. Prim 10 dk yeni tepe yapmaz ve korunan kazanca inerse kârdayken satılır; tepeye yakın kalırsa taşınır.</span>
      </div> : <div className="text-[12.5px] leading-snug text-slate-300"><b>Kâr koruma Şef&apos;te, her zaman açık:</b> +%5 gören işlem korunur: 10 dk yeni tepe gelmez ve kâr geri verilirse ya da 15m trend bozulup 1m mum ters kapanırsa kârdayken satılır (15m trend sürüyorsa 1 kontrat taşınır). 20 dk dolunca 15m trend yoksa kapatılır.</div>}
    </>
  );
}

/** v3.84: adet, kâr hedefi, kâr koruma ve elle işlem — yalnız simülasyon */
function SimControls({ b, day, post }: { b: View["boga"]; day: LTrade[]; post: (x: object) => Promise<string | null> }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [fixed, setFixed] = useState(b.qty ?? 1);
  const act = async (x: SimAction | object) => { setBusy(true); setMsg(await post(x)); setBusy(false); };
  const open = day.filter((t) => t.buys.length && !t.done).sort((a, c) => c.at - a.at), wait = day.some((t) => !t.buys.length && !t.done), last = open[0], n = b.qty ?? 1;
  const pick = (on: boolean) => `${BTN} ${on ? "border-sky-400 bg-sky-500/20 text-sky-100" : PLAIN}`, has = (s: string) => open.some((t) => t.side === s);
  const buy = (side: "CALL" | "PUT") => <button type="button" disabled={busy || !b.open || has(side)} onClick={() => void act({ a: "buy", side })} className={`${BTN} ${side === "CALL" ? "border-emerald-500/70 bg-emerald-500/15 text-emerald-100" : "border-rose-500/70 bg-rose-500/15 text-rose-100"}`}>{side} al · {n} ATM</button>;
  return (
    <section aria-label="Simülasyon ayarları" className="flex flex-col gap-2.5 rounded-md border border-[#2a3648] bg-[#0b1019] px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Kontrat sayısı">
        <span className="w-[96px] text-[12.5px] text-slate-400">Kontrat</span>
        <button type="button" aria-pressed={b.qty != null} disabled={busy} onClick={() => void act({ qty: fixed })} className={pick(b.qty != null)}>Sabit {fixed} kontrat</button>
        <select aria-label="Sabit kontrat sayısı" value={fixed} disabled={busy} onChange={(e) => { const x = Number(e.target.value); setFixed(x); void act({ qty: x }); }} className="rounded border border-[#2a3648] bg-[#111827] px-1.5 py-1 font-mono text-[14px] font-bold text-white disabled:opacity-50">{Array.from({ length: SIM_MAX_QTY }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select>
        <button type="button" aria-pressed={b.qty == null} disabled={busy} onClick={() => void act({ qty: null })} className={pick(b.qty == null)}>Motorun önerdiği adet</button>
      </div>
      <SaleOptions tp={b.tp} lock={b.lock} busy={busy} set={(x) => void act(x)} />
      <div className="flex flex-wrap items-center gap-2 border-t border-[#1c2635] pt-2.5">
        {buy("CALL")}{buy("PUT")}
        <button type="button" disabled={busy || !b.open || !last || leftN(last) >= SIM_MAX_QTY} onClick={() => { if (last) void act({ a: "add", id: last.id }); }} className={`${BTN} border-sky-500/70 bg-sky-500/15 text-sky-100`}>+1 kontrat ekle{open.length > 1 ? ` (${last.side} ${last.strike})` : ""}</button>
        <button type="button" disabled={busy || !b.open || !open.some((t) => leftN(t) > 1)} onClick={() => void act({ a: "half" })} className={`${BTN} border-amber-400/70 bg-amber-500/10 text-amber-100`}>Yarısını kapat</button>
        <button type="button" disabled={busy || !b.open || !(open.length || wait)} onClick={() => void act({ a: "closeAll" })} className={`${BTN} border-rose-400 bg-rose-600/30 text-rose-50`}>Tüm pozisyonları kapat{open.length ? ` (${open.length})` : ""}</button>
        {busy && <span className="text-[12.5px] text-slate-400">işleniyor…</span>}
        {!b.open && <span className="text-[12.5px] text-slate-500">Düğmeler seans içinde açılır.</span>}
      </div>
      {msg && <div role="alert" className="text-[12.5px] font-semibold text-rose-300">{msg}</div>}
    </section>
  );
}

function BogaTab({ v, rows, onPopout, post }: { v: View; rows: SysRow[] | null; onPopout?: () => void; post: (x: object) => Promise<string | null> }) {
  const [edit, setEdit] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const ts = v.boga.trades, all = ledgerStat(ts), day = ts.filter((t) => t.date === v.today), ds = ledgerStat(day), op = openNet(day, v.boga.bids);
  const end = v.boga.capital + all.net, start = end - ds.net, used = day.filter((t) => !t.done).reduce((a, t) => a + leftN(t) * avgBuy(t) * 100, 0);
  const save = async () => {
    const x = Number((edit ?? "").replace(/[^0-9]/g, ""));
    const e = await post({ capital: x });
    setMsg(e);
    if (!e) setEdit(null);
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[12.5px] leading-snug text-slate-300">Motorun verdiği kontratları BOGA Şef&apos;in kurallarıyla alıp satar. Alış canlı Tradier satış fiyatından, satış canlı alış fiyatından yazılır. Kendiliğinden çalışır, emir göndermez. Buradaki ayarlar Sandbox ve Gerçek Hesap&apos;ı değiştirmez.</p>
      <SimControls b={v.boga} day={day} post={post} />
      <div className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-md border border-sky-500/40 bg-[#0b1019] px-3 py-2.5 sm:flex sm:flex-wrap">
        <Stat k="Gün başı sermaye" v={usd(start)} />
        <Stat k="Şu anki sermaye" v={usd(end + (op.v ?? 0))} c={tone(end + (op.v ?? 0) - v.boga.capital)} />
        <Stat k="Bugün net" v={day.some((t) => t.buys.length) ? sgn(ds.net + (op.v ?? 0)) : "—"} c={tone(ds.net + (op.v ?? 0))} sub={op.n ? `${op.n} açık işlem dahil` : undefined} />
        <Stat k="Pozisyonda" v={usd(used)} />
        <Stat k="Bugün en çok kullanılan" v={usd(peakCapital(day))} />
        <div>
          <div className="text-[12.5px] text-slate-400">Başlangıç sermayesi</div>
          {edit == null ? <button type="button" onClick={() => setEdit(String(v.boga.capital))} className="font-mono text-[16px] font-bold text-slate-100 underline decoration-dotted underline-offset-4" title="Değiştir">{usd(v.boga.capital)}</button>
            : <span className="flex items-center gap-1.5"><input aria-label="Başlangıç sermayesi" inputMode="numeric" value={edit} onChange={(e) => setEdit(e.target.value)} className="w-[100px] rounded border border-[#2a3648] bg-[#0a0e17] px-2 py-1 font-mono text-[14px] text-white outline-none" /><button type="button" onClick={() => void save()} className={`${BTN} border-sky-400 bg-sky-500/20 text-sky-100`}>Kaydet</button><button type="button" onClick={() => { setEdit(null); setMsg(null); }} className={`${BTN} ${PLAIN}`}>Vazgeç</button></span>}
          {msg && <div className="text-[12.5px] text-rose-300">{msg}</div>}
        </div>
      </div>
      {v.boga.error && <p role="alert" className="text-[12.5px] font-semibold text-amber-200">{v.boga.error}</p>}
      <Report ts={ts} today={v.today} capital={v.boga.capital} bids={v.boga.bids} fee={v.fee} />
      {rows && <details className="rounded-md border border-[#1c2635] px-3 py-2"><summary className="cursor-pointer text-[12.5px] font-semibold text-slate-300">Motorun ölçüm kaydı (tetikte al, +%20&apos;de hepsini sat)</summary><div className="mt-2"><LiveBoard rows={rows} onPopout={onPopout} /></div></details>}
    </div>
  );
}

const More = ({ title, bad, children }: { title: string; bad?: boolean; children: ReactNode }) => <details className="rounded-md border border-[#1c2635] px-3 py-2"><summary className="cursor-pointer text-[12.5px] font-semibold text-slate-300">{title} {bad != null && <b className={bad ? "text-rose-300" : "text-emerald-300"}>●</b>}</summary><div className="mt-2">{children}</div></details>;

function SandboxTab({ v, desk, dir }: { v: View | null; desk: Desk; dir: { text: string; cls: string } | null }) {
  const s = desk.state;
  if (!s) return <Empty text="Sandbox okunuyor…" />;
  if (!s.configured) return <Empty text="Sandbox anahtarı sunucuda tanımlı değil." />;
  return (
    <div className="flex flex-col gap-3">
      <Balances desk={desk} />
      <AutoPanel desk={desk} />
      <ManualBar desk={desk} />
      {s.tickets.length || s.error ? <DeskPositions desk={desk} /> : <div className="text-[12.5px] text-slate-500">Bugün emir yok.</div>}
      {v && <Report ts={v.sandbox.trades} today={v.today} capital={null} bids={null} fee={v.fee} hideToday />}
      <More title="Emir iletimi" bad={!!s.error || !!s.health?.feed.paused}><TradierTab desk={desk} dir={dir} /></More>
    </div>
  );
}

/** GERÇEK HESAP: adet seç → tek düğme. Kapatınca yeni alış durur; açık pozisyonu Şef bitirir. */
function LiveTab({ v, desk, dir, refPrem }: { v: View | null; desk: Desk; dir: { text: string; cls: string } | null; refPrem: number | null }) {
  const s = desk.state;
  const [log, setLog] = useState(false);
  if (!s) return <Empty text="Gerçek hesap okunuyor…" />;
  if (!s.configured) return <Empty text="Gerçek hesap yalnız canlı sunucuda çalışır (anahtar tanımlı değil)." />;
  const on = s.auto.on, qty = s.auto.cfg.qty ?? 1, goal = s.auto.cfg.goal ?? null, nOpen = s.tickets.filter((t) => !t.done).length, winding = !on && s.tickets.some((t) => !t.done && !(t.add && !t.auto?.t0)), hand = !on && !winding && nOpen > 0, b = s.balances?.live ?? null;
  const have = b ? Math.min(b.power, b.cash) : null, cost = refPrem != null ? refPrem * qty * 100 : null, poor = have != null && (have < 1 || (cost != null && have < cost));
  return (
    <div className="flex flex-col gap-3">
      <div className={`flex flex-col gap-3 rounded-md border-2 px-3 py-3 ${on ? "border-rose-400 bg-rose-600/15" : winding ? "border-amber-400 bg-amber-500/10" : "border-[#2a3648] bg-[#0b1019]"}`}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div><div className="text-[12.5px] text-slate-400">Gerçek hesap otomasyonu</div><div role="status" className={`text-[20px] font-extrabold ${on ? "text-rose-200" : winding ? "text-amber-200" : "text-slate-300"}`}>{on ? "AKTİF · GERÇEK PARA" : winding ? "KAPANIYOR" : "PASİF"}</div></div>
          <label className="flex items-center gap-2 text-[13px] text-slate-200">Kontrat
            <select value={qty} disabled={desk.busy} onChange={(e) => void desk.act({ a: "power", qty: Number(e.target.value) })} className="rounded border border-[#2a3648] bg-[#111827] px-2 py-1.5 font-mono text-[16px] font-bold text-white disabled:opacity-50">{Array.from({ length: LIVE_MAX_QTY }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
          {on ? <button type="button" disabled={desk.busy} onClick={() => void desk.act({ a: "power", on: false })} className="rounded-md border-2 border-slate-300 bg-slate-600/40 px-5 py-2 text-[15px] font-extrabold text-white hover:bg-slate-600/60 disabled:opacity-40">PASİF YAP</button>
            : <Sure key={qty} disabled={desk.busy} ask={`EMİN MİSİN? ${qty} kontrat, gerçek para`} onGo={() => void desk.act({ a: "power", on: true })} cls="border-rose-300 bg-rose-600/50 px-5 py-2 text-white hover:bg-rose-600/70">AKTİF YAP</Sure>}
          {desk.busy && <span className="text-[12.5px] text-slate-400">işleniyor…</span>}
        </div>
        <div className="text-[12.5px] leading-snug text-slate-200">
          Bir işlemde riske giren para: <b className="font-mono">{cost != null ? `yaklaşık ${usd(cost)}` : "ödenen primin tamamı"}</b>{cost != null && ` (${qty} × $${(refPrem as number).toFixed(2)} prim)`}. Stop yoktur: Şef satana kadar bu paranın tamamı kaybedilebilir.
          <div className="mt-0.5 text-slate-300">{goal ? `Prim +%${Math.round(goal * 100)} olunca ${qty > 1 ? "kontratların hepsi" : "kontrat"} satılır; ulaşmazsa Şef SAT deyince ya da gün sonunda satılır.` : qty === 1 ? "1 kontratta kademeli satış olmaz: kontrat kâr koruma satana, Şef SAT deyene ya da gün sonuna kadar taşınır." : `${qty} kontratın ${qty - 1}'${["", "i", "si", "ü", "ü", "i", "sı", "si", "i", "u"][qty - 1]} +%10'dan başlayan hedeflerde satılır, 1'i Şef SAT deyene kadar taşınır.`}</div>
        </div>
        <div className="flex flex-col gap-2 border-t border-[#1c2635] pt-2.5">
          <SaleOptions tp={goal} busy={desk.busy} set={(x) => void desk.act({ a: "power", ...(x.tp !== undefined ? { goal: x.tp } : {}) })} />
          <span className="text-[12.5px] text-slate-400">Kâr hedefi sonraki alıştan geçerlidir.</span>
        </div>
        {hand && <div className="text-[13px] font-semibold text-amber-200">Otomasyon kapalı. Elle aldığın pozisyon açık: kâr hedefleri çalışır, kalanı sen satarsın ya da gün sonunda kapanır.</div>}
        {winding && <div className="text-[13px] font-semibold text-amber-200">Yeni alış yok. Açık pozisyonu Şef kendi planıyla bitiriyor, bitince izleme tamamen durur. Beklemek istemezsen &quot;Tüm pozisyonları kapat&quot;.</div>}
        {poor && <div className="text-[12.5px] font-semibold text-amber-200">{have != null && have < 1 ? "Hesapta kullanılabilir para yok; aktif olsa da alış yapılamaz." : `Hesapta kullanılabilir ${usd(have as number)} var; paranın yettiği kadar kontrat alınır, hiç yetmezse alınmaz.`}</div>}
        {s.auto.feed && <div className="text-[12.5px] font-semibold text-amber-200">{s.auto.feed}</div>}
        {(desk.msg || s.error) && <div role="alert" className="text-[12.5px] font-semibold text-rose-300">{desk.msg ?? s.error}</div>}
        <div className="text-[11.5px] leading-snug text-slate-500">Kontratı motor seçer, alış ve satış anını BOGA Şef söyler. Aktif kalırsa sonraki günlerde de çalışır, sayfa kapalı olsa bile. Açmadan önceki tetikler alınmaz.</div>
        {s.auto.log.length > 0 && <button type="button" onClick={() => setLog(!log)} className="self-start text-[12.5px] text-slate-400 hover:text-slate-200">{log ? "▾" : "▸"} Günlük ({s.auto.log.length})</button>}
        {log && <div className="flex flex-col gap-0.5 text-[12.5px] text-slate-300">{s.auto.log.slice().reverse().map((x, i) => <div key={i}><span className="font-mono text-slate-500">{nyClock(x.t, true)}</span> {x.text}</div>)}</div>}
      </div>
      <ManualBar key={qty} desk={desk} qty0={qty} />
      <Balances desk={desk} />
      {s.tickets.length > 0 && <DeskPositions desk={desk} />}
      {v && <Report ts={v.live.trades} today={v.today} capital={null} bids={null} fee={v.fee} hideToday />}
      {(on || nOpen > 0 || s.tickets.length > 0) && <More title="Emir iletimi" bad={!!s.error || !!s.health?.feed.paused}><TradierTab desk={desk} dir={dir} /></More>}
    </div>
  );
}

export default function AccountsHub({ symbol, desk, dir, rows, onPopout, refPrem, only }: { symbol: string; /** sandbox masası */ desk: Desk; dir: { text: string; cls: string } | null; rows: SysRow[] | null; onPopout?: (key?: string) => void; /** şu anki kontratın satış fiyatı (risk tahmini) */ refPrem: number | null; /** ayrı pencere: tek sekme */ only?: AccTab }) {
  const [saved, setTab] = usePersistedState<AccTab>("spyengine_ui_acc_tab", "genel");
  const tab = only ?? saved, ok = !!desk.state;
  const live = useOrderDesk(symbol, ok, "live"), { v, err, post } = useAccounts(ok);
  if (!ok) return null;
  const lOn = !!live.state?.auto.on, dot = (k: AccTab) => (k === "live" && lOn ? <b className="ml-1 text-rose-300">● AKTİF</b> : k === "sandbox" && desk.state?.auto.on ? <b className="ml-1 text-emerald-300">●</b> : null);
  const wait = <Empty text={err ?? "Hesaplar yükleniyor…"} />;
  return (
    <section className="flex flex-col gap-3" aria-label="Hesaplar">
      {only ? <h2 className="text-[15px] font-bold text-slate-100">{only === "genel" ? "Hesaplar · genel" : ACC[only].name}</h2> : (
        <div className="flex flex-wrap items-end gap-1 border-b border-[#2a3648]" role="tablist" aria-label="Hesaplar">
          {TABS.map(([k, t]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-t border-x border-t px-3 py-1.5 text-[13px] font-semibold ${tab === k ? "border-sky-400/60 bg-sky-500/15 text-sky-100" : "border-transparent text-slate-400 hover:text-slate-200"}`}>{t}{dot(k)}</button>)}
          {onPopout && <button type="button" onClick={() => onPopout(`acc-${tab}`)} title="Bu sekmeyi ayrı pencerede aç" className={`${BTN} ${PLAIN} mb-1 ml-auto`}>⧉ Ayrı pencere</button>}
        </div>
      )}
      {err && v && <p role="alert" className="text-[12.5px] font-semibold text-amber-200">{err}</p>}
      <Fragment key={tab}>
        {tab === "genel" ? (v ? <Overview v={v} live={live} sandbox={desk} go={setTab} /> : wait)
          : tab === "boga" ? (v ? <BogaTab v={v} rows={rows} onPopout={onPopout ? () => onPopout() : undefined} post={post} /> : wait)
            : tab === "sandbox" ? <SandboxTab v={v} desk={desk} dir={dir} /> : <LiveTab v={v} desk={live} dir={dir} refPrem={refPrem} />}
      </Fragment>
    </section>
  );
}

/** ?panes=acc-… penceresi */
export function AccountsPane({ tab }: { tab: AccTab }) {
  const desk = useOrderDesk("SPY", true);
  return <AccountsHub symbol="SPY" desk={desk} dir={null} rows={null} refPrem={null} only={tab} />;
}
