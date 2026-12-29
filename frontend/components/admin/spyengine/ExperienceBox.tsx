"use client";

/** Piyasa nabzı (endeksler, büyük şirketler, VIX) ve şefin deneyimi: şu anki kurulumun geçmişteki başarısı tek satırda; formasyon tablosu ve karne isteyince açılır. */
import { useEffect, useState } from "react";
import { nyClock } from "@/lib/spyengine/core";
import type { CardRow, ExperienceView, ExpNote } from "@/lib/spyengine/experienceStore";
import { PULSE_SYMS, type PulseWord } from "@/lib/spyengine/pulse";

export const EXP_CLS: Record<ExpNote["v"], string> = { "İYİ": "text-emerald-300", "NÖTR": "text-slate-300", "ZAYIF": "text-rose-300", "YOK": "text-slate-400" };
export const PULSE_CLS: Record<PulseWord, string> = { "DESTEKLİYOR": "text-emerald-300", "KARIŞIK": "text-amber-300", "TERS": "text-rose-300" };
const ALL_CLS: Record<CardRow["v"], string> = { ...EXP_CLS, ...PULSE_CLS };
const p1 = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(v).toFixed(1).replace(".", ",")}`;
const arrow = (v: number | null, eps: number) => (v == null ? "" : v > eps ? "▲" : v < -eps ? "▼" : "◆");
const trDate = (d: string) => d.split("-").reverse().join(".");
const pct = (w: number, n: number) => (n ? `%${Math.round((100 * w) / n)}` : "—");

export default function ExperienceBox({ who }: { who: "sef" | "hizli" }) {
  const [v, setV] = useState<ExperienceView | null>(null);
  const [err, setErr] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const j = await (await fetch("/api/admin/spyengine/v2/experience", { credentials: "include", cache: "no-store" })).json();
        if (alive) { setErr(!j.ok); if (j.ok) setV(j as ExperienceView); }
      } catch { if (alive) setErr(true); }
    };
    void load();
    const id = setInterval(() => void load(), 15_000);
    return () => { alive = false; clearInterval(id); };
  }, []);
  if (!v) return <div className="text-[12.5px] text-slate-400">Deneyim {err ? "okunamadı" : "yükleniyor…"}</div>;
  const c0 = v.card[who], rows = [...c0.exp, ...c0.pulse], any = rows.some((r) => r.n > 0), pl = v.pulse, th = "px-2 py-1 text-left font-medium", td = "px-2 py-1";
  const cell = (c: { n: number; win: number; avg: number }) => <td className={`${td} ${c.n < 60 ? "text-slate-500" : c.avg >= 0.04 ? "text-emerald-300" : c.avg <= -0.04 ? "text-rose-300" : "text-slate-300"}`}>{pct(c.win, c.n)} <span className="text-slate-500">({c.n})</span></td>;
  return (
    <div className="flex flex-col gap-1 border-t border-[#1c2635] pt-2 text-[12.5px] text-slate-300">
      {who === "hizli" && <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <b className="text-slate-200">Piyasa nabzı</b>
        {PULSE_SYMS.map((s) => {
          const x = pl.items[s], good = s === "VIX" ? -1 : 1;
          return x && <span key={s} title={x.m15 == null ? "Son 15 dakika ölçülüyor" : `Son 15 dakika ${p1(x.m15)}`} className="whitespace-nowrap"><span className="text-slate-400">{s}</span> {s === "VIX" ? `${x.px.toFixed(2).replace(".", ",")} ` : ""}<b className={x.day == null ? "text-slate-300" : x.day * good >= 0 ? "text-emerald-300" : "text-rose-300"}>{x.day == null ? "—" : p1(x.day)}</b> <span className="text-slate-400">{arrow(x.m15, s === "VIX" ? 0.3 : 0.05)}</span></span>;
        })}
        {!Object.keys(pl.items).length && <span className="text-slate-400">veri bekleniyor</span>}
        {!pl.open && Object.keys(pl.items).length > 0 && <span className="text-slate-500">seans kapalı, son değerler</span>}
        {pl.open && pl.stale && <span role="alert" className="text-amber-300">veri gecikti</span>}
      </div>}
      {who === "sef" && pl.open && pl.stale && <span role="alert" className="text-amber-300">Piyasa verisi gecikti</span>}
      {(["CALL", "PUT"] as const).map((s) => { const n = pl[s]; return n && <div key={s}>{s} için <b className={PULSE_CLS[n.v]}>{n.v}</b> · {n.text}</div>; })}
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="self-start font-semibold text-slate-200">{open ? "▾" : "▸"} Deneyim · {v.days} seans</button>
      {v.live && (["CALL", "PUT"] as const).map((s) => { const n = v.live?.[s]; return n && n.v !== "YOK" ? <div key={s}><b className={EXP_CLS[n.v]}>{s} · {n.v}</b> · {n.text} <span className="text-slate-500">({nyClock(v.live?.at ?? 0)} mumu)</span></div> : null; })}
      {open && (
        <>
          <p className="text-slate-400">Kitaptaki 12 formasyonun gerçek SPY geçmişindeki sonucu ({trDate(v.from)} – {trDate(v.upTo)}). &quot;Tuttu&quot;: 60 dakikada fiyat işlem yönünde 1 ATR gitti ya da 60. dakikada artıdaydı. Parantezdeki sayı kaç kez görüldüğü. Her akşam günün mumları eklenir. Yalnız bilgidir, işlemi engellemez.{who === "hizli" && " Piyasa nabzında yüzde bugünkü değişim, ok son 15 dakikanın yönüdür."}</p>
          <div className="overflow-x-auto"><table className="w-full min-w-[420px]">
            <thead><tr className="text-slate-400"><th className={th}>Formasyon</th><th className={th}>15m aynı yönde</th><th className={th}>15m ters ya da yatay</th></tr></thead>
            <tbody>{v.forms.map((f) => <tr key={f.id} className="border-t border-[#1c2635]"><td className={`${td} text-slate-200`}>{f.name}</td>{cell(f.same)}{cell(f.other)}</tr>)}</tbody>
          </table></div>
          <p className="font-semibold text-slate-200">Karne: şefin gerçek işlemleri</p>
          {any ? <div className="overflow-x-auto"><table className="w-full min-w-[420px]">
            <thead><tr className="text-slate-400"><th className={th}>Not</th><th className={th}>İşlem</th><th className={th}>Kazanan</th><th className={th}>Ortalama</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.v} className="border-t border-[#1c2635]"><td className={`${td} ${ALL_CLS[r.v]}`}>{r.v === "YOK" ? "Formasyon yok" : r.v in PULSE_CLS ? `Piyasa ${r.v}` : `Deneyim ${r.v}`}</td><td className={td}>{r.n}</td><td className={td}>{pct(r.win, r.n)}</td><td className={td}>{r.n ? `${r.avg >= 0 ? "+" : "−"}%${Math.abs(Math.round(r.avg * 100))}` : "—"}</td></tr>)}</tbody>
          </table></div> : <p className="text-slate-400">Henüz notlu işlem yok. İlk seanstan itibaren dolar.</p>}
        </>
      )}
    </div>
  );
}
