"use client";

/**
 * v3.48 (2026-12-17, kullanıcı talebi) — KONTRAT TAKİBİ VE ARŞİVİ: her kontrat kendi sekmesinde, 1 dk prim grafiğiyle.
 *  Takipte: bugün hâlâ açık olan kontratlar (aynı anda birden çok olabilir), canlı primle.
 *  Arşiv: 17 Aralık 2026'dan itibaren gün gün, o günün bütün kontratları.
 * Yalnız okur. Grafik: SPY'de gerçek prim (Tradier; canlı akış, yoksa prim arşivi), diğer motorlarda dayanak mumundan model prim.
 */

import { useEffect, useMemo, useState } from "react";
import TradeCard from "@/components/admin/spyengine/PremTradeCard";
import { nyParts, type Bar } from "@/lib/spyengine/core";
import type { PremDoc } from "@/lib/spyengine/optPremStore";
import { OPT_TP_PCT, premAt, type OptRec, type PremBar } from "@/lib/spyengine/optionTrack";

const FROM = "2026-12-17";
const pct = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(Math.round(v * 100))}`;
const dmy = (d: string) => d.split("-").reverse().join(".");
const keyOf = (r: OptRec) => `${r.side}|${r.strike}|${r.expiry}`;
const tabCls = (on: boolean) => (on ? "border-sky-400 bg-sky-500/20 text-sky-100" : "border-[#1c2635] text-slate-400 hover:text-slate-200");

type Feed = Record<string, { bars: PremBar[]; quote: { bid: number | null; ask: number | null } | null }>;

/** dayanak mumundan model prim (gerçek prim kaydı olmayan motorlar) */
function modelBars(r: OptRec, src: Bar[], step: number): PremBar[] {
  const from = (r.trig ?? r.buy).t - 900, to = (r.end?.t ?? Infinity) + 300, up = r.side === "CALL";
  return src.filter((b) => { if (b.time < from || b.time > to) return false; const n = nyParts(b.time); return n.ymd === r.date && n.minutes >= 570 && n.minutes < 960; }).map((b): PremBar => [
    b.time, premAt(r.side, r, b.open, b.time), premAt(r.side, r, up ? b.high : b.low, b.time + step / 2),
    premAt(r.side, r, up ? b.low : b.high, b.time + step / 2), premAt(r.side, r, b.close, b.time + step), 0,
  ]);
}

/** sonu yazılmamış eski kayıt, aynı kontratın bitmiş kaydı varsa gösterilmez (aynı işlem iki sekme olmasın) */
const dedupe = (rs: OptRec[]) => {
  const k = (r: OptRec) => `${(r.trig ?? r.buy).clock}|${keyOf(r)}`, done = new Set(rs.filter((r) => r.end).map(k));
  return rs.filter((r) => r.end || !done.has(k(r)));
};

export default function ContractTabs({ symbol, today, recs, feed, liveOf, nameOf, real, m1, m5 }: {
  symbol: string;
  today: string;
  /** bugünün kayıtları (canlı) */
  recs: OptRec[];
  feed: Feed;
  liveOf: (r: OptRec) => { now: number } | null;
  nameOf: (r: OptRec) => string;
  real: boolean;
  m1: Bar[];
  m5: Bar[];
}) {
  const open = recs.filter((r) => !r.end);
  /** null = otomatik: açık kontrat varsa Takipte, yoksa Arşiv */
  const [view, setView] = useState<"open" | "arch" | null>(null);
  const v = view ?? (open.length ? "open" : "arch");
  const [date, setDate] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [past, setPast] = useState<{ date: string; recs: OptRec[] }[] | null>(null);
  const [docs, setDocs] = useState<Record<string, PremDoc | null>>({});
  const [err, setErr] = useState(false);

  useEffect(() => {
    if (v !== "arch" || !today) return;
    let alive = true;
    void fetch(`/api/admin/engine/${symbol}/optarchive?days=250`, { credentials: "include", cache: "no-store" }).then((r) => r.json()).then((j) => {
      if (!alive) return;
      setErr(!j.ok);
      if (j.ok) setPast((j.days as { date: string; recs: OptRec[] }[]).filter((d) => d.date >= FROM && d.date < today && d.recs.length).map((d) => ({ ...d, recs: dedupe(d.recs) })));
    }).catch(() => { if (alive) setErr(true); });
    return () => { alive = false; };
  }, [v, symbol, today]);

  const days = [...(recs.length && today >= FROM ? [{ date: today, recs }] : []), ...(past ?? [])].sort((a, b) => b.date.localeCompare(a.date));
  const day = days.find((d) => d.date === date) ?? days[0] ?? null;
  const shown = v === "open" ? today : day?.date ?? null;

  // prim arşivi (SPY): bitmiş kontratın grafiği; bugünün kaydı 5 dk'da bir büyür
  useEffect(() => {
    if (!real || !shown) return;
    let alive = true;
    const load = () => void fetch(`/api/admin/engine/${symbol}/optprem?date=${shown}`, { credentials: "include", cache: "no-store" })
      .then((r) => r.json()).then((j) => { if (alive && j.ok) setDocs((o) => ({ ...o, [shown]: j.doc as PremDoc | null })); }).catch(() => { /* sonraki denemede */ });
    load();
    const id = shown === today ? setInterval(load, 5 * 60_000) : null;
    return () => { alive = false; if (id) clearInterval(id); };
  }, [real, shown, symbol, today]);

  const list = (v === "open" ? open : day?.recs ?? []).slice().sort((a, b) => a.buy.t - b.buy.t);
  const r = list.find((x) => x.id === sel) ?? list.at(-1) ?? null;
  const doc = shown ? docs[shown] ?? null : null;
  const isToday = shown === today;
  const bars = (() => {
    if (!r) return [];
    if (real) {
      const a = (isToday ? feed[keyOf(r)]?.bars : null) ?? [], b = doc?.contracts[keyOf(r)]?.bars ?? [];
      return (a.at(-1)?.[0] ?? 0) >= (b.at(-1)?.[0] ?? 0) ? a : b;
    }
    return isToday && m1.length ? modelBars(r, m1, 60) : modelBars(r, m5, 300);
  })();
  const under = useMemo(() => new Map<number, number>([...(doc?.under ?? []).map((b): [number, number] => [b[0], b[4]]), ...(isToday ? m1.map((b): [number, number] => [b.time, b.close]) : [])]), [doc, isToday, m1]);

  /** sekmedeki sonuç: açıkken canlı (taşınan dahil), bitince kâr alındıysa +%20, yoksa takip sonu */
  const resOf = (x: OptRec) => {
    if (x.end) return x.tp ? OPT_TP_PCT : x.end.pct;
    const p = isToday ? liveOf(x)?.now : null;
    return p != null ? p / x.buy.prem - 1 : null;
  };

  return (
    <div className="flex flex-col gap-2">
      <div role="tablist" aria-label="Kontrat takibi" className="flex flex-wrap gap-1.5">
        {([["open", `Takipte (${open.length})`], ["arch", "Arşiv"]] as const).map(([k, t]) => (
          <button key={k} type="button" role="tab" aria-selected={v === k} onClick={() => { setView(k); setSel(null); }} className={`rounded-md border px-3 py-1.5 text-[13px] font-bold ${tabCls(v === k)}`}>{t}</button>
        ))}
      </div>
      {v === "arch" && days.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto pb-1" aria-label="Gün seç">
          {days.map((d) => (
            <button key={d.date} type="button" aria-pressed={d.date === day?.date} onClick={() => { setDate(d.date); setSel(null); }} className={`whitespace-nowrap rounded border px-2 py-1 text-[12.5px] font-semibold ${tabCls(d.date === day?.date)}`}>
              {d.date === today ? "Bugün " : ""}{dmy(d.date)} <span className="font-normal opacity-70">({d.recs.length})</span>
            </button>
          ))}
        </div>
      )}
      {list.length > 0 && (
        <div role="tablist" aria-label="Kontratlar" className="flex gap-1.5 overflow-x-auto pb-1">
          {list.map((x) => {
            const res = resOf(x), on = x.id === r?.id;
            return (
              <button key={x.id} type="button" role="tab" aria-selected={on} onClick={() => setSel(x.id)} className={`whitespace-nowrap rounded-md border px-2.5 py-1.5 text-left ${tabCls(on)}`}>
                <span className="block font-mono text-[13px] font-bold">{(x.trig ?? x.buy).clock} <span className={x.side === "CALL" ? "text-emerald-300" : "text-rose-300"}>{x.strike}{x.side === "CALL" ? "C" : "P"}</span></span>
                <span className="block text-[11.5px]">{!x.end && !isToday ? "yarım kayıt" : !x.end ? (x.tp ? "kâr alındı, taşınıyor" : "takipte") : x.tp ? "kâr alındı" : x.exit === "kâr kilidi" ? "kâr kilidi" : x.exit === "momentum" ? "momentum çıkışı" : "bitti"}{res != null && <b className={`ml-1 ${res >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{pct(res)}</b>}</span>
              </button>
            );
          })}
        </div>
      )}
      {r ? (
        <TradeCard key={r.id} partial={!r.end && !isToday} loading={real && !!shown && !(shown in docs)} sym={symbol} name={nameOf(r)} r={r} bars={bars} under={under} now={isToday && !r.end ? liveOf(r)?.now ?? null : null} quote={isToday && !r.end ? feed[keyOf(r)]?.quote ?? null : null} />
      ) : (
        <div className="rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-4 text-[12.5px] text-slate-400">
          {v === "open" ? "Şu an takipte kontrat yok. Bugün bitenler Arşiv sekmesinde." : err ? "Arşiv okunamadı, sayfayı yenile." : past == null ? "yükleniyor…" : "Henüz kayıt yok. Arşiv 17 Aralık 2026'dan itibaren dolar."}
        </div>
      )}
    </div>
  );
}
