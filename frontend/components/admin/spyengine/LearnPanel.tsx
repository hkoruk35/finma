"use client";
/**
 * v3.24 (2026-12-08) — Kendi kendine öğrenme paneli (GÖZLEM MODU). Veri: GET /api/admin/engine/{SEMBOL}/learn (learnStore).
 * · Saat sonu analizi: o saatte biten her işlem DOĞRU / YANLIŞ + nedeni; girişte uyan ders varsa dersin haklı çıkıp çıkmadığı.
 * · Etkin dersler: tekrar eden zararlı kalıp + istatistik + "engelleseydik ne olurdu" (derse uyan işlemlerin gerçekleşen toplamı).
 * · Kaldırılan dersler (düzeltme mekanizması) ve derse yaklaşan kalıplar.
 * Ders motor kararını DEĞİŞTİRMEZ — yalnız TETİK kaydına uyarı ekler.
 */
import { SURFACE } from "@/components/admin/spyengine/panels";
import { isTradingDay, nyClock, rthCloseMinOf } from "@/lib/spyengine/core";
import type { LearnView } from "@/lib/spyengine/learnStore";

const fR = (r: number) => `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r).toFixed(2).replace(".", ",")}R`;
const rCls = (r: number) => (r > 0 ? "text-emerald-400" : r < 0 ? "text-rose-400" : "text-slate-400");
const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

/** deleted: kullanıcının arşivden sildiği işlemler (`tarih|id`) — saat sonu analizinde gösterilmez (2026-12-18) */
export default function LearnPanel({ learn, today, deleted }: { learn: LearnView | null; today: string | null; deleted?: ReadonlySet<string> }) {
  if (!learn) {
    return <div className={`${SURFACE} px-3 py-2 text-[12px] text-slate-500`}>Öğrenme verisi yükleniyor…</div>;
  }
  const active = learn.lessons.filter((l) => l.until == null);
  const lifted = learn.lessons.filter((l) => l.until != null).slice(-6).reverse();
  const w = learn.window;
  return (
    <div className={`${SURFACE} flex flex-col gap-2 px-3 py-2`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[13px] font-bold text-slate-200">🧠 Öğrenme · gözlem modu</span>
        <span className="text-[11px] text-slate-500">
          ders uyarır, işlemi engellemez · pencere {w.sessions} seans ({w.from ? dmy(w.from) : "—"}–{w.to ? dmy(w.to) : "—"}) · {w.n} işlem · %{w.winPct} kazanç · <span className={rCls(w.sumR)}>{fR(w.sumR)}</span>
          {learn.updatedAt ? ` · analiz ${nyClock(Math.floor(Date.parse(learn.updatedAt) / 1000))} ET` : ""}
        </span>
      </div>

      {/* ── saat sonu raporları ── */}
      <div className="flex flex-col gap-1">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Saat sonu analizi <span className="font-normal normal-case text-slate-500">· DOĞRU / YANLIŞ motorun dayanak hareketine (R) göredir; opsiyon sonucu (+%20) işlem tablosunda</span></span>
        {learn.reports.length === 0 && <span className="text-[12px] text-slate-500">Henüz rapor yok — seans günü her saat sonunda (10:00–16:00 ET) yazılır.</span>}
        {learn.reports.filter((d) => isTradingDay(d.date)).slice(0, 2).map((d) => (
          <div key={d.date} className="flex flex-col gap-0.5">
            <span className="text-[11px] text-slate-500">{d.date === today ? "bugün" : dmy(d.date)}</span>
            {[...d.hours].reverse().filter((h) => h.trades.length > 0 || Number(h.hour.slice(0, 2)) * 60 <= rthCloseMinOf(d.date)).map((h0) => ({ ...h0, trades: h0.trades.filter((t) => !deleted?.has(`${d.date}|${t.id}`)) })).map((h) => (
              <div key={h.hour} className="rounded border border-[#1c2635] bg-[#0b1018] px-2 py-1 text-[12px]">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-mono font-bold text-sky-300">{h.hour}</span>
                  <span className="text-slate-400">{h.trades.length ? `${h.trades.length} işlem bitti` : "bu saatte biten işlem yok"}</span>
                  <span className="text-slate-500">· gün: {h.dayN} işlem <span className={rCls(h.dayR)}>{fR(h.dayR)}</span></span>
                </div>
                {h.trades.map((t) => (
                  <div key={t.id} className="mt-0.5 flex flex-wrap gap-x-2 pl-2">
                    <span className={`font-bold ${t.ok ? "text-emerald-400" : "text-rose-400"}`}>{t.ok ? "✓ DOĞRU" : "✗ YANLIŞ"}</span>
                    <span className="font-mono text-slate-300">{t.clock} {t.side}</span>
                    <span className={`font-mono ${rCls(t.r)}`}>{fR(t.r)}</span>
                    <span className="text-slate-400">{t.why.join(" · ")}</span>
                    {t.lesson && <span className={t.lessonRight ? "text-amber-300" : "text-slate-500"}>⚠ ders: {t.lesson} → {t.lessonRight ? "ders haklı çıktı" : "ders yanıldı"}</span>}
                  </div>
                ))}
                {h.created.map((c) => <div key={c} className="mt-0.5 pl-2 text-amber-300">＋ yeni ders: {c}</div>)}
                {h.lifted.map((c) => <div key={c} className="mt-0.5 pl-2 text-sky-300">↺ ders kaldırıldı: {c}</div>)}
              </div>
            ))}
          </div>
        ))}
      </div>

      {/* ── dersler ── */}
      <div className="flex flex-col gap-0.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Etkin dersler ({active.length})</span>
        {active.length === 0 && <span className="text-[12px] text-slate-500">Etkin ders yok — en az 15 işlemde tekrar eden, iki dönemde de zararlı (ort. ≤ −0,5R) kalıp aranıyor.</span>}
        {active.map((l) => (
          <div key={l.id} className="text-[12px]">
            <span className="text-amber-300">⚠ {l.text}</span>
            <span className="text-slate-500"> · {l.stats.n} işlem · %{l.stats.winPct} kazanç · ort. {fR(l.stats.avgR)} · toplam {fR(l.stats.sumR)} · {dmy(l.createdDate)}&apos;den beri</span>
            <span className="text-slate-400"> · engelleseydik: {l.shadow.n ? <>uyan {l.shadow.n} işlem <span className={rCls(-l.shadow.sumR)}>{l.shadow.sumR <= 0 ? `${fR(-l.shadow.sumR)} kazandırırdı` : `${fR(-l.shadow.sumR)} kaybettirirdi`}</span></> : "henüz uyan işlem yok"}</span>
          </div>
        ))}
      </div>

      {lifted.length > 0 && (
        <div className="flex flex-col gap-0.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Kaldırılan dersler (düzeltme)</span>
          {lifted.map((l) => (
            <div key={l.id} className="text-[12px] text-slate-500"><span className="text-slate-400">↺ {l.text}</span> · {l.liftDate ? dmy(l.liftDate) : ""} · {l.liftWhy}</div>
          ))}
        </div>
      )}

      {learn.watch.length > 0 && (
        <div className="flex flex-col gap-0.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">İzlenen kalıplar (henüz ders değil)</span>
          {learn.watch.map((x) => (
            <div key={x.text} className="text-[12px] text-slate-400">{x.text} <span className="text-slate-500">· {x.stat.n} işlem · %{x.stat.winPct} kazanç · ort. {fR(x.stat.avgR)} · toplam {fR(x.stat.sumR)}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}
