"use client";

/** Hunter raporu: genel · günlük · haftalık, endeks bazlı. Hesap engine.statOf'ta (sunucunun kullandığı aynı fonksiyon). */

import { useEffect, useMemo, useState } from "react";
import { HSYMS, statOf, type HSym, type HTrade } from "@/lib/hunter/engine";
import { nyParts } from "@/lib/spyengine/core";
import { money, pct1 } from "./format";

const weekOf = (ymd: string) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
const tr = (ymd: string) => ymd.split("-").reverse().join(".");
const TH = "px-2 py-1.5 text-right font-semibold first:text-left";
const TD = "px-2 py-1.5 text-right font-mono first:text-left first:font-sans";

function Table({ title, head, rows, fee }: { title: string; head: string; rows: [string, HTrade[]][]; fee: number }) {
  return (
    <section className="overflow-x-auto rounded-lg border border-[#1c2635] bg-[#0b1019]">
      <h3 className="border-b border-[#1c2635] px-3 py-2 text-[13px] font-semibold text-slate-100">{title}</h3>
      <table className="w-full min-w-[720px] text-[12.5px] text-slate-300">
        <thead><tr className="text-slate-400"><th className={TH}>{head}</th><th className={TH}>İşlem</th><th className={TH}>Kazanan</th><th className={TH}>+%20</th><th className={TH}>Stop</th><th className={TH}>Ort. sonuç</th><th className={TH}>Kazanç/kayıp</th><th className={TH}>Ort. süre</th><th className={TH}>En derin düşüş</th><th className={TH}>Net</th></tr></thead>
        <tbody>
          {rows.map(([k, ts]) => { const s = statOf(ts, fee); return (
            <tr key={k} className="border-t border-[#151c28]">
              <td className={TD}>{k}</td><td className={TD}>{s.n}</td><td className={TD}>{s.n ? `%${Math.round((100 * s.win) / s.n)}` : "—"}</td><td className={TD}>{s.tp}</td><td className={TD}>{s.stop}</td>
              <td className={TD}>{s.n ? pct1(s.avgPct) : "—"}</td><td className={TD}>{s.pf == null ? "—" : s.pf.toFixed(2).replace(".", ",")}</td><td className={TD}>{s.n ? `${s.avgMin.toFixed(1).replace(".", ",")} dk` : "—"}</td><td className={TD}>{s.maxDd ? money(-s.maxDd) : "—"}</td>
              <td className={`${TD} font-bold ${s.net > 0 ? "text-emerald-300" : s.net < 0 ? "text-rose-300" : ""}`}>{s.n ? money(s.net) : "—"}</td>
            </tr>); })}
          {!rows.length && <tr><td colSpan={10} className="px-3 py-3 text-slate-400">Henüz kapanan işlem yok.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}

export default function HunterReport({ closed }: { /** yeni kapanış olunca yenile */ closed: number }) {
  const [data, setData] = useState<{ trades: HTrade[]; fee: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sym, setSym] = useState<HSym | "TÜMÜ">("TÜMÜ");
  const [mode, setMode] = useState<"sim" | "live">("sim");
  useEffect(() => {
    let off = false;
    fetch("/api/admin/hunter?report=1", { credentials: "include", cache: "no-store" }).then((r) => r.json()).then((j) => { if (off) return; if (j.ok) { setData(j); setErr(null); } else setErr(j.error); }).catch(() => { if (!off) setErr("Rapor okunamadı"); });
    return () => { off = true; };
  }, [closed]);
  const v = useMemo(() => {
    const ts = (data?.trades ?? []).filter((t) => t.mode === mode && (sym === "TÜMÜ" || t.sym === sym));
    const by = (f: (t: HTrade) => string) => { const m = new Map<string, HTrade[]>(); for (const t of ts) { const k = f(t); m.set(k, [...(m.get(k) ?? []), t]); } return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])); };
    const day = (t: HTrade) => nyParts(t.at).ymd;
    return { ts, days: by(day), weeks: by((t) => weekOf(day(t))), why: by((t) => t.out!.why), setup: by((t) => t.setup ?? "Eski kural (v1.1'e kadar)"), cross: [["Taze kesişim (en çok 3 mum önce)", ts.filter((t) => t.crossAgo != null && t.crossAgo <= 3)], ["Eski kesişim / dizilim", ts.filter((t) => t.crossAgo == null || t.crossAgo > 3)]] as [string, HTrade[]][] };
  }, [data, sym, mode]);
  if (err) return <p className="text-[13px] text-rose-300">{err}</p>;
  if (!data) return <p className="text-[13px] text-slate-400">Rapor yükleniyor…</p>;
  const all = data.trades.filter((t) => t.mode === mode), tab = (on: boolean) => `rounded-md border px-2.5 py-1 text-[12.5px] font-semibold ${on ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200" : "border-[#2a3648] text-slate-300 hover:bg-white/5"}`;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5">
        {(["TÜMÜ", ...HSYMS] as const).map((s) => <button key={s} type="button" onClick={() => setSym(s)} className={tab(sym === s)}>{s === "TÜMÜ" ? "Tümü" : s}</button>)}
        <span className="mx-1 h-5 w-px bg-[#2a3648]" />
        <button type="button" onClick={() => setMode("sim")} className={tab(mode === "sim")}>Simülasyon</button>
        <button type="button" onClick={() => setMode("live")} className={tab(mode === "live")}>Gerçek hesap</button>
        <span className="text-[12.5px] text-slate-400">Net tutar, yön ve kontrat başına {money(data.fee).replace("+", "")} ücret varsayımı düşülmüş hâlidir.</span>
      </div>
      <Table title="Genel" head="Endeks" fee={data.fee} rows={sym === "TÜMÜ" ? [["Tümü", all], ...HSYMS.map((s) => [s, all.filter((t) => t.sym === s)] as [string, HTrade[]])] : [[sym, v.ts]]} />
      <Table title="Haftalık" head="Hafta" fee={data.fee} rows={v.weeks.map(([k, ts]) => [`${tr(k)} haftası`, ts])} />
      <Table title="Günlük" head="Gün" fee={data.fee} rows={v.days.map(([k, ts]) => [tr(k), ts])} />
      <div className="grid gap-3 xl:grid-cols-2">
        <Table title="Çıkış nedenine göre" head="Neden" fee={data.fee} rows={v.why} />
        <Table title="5m formasyona göre" head="Formasyon" fee={data.fee} rows={v.setup} />
        <Table title="5m EMA8/EMA20 kesişimine göre" head="Kesişim" fee={data.fee} rows={v.ts.length ? v.cross : []} />
      </div>
    </div>
  );
}
