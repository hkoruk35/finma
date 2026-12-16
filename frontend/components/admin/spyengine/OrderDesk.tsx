"use client";

/**
 * v3.42 (2026-12-16) — EMİR MASASI: panelden Tradier'a alış + kademeli kâr al + stop. Şimdilik yalnız SANDBOX (sanal para),
 * yalnız "admin" rolü (sunucu 401 dönerse hiçbir şey çizilmez), yalnız SPY. Emir mantığı: lib/spyengine/orderDesk.ts.
 *  · BuyTicket: önerilen kontrat, adet ve limit hazır gelir, hepsi değiştirilebilir; iki adımda gönderilir.
 *  · DeskPositions: bekleyen alış ve açık pozisyon düğmeleri.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { nyClock } from "@/lib/spyengine/core";
import type { OptSide } from "@/lib/spyengine/optionPick";
import {
  DESK_MAX_COST, DESK_MAX_QTY, fitRows, heldOf, isFinal, ladderRows, leftOf, realizedOf, soldOf, targetLabel, tpPrice,
  type DeskAction, type DeskState, type Leg, type Target, type Ticket,
} from "@/lib/spyengine/orderDesk";

const f2 = (v: number) => v.toFixed(2);
const r2 = (v: number) => Math.round(v * 100) / 100;
const usdS = (v: number) => `${v >= 0 ? "+" : "−"}$${Math.abs(Math.round(v)).toLocaleString("en-US")}`;
const pct = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(Math.round(v * 100))}`;
const tone = (v: number) => (v >= 0 ? "text-emerald-300" : "text-rose-300");
const BTN = "rounded border px-2.5 py-1 text-[12.5px] font-semibold disabled:opacity-40";
const PLAIN = "border-[#2a3648] bg-[#0f1623] text-slate-200 hover:border-slate-400";
const CHIPS: { label: string; tp: Target }[] = [
  { label: "+%10", tp: { k: "pct", v: 0.1 } }, { label: "+%20", tp: { k: "pct", v: 0.2 } }, { label: "+%50", tp: { k: "pct", v: 0.5 } }, { label: "2x", tp: { k: "pct", v: 1 } },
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
function TargetPick({ tp, entry, onChange, disabled }: { tp: Target; entry: number; onChange: (t: Target) => void; disabled?: boolean }) {
  const chip = (on: boolean) => `rounded border px-2 py-1 text-[12.5px] font-semibold disabled:opacity-40 ${on ? "border-emerald-400 bg-emerald-500/25 text-emerald-50" : "border-[#2a3648] text-slate-300 hover:border-slate-400"}`;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {CHIPS.map((c) => <button key={c.label} type="button" disabled={disabled} onClick={() => onChange(c.tp)} className={chip(sameTp(tp, c.tp))}>{c.label}</button>)}
      <button type="button" disabled={disabled} onClick={() => onChange({ k: "price", v: tpPrice(tp, entry) ?? r2(entry * 1.2) })} className={chip(tp.k === "price")}>Elle</button>
      {tp.k === "price" && <Num label="Kâr al fiyatı" value={tp.v} onChange={(v) => onChange({ k: "price", v })} step={0.01} min={0.01} max={1000} digits={2} w="w-[66px]" />}
      <button type="button" disabled={disabled} onClick={() => onChange({ k: "none" })} className={chip(tp.k === "none")} title="Kâr al emri konmaz, elle satarsın">Hedefsiz</button>
    </span>
  );
}

const Badge = ({ d }: { d: DeskState }) => <span className="rounded border border-violet-400/60 bg-violet-500/15 px-2 py-0.5 text-[11.5px] font-bold text-violet-200">SANDBOX · sanal para{d.account ? ` · ${d.account}` : ""}</span>;

interface Row { qty: number; tp: Target }
export interface TicketSeed { side: OptSide; strike: number; expiry: string; limit: number; qty: number; ask: number | null; src: string | null }

/** Alış formu: elle değiştirilmeyen alanlar öneriyi izler. Önerilen kontrat değişince adet ve hedefler kalır, limit ve onay sıfırlanır.
 *  `sample`: öneri yok, örnek kontrat. `block`: alış düğmesinin kapalı olma nedeni. */
export function BuyTicket({ desk, seed, sample, block }: { desk: Desk; seed: TicketSeed; sample?: boolean; block?: string | null }) {
  const [qtyU, setQty] = useState<number | null>(null);
  const [limSet, setLimSet] = useState<{ key: string; v: number } | null>(null);
  const [market, setMarket] = useState(false);
  const [rowsU, setRows] = useState<Row[]>([{ qty: 1, tp: { k: "pct", v: 0.2 } }]);
  const [autoBe, setAutoBe] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const s = desk.state;
  if (!s) return null;
  const cKey = `${seed.side}|${seed.strike}|${seed.expiry}`;
  const limU = limSet?.key === cKey ? limSet.v : null;
  const setLim = (v: number | null) => setLimSet(v == null ? null : { key: cKey, v });
  const qty = qtyU ?? Math.min(DESK_MAX_QTY, Math.max(1, seed.qty)), limit = limU ?? seed.limit;
  const rows = fitRows(rowsU, qty);
  const entry = market ? seed.ask ?? limit : limit, cost = entry * qty * 100;
  const why = !s.configured ? "Tradier sandbox anahtarı sunucuda tanımlı değil, emir gönderilemez." : block ?? null;
  const setRow = (i: number, p: Partial<Row>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...p } : r)));
  /** satır adedi: artan komşudan alınır, azalan komşuya geçer (toplam = kontrat sayısı) */
  const bump = (i: number, d: 1 | -1) => {
    const o = rows.map((r) => ({ ...r }));
    const j = d > 0 ? o.map((r, k) => ({ k, q: r.qty })).filter((x) => x.k !== i && x.q > 0).sort((a, b) => b.q - a.q)[0]?.k : i === o.length - 1 ? i - 1 : i + 1;
    if (j == null || j < 0 || (d < 0 && o[i].qty < 1)) return;
    o[i].qty += d; o[j].qty -= d;
    setRows(o.filter((r) => r.qty > 0));
  };
  const addRow = () => {
    const o = rows.map((r) => ({ ...r })), big = o.reduce((a, r) => (r.qty > a.qty ? r : a));
    big.qty -= 1;
    const free = CHIPS.find((c) => !o.some((r) => sameTp(r.tp, c.tp)))?.tp ?? { k: "none" as const };
    setRows([...o, { qty: 1, tp: free }]);
  };
  const go = async () => {
    const id = newId();
    const ok = await desk.act({ a: "open", id, side: seed.side, strike: seed.strike, expiry: seed.expiry, qty, type: market ? "market" : "limit", limit: market ? null : limit, legs: rows, autoBe: autoBe && rows.length > 1, src: seed.src });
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
            {([["Limit", false], ["Piyasa", true]] as const).map(([t, m]) => <button key={t} type="button" onClick={() => setMarket(m)} className={`rounded px-2 py-0.5 font-semibold ${market === m ? "bg-sky-500/25 text-sky-100" : "text-slate-500 hover:text-slate-300"}`}>{t}</button>)}
          </div>
          {market ? <div className="py-1 font-mono text-[16px] font-bold text-slate-300">≈ ${f2(entry)}</div>
            : <Num label="Limit fiyatı" value={limit} onChange={setLim} step={0.01} min={0.01} max={1000} digits={2} w="w-[74px]" />}
        </div>
        {!market && (
          <div className="flex gap-1.5">
            <button type="button" onClick={() => setLim(null)} className={`${BTN} ${limU == null ? "border-sky-400 bg-sky-500/20 text-sky-100" : PLAIN}`}>Öneri ${f2(seed.limit)}</button>
            {seed.ask != null && <button type="button" onClick={() => setLim(seed.ask)} className={`${BTN} ${PLAIN}`}>Satış ${f2(seed.ask)}</button>}
          </div>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-slate-400">
          Kâr al dağılımı
          <button type="button" onClick={() => setRows([{ qty, tp: { k: "pct", v: 0.2 } }])} className={`${BTN} ${PLAIN}`}>Hepsi +%20</button>
          {qty > 1 && <button type="button" onClick={() => setRows(ladderRows(qty))} className={`${BTN} ${PLAIN}`}>Kademeli 10 / 20 / 50 / 2x</button>}
        </div>
        {rows.map((r, i) => {
          const p = tpPrice(r.tp, entry);
          return (
            <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded border border-[#1c2635] px-2 py-1.5">
              <span className="inline-flex items-center gap-1 font-mono text-[13px] font-bold">
                {rows.length > 1 && <button type="button" aria-label="Bu hedefin adedini azalt" onClick={() => bump(i, -1)} className="rounded border border-[#2a3648] px-1.5 hover:border-slate-400">−</button>}
                <span className="min-w-[68px] text-center">{r.qty} kontrat</span>
                {rows.length > 1 && <button type="button" aria-label="Bu hedefin adedini artır" onClick={() => bump(i, 1)} className="rounded border border-[#2a3648] px-1.5 hover:border-slate-400">+</button>}
              </span>
              <TargetPick tp={r.tp} entry={entry} onChange={(tp) => setRow(i, { tp })} />
              <span className="font-mono text-[12.5px] text-slate-400">{p != null ? <>${f2(p)} <b className={tone(p - entry)}>{usdS((p - entry) * r.qty * 100)}</b></> : "elle satılır"}</span>
            </div>
          );
        })}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {rows.length < qty && <button type="button" onClick={addRow} className={`${BTN} ${PLAIN}`}>+ Hedef ekle</button>}
          {rows.length > 1 && <label className="inline-flex items-center gap-1.5 text-[12.5px] text-slate-300"><input type="checkbox" checked={autoBe} onChange={(e) => setAutoBe(e.target.checked)} /> İlk kâr alınınca kalanın stopunu alışa çek</label>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-[#1c2635] pt-2">
        <Sure key={`${cKey}|${qty}|${market ? "m" : limit}|${JSON.stringify(rows)}`} disabled={!!why || desk.busy || cost > DESK_MAX_COST} onGo={() => void go()} ask={`ONAYLA: ${qty} kontrat ${market ? "piyasadan" : `$${f2(limit)} limit`} al`} cls="border-violet-300 bg-violet-500/30 text-white hover:bg-violet-500/45">
          {desk.busy ? "Gönderiliyor…" : "SANDBOX'TA AL"}
        </Sure>
        <span className="text-[12.5px] text-slate-400">Toplam <b className="font-mono text-slate-100">${Math.round(cost).toLocaleString("en-US")}</b>{cost > DESK_MAX_COST && <b className="text-rose-300"> · sınır ${DESK_MAX_COST.toLocaleString("en-US")}</b>}</span>
        {why && <span className="text-[12.5px] font-semibold text-amber-200">{why}</span>}
        {desk.msg ? <span className="text-[12.5px] font-semibold text-rose-300">{desk.msg}</span> : sent && <span className="text-[12.5px] text-emerald-300">{sent}</span>}
      </div>
      <div className="text-[11.5px] leading-snug text-slate-500">Sandbox fiyatları 15 dakika gecikmeli; emir bu gecikmeli fiyata göre dolar. Panelin gösterdiği canlı fiyatla aynı anda dolmayabilir.</div>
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
            <span className={l.stop != null ? "text-rose-200" : "text-slate-500"}>{l.stop != null ? <>stop <b className="font-mono">${f2(l.stop)}</b></> : "stop yok"}</span>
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
  const waiting = !isFinal(t.buy.st), bid = q?.bid ?? null, real = realizedOf(t);
  const openPnl = bid != null && held > 0 && t.buy.avg != null ? (bid - t.buy.avg) * held * 100 : null;
  const hasStop = t.legs.some((l) => leftOf(l) > 0 && !l.mkt && l.stop != null), free = t.legs.filter((l) => !l.mkt).reduce((a, l) => a + leftOf(l), 0);
  const go = (x: DeskAction) => void desk.act(x);
  const b = desk.busy;
  return (
    <div className={`flex flex-col gap-2 rounded-md border px-3 py-2 ${t.done ? "border-[#1c2635] opacity-80" : "border-violet-400/50 bg-violet-500/[0.06]"}`}>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <b className={`font-mono text-[14px] ${t.side === "CALL" ? "text-emerald-300" : "text-rose-300"}`}>{nameOf(t)}</b>
        {waiting ? <span className="text-[12.5px] text-sky-200">Alış bekliyor: {t.qty} kontrat {t.type === "limit" ? `$${f2(t.limit as number)} limit` : "piyasa"}{t.buy.filled > 0 && `, ${t.buy.filled} doldu`}</span>
          : t.buy.filled > 0 ? <span className="font-mono text-[12.5px] text-slate-300">{t.buy.filled} kontrat, alış ${f2(entry)}{!t.done && `, elde ${held}`}</span>
          : <span className="text-[12.5px] text-slate-400">{t.buy.err ?? "Alış iptal edildi"}</span>}
        {!t.done && q && <span className="font-mono text-[12.5px] text-slate-400" title="Sandbox fiyatı 15 dakika gecikmeli">sandbox alış ${bid != null ? f2(bid) : "—"} · satış ${q.ask != null ? f2(q.ask) : "—"}</span>}
        {openPnl != null && !t.done && <b className={`font-mono text-[16px] ${tone(openPnl)}`}>{usdS(openPnl)} {pct((bid as number) / entry - 1)}</b>}
        {t.legs.some((l) => soldOf(l) > 0) && <span className="text-[12.5px] text-slate-400">alınan sonuç <b className={`font-mono ${tone(real)}`}>{usdS(real)}</b></span>}
      </div>
      {!t.done && waiting && (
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
          {hasStop && <button type="button" disabled={b} onClick={() => go({ a: "stop", id: t.id, price: null })} className={`${BTN} ${PLAIN}`}>Stopu kaldır</button>}
          <Sure disabled={b} ask="ONAYLA: hepsini piyasadan sat" onGo={() => go({ a: "close", id: t.id })} cls="border-rose-400/70 bg-rose-500/20 text-rose-100">Tümünü kapat</Sure>
        </div>
      )}
      <button type="button" onClick={() => setShowLog((v) => !v)} className="self-start text-[11.5px] text-slate-500 hover:text-slate-300">{showLog ? "▾" : "▸"} Emir günlüğü ({t.log.length})</button>
      {showLog && <div className="flex flex-col gap-0.5 text-[11.5px] text-slate-400">{t.log.slice().reverse().map((x, i) => <div key={i}><span className="font-mono text-slate-500">{nyClock(x.t)}</span> {x.text}</div>)}</div>}
    </div>
  );
}

export function DeskPositions({ desk }: { desk: Desk }) {
  const s = desk.state;
  if (!s?.configured || (!s.tickets.length && !s.error)) return null;
  const act = s.tickets.filter((t) => !t.done), done = s.tickets.filter((t) => t.done).reverse();
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-[13px] text-slate-200">Emirlerim</b><Badge d={s} />
        {act.length > 1 && <Sure disabled={desk.busy} ask="ONAYLA: bütün pozisyonları kapat" onGo={() => void desk.act({ a: "closeAll" })} cls="border-rose-400/70 bg-rose-500/20 text-rose-100">Bütün pozisyonları kapat</Sure>}
        {desk.busy && <span className="text-[12.5px] text-slate-400">işleniyor…</span>}
      </div>
      {(desk.msg || s.error) && <div className="rounded border border-rose-500/50 bg-rose-500/10 px-3 py-1.5 text-[12.5px] font-semibold text-rose-200">{desk.msg ?? `Tradier okunamadı: ${s.error}`}</div>}
      {act.slice().reverse().map((t) => <TicketCard key={t.id} t={t} desk={desk} />)}
      {done.length > 0 && <details><summary className="cursor-pointer text-[12.5px] text-slate-400">Bugün kapananlar ({done.length})</summary><div className="mt-2 flex flex-col gap-2">{done.map((t) => <TicketCard key={t.id} t={t} desk={desk} />)}</div></details>}
    </section>
  );
}
