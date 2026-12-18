"use client";

/**
 * SPY Prim Arşivi (/admin/spyengine/prim-arsivi) — alınan her kontratın gün içi gerçek 1 dk primi (Tradier), alış ve +%20/30/40/50 anları.
 * Kaynak: /api/admin/engine/SPY/optprem (mumlar) + /optarchive (işlem kayıtları). Yalnız okur. Yetki: /admin/** proxy.ts.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import TradeCard from "@/components/admin/spyengine/PremTradeCard";
import type { Bar } from "@/lib/spyengine/core";
import type { PremDoc } from "@/lib/spyengine/optPremStore";
import { applyReal, type OptRec } from "@/lib/spyengine/optionTrack";

const SYM = "SPY";
const dmy = (d: string) => d.split("-").reverse().join(".");
const nameOf = (r: OptRec) => `${SYM} ${r.dte === 0 ? "0DTE" : `${r.dte}DTE`} ${r.strike}${r.side === "CALL" ? "C" : "P"} ${r.expiry.slice(5).split("-").reverse().join(".")}`;

async function getJson<T>(url: string): Promise<T> {
  const j = await (await fetch(url, { credentials: "include", cache: "no-store" })).json();
  if (!j.ok) throw new Error(j.error ?? "veri alınamadı");
  return j as T;
}

export default function PremArchivePage() {
  const [days, setDays] = useState<string[] | null>(null);
  const [recsBy, setRecsBy] = useState<Map<string, OptRec[]>>(new Map());
  const [date, setDate] = useState<string | null>(null);
  const [doc, setDoc] = useState<PremDoc | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([
      getJson<{ days: string[] }>(`/api/admin/engine/${SYM}/optprem`),
      getJson<{ days: { date: string; recs: OptRec[] }[] }>(`/api/admin/engine/${SYM}/optarchive?days=250`),
    ]).then(([p, a]) => {
      if (!alive) return;
      const m = new Map(a.days.map((d) => [d.date, d.recs]));
      setRecsBy(m);
      const ds = p.days.filter((d) => m.get(d)?.length);
      setDays(ds);
      setDate((x) => x ?? ds[0] ?? null);
    }).catch((e) => { if (alive) setErr(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!date) return;
    let alive = true;
    const load = () => getJson<{ doc: PremDoc | null }>(`/api/admin/engine/${SYM}/optprem?date=${date}`)
      .then((j) => { if (alive) { setDoc(j.doc); setErr(null); } }).catch((e) => { if (alive) setErr(e instanceof Error ? e.message : String(e)); });
    void load();
    const id = setInterval(load, 5 * 60_000); // bugünün kaydı 5 dk'da bir büyür
    return () => { alive = false; clearInterval(id); };
  }, [date]);

  const under = useMemo(() => new Map((doc?.under ?? []).map((b) => [b[0], b[4]])), [doc]);
  const barsOf = (r: OptRec) => (doc && doc.date === date ? doc.contracts[`${r.side}|${r.strike}|${r.expiry}`]?.bars ?? [] : []);
  // sunucu kaydı gerçek prime çevirene kadar (kapanış sonrası) gün içi model kaydı burada aynı hesapla çevrilir
  const recs = useMemo(() => {
    const u = new Map((doc?.under ?? []).map((b): [number, Bar] => [b[0], { time: b[0], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5] }]));
    const now = doc?.updatedAt ? Math.floor(Date.parse(doc.updatedAt) / 1000) || 0 : 0;
    return (date ? recsBy.get(date) ?? [] : []).map((r) => (r.src === "tradier" || !now ? r : applyReal(r, barsOf(r), now, u)) ?? r).filter((r) => !r.pending && !r.skip).sort((a, b) => a.buy.t - b.buy.t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, date, recsBy]);

  return (
    <div className="min-h-screen bg-[#0a0e17] p-3 text-slate-300">
      <header className="mb-3 flex flex-wrap items-end justify-between gap-2 border-b border-[#1c2635] pb-2">
        <div>
          <h1 className="text-[16px] font-semibold text-[#eab308]">SPY Prim Arşivi</h1>
          <p className="text-[12.5px] text-slate-500">Alınan kontratların gerçek 1 dakikalık fiyatları (Tradier). Kayıt 16 Aralık 2026&apos;da başladı; önceki günlerin gerçek primi yok.</p>
        </div>
        <Link href="/admin/spyengine/v1" className="text-[12.5px] font-semibold text-sky-300 hover:text-sky-200">← SPY Engine</Link>
      </header>
      {err && <div className="mb-3 rounded-md border border-rose-500/50 bg-rose-500/10 px-3 py-2 text-[13px] text-rose-200">Arşiv alınamadı: {err}</div>}
      {!days ? !err && <div className="text-[13px] text-slate-500">yükleniyor…</div> : !days.length ? (
        <div className="rounded-md border border-[#1c2635] px-3 py-6 text-center text-[13px] text-slate-500">Henüz kayıt yok. İlk işlemden sonraki 5 dakika içinde burada görünür.</div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {days.slice(0, 40).map((d) => (
              <button key={d} type="button" onClick={() => setDate(d)} className={`rounded border px-2 py-1 text-[12.5px] font-semibold ${d === date ? "border-sky-400 bg-sky-500/20 text-sky-100" : "border-[#1c2635] text-slate-400 hover:text-slate-200"}`}>{dmy(d)} <span className="font-normal opacity-70">({recsBy.get(d)?.length ?? 0})</span></button>
            ))}
          </div>
          <div className="flex flex-col gap-3">
            {recs.map((r) => <TradeCard key={r.id} sym={SYM} name={nameOf(r)} r={r} under={under} bars={barsOf(r)} />)}
          </div>
        </>
      )}
    </div>
  );
}
