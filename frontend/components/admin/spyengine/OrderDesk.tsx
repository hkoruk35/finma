"use client";

/**
 * v3.42 (2026-12-16) — EMİR MASASI: panelden Tradier'a alış + kademeli kâr al + stop. Varsayılan SANDBOX (sanal para);
 * v3.66: EnvSwitch ile gerçek hesaba geçilir (söz yazılır, otomasyon kapanır),
 * yalnız "admin" rolü (sunucu 401 dönerse hiçbir şey çizilmez), yalnız SPY. Emir mantığı: lib/spyengine/orderDesk.ts.
 *  · BuyTicket: önerilen kontrat, adet ve limit hazır gelir, hepsi değiştirilebilir; iki adımda gönderilir.
 *  · AutoPanel (v3.44): otomasyon ayarı ve aç/kapa düğmesi; alımı sunucu yapar (lib/spyengine/orderDeskAuto.ts).
 *  · DeskPositions: bekleyen alış ve açık pozisyon düğmeleri.
 *  · v3.57 ArmCard: erken uyarıda tek dokunuşla TETİKTE AL (tetik gelince sunucu piyasadan alır) · tetikten sonra ŞİMDİ PİYASADAN AL.
 *  · DeskBoard: Emirlerim (sandbox) | Emir iletimi (motor yönü, iletim sağlığı) | Canlı takip.
 *  · v3.60 LiveBoard: sistem tablosundaki kaydın AYNISI (alış, +%20 kâr al, sonuç). Ayrı fiyat hesabı YAPMAZ — kullanıcı kuralı 2026-12-22.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { nyClock, nyParts } from "@/lib/spyengine/core";
import type { OptSide } from "@/lib/spyengine/optionPick";
import {
  AUTO_MAX_DAY, AUTO_SHARES, autoText, buyLadder, buyPreset, DESK_MAX_COST, DESK_MAX_QTY, DESK_MAX_RUNGS, fitRows, offLabel, pendingRungs, rungPrice, samePreset, shareOut, heldOf, capitalOf, isFinal, ladderRows, leftOf, legsFor, realizedOf, soldOf, targetLabel, tpPrice,
  type AutoCfg, type BuyPreset, type BuyRow, type DeskAction, type DeskState, type Leg, type Target, type Ticket,
  ARM_GRACE_SEC, budgetPlan, STRONG_MIN, TP_STRONG, TP_WEAK, usesBudget,
  type AccountBalance, LIVE_WORD,
} from "@/lib/spyengine/orderDesk";

const f2 = (v: number) => v.toFixed(2);
const r2 = (v: number) => Math.round(v * 100) / 100;
const usdS = (v: number) => `${v >= 0 ? "+" : "−"}$${Math.abs(Math.round(v)).toLocaleString("en-US")}`;
const pct = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(Math.round(v * 100))}`;
const tone = (v: number) => (v >= 0 ? "text-emerald-300" : "text-rose-300");
const BTN = "rounded border px-2.5 py-1 text-[12.5px] font-semibold disabled:opacity-40";
const PLAIN = "border-[#2a3648] bg-[#0f1623] text-slate-200 hover:border-slate-400";
const CHIPS: { label: string; tp: Target }[] = [
  { label: "+%10", tp: { k: "pct", v: 0.1 } }, { label: "+%20", tp: { k: "pct", v: 0.2 } }, { label: "+%30", tp: { k: "pct", v: 0.3 } }, { label: "+%50", tp: { k: "pct", v: 0.5 } }, { label: "2x", tp: { k: "pct", v: 1 } },
];
const sameTp = (a: Target, b: Target) => a.k === b.k && (a.k === "none" || (b.k !== "none" && a.v === b.v));
const newId = () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.replace(/[^a-z0-9]/g, "");
const nameOf = (c: { sym?: string; side: OptSide; strike: number; expiry: string }) => `${c.sym ?? "SPY"} ${c.strike}${c.side === "CALL" ? "C" : "P"} ${c.expiry.slice(5).split("-").reverse().join(".")}`;

export interface Desk { state: DeskState | null; busy: boolean; msg: string | null; act: (x: DeskAction) => Promise<boolean> }

export function useOrderDesk(symbol: string, enabled: boolean): Desk {
  const [state, setState] = useState<DeskState | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const url = `/api/admin/engine/${symbol}/desk`;
  const live = !!state?.tickets.some((t) => !t.done);
  const denied = useRef(false);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = async () => {
      if (denied.current) return;
      try {
        const res = await fetch(url, { credentials: "include", cache: "no-store" });
        if (res.status === 401) { denied.current = true; if (alive) setState(null); return; }
        const j = await res.json();
        if (alive && j.ok) setState(j.desk as DeskState);
      } catch { /* sonraki denemede */ }
    };
    void load();
    const id = setInterval(load, live ? 3000 : 20_000);
    return () => { alive = false; clearInterval(id); };
  }, [enabled, url, live]);
  const act = useCallback(async (x: DeskAction) => {
    setBusy(true);
    setMsg(null);
    try {
      const j = await (await fetch(url, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(x) })).json();
      if (j.desk) setState(j.desk as DeskState);
      if (!j.ok) setMsg(j.error ?? "İşlem yapılamadı");
      return !!j.ok;
    } catch {
      setMsg("Sunucudan yanıt gelmedi. Yeniden göndermeden önce aşağıdaki emir listesine bak.");
      return false;
    } finally { setBusy(false); }
  }, [url]);
  return { state: enabled ? state : null, busy, msg, act };
}

/** iki dokunuşlu düğme: ilki sorar, 8 sn içinde ikincisi yapar */
function Sure({ children, ask, onGo, disabled, cls }: { children: ReactNode; ask: string; onGo: () => void; disabled?: boolean; cls: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), 8000);
    return () => clearTimeout(id);
  }, [armed]);
  return (
    <button type="button" disabled={disabled} onClick={() => { if (armed) { setArmed(false); onGo(); } else setArmed(true); }}
      className={`${BTN} ${armed ? "border-amber-300 bg-amber-400/30 text-amber-50" : cls}`}>{armed ? ask : children}</button>
  );
}

function Num({ value, onChange, step, min, max, w, digits = 0, label }: { value: number; onChange: (v: number) => void; step: number; min: number; max: number; w: string; digits?: number; label: string }) {
  const [txt, setTxt] = useState<string | null>(null);
  const put = (v: number) => onChange(Math.min(max, Math.max(min, digits ? r2(v) : Math.round(v))));
  return (
    <span className="inline-flex items-stretch overflow-hidden rounded border border-[#2a3648]">
      <button type="button" aria-label={`${label} azalt`} onClick={() => put(value - step)} className="bg-[#0f1623] px-2.5 text-[16px] font-bold text-slate-200 hover:bg-[#1a2536]">−</button>
      <input aria-label={label} inputMode={digits ? "decimal" : "numeric"} value={txt ?? (digits ? value.toFixed(digits) : String(value))} onFocus={(e) => e.target.select()}
        onChange={(e) => { setTxt(e.target.value); const v = Number(e.target.value.replace(",", ".")); if (e.target.value.trim() && Number.isFinite(v) && v >= min && v <= max) put(v); }}
        onBlur={() => setTxt(null)} className={`${w} bg-[#0a0e17] py-1 text-center font-mono text-[16px] font-bold text-white outline-none`} />
      <button type="button" aria-label={`${label} artır`} onClick={() => put(value + step)} className="bg-[#0f1623] px-2.5 text-[16px] font-bold text-slate-200 hover:bg-[#1a2536]">+</button>
    </span>
  );
}

/** +%10 · +%20 · +%50 · 2x · elle fiyat · hedefsiz */
function TargetPick({ tp, entry, onChange, disabled }: { tp: Target; /** null: fiyat bilinmiyor, "Elle" yüzde olur */ entry: number | null; onChange: (t: Target) => void; disabled?: boolean }) {
  const own = tp.k === "price" || (entry == null && tp.k === "pct" && !CHIPS.some((c) => sameTp(tp, c.tp)));
  const chip = (on: boolean) => `rounded border px-2 py-1 text-[12.5px] font-semibold disabled:opacity-40 ${on ? "border-emerald-400 bg-emerald-500/25 text-emerald-50" : "border-[#2a3648] text-slate-300 hover:border-slate-400"}`;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {CHIPS.map((c) => <button key={c.label} type="button" disabled={disabled} onClick={() => onChange(c.tp)} className={chip(sameTp(tp, c.tp))}>{c.label}</button>)}
      <button type="button" disabled={disabled} onClick={() => onChange(entry != null ? { k: "price", v: tpPrice(tp, entry) ?? r2(entry * 1.2) } : { k: "pct", v: 0.25 })} className={chip(own)}>Elle</button>
      {tp.k === "pct" && own && <><Num label="Kâr al yüzdesi" value={Math.round(tp.v * 100)} onChange={(v) => onChange({ k: "pct", v: v / 100 })} step={5} min={1} max={2000} w="w-[56px]" /><span className="text-[12.5px] text-slate-400">%</span></>}
      {tp.k === "price" && <Num label="Kâr al fiyatı" value={tp.v} onChange={(v) => onChange({ k: "price", v })} step={0.01} min={0.01} max={1000} digits={2} w="w-[66px]" />}
      <button type="button" disabled={disabled} onClick={() => onChange({ k: "none" })} className={chip(tp.k === "none")} title="Kâr al emri konmaz, elle satarsın">Hedefsiz</button>
    </span>
  );
}

const Badge = ({ d }: { d: DeskState }) => d.env === "live" ? <span className="rounded border border-rose-300 bg-rose-600/50 px-2 py-0.5 text-[11.5px] font-bold text-white">GERÇEK PARA{d.account ? ` · ${d.account}` : ""}</span> : <span className="rounded border border-violet-400/60 bg-violet-500/15 px-2 py-0.5 text-[11.5px] font-bold text-violet-200">SANDBOX · sanal para{d.account ? ` · ${d.account}` : ""}</span>;

interface Row { qty: number; tp: Target }

/** kâr al satırları: adetler toplamı kontrat sayısı. `entry` null → fiyat bilinmiyor (otomasyon), yalnız yüzde hedef */
function TargetRows({ rows, qty, entry, share, onChange }: { rows: Row[]; qty: number; entry: number | null; /** adet yerine yüzde pay göster */ share?: boolean; onChange: (r: Row[]) => void }) {
  /** artan komşudan alınır, azalan komşuya geçer */
  const bump = (i: number, d: 1 | -1) => {
    const o = rows.map((r) => ({ ...r }));
    const j = d > 0 ? o.map((r, k) => ({ k, q: r.qty })).filter((x) => x.k !== i && x.q > 0).sort((a, b) => b.q - a.q)[0]?.k : i === o.length - 1 ? i - 1 : i + 1;
    if (j == null || j < 0 || (d < 0 && o[i].qty < 1)) return;
    o[i].qty += d; o[j].qty -= d;
    onChange(o.filter((r) => r.qty > 0));
  };
  const addRow = () => {
    const o = rows.map((r) => ({ ...r })), big = o.reduce((a, r) => (r.qty > a.qty ? r : a));
    big.qty -= 1;
    const free = CHIPS.find((c) => !o.some((r) => sameTp(r.tp, c.tp)))?.tp ?? { k: "none" as const };
    onChange([...o, { qty: 1, tp: free }]);
  };
  return (
    <>
      {rows.map((r, i) => {
        const p = entry != null ? tpPrice(r.tp, entry) : null;
        return (
          <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded border border-[#1c2635] px-2 py-1.5">
            <span className="inline-flex items-center gap-1 font-mono text-[13px] font-bold">
              {rows.length > 1 && <button type="button" aria-label="Bu hedefin adedini azalt" onClick={() => bump(i, -1)} className="rounded border border-[#2a3648] px-1.5 hover:border-slate-400">−</button>}
              <span className="min-w-[68px] text-center">{share ? (rows.length > 1 ? `%${(r.qty / qty) * 100}` : "Tamamı") : `${r.qty} kontrat`}</span>
              {rows.length > 1 && <button type="button" aria-label="Bu hedefin adedini artır" onClick={() => bump(i, 1)} className="rounded border border-[#2a3648] px-1.5 hover:border-slate-400">+</button>}
            </span>
            <TargetPick tp={r.tp} entry={entry} onChange={(tp) => onChange(rows.map((x, k) => (k === i ? { ...x, tp } : x)))} />
            <span className="font-mono text-[12.5px] text-slate-400">{entry != null && p != null ? <>${f2(p)} <b className={tone(p - entry)}>{usdS((p - entry) * r.qty * 100)}</b></> : r.tp.k === "none" ? "elle satılır" : null}</span>
          </div>
        );
      })}
      {rows.length < qty && <button type="button" onClick={addRow} className={`${BTN} ${PLAIN} self-start`}>+ Hedef ekle</button>}
    </>
  );
}

const OFFS: (number | null)[] = [null, 0.04, 0.08, 0.12];
const BUY_PRE: [BuyPreset, string][] = [["tetik", "Hepsi tetikten"], ["yarı", "Yarısı tetikten"], ["kademe", "Kademeli"], ["alt", "Hepsi −%12"]];
const chipS = (on: boolean) => `rounded border px-2 py-1 text-[12.5px] font-semibold ${on ? "border-sky-400 bg-sky-500/25 text-sky-50" : "border-[#2a3648] text-slate-300 hover:border-slate-400"}`;
/** v3.55 kademeli alış satırları (satıştaki kademelerin alış karşılığı): her satır ayrı emir. `base` null → fiyat tetikte belli olur */
function BuyRows({ rows, qty, base, share, mkt, onChange }: { rows: BuyRow[]; qty: number; base: number | null; share?: boolean; /** piyasa kademesinin adı */ mkt: string; onChange: (r: BuyRow[]) => void }) {
  const [own, setOwn] = useState<number | null>(null);
  const put = (r: BuyRow[]) => { setOwn(null); onChange(r); };
  /** artan komşudan alınır, azalan komşuya geçer */
  const bump = (i: number, d: 1 | -1) => {
    const o = rows.map((r) => ({ ...r }));
    const j = d > 0 ? o.map((r, k) => ({ k, q: r.qty })).filter((x) => x.k !== i).sort((a, b) => b.q - a.q)[0]?.k : i === o.length - 1 ? i - 1 : i + 1;
    if (j == null || j < 0) return;
    o[i].qty += d; o[j].qty -= d;
    put(o.filter((r) => r.qty > 0));
  };
  const addRow = () => {
    const o = rows.map((r) => ({ ...r })), big = o.reduce((a, r) => (r.qty > a.qty ? r : a));
    big.qty -= 1;
    const free = OFFS.find((v) => v != null && !o.some((r) => r.off === v));
    put([...o, { qty: 1, off: free ?? Math.min(0.5, Math.max(...o.map((r) => r.off ?? 0)) + 0.04) }]);
  };
  const setOff = (i: number, off: number | null) => onChange(rows.map((x, k) => (k === i ? { ...x, off } : x)));
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-slate-400">
        Alış kademeleri
        {BUY_PRE.map(([k, t]) => <button key={k} type="button" onClick={() => put(buyPreset(k, qty))} className={`${BTN} ${samePreset(rows, k, qty) ? "border-sky-400 bg-sky-500/20 text-sky-100" : PLAIN}`}>{mkt === "Piyasa" ? t.replace("tetikten", "piyasadan") : t.replace("tetikten", "onayda")}</button>)}
      </div>
      {rows.map((r, i) => {
        const custom = own === i || !OFFS.includes(r.off), px = base != null ? rungPrice(r.off, base) : null;
        return (
          <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded border border-[#1c2635] px-2 py-1.5">
            <span className="inline-flex items-center gap-1 font-mono text-[13px] font-bold">
              {rows.length > 1 && <button type="button" aria-label="Bu kademenin adedini azalt" onClick={() => bump(i, -1)} className="rounded border border-[#2a3648] px-1.5 hover:border-slate-400">−</button>}
              <span className="min-w-[68px] text-center">{share ? (rows.length > 1 ? `%${(r.qty / qty) * 100}` : "Tamamı") : `${r.qty} kontrat`}</span>
              {rows.length > 1 && <button type="button" aria-label="Bu kademenin adedini artır" onClick={() => bump(i, 1)} className="rounded border border-[#2a3648] px-1.5 hover:border-slate-400">+</button>}
            </span>
            <span className="inline-flex flex-wrap items-center gap-1">
              {OFFS.map((v) => <button key={String(v)} type="button" onClick={() => { setOwn(null); setOff(i, v); }} className={chipS(!custom && r.off === v)}>{offLabel(v, mkt)}</button>)}
              <button type="button" onClick={() => { setOwn(i); if (r.off == null) setOff(i, 0.05); }} className={chipS(custom)}>Elle</button>
              {custom && r.off != null && <><Num label="Kademe yüzdesi" value={Math.round(r.off * 100)} onChange={(v) => setOff(i, v / 100)} step={1} min={1} max={50} w="w-[48px]" /><span className="text-[12.5px] text-slate-400">% altı</span></>}
            </span>
            {px != null && <span className="font-mono text-[12.5px] text-slate-400">${f2(px)}</span>}
          </div>
        );
      })}
      {rows.length < Math.min(qty, DESK_MAX_RUNGS) && <button type="button" onClick={addRow} className={`${BTN} ${PLAIN} self-start`}>+ Kademe ekle</button>}
    </>
  );
}

const Presets = ({ qty, onPick }: { qty: number; onPick: (r: Row[]) => void }) => (
  <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-slate-400">
    Kâr al dağılımı
    <button type="button" onClick={() => onPick([{ qty, tp: { k: "pct", v: 0.2 } }])} className={`${BTN} ${PLAIN}`}>Hepsi +%20</button>
    {qty > 1 && <button type="button" onClick={() => onPick(ladderRows(qty))} className={`${BTN} ${PLAIN}`}>Kademeli 10 / 20 / 50 / 2x</button>}
  </div>
);
export interface TicketSeed { side: OptSide; strike: number; expiry: string; limit: number; qty: number; ask: number | null; src: string | null }

/** v3.65: otomasyon açıkken alış formu kapalı gelir, tıklayınca açılır */
export function BuyTicket(p: { desk: Desk; seed: TicketSeed; sample?: boolean; block?: string | null }) {
  const [show, setShow] = useState(false);
  if (!p.desk.state?.auto.on) return <BuyForm {...p} />;
  return (
    <div className="flex flex-col gap-2">
      <button type="button" aria-expanded={show} onClick={() => setShow(!show)} className={`${BTN} ${PLAIN} self-start`}>{show ? "▾" : "▸"} Elle alış emri</button>
      {show && <BuyForm {...p} />}
    </div>
  );
}

/** Alış formu: elle değiştirilmeyen alanlar öneriyi izler. Önerilen kontrat değişince adet ve hedefler kalır, limit ve onay sıfırlanır.
 *  `sample`: öneri yok, örnek kontrat. `block`: alış düğmesinin kapalı olma nedeni. */
function BuyForm({ desk, seed, sample, block }: { desk: Desk; seed: TicketSeed; sample?: boolean; block?: string | null }) {
  const [qtyU, setQty] = useState<number | null>(null);
  const [limSet, setLimSet] = useState<{ key: string; v: number } | null>(null);
  const [mode, setMode] = useState<"limit" | "ladder" | "market">("limit");
  const [buysU, setBuys] = useState<BuyRow[] | null>(null);
  const market = mode === "market", ladder = mode === "ladder";
  const [rowsU, setRows] = useState<Row[]>([{ qty: 1, tp: { k: "pct", v: 0.2 } }]);
  const [autoBe, setAutoBe] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const s = desk.state;
  if (!s) return null;
  const cKey = `${seed.side}|${seed.strike}|${seed.expiry}`;
  const limU = limSet?.key === cKey ? limSet.v : null;
  const setLim = (v: number | null) => setLimSet(v == null ? null : { key: cKey, v });
  const qty = qtyU ?? Math.min(DESK_MAX_QTY, Math.max(1, seed.qty)), limit = limU ?? (ladder ? seed.ask ?? seed.limit : seed.limit); // önerilen limit zaten −%12: kademeli alış canlı satış fiyatından başlar
  const rows = fitRows(rowsU, qty);
  const buys = buysU ? (buysU.reduce((a, r) => a + r.qty, 0) === qty ? buysU : shareOut(buysU, qty)) : buyLadder(qty);
  const rungs = buys.map((r) => ({ qty: r.qty, limit: rungPrice(r.off, limit) })), rungAvg = rungs.reduce((a, r) => a + r.qty * (r.limit ?? seed.ask ?? limit), 0) / qty;
  const entry = market ? seed.ask ?? limit : ladder ? r2(rungAvg) : limit, cost = entry * qty * 100;
  const why = !s.configured ? "Tradier anahtarı sunucuda tanımlı değil, emir gönderilemez." : block ?? null;
  const go = async () => {
    const id = newId();
    const ok = await desk.act({ a: "open", id, side: seed.side, strike: seed.strike, expiry: seed.expiry, qty, type: market ? "market" : "limit", limit: market ? null : ladder ? Math.max(...rungs.map((r) => r.limit ?? seed.ask ?? limit)) : limit, ...(ladder ? { buys: rungs } : {}), legs: rows, autoBe: autoBe && rows.length > 1, src: seed.src });
    setSent(ok ? `Alış gönderildi: ${qty} kontrat.` : null);
  };
  return (
    <div className="flex flex-col gap-2.5 rounded-md border border-violet-400/40 bg-[#0b1019] px-3 py-2.5 text-slate-200">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-[13px]">Alış emri</b>
        <span className={`font-mono text-[14px] font-extrabold ${seed.side === "CALL" ? "text-emerald-300" : "text-rose-300"}`}>{nameOf(seed)}</span>
        <Badge d={s} />
        {sample && <span className="text-[12.5px] text-slate-400">örnek kontrat, öneri gelince değişir</span>}
      </div>
      <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
        <div>
          <div className="mb-1 text-[12.5px] text-slate-400">Kontrat <span className="text-slate-500">(öneri {seed.qty})</span></div>
          <Num label="Kontrat sayısı" value={qty} onChange={setQty} step={1} min={1} max={DESK_MAX_QTY} w="w-[52px]" />
        </div>
        <div>
          <div className="mb-1 flex items-center gap-1.5 text-[12.5px]">
            {([["Limit", "limit"], ["Kademeli", "ladder"], ["Piyasa", "market"]] as const).map(([t, m]) => <button key={t} type="button" onClick={() => setMode(m)} className={`rounded px-2 py-0.5 font-semibold ${mode === m ? "bg-sky-500/25 text-sky-100" : "text-slate-500 hover:text-slate-300"}`}>{t}</button>)}
          </div>
          {market ? <div className="py-1 font-mono text-[16px] font-bold text-slate-300">≈ ${f2(entry)}</div>
            : <Num label="Limit fiyatı" value={limit} onChange={setLim} step={0.01} min={0.01} max={1000} digits={2} w="w-[74px]" />}
        </div>
        {!market && (
          <div className="flex gap-1.5">
            {!ladder && <button type="button" onClick={() => setLim(null)} className={`${BTN} ${limU == null ? "border-sky-400 bg-sky-500/20 text-sky-100" : PLAIN}`}>Öneri ${f2(seed.limit)}</button>}
            {seed.ask != null && <button type="button" onClick={() => setLim(ladder ? null : seed.ask)} className={`${BTN} ${ladder && limU == null ? "border-sky-400 bg-sky-500/20 text-sky-100" : PLAIN}`}>Satış ${f2(seed.ask)}</button>}
          </div>
        )}
      </div>
      {ladder && (
        <div className="flex flex-col gap-1.5">
          <BuyRows rows={buys} qty={qty} base={limit} mkt="Piyasa" onChange={setBuys} />
          <div className="text-[11.5px] leading-snug text-slate-500">Yüzdeler yukarıdaki fiyatın altıdır; Piyasa kademesi hemen alınır. Dolmayan kademe sen iptal edene kadar bekler; ilk satış olunca kendiliğinden iptal edilir.</div>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <Presets qty={qty} onPick={setRows} />
        <TargetRows rows={rows} qty={qty} entry={entry} onChange={setRows} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {rows.length > 1 && <label className="inline-flex items-center gap-1.5 text-[12.5px] text-slate-300"><input type="checkbox" checked={autoBe} onChange={(e) => setAutoBe(e.target.checked)} /> İlk kâr alınınca kalanın stopunu alışa çek</label>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-[#1c2635] pt-2">
        <Sure key={`${cKey}|${qty}|${market ? "m" : limit}|${ladder ? JSON.stringify(rungs) : ""}|${JSON.stringify(rows)}`} disabled={!!why || desk.busy || cost > DESK_MAX_COST} onGo={() => void go()} ask={`ONAYLA${s.env === "live" ? " (GERÇEK PARA)" : ""}: ${qty} kontrat ${market ? "piyasadan" : ladder ? `${rungs.length} kademede` : `$${f2(limit)} limit`} al`} cls={s.env === "live" ? "border-rose-300 bg-rose-600/50 text-white hover:bg-rose-600/70" : "border-violet-300 bg-violet-500/30 text-white hover:bg-violet-500/45"}>
          {desk.busy ? "Gönderiliyor…" : s.env === "live" ? "GERÇEK PARAYLA AL" : "SANDBOX'TA AL"}
        </Sure>
        <span className="text-[12.5px] text-slate-400">Toplam <b className="font-mono text-slate-100">${Math.round(cost).toLocaleString("en-US")}</b>{cost > DESK_MAX_COST && <b className="text-rose-300"> · sınır ${DESK_MAX_COST.toLocaleString("en-US")}</b>}</span>
        {why && <span className="text-[12.5px] font-semibold text-amber-200">{why}</span>}
        {desk.msg ? <span className="text-[12.5px] font-semibold text-rose-300">{desk.msg}</span> : sent && <span className="text-[12.5px] text-emerald-300">{sent}</span>}
      </div>
      <div className="text-[11.5px] leading-snug text-slate-500">{s.env === "live" ? "Emir gerçek Tradier hesabına gider ve gerçek parayla dolar. Göndermeden önce Tradier ön kontrolü yapılır." : "Sandbox fiyatları 15 dakika gecikmeli; emir bu gecikmeli fiyata göre dolar. Panelin gösterdiği canlı fiyatla aynı anda dolmayabilir."}</div>
    </div>
  );
}

function LegRow({ t, l, desk, entry }: { t: Ticket; l: Leg; desk: Desk; entry: number }) {
  const [edit, setEdit] = useState<Target | null>(null);
  const left = leftOf(l), tp = tpPrice(l.tp, entry), sold = soldOf(l), o = l.ord;
  const px = sold ? l.fills.reduce((a, f) => a + f.px * f.qty, 0) / sold : null;
  const pend = left > 0 && !l.err && (!o || !o.id || o.cancelAt != null || o.tp !== (l.mkt ? null : tp) || o.stop !== (l.mkt ? null : l.stop) || o.mkt !== l.mkt) && (l.mkt || tp != null || l.stop != null);
  return (
    <div className="flex flex-col gap-1 border-t border-[#1c2635] py-1.5 first:border-t-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
        <b className="font-mono text-slate-100">{l.qty} kontrat</b>
        {px != null && <span className="font-mono">{sold} satıldı ${f2(px)} <b className={tone(px - entry)}>{pct(px / entry - 1)} {usdS((px - entry) * sold * 100)}</b> <span className="font-sans text-slate-500">{l.fills.at(-1)!.why} {nyClock(l.fills.at(-1)!.t)}</span></span>}
        {left > 0 && (l.mkt ? <span className="text-amber-200">{left} piyasadan satılıyor</span> : (
          <>
            <span className="text-emerald-200">{tp != null ? <>kâr al {targetLabel(l.tp)}{l.tp.k === "pct" && <b className="font-mono"> ${f2(tp)}</b>}</> : "hedefsiz"}</span>
            <span className={l.stop != null || l.soft != null ? "text-rose-200" : "text-slate-500"}>{l.stop != null ? <>stop <b className="font-mono">${f2(l.stop)}</b></> : l.soft != null ? <>stop <b className="font-mono">${f2(l.soft)}</b> (sunucu izliyor)</> : "stop yok"}</span>
            <button type="button" onClick={() => setEdit(edit ? null : l.tp)} className="font-semibold text-sky-300 hover:text-sky-200">{edit ? "vazgeç" : "hedefi değiştir"}</button>
          </>
        ))}
        {pend && <span className="text-slate-500">emir yerleşiyor…</span>}
        {l.err && left > 0 && <span className="font-semibold text-rose-300">{l.err} <button type="button" onClick={() => void desk.act({ a: "retry", id: t.id })} className="underline">yeniden dene</button></span>}
      </div>
      {edit && left > 0 && !l.mkt && (
        <div className="flex flex-wrap items-center gap-2">
          <TargetPick tp={edit} entry={entry} onChange={setEdit} disabled={desk.busy} />
          <button type="button" disabled={desk.busy || sameTp(edit, l.tp)} onClick={() => { void desk.act({ a: "target", id: t.id, leg: l.id, tp: edit }); setEdit(null); }} className={`${BTN} border-emerald-400 bg-emerald-500/20 text-emerald-100`}>Uygula</button>
        </div>
      )}
    </div>
  );
}

function TicketCard({ t, desk }: { t: Ticket; desk: Desk }) {
  const [showLog, setShowLog] = useState(false);
  const q = desk.state?.quotes[t.occ] ?? null, entry = t.buy.avg ?? t.limit ?? 0, held = heldOf(t);
  const waiting = !isFinal(t.buy.st) && !(t.rungs && t.buy.filled > 0), pend = pendingRungs(t), bid = q?.bid ?? null, real = realizedOf(t);
  const openPnl = bid != null && held > 0 && t.buy.avg != null ? (bid - t.buy.avg) * held * 100 : null;
  const hasStop = t.legs.some((l) => leftOf(l) > 0 && !l.mkt && (l.stop != null || l.soft != null)), free = t.legs.filter((l) => !l.mkt).reduce((a, l) => a + leftOf(l), 0);
  const go = (x: DeskAction) => void desk.act(x);
  const b = desk.busy;
  return (
    <div className={`flex flex-col gap-2 rounded-md border px-3 py-2 ${t.done ? "border-[#1c2635] opacity-80" : "border-violet-400/50 bg-violet-500/[0.06]"}`}>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <b className={`font-mono text-[14px] ${t.side === "CALL" ? "text-emerald-300" : "text-rose-300"}`}>{nameOf(t)}</b>
        {t.auto && <span className="rounded border border-sky-400/50 bg-sky-500/10 px-1.5 text-[11.5px] font-semibold text-sky-200">otomatik</span>}
        {waiting ? <span className="text-[12.5px] text-sky-200">Alış bekliyor: {t.qty} kontrat {t.rungs ? "kademeli" : t.type === "limit" ? `$${f2(t.limit as number)} limit` : "piyasa"}{t.buy.filled > 0 && `, ${t.buy.filled} doldu`}</span>
          : t.buy.filled > 0 ? <span className="font-mono text-[12.5px] text-slate-300">{t.buy.filled} kontrat, {t.rungs ? "ortalama alış" : "alış"} ${f2(entry)}{!t.done && `, elde ${held}`}</span>
          : <span className="text-[12.5px] text-slate-400">{t.buy.err ?? "Alış iptal edildi"}</span>}
        {!t.done && q && <span className="font-mono text-[12.5px] text-slate-400" title={desk.state?.env === "live" ? "Gerçek hesabın canlı fiyatı" : "Sandbox fiyatı 15 dakika gecikmeli"}>{desk.state?.env === "live" ? "canlı" : "sandbox"} alış ${bid != null ? f2(bid) : "—"} · satış ${q.ask != null ? f2(q.ask) : "—"}</span>}
        {openPnl != null && !t.done && <b className={`font-mono text-[16px] ${tone(openPnl)}`}>{usdS(openPnl)} {pct((bid as number) / entry - 1)}</b>}
        {t.legs.some((l) => soldOf(l) > 0) && <span className="text-[12.5px] text-slate-400">alınan sonuç <b className={`font-mono ${tone(real)}`}>{usdS(real)}</b></span>}
      </div>
      {t.rungs && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-slate-300">
          <span className="text-slate-400">Alış kademeleri</span>
          {t.rungs.map((r) => (
            <span key={r.tag} title={r.err ?? undefined} className={`font-mono ${r.filled ? "text-emerald-200" : isFinal(r.st) ? "text-slate-500" : "text-sky-200"}`}>
              {r.qty}× {r.limit0 != null ? `$${f2(r.limit0)}` : "piyasa"} <span className="font-sans">{r.filled ? `✓ ${r.filled < r.qty ? `${r.filled} ` : ""}$${f2(r.avg ?? 0)}` : r.st === "rejected" ? "reddedildi" : isFinal(r.st) ? "iptal" : t.buy.cancel ? "iptal ediliyor" : "bekliyor"}</span>
            </span>
          ))}
          {!t.done && pend.length > 0 && <button type="button" disabled={b || t.buy.cancel} onClick={() => go({ a: "cancelBuy", id: t.id })} className={`${BTN} border-rose-400/60 bg-rose-500/10 text-rose-200`}>Bekleyen alışları iptal et</button>}
        </div>
      )}
      {!t.done && waiting && !t.rungs && (
        <div className="flex flex-wrap gap-1.5">
          {q?.ask != null && <button type="button" disabled={b || t.buy.cancel} onClick={() => go({ a: "reprice", id: t.id, price: q.ask })} className={`${BTN} ${PLAIN}`}>Limiti satış fiyatına çek (${f2(q.ask)})</button>}
          <Sure disabled={b || t.buy.cancel} ask="ONAYLA: piyasadan al" onGo={() => go({ a: "reprice", id: t.id, price: null })} cls={PLAIN}>Piyasadan al</Sure>
          <button type="button" disabled={b || t.buy.cancel} onClick={() => go({ a: "cancelBuy", id: t.id })} className={`${BTN} border-rose-400/60 bg-rose-500/10 text-rose-200`}>{t.buy.cancel ? "İptal ediliyor…" : "Alışı iptal et"}</button>
        </div>
      )}
      {t.buy.settled && t.legs.length > 0 && <div className="rounded border border-[#1c2635] bg-[#0b1019] px-2">{t.legs.map((l) => <LegRow key={l.id} t={t} l={l} desk={desk} entry={entry} />)}</div>}
      {!t.done && t.buy.settled && (
        <div className="flex flex-wrap gap-1.5">
          {free > 1 && <Sure disabled={b} ask="ONAYLA: 1 kontrat sat" onGo={() => go({ a: "sell", id: t.id, qty: 1 })} cls={PLAIN}>1 kontrat sat</Sure>}
          {free > 1 && <Sure disabled={b} ask={`ONAYLA: ${Math.floor(free / 2)} sat, stop alışa`} onGo={() => go({ a: "sell", id: t.id, qty: Math.floor(free / 2), be: true })} cls="border-emerald-400/60 bg-emerald-500/10 text-emerald-200">Yarısını sat + stopu alışa çek</Sure>}
          {free > 0 && <button type="button" disabled={b} onClick={() => go({ a: "be", id: t.id })} className={`${BTN} ${PLAIN}`}>Stopu alışa çek</button>}
          {free > 0 && !hasStop && t.buy.avg != null && [0.1, 0.2, 0.3].map((v) => {
            const px = Math.max(0.01, r2(entry * (1 - v)));
            return <button key={v} type="button" disabled={b || (bid != null && bid <= px)} title={bid != null && bid <= px ? "Satış fiyatı zaten bu seviyenin altında" : undefined} onClick={() => go({ a: "stop", id: t.id, price: px })} className={`${BTN} ${PLAIN}`}>Stop −%{Math.round(v * 100)} (${f2(px)})</button>;
          })}
          {hasStop && <button type="button" disabled={b} onClick={() => go({ a: "stop", id: t.id, price: null })} className={`${BTN} ${PLAIN}`}>Stopu kaldır</button>}
          <Sure disabled={b} ask="ONAYLA: hepsini piyasadan sat" onGo={() => go({ a: "close", id: t.id })} cls="border-rose-400/70 bg-rose-500/20 text-rose-100">Tümünü kapat</Sure>
        </div>
      )}
      <button type="button" onClick={() => setShowLog((v) => !v)} className="self-start text-[11.5px] text-slate-500 hover:text-slate-300">{showLog ? "▾" : "▸"} Emir günlüğü ({t.log.length})</button>
      {showLog && <div className="flex flex-col gap-0.5 text-[11.5px] text-slate-400">{t.log.slice().reverse().map((x, i) => <div key={i}><span className="font-mono text-slate-500">{nyClock(x.t)}</span> {x.text}</div>)}</div>}
    </div>
  );
}

/** v3.65: gerçek ve sandbox hesabın bakiyesi, günlük değişimi ve otomasyonun günlük bütçesi */
function Balances({ desk }: { desk: Desk }) {
  const s = desk.state, b = s?.balances;
  if (!s || !b) return null;
  const money = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const card = (title: string, x: AccountBalance | null, err: string | null, cls: string) => (
    <div className={`flex-1 rounded-md border bg-[#0b1019] px-3 py-2 ${cls}`}>
      <div className="text-[12.5px] font-bold text-slate-200">{title} {x && <span className="font-mono font-normal text-slate-400">{x.account}</span>}</div>
      {x ? (
        <div className="mt-1 flex flex-wrap gap-x-6 gap-y-1">
          <div><div className="text-[12.5px] text-slate-400">Bakiye</div><div className="font-mono text-[16px] font-bold text-slate-100">{money(x.equity)}</div></div>
          <div title="Bugün kapanan işlemler + açık pozisyonlar (Tradier). Para yatırma ve çekme sayılmaz."><div className="text-[12.5px] text-slate-400">Bugün</div>
            <div className={`font-mono text-[16px] font-bold ${Math.abs(x.day) < 0.005 ? "text-slate-300" : tone(x.day)}`}>{x.day < 0 ? "−" : x.day > 0 ? "+" : ""}{money(Math.abs(x.day))}{x.dayPct != null && ` (${x.day < 0 ? "−" : x.day > 0 ? "+" : ""}%${Math.abs(x.dayPct * 100).toFixed(2)})`}</div></div>
          <div><div className="text-[12.5px] text-slate-400">Opsiyon alım gücü</div><div className="font-mono text-[16px] font-bold text-slate-100">{money(x.power)}</div></div>
        </div>
      ) : null}
      {err && <div className="mt-1 text-[12.5px] text-amber-200">{x ? "Son okuma başarısız" : "Okunamadı"}: {err}</div>}
    </div>
  );
  const g = s.budget, on = usesBudget(s.auto.cfg);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 sm:flex-row">
        {card("Gerçek hesap", b.live, b.liveErr, "border-emerald-500/40")}
        {card("Sandbox (sanal para)", b.sandbox, b.sandboxErr, "border-violet-400/40")}
      </div>
      {on && <div className="text-[12.5px] leading-snug text-slate-300">
        {g ? <>Bugünkü bütçe <b className="font-mono text-white">${Math.floor(g.amount).toLocaleString("en-US")}</b> ({nyClock(g.at)}, {g.src === "live" ? "gerçek hesap" : "gerçek hesapta para yok, sandbox bakiyesi"}) · kalan <b className="font-mono text-white">${Math.floor(g.left).toLocaleString("en-US")}</b></>
          : <>Günlük bütçe otomasyon açıkken her işlem günü 09:30 ET&apos;de okunur.</>}
      </div>}
    </div>
  );
}

/** v3.66: emirlerin gideceği hesap. Gerçek hesaba geçiş söz yazılarak ve ikinci dokunuşla; otomasyon geçişte kapanır. */
function EnvSwitch({ desk }: { desk: Desk }) {
  const [show, setShow] = useState(false);
  const [word, setWord] = useState("");
  const s = desk.state;
  if (!s) return null;
  const real = s.env === "live", nOpen = s.tickets.filter((t) => !t.done).length;
  if (!real && !s.liveReady) return null;
  return (
    <div className={`flex flex-col gap-2 rounded-md border px-3 py-2 text-[12.5px] text-slate-200 ${real ? "border-rose-400 bg-rose-600/15" : "border-[#2a3648] bg-[#0b1019]"}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span>Emirler şu hesaba gider:</span><Badge d={s} />
        {real ? <Sure disabled={desk.busy || nOpen > 0} ask="ONAYLA: sandbox'a dön, otomasyon kapanır" onGo={() => void desk.act({ a: "env", env: "sandbox" })} cls={PLAIN}>Sandbox&apos;a dön</Sure>
          : <button type="button" aria-expanded={show} onClick={() => { setShow(!show); setWord(""); }} className={`${BTN} ${PLAIN}`}>{show ? "Vazgeç" : "Gerçek hesaba geç"}</button>}
        {nOpen > 0 && <span className="text-slate-400">Hesap değiştirmek için önce açık emir ve pozisyonlar kapanmalı.</span>}
      </div>
      {show && !real && (
        <div className="flex flex-col gap-2 border-t border-[#1c2635] pt-2">
          <div className="leading-snug">Geçince alış ve satışlar gerçek Tradier hesabında ({s.balances?.live ? <b className="font-mono">{s.balances.live.account}, ${s.balances.live.equity.toFixed(2)}</b> : "bakiye okunamadı"}) gerçek parayla yapılır. Otomasyon kapanır, istersen sonra ayrıca açarsın.{s.auto.cfg.sl == null && <b className="text-amber-200"> Otomasyon ayarında stop yok: bir işlemde kontrata ödenen paranın tamamı kaybedilebilir.</b>}</div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2">Onay için {LIVE_WORD} yaz <input aria-label="Onay sözü" value={word} onChange={(e) => setWord(e.target.value)} className="w-[150px] rounded border border-[#2a3648] bg-[#0a0e17] px-2 py-1 font-mono text-[14px] text-white outline-none" /></label>
            <Sure disabled={desk.busy || nOpen > 0 || word.trim().toLocaleUpperCase("tr-TR") !== LIVE_WORD} ask="ONAYLA: gerçek hesaba geç" onGo={() => void desk.act({ a: "env", env: "live", word: LIVE_WORD }).then((ok) => { if (ok) setShow(false); })} cls="border-rose-300 bg-rose-600/50 text-white hover:bg-rose-600/70">Gerçek hesaba geç</Sure>
          </div>
        </div>
      )}
      {desk.msg && <div className="font-semibold text-rose-300">{desk.msg}</div>}
    </div>
  );
}

export function DeskPositions({ desk }: { desk: Desk }) {
  const s = desk.state;
  if (!s?.configured || (!s.tickets.length && !s.error)) return null;
  const act = s.tickets.filter((t) => !t.done), done = s.tickets.filter((t) => t.done).reverse();
  const cap = capitalOf(s.tickets, (t) => s.quotes[t.occ]?.bid ?? null), money = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
  const nBuy = s.tickets.filter((t) => t.buy.filled > 0).length;
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-[13px] text-slate-200">Emirlerim</b><Badge d={s} />
        {act.length > 1 && <Sure disabled={desk.busy} ask="ONAYLA: bütün pozisyonları kapat" onGo={() => void desk.act({ a: "closeAll" })} cls="border-rose-400/70 bg-rose-500/20 text-rose-100">Bütün pozisyonları kapat</Sure>}
        {desk.busy && <span className="text-[12.5px] text-slate-400">işleniyor…</span>}
      </div>
      {(desk.msg || s.error) && <div className="rounded border border-rose-500/50 bg-rose-500/10 px-3 py-1.5 text-[12.5px] font-semibold text-rose-200">{desk.msg ?? `Tradier okunamadı: ${s.error}`}</div>}
      {cap.put > 0 && (
        <div className="flex flex-col gap-1.5 rounded-md border border-[#2a3648] bg-[#0b1019] px-3 py-2">
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 sm:flex sm:flex-wrap">
            {([["Konulan sermaye", money(cap.put), "text-slate-100"], ["Oluşan sermaye", cap.now == null ? "—" : money(cap.now), cap.now == null ? "text-slate-100" : tone(cap.now - cap.put)],
              ["Sonuç", cap.now == null ? "—" : `${usdS(cap.now - cap.put)} (${pct(cap.now / cap.put - 1)})`, cap.now == null ? "text-slate-100" : tone(cap.now - cap.put)],
              ...(cap.open > 0 ? [["Açık pozisyonda", money(cap.open), "text-slate-100"]] : [])] as [string, string, string][]).map(([k, v, c]) => (
              <div key={k}><div className="text-[12.5px] text-slate-400">{k}</div><div className={`font-mono text-[16px] font-bold ${c}`}>{v}</div></div>
            ))}
          </div>
          <div className="text-[11.5px] leading-snug text-slate-500">Bugünkü {nBuy} alışın toplamı, komisyon hariç. Aynı para yeniden kullanıldıysa iki kez sayılır. {s.env === "live" ? "Gerçek hesabın canlı satış fiyatıyla." : <>Fiyatlar sandbox&apos;ın 15 dakika gecikmeli fiyatıdır; gerçek sonuç <b className="text-sky-200">Canlı takip</b> sekmesinde.</>}</div>
        </div>
      )}
      {act.slice().reverse().map((t) => <TicketCard key={t.id} t={t} desk={desk} />)}
      {done.length > 0 && <details><summary className="cursor-pointer text-[12.5px] text-slate-400">Bugün kapananlar ({done.length})</summary><div className="mt-2 flex flex-col gap-2">{done.map((t) => <TicketCard key={t.id} t={t} desk={desk} />)}</div></details>}
    </section>
  );
}

/** ticket'ın bağlı olduğu tetik anı (sn): otomasyonda t0, elle/kurulumda motor işlem kimliğinden (`tarih-HHMM-etiket`) */
function trigOf(t: Ticket): number | null {
  if (t.auto?.t0) return t.auto.t0;
  const m = t.src ? /^(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})/.exec(t.src) : null;
  if (!m) return null;
  const d = nyParts(t.createdAt);
  return d.ymd === m[1] ? t.createdAt - (d.minutes - (Number(m[2]) * 60 + Number(m[3]))) * 60 - (t.createdAt % 60) : null;
}
const fillOf = (t: Ticket) => t.log.find((x) => x.text.startsWith("Alış doldu") || x.text.startsWith("Alış kademesi doldu"))?.t ?? null;
const ago = (s: number) => (s < 90 ? `${s} sn` : s < 5400 ? `${Math.round(s / 60)} dk` : `${Math.round(s / 3600)} sa`);

/**
 * v3.57 TETİKTE AL (kullanıcı talebi 2026-12-22): erken uyarı sürerken kontrat sabitlenir, tek dokunuşla kurulur; o 5m mum aynı
 * yönde TETİK verirse sunucu ilk iki okumada (≈5–10 sn) piyasadan alır. Tetik gelmezse kurulum düşer. Tetikten sonraki 2 dakikada
 * kurulum yoksa ŞİMDİ PİYASADAN AL tek dokunuştur. Ölçüm: tetikten sonra beklemek gerçek primde ortalama %8,5 pahalı (18 işlem).
 */
export function ArmCard({ desk, seed, prewarn, trig, nowSec, block }: {
  desk: Desk; seed: { side: OptSide; strike: number; expiry: string; qty: number; ask: number | null };
  /** canlı erken uyarı: 5m mumu (başlangıç) ve yönü */
  prewarn: { t: number; side: string | null; clock: string } | null;
  /** son 2 dk içindeki tetik (bu kontrat için) */
  trig: { tradeId: string; t0: number } | null;
  nowSec: number; block?: string | null;
}) {
  const [qtyU, setQty] = useState<number | null>(null);
  const s = desk.state;
  if (!s?.configured) return null;
  const arm = s.auto.arm ?? null, byBud = s.budget && seed.ask != null && usesBudget(s.auto.cfg) ? budgetPlan(seed.qty, seed.ask, s.budget.left) : null;
  const qty = qtyU ?? Math.min(DESK_MAX_QTY, Math.max(1, byBud?.n ?? seed.qty));
  const legs = byBud && qty === byBud.n ? byBud.legs : [{ qty, tp: { k: "pct" as const, v: 0.2 } }];
  const pwOk = !!prewarn && prewarn.side === seed.side && nowSec < prewarn.t + 300;
  const bought = trig ? s.tickets.some((t) => t.src === trig.tradeId) : false;
  const nowOk = !!trig && !bought && nowSec - trig.t0 < 120 && !arm;
  if (!arm && !pwOk && !nowOk) return null;
  const cost = (seed.ask ?? 0) * qty * 100, over = seed.ask != null && cost > DESK_MAX_COST;
  const dis = desk.busy || !!block || over;
  const name = (c: { side: OptSide; strike: number; expiry: string }) => nameOf(c);
  return (
    <div className={`flex flex-col gap-2 rounded-md border-2 px-3 py-2.5 ${arm ? "border-emerald-400 bg-emerald-500/15" : "animate-pulse border-[#facc15] bg-[#facc15]/10"}`}>
      {arm ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <b className="text-[14px] text-emerald-100">✓ TETİKTE AL KURULDU</b>
          <span className={`font-mono text-[14px] font-extrabold ${arm.side === "CALL" ? "text-emerald-300" : "text-rose-300"}`}>{name(arm)}</span>
          <span className="text-[13px] text-slate-200">{arm.qty} kontrat · {nyClock(arm.bar + 300)} kapanışında {arm.side} tetiği gelirse sunucu piyasadan alır{nowSec >= arm.bar + 300 ? ` — kapanış geçti, tetik okunuyor (en çok ${ARM_GRACE_SEC} sn)` : ` — kapanışa ${arm.bar + 300 - nowSec} sn`}</span>
          <button type="button" disabled={desk.busy} onClick={() => void desk.act({ a: "disarm" })} className={`${BTN} border-rose-400/60 bg-rose-500/10 text-rose-200`}>Kurulumu iptal et</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Num label="Kontrat sayısı" value={qty} onChange={setQty} step={1} min={1} max={DESK_MAX_QTY} w="w-[52px]" />
          {pwOk && prewarn && (
            <button type="button" disabled={dis} onClick={() => void desk.act({ a: "arm", side: seed.side, strike: seed.strike, expiry: seed.expiry, qty, legs, bar: prewarn.t })}
              className="rounded-md border-2 border-[#facc15] bg-[#facc15]/25 px-4 py-2 text-[15px] font-extrabold text-white hover:bg-[#facc15]/40 disabled:opacity-40">
              ⚡ TETİKTE AL · {qty} {name(seed)}
            </button>
          )}
          {nowOk && trig && (
            <button type="button" disabled={dis} onClick={() => void desk.act({ a: "open", id: newId(), side: seed.side, strike: seed.strike, expiry: seed.expiry, qty, type: "market", limit: null, legs, autoBe: false, src: trig.tradeId })}
              className="rounded-md border-2 border-emerald-300 bg-emerald-500/30 px-4 py-2 text-[15px] font-extrabold text-white hover:bg-emerald-500/45 disabled:opacity-40">
              ŞİMDİ PİYASADAN AL · {qty} {name(seed)}
            </button>
          )}
          {seed.ask != null && <span className="font-mono text-[13px] text-slate-200">satış ${f2(seed.ask)} · ≈${Math.round(cost).toLocaleString("en-US")}</span>}
          <span className="text-[12.5px] text-slate-300">{pwOk && prewarn ? `${prewarn.clock} kapanışında tetik gelirse piyasadan alınır; gelmezse emir gitmez.` : `Tetik ${nyClock(trig?.t0 ?? 0)}'de geldi, ${nowSec - (trig?.t0 ?? nowSec)} sn geçti.`}</span>
        </div>
      )}
      <div className="text-[11.5px] leading-snug text-slate-400">
        {s.env === "live" && <b className="text-rose-300">GERÇEK PARA. </b>}Tek dokunuş, onay sorulmaz. Kâr al {legs.map((l) => `${l.qty}× ${targetLabel(l.tp)}`).join(", ")}, stop yok;{byBud && byBud.n < 1 && <b className="text-amber-200"> Kalan bütçe (${Math.floor(s.budget?.left ?? 0)}) bir kontrata yetmiyor.</b>} alındıktan sonra Emirlerim&apos;de değiştirilebilir. Elle alınan emir gibi yönetilir: 15:50&apos;de kendiliğinden satılmaz.
        {s.auto.on && " Otomasyon açık: kurulum varsa o tetikte otomasyon yerine bu kontrat ve adet alınır."}
        {over && <b className="text-rose-300"> Tutar ${DESK_MAX_COST.toLocaleString("en-US")} sınırını aşıyor.</b>}
        {block && <b className="text-amber-200"> {block}</b>}
        {desk.msg && <b className="text-rose-300"> {desk.msg}</b>}
      </div>
    </div>
  );
}

/** v3.57 Emir iletimi sekmesi: motor yönü · iletim sağlığı */
function TradierTab({ desk, dir }: { desk: Desk; dir: { text: string; cls: string } | null }) {
  const s = desk.state;
  if (!s) return null;
  const h = s.health, arm = s.auto.arm ?? null, now = h?.at ?? 0;
  const ts = s.tickets.slice().sort((a, b) => a.createdAt - b.createdAt);
  const rows = ts.map((t) => ({ t, t0: trigOf(t), fill: fillOf(t) }));
  const syncAge = h && h.syncedAt ? now - h.syncedAt : null;
  const okCls = (ok: boolean | null) => (ok == null ? "text-slate-300" : ok ? "text-emerald-300" : "text-rose-300");
  const th = "px-2 py-1 text-left font-semibold text-slate-400", td = "px-2 py-1 font-mono";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <b className="text-[12.5px] text-slate-300">Motor yönü</b>
        <div className={`rounded-md border-2 px-3 py-1.5 text-[13px] font-bold ${dir?.cls ?? "border-[#1c2635] text-slate-300"}`}>{dir?.text ?? "Motor şu an yön vermiyor"}</div>
        <div className="text-[12.5px] text-slate-300">
          Otomasyon <b className={s.auto.on ? "text-emerald-300" : "text-slate-400"}>{s.auto.on ? "AKTİF" : "pasif"}</b>
          {arm ? <> · tetikte al kurulu: <b className="font-mono">{nameOf(arm)}</b> {arm.qty} kontrat ({nyClock(arm.bar + 300)} kapanışı)</> : " · tetikte al kurulu değil"}
          {s.auto.feed && <b className="text-amber-200"> · {s.auto.feed}</b>}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <b className="text-[12.5px] text-slate-300">Emir iletimi sağlığı</b>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-md border border-[#2a3648] bg-[#0b1019] px-3 py-2 text-[12.5px] sm:grid-cols-4">
          <div><div className="text-slate-400">{s.env === "live" ? "Gerçek hesap" : "Sandbox hesabı"}</div><b className={okCls(!!s.account)}>{s.account ?? "okunamadı"}</b></div>
          <div><div className="text-slate-400">Son eşitleme</div><b className={okCls(syncAge == null ? null : syncAge < 30)}>{syncAge == null ? "—" : `${ago(syncAge)} önce`}</b></div>
          <div><div className="text-slate-400">Emir API çağrıları</div><b className={okCls(h ? h.calls.n === 0 ? null : h.calls.ok === h.calls.n : null)}>{h ? `${h.calls.ok}/${h.calls.n} başarılı` : "—"}</b>{h?.calls.avgMs != null && <span className="text-slate-400"> · ort {h.calls.avgMs} ms, en uzun {h.calls.maxMs} ms</span>}</div>
          <div><div className="text-slate-400">Canlı veri (Tradier SPY)</div><b className={okCls(h ? !h.feed.paused : null)}>{h ? (h.feed.paused ? "duraklatıldı" : "akıyor") : "—"}</b>{h?.feed.last && <span className="text-slate-400"> · son kesinti {nyClock(h.feed.last.at)}: {h.feed.last.why}</span>}</div>
        </div>
        {(s.error || (h?.errors.length ?? 0) > 0) && (
          <div className="flex flex-col gap-0.5 rounded border border-rose-500/30 bg-rose-500/[0.06] px-3 py-1.5 text-[12px] text-rose-200">
            {s.error && <div><b>Şu an:</b> {s.error}</div>}
            {h?.errors.map((e, i) => <div key={i}><span className="font-mono text-rose-300/80">{nyClock(e.t)}</span> {e.text}</div>)}
          </div>
        )}
        {rows.length > 0 ? (
          <div className="overflow-x-auto rounded-md border border-[#1c2635]">
            <table className="w-full min-w-[560px] text-[12.5px] text-slate-200">
              <thead className="bg-[#0f1623]"><tr><th className={th}>Kontrat</th><th className={th}>Tetik</th><th className={th}>Emir gönderildi</th><th className={th}>Tradier</th><th className={th}>Dolum</th></tr></thead>
              <tbody>
                {rows.map(({ t, t0, fill }) => {
                  const acc = t.rungs ? `${t.rungs.filter((r) => r.id).length}/${t.rungs.length} kademe kabul` : t.buy.id ? "kabul edildi" : t.buy.st === "rejected" ? `reddedildi: ${t.buy.err ?? ""}` : "bekliyor";
                  return (
                    <tr key={t.id} className="border-t border-[#1c2635]">
                      <td className={`${td} ${t.side === "CALL" ? "text-emerald-300" : "text-rose-300"}`}>{nameOf(t)}{t.auto ? " · oto" : ""}</td>
                      <td className={td}>{t0 ? nyClock(t0) : "elle"}</td>
                      <td className={td}>{nyClock(t.createdAt, true)}{t0 ? <span className={t.auto || t.createdAt - t0 <= 20 ? "text-emerald-300" : "text-amber-300"}> (tetikten {ago(Math.max(0, t.createdAt - t0))} sonra)</span> : ""}</td>
                      <td className={`${td} font-sans ${t.buy.st === "rejected" ? "text-rose-300" : "text-slate-300"}`}>{acc}</td>
                      <td className={td}>{fill ? <>{nyClock(fill, true)} <span className="text-slate-400">(gönderimden {ago(Math.max(0, fill - t.createdAt))} sonra)</span></> : t.buy.filled ? "doldu" : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <div className="text-[12.5px] text-slate-500">Bugün emir yok.</div>}
        <div className="text-[11.5px] leading-snug text-slate-500">Dolum anı sunucunun 4 sn&apos;lik eşitlemesinde görüldüğü andır. {s.env === "live" ? "Emirler gerçek hesaptadır." : "Sandbox fiyatı 15 dakika gecikmeli olduğu için dolum fiyatı canlıdan farklıdır; süreler gerçektir."}</div>
      </div>
    </div>
  );
}

/** v3.60: sistem kaydının (OptRec) canlı takip satırı — bütün değerler kayıttan gelir */
export interface SysRow {
  id: string; name: string; side: OptSide; trig: string; n: number;
  buy: number; buyClock: string; real: boolean;
  tp: number; tpClock: string | null;
  /** kâr alındıysa kâr al primi · bittiyse kapanış primi · açıksa şimdiki */
  now: number | null; nowClock: string | null;
  res: number | null; st: "AÇIK" | "KÂR ALINDI" | "BİTTİ";
}
const ST_CLS: Record<SysRow["st"], string> = { "AÇIK": "border-sky-400 bg-sky-500/20 text-sky-100", "KÂR ALINDI": "border-emerald-400 bg-emerald-500/20 text-emerald-100", "BİTTİ": "border-slate-500/60 bg-slate-500/10 text-slate-300" };
const usdOf = (r: SysRow) => (r.res == null ? 0 : r.res * r.buy * r.n * 100);

/** v3.60 CANLI TAKİP: sistem tablosundaki kayıtların kontrat adediyle dolar karşılığı */
function LiveBoard({ rows, onPopout }: { rows: SysRow[]; onPopout?: () => void }) {
  const put = rows.reduce((a, r) => a + r.buy * r.n * 100, 0), pnl = rows.reduce((a, r) => a + usdOf(r), 0);
  const th = "whitespace-nowrap px-2 py-1 text-left font-semibold text-slate-400", td = "whitespace-nowrap px-2 py-1.5 font-mono";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        {rows.length > 0 ? <b className={`font-mono text-[20px] ${tone(pnl)}`}>{usdS(pnl)} <span className="text-[14px]">({pct(pnl / put)})</span></b> : <span className="text-[12.5px] text-slate-500">Bugün işlem yok.</span>}
        {rows.length > 0 && <span className="text-[12.5px] text-slate-400">alış toplamı ${Math.round(put).toLocaleString("en-US")}</span>}
        {onPopout && <button type="button" onClick={onPopout} title="Ayrı pencerede aç (çoklu ekran)" className={`${BTN} ${PLAIN} ml-auto`}>⧉ Ayrı pencere</button>}
      </div>
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-[#1c2635]">
          <table className="w-full min-w-[640px] text-[12.5px] text-slate-200">
            <thead className="bg-[#0f1623]"><tr><th className={th}>Tetik</th><th className={th}>Kontrat</th><th className={th}>Alış</th><th className={th}>Kâr al (+%20)</th><th className={th}>Şimdi / çıkış</th><th className={th}>Sonuç</th><th className={th}>Durum</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-[#1c2635]">
                  <td className={td}>{r.trig} <b className={r.side === "CALL" ? "text-emerald-300" : "text-rose-300"}>{r.side}</b></td>
                  <td className={td}>{r.name} <span className="font-sans text-slate-400">× {r.n}</span></td>
                  <td className={td}>${f2(r.buy)} <span className="text-slate-500">{r.buyClock}</span>{!r.real && <span className="font-sans text-[11.5px] text-slate-500"> model</span>}</td>
                  <td className={`${td} text-emerald-300`}>${f2(r.tp)}{r.tpClock && <b> ✓ {r.tpClock}</b>}</td>
                  <td className={td}>{r.now != null ? `$${f2(r.now)}` : "—"}{r.nowClock && <span className="text-slate-500"> {r.nowClock}</span>}</td>
                  <td className={`${td} font-bold ${r.res == null ? "" : tone(r.res)}`}>{r.res == null ? "—" : `${pct(r.res)} · ${usdS(usdOf(r))}`}</td>
                  <td className={td}><span className={`rounded border px-1.5 font-sans text-[11.5px] font-bold ${ST_CLS[r.st]}`}>{r.st}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="text-[11.5px] leading-snug text-slate-500">Alış, kâr al ve sonuç aşağıdaki &quot;Bugünkü opsiyon takibi&quot; tablosunun aynısıdır (gerçek 1 dakikalık prim); burada yalnız kontrat adediyle çarpılır. Komisyon hariç, gerçek emir gönderilmez.</div>
    </div>
  );
}

/** v3.60: Emirlerim (sandbox) | Canlı takip (sistem kaydı) | Emir iletimi */
export function DeskBoard({ desk, dir, rows, onPopout }: { desk: Desk; dir: { text: string; cls: string } | null; rows: SysRow[]; onPopout?: () => void }) {
  const [tab, setTab] = useState<"orders" | "tradier" | "live">("orders");
  const s = desk.state;
  if (!s?.configured) return null;
  const nOpen = s.tickets.filter((t) => !t.done).length;
  const tc = (on: boolean) => `rounded-t border-x border-t px-3 py-1 text-[12.5px] font-semibold ${on ? "border-violet-400/60 bg-violet-500/15 text-violet-100" : "border-transparent text-slate-400 hover:text-slate-200"}`;
  const bad = !!s.error || (s.health?.feed.paused ?? false), pnl = rows.reduce((a, r) => a + usdOf(r), 0);
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-1 border-b border-[#2a3648]">
        <button type="button" onClick={() => setTab("orders")} className={tc(tab === "orders")}>Emirlerim ({s.env === "live" ? "GERÇEK PARA" : "sandbox"}){s.tickets.length ? ` · ${nOpen} açık · ${s.tickets.length} bugün` : ""}</button>
        <button type="button" onClick={() => setTab("live")} className={tc(tab === "live")}>Canlı takip{rows.length > 0 && <b className={`ml-1.5 font-mono ${tone(pnl)}`}>{usdS(pnl)}</b>}</button>
        <button type="button" onClick={() => setTab("tradier")} className={tc(tab === "tradier")}>Emir iletimi {bad ? <b className="text-rose-300">●</b> : <b className="text-emerald-300">●</b>}</button>
      </div>
      {tab === "orders" && <><EnvSwitch desk={desk} /><Balances desk={desk} /></>}
      {tab === "orders" ? (s.tickets.length || s.error ? <DeskPositions desk={desk} /> : <div className="text-[12.5px] text-slate-500">Bugün emir yok.</div>) : tab === "tradier" ? <TradierTab desk={desk} dir={dir} /> : <LiveBoard rows={rows} onPopout={onPopout} />}
    </section>
  );
}

const SLS: [string, number | null][] = [["−%10", 0.1], ["−%20", 0.2], ["−%30", 0.3], ["Stopsuz", null]];
const pick = (on: boolean) => `rounded border px-2 py-1 text-[12.5px] font-semibold ${on ? "border-sky-400 bg-sky-500/25 text-sky-50" : "border-[#2a3648] text-slate-300 hover:border-slate-400"}`;
const Field = ({ label, children }: { label: string; children: ReactNode }) => <div><div className="mb-1 text-[12.5px] text-slate-400">{label}</div><div className="flex flex-wrap items-center gap-1.5">{children}</div></div>;

/** v3.44 otomasyon: pasifken ayarlanır, açılınca BOGA Şefin onayladığı her yeni işlemi sunucu bu ayarla alır (v3.73) */
export function AutoPanel({ desk }: { desk: Desk }) {
  const [draft, setDraft] = useState<AutoCfg | null>(null);
  const [openU, setOpen] = useState(false);
  const [ownSl, setOwnSl] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const s = desk.state;
  if (!s?.configured) return null;
  const a = s.auto, c = draft ?? a.cfg, set = (p: Partial<AutoCfg>) => setDraft({ ...c, ...p });
  const n = c.qty ?? AUTO_SHARES, buys = c.buys ?? buyLadder(n);
  const refit = (qty: number | null, legs: AutoCfg["legs"]) => set({ qty, legs, ...(c.buys ? { buys: shareOut(c.buys, qty ?? AUTO_SHARES) } : {}) });
  const setQty = (qty: number | null) => refit(qty, legsFor(c.legs, qty ?? AUTO_SHARES));
  /** açıkken tek dokunuş: kayıtlı ayarın yalnız ilgili kısmı değişir, hemen uygulanır */
  const quick = (p: Partial<AutoCfg>) => { setDraft(null); void desk.act({ a: "auto", on: true, cfg: { ...a.cfg, ...p } }); };
  const nOpen = s.tickets.filter((t) => !t.done).length;
  const aN = a.cfg.qty ?? AUTO_SHARES, isPre = (k: BuyPreset) => (a.cfg.type === "ladder" ? samePreset(a.cfg.buys, k, aN) : k === "tetik" ? a.cfg.type === "market" : k === "alt" && a.cfg.type === "limit" && a.cfg.below === 0.12);
  const customSl = ownSl || !SLS.some(([, v]) => v === c.sl);
  return (
    <div className={`flex flex-col gap-2.5 rounded-md border px-3 py-2.5 text-slate-200 ${a.on ? "border-emerald-400/70 bg-emerald-500/10" : "border-[#2a3648] bg-[#0b1019]"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-[13px]">Otomasyon</b>
        <span className={`rounded border px-2 py-0.5 text-[12.5px] font-bold ${a.on ? "border-emerald-300 bg-emerald-500/25 text-emerald-50" : "border-[#2a3648] text-slate-400"}`}>{a.on ? "AKTİF" : "PASİF, takip manuel"}</span>
        <Badge d={s} />
        {a.on ? <button type="button" disabled={desk.busy} onClick={() => void desk.act({ a: "auto", on: false })} className={`${BTN} border-rose-400/70 bg-rose-500/20 text-rose-100`}>Pasif yap</button> : null}
        {(a.on || nOpen > 0) && <button type="button" disabled={desk.busy || !nOpen} onClick={() => void desk.act({ a: "closeAll" })} title="Bekleyen alışları iptal eder, eldeki bütün kontratları (otomatik ve elle alınan) piyasadan satar. Otomasyon açık kalır." className={`${BTN} border-rose-400 bg-rose-600/40 text-white hover:bg-rose-600/60`}>Tüm pozisyonları kapat{nOpen > 0 && ` (${nOpen})`}</button>}
        <button type="button" onClick={() => { setOpen(!openU); setDraft(null); }} className={`${BTN} ${PLAIN}`}>{openU ? "Ayarları gizle" : a.on ? "Ayarı değiştir" : "Ayarla ve aç"}</button>
      </div>
      {a.on && (
        <div className="text-[12.5px] leading-snug">
          {s.env === "live" && <b className="text-rose-300">Gerçek parayla alıyor. </b>}{autoText(a.cfg)}
          <div className="mt-0.5 text-slate-400">BOGA Şef AL deyince sunucu kendisi alır (1m teyidi, 15m yön, VIX, direnç); Şef pas geçerse almaz. Sayfa kapalı olsa da çalışır. Ayar değişikliği sonraki alıştan geçerlidir; gönderilmiş alışı değiştirmez.</div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-slate-400">Hızlı ayar</span>
            {BUY_PRE.map(([k, t]) => <button key={k} type="button" disabled={desk.busy || isPre(k)} onClick={() => quick({ type: "ladder", buys: buyPreset(k, aN) })} className={`rounded border px-2.5 py-1 text-[12.5px] font-semibold ${isPre(k) ? "border-sky-400 bg-sky-500/25 text-sky-50" : `${PLAIN} disabled:opacity-40`}`}>{t.replace("tetikten", "onayda")}</button>)}
            <button type="button" disabled={desk.busy} aria-pressed={usesBudget(a.cfg)} onClick={() => quick(usesBudget(a.cfg) ? { budget: false } : { budget: true, one: false, ...(a.cfg.qty != null ? { qty: null, legs: legsFor(a.cfg.legs, AUTO_SHARES), ...(a.cfg.buys ? { buys: shareOut(a.cfg.buys, AUTO_SHARES) } : {}) } : {}) })} className={`${BTN} ${usesBudget(a.cfg) ? "border-emerald-300 bg-emerald-500/25 text-emerald-50" : PLAIN}`}>{usesBudget(a.cfg) ? "✓ Bütçeye göre adet ve kâr al" : "Bütçeye göre adet ve kâr al"}</button>
            <button type="button" disabled={desk.busy} aria-pressed={!!a.cfg.one} onClick={() => quick({ one: !a.cfg.one })} className={`${BTN} ${a.cfg.one ? "border-amber-300 bg-amber-400/25 text-amber-50" : PLAIN}`}>{a.cfg.one ? "✓ Tek kontrat sınırı" : "Tek kontratla sınırla"}</button>
          </div>
        </div>
      )}
      {openU && (
        <>
          <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
            <Field label="Kontrat">
              <button type="button" onClick={() => c.qty != null && setQty(null)} className={pick(c.qty == null)}>Motor önerisi</button>
              <button type="button" onClick={() => c.qty == null && setQty(2)} className={pick(c.qty != null)}>Elle</button>
              {c.qty != null && <Num label="Otomasyon kontrat sayısı" value={c.qty} onChange={(v) => refit(v, fitRows(c.legs, v))} step={1} min={1} max={DESK_MAX_QTY} w="w-[52px]" />}
            </Field>
            <Field label="Alış emri">{([["Limit", "limit"], ["Kademeli", "ladder"], ["Piyasa", "market"]] as const).map(([t, v]) => <button key={v} type="button" onClick={() => set({ type: v, ...(v === "ladder" ? { buys } : {}) })} className={pick(c.type === v)}>{t}</button>)}</Field>
            {c.type !== "market" && (
              <>
                {c.type === "limit" && <Field label="Tetik priminin altı, %"><Num label="Limit yüzdesi" value={Math.round(c.below * 100)} onChange={(v) => set({ below: v / 100 })} step={1} min={0} max={50} w="w-[48px]" /></Field>}
                <Field label="Bekleme, dakika"><Num label="Limit bekleme süresi" value={c.wait} onChange={(v) => set({ wait: v })} step={1} min={1} max={30} w="w-[48px]" /></Field>
                <Field label={c.type === "ladder" ? "Dolmayan kademe" : "Dolmazsa"}>{([["Piyasadan al", "market"], ["İptal et", "cancel"]] as const).map(([t, v]) => <button key={v} type="button" onClick={() => set({ after: v })} className={pick(c.after === v)}>{t}</button>)}</Field>
              </>
            )}
          </div>
          {c.type === "ladder" && (
            <div className="flex flex-col gap-1.5">
              <BuyRows rows={buys} qty={n} share={c.qty == null} base={null} mkt="Şef onayında (piyasa)" onChange={(x) => set({ buys: x })} />
              <div className="text-[11.5px] leading-snug text-slate-500">İlk kademe Şef AL deyince piyasadan hemen alınır; yüzdeli kademeler tetik priminin altına limit emridir. İlk kademe dolunca kâr al emri hemen konur ve hedefler ortalama alışa göre güncellenir. İlk satışta bekleyen kademeler iptal edilir.{c.qty == null && " Motor 4'ten az kontrat önerirse kontratlar üstteki kademelere verilir."}</div>
            </div>
          )}
          {c.qty == null && !c.one && <label className="inline-flex items-center gap-1.5 text-[12.5px] text-slate-300"><input type="checkbox" checked={c.budget !== false} onChange={(e) => set({ budget: e.target.checked })} /> Adet ve kâr al bütçeye göre</label>}
          {usesBudget(c) ? <div className="text-[12.5px] leading-snug text-slate-400">Her gün 09:30&apos;da gerçek hesabın opsiyon alım gücü bütçe olur. Motorun önerdiği adet, bütçenin yettiği kadar alınır. Motor {STRONG_MIN} ve üstü önerirse kâr al {TP_STRONG.map((v) => targetLabel({ k: "pct", v })).join(" / ")}, daha az önerirse {TP_WEAK.map((v) => targetLabel({ k: "pct", v })).join(" / ")}; kontratlar basamaklara eşit dağılır, artan yakın hedefe gider.</div>
          : <div className="flex flex-col gap-1.5">
            <Presets qty={n} onPick={(legs) => set({ legs })} />
            <TargetRows rows={c.legs} qty={n} share={c.qty == null} entry={null} onChange={(legs) => set({ legs })} />
          </div>}
          <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
            <Field label="Stop (alışın altında)">
              {SLS.map(([t, v]) => <button key={t} type="button" onClick={() => { setOwnSl(false); set({ sl: v }); }} className={pick(!customSl && c.sl === v)}>{t}</button>)}
              <button type="button" onClick={() => { setOwnSl(true); set({ sl: c.sl ?? 0.25 }); }} className={pick(customSl)}>Elle</button>
              {customSl && c.sl != null && <><Num label="Stop yüzdesi" value={Math.round(c.sl * 100)} onChange={(v) => set({ sl: v / 100 })} step={1} min={1} max={95} w="w-[48px]" /><span className="text-[12.5px] text-slate-400">%</span></>}
            </Field>
            <div className="flex flex-col gap-1 text-[12.5px] text-slate-300">
              <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={!!c.one} onChange={(e) => set({ one: e.target.checked })} /> Alımı tek kontratla sınırla (yalnız ilk kademe ve ilk hedef kullanılır)</label>
              {c.legs.length > 1 && <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={c.autoBe} onChange={(e) => set({ autoBe: e.target.checked })} /> İlk kâr alınınca kalanın stopunu alışa çek</label>}
              <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={c.eod} onChange={(e) => set({ eod: e.target.checked })} /> 15:50 ET&apos;de (erken kapanış günü 12:50) elde kalanı sat</label>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-[#1c2635] pt-2">
            <Sure key={`${a.on}${JSON.stringify(c)}`} disabled={desk.busy} ask={a.on ? "ONAYLA: yeni ayarı uygula" : s.env === "live" ? "ONAYLA: GERÇEK PARAYLA otomasyonu aç" : "ONAYLA: otomasyonu aç"} onGo={() => void desk.act({ a: "auto", on: true, cfg: { ...c, legs: fitRows(c.legs, n) } }).then((ok) => { if (ok) { setDraft(null); setOpen(false); } })} cls="border-emerald-300 bg-emerald-500/30 text-white hover:bg-emerald-500/45">{a.on ? "Yeni ayarı uygula" : "Otomasyonu aç"}</Sure>
            <span className="text-[12.5px] text-slate-400">{autoText(c)}</span>
          </div>
          <div className="text-[11.5px] leading-snug text-slate-500">Kontratı motor seçer. {c.qty == null && `Adet, tetikte panelde yazan öneridir (en çok ${DESK_MAX_QTY} kontrat ve $${DESK_MAX_COST.toLocaleString("en-US")}). `}{c.sl == null && "Stop yok: istersen açık pozisyonda düğmeyle eklersin. "}Açıldıktan sonra Şefin onayladığı her yeni işlem alınır: günde en çok {AUTO_MAX_DAY}, aynı yönde tek pozisyon. Pasif yapınca yeni alış olmaz; açık pozisyonun kâr al ve stop emirleri yerinde kalır, gerisini sen yönetirsin.</div>
        </>
      )}
      {a.feed && <div className="text-[12.5px] font-semibold text-amber-200">{a.feed}</div>}
      {desk.msg && <div className="text-[12.5px] font-semibold text-rose-300">{desk.msg}</div>}
      {a.log.length > 0 && <button type="button" onClick={() => setShowLog((v) => !v)} className="self-start text-[11.5px] text-slate-500 hover:text-slate-300">{showLog ? "▾" : "▸"} Otomasyon günlüğü ({a.log.length})</button>}
      {showLog && <div className="flex flex-col gap-0.5 text-[11.5px] text-slate-400">{a.log.slice().reverse().map((x, i) => <div key={i}><span className="font-mono text-slate-500">{nyParts(x.t).ymd.slice(5).split("-").reverse().join(".")} {nyClock(x.t)}</span> {x.text}</div>)}</div>}
    </div>
  );
}
