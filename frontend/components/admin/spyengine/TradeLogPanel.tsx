"use client";

/**
 * SPY / QQQ Engine — Önerilen İşlemler kaydı: bugün motorun önerdiği işlemler (canlı) + karar günlüğü arşivindeki
 * geçmiş günler (Supabase'te donmuş kayıtlar, son 60 seans). Hesap yok; yalnız listeler.
 *
 * v3.26 (2026-12-09, kullanıcı kuralı): BAŞARI KRİTERİ = opsiyon TP +%20 (Kontrat panelindeki opsiyon takibiyle aynı kayıt —
 * lib/spyengine/optionTrack). R (dayanak, +1R hedefi) bilgi olarak kalır. Zirve = alımdan sonra primin gördüğü en yüksek değer.
 *
 * 2026-12-09 (kullanıcı talebi): SERMAYE İSTATİSTİKLERİ — motorun önerdiği kontrat adedi × alış primi × 100 ile:
 * yatırılan sermaye, +%20'de kâr alma sonucu ($), taşısaydık sonucu ($), zirvede satsaydık sonucu ($, teorik üst sınır),
 * gün bazında en iyi / en kötü gün. Yalnız opsiyon kaydı olan ve sonuçlanmış işlemler; komisyon ve kayma yok.
 */

import { usePersistedState } from "@/lib/spyengine/usePersistedState";

export interface TradeRow {
  date: string; clock: string; side: string; mode: string; setup: string;
  /** motorun önerdiği kontrat adedi (sermaye istatistikleri) */
  contracts: number;
  entry: number; stop: number; target: number;
  exitClock: string | null; exit: number | null; exitWhy: string | null; r: number | null;
  /** opsiyon takip kaydı (yoksa null: arşivde bu işlemin kaydı yok) */
  opt?: {
    contract: string; buy: number; tpClock: string | null; tpPct: number;
    /** başarı sonucu: TP'ye değdiyse +%20, değmediyse takip sonu; açık ve TP'siz ise null */
    res: number | null;
    peak: number | null; peakClock: string | null;
    /** taşısaydık: takip sonundaki prim (alışa göre) */
    carry: number | null; endClock: string | null; open: boolean;
  } | null;
}

const f2 = (x: number | null | undefined) => (x == null ? "—" : x.toFixed(2));
const sgn = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(2)}`;
const pc = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(Math.round(v * 100))}`;
const usd = (v: number) => `$${Math.round(Math.abs(v)).toLocaleString("tr-TR")}`;
const usdS = (v: number) => `${v >= 0 ? "+" : "−"}${usd(v)}`;
const pnlCls = (v: number) => (v >= 0 ? "text-[#4ade80]" : "text-[#f87171]");

export default function TradeLogPanel({ today, past, todayLabel = "bugün" }: { today: TradeRow[]; past: TradeRow[]; todayLabel?: string }) {
  const [days, setDays] = usePersistedState("spyengine_ui_tradelog_days", 10);
  const todayDate = today[0]?.date;
  const archive = past.filter((t) => t.date !== todayDate);
  const dates = Array.from(new Set(archive.map((t) => t.date))).sort().reverse();
  const shown = dates.slice(0, days);
  const rows = [...today, ...archive.filter((t) => shown.includes(t.date))].sort((a, b) => (a.date === b.date ? b.clock.localeCompare(a.clock) : b.date.localeCompare(a.date)));
  const done = rows.filter((t) => t.r != null);
  const sumR = done.reduce((a, t) => a + (t.r ?? 0), 0);
  // başarı: TP +%20 — sonuçlanmış opsiyon kaydı olan işlemler (TP alındı ya da takip bitti)
  const optDone = rows.filter((t) => t.opt && (t.opt.tpClock != null || !t.opt.open));
  const tpHit = optDone.filter((t) => t.opt!.tpClock != null).length;
  const peaks = rows.filter((t) => t.opt?.peak != null).map((t) => t.opt!.peak as number);
  const avgPeak = peaks.length ? peaks.reduce((a, x) => a + x, 0) / peaks.length : null;
  const noOpt = rows.filter((t) => !t.opt).length;
  // ── sermaye: önerilen kontrat adedi × alış primi × 100 (sonuçlanmış opsiyon kayıtları) ──
  const capRows = optDone.map((t) => ({ t, cap: t.contracts * t.opt!.buy * 100 }));
  const capTotal = capRows.reduce((a, x) => a + x.cap, 0);
  const pnlTp = capRows.reduce((a, x) => a + x.cap * (x.t.opt!.res ?? 0), 0);
  const carryRows = capRows.filter((x) => x.t.opt!.carry != null);
  const pnlCarry = carryRows.reduce((a, x) => a + x.cap * x.t.opt!.carry!, 0);
  const capCarry = carryRows.reduce((a, x) => a + x.cap, 0);
  const pnlPeak = capRows.reduce((a, x) => a + x.cap * Math.max(0, x.t.opt!.peak ?? 0), 0);
  const capMax = capRows.reduce((a, x) => Math.max(a, x.cap), 0);
  const capDay = new Map<string, { cap: number; tp: number }>();
  for (const x of capRows) { const d = capDay.get(x.t.date) ?? { cap: 0, tp: 0 }; d.cap += x.cap; d.tp += x.cap * (x.t.opt!.res ?? 0); capDay.set(x.t.date, d); }
  const dayList = [...capDay.entries()].map(([date, v]) => ({ date, ...v }));
  const bestDay = dayList.length ? dayList.reduce((a, b) => (b.tp > a.tp ? b : a)) : null;
  const worstDay = dayList.length ? dayList.reduce((a, b) => (b.tp < a.tp ? b : a)) : null;
  const posDays = dayList.filter((d) => d.tp > 0).length;
  const maxDayCap = dayList.reduce((a, d) => Math.max(a, d.cap), 0);
  const dLabel = (d: string) => (d === todayDate ? todayLabel : d.slice(5).split("-").reverse().join("."));
  const byMode: Record<string, { n: number; tp: number; R: number }> = {};
  for (const t of rows) {
    const m = (byMode[t.mode] ??= { n: 0, tp: 0, R: 0 });
    if (t.opt && (t.opt.tpClock != null || !t.opt.open)) { m.n++; if (t.opt.tpClock != null) m.tp++; }
    m.R += t.r ?? 0;
  }

  return (
    <div className="overflow-hidden rounded-lg border border-[#1c2635] bg-[#0f141d]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c2635] px-3 py-1.5">
        <span className="text-[13px] font-semibold text-slate-200">Önerilen İşlemler</span>
        <span className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400">
          <span title="Başarı kriteri: opsiyon primi alıştan sonra +%20'ye değdi (Kontrat paneli opsiyon takibi)">
            TP +%20: <b className="text-[13px] text-[#4ade80]">{tpHit}/{optDone.length}</b> <b className="text-[#4ade80]">(%{optDone.length ? Math.round((100 * tpHit) / optDone.length) : 0})</b>
          </span>
          {avgPeak != null && <span className="text-emerald-200">ort. zirve {pc(avgPeak)}</span>}
          <span className="text-slate-500" title="Dayanak R sonucu — bilgi (motorun stop/1R yönetimi)">· R bilgi: <span className={sumR >= 0 ? "text-[#4ade80]/80" : "text-[#f87171]/80"}>{sgn(sumR)}R</span> ({done.length} kapanan)</span>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="rounded border border-[#1c2635] bg-[#0a0e17] px-1 py-0.5 text-[11px] text-slate-300">
            {[5, 10, 20, 60].map((n) => <option key={n} value={n}>{todayLabel} + son {n} gün</option>)}
          </select>
        </span>
      </div>
      {capRows.length > 0 && (
        <div className="grid grid-cols-2 gap-px border-b border-[#1c2635] bg-[#1c2635] font-mono text-[11px] sm:grid-cols-3 lg:grid-cols-6">
          <div className="bg-[#0f141d] px-3 py-1.5" title="Motorun önerdiği kontrat adedi × alış primi × 100, sonuçlanmış işlemler toplamı">
            <div className="font-sans text-[10.5px] text-slate-500">Yatırılan sermaye ({capRows.length} işlem)</div>
            <div className="text-[13px] font-bold text-sky-200">{usd(capTotal)}</div>
            <div className="text-[10.5px] text-slate-500">işlem başı ort. {usd(capTotal / capRows.length)} · en büyük {usd(capMax)}</div>
          </div>
          <div className="bg-[#0f141d] px-3 py-1.5" title="+%20'ye değen işlemde +%20 kâr alındı; değmeyende takip sonundaki prim (15m yön dönüşü / seans sonu)">
            <div className="font-sans text-[10.5px] text-slate-500">+%20&apos;de kâr alsaydık</div>
            <div className={`text-[13px] font-bold ${pnlCls(pnlTp)}`}>{usdS(pnlTp)}</div>
            <div className="text-[10.5px] text-slate-500">sermayeye göre {capTotal ? pc(pnlTp / capTotal) : "—"} · son {usd(capTotal + pnlTp)}</div>
          </div>
          <div className="bg-[#0f141d] px-3 py-1.5" title="Kâr almadan kontrat 15m yön dönene / seans sonuna kadar tutulsaydı">
            <div className="font-sans text-[10.5px] text-slate-500">Taşısaydık ({carryRows.length} işlem)</div>
            <div className={`text-[13px] font-bold ${pnlCls(pnlCarry)}`}>{usdS(pnlCarry)}</div>
            <div className="text-[10.5px] text-slate-500">sermayeye göre {capCarry ? pc(pnlCarry / capCarry) : "—"}</div>
          </div>
          <div className="bg-[#0f141d] px-3 py-1.5" title="Her işlem primin en yüksek değerinde satılsaydı — teorik üst sınır, gerçekte yakalanamaz">
            <div className="font-sans text-[10.5px] text-slate-500">Zirvede satsaydık (teorik)</div>
            <div className="text-[13px] font-bold text-emerald-200">{usdS(pnlPeak)}</div>
            <div className="text-[10.5px] text-slate-500">sermayeye göre {capTotal ? pc(pnlPeak / capTotal) : "—"} · son {usd(capTotal + pnlPeak)}</div>
          </div>
          <div className="bg-[#0f141d] px-3 py-1.5" title="+%20 kâr alma sonucuna göre gün bazında">
            <div className="font-sans text-[10.5px] text-slate-500">Günler (+%20 ile)</div>
            <div className="text-[13px] font-bold text-slate-200">{posDays}/{dayList.length} <span className="text-[11px] font-normal text-slate-500">kârlı gün</span></div>
            <div className="text-[10.5px] text-slate-500">günlük en yüksek sermaye {usd(maxDayCap)}</div>
          </div>
          <div className="bg-[#0f141d] px-3 py-1.5">
            <div className="font-sans text-[10.5px] text-slate-500">En iyi / en kötü gün</div>
            <div className="text-[12px]">{bestDay && <span className={pnlCls(bestDay.tp)}>{usdS(bestDay.tp)} <span className="text-slate-500">{dLabel(bestDay.date)}</span></span>}</div>
            <div className="text-[12px]">{worstDay && <span className={pnlCls(worstDay.tp)}>{usdS(worstDay.tp)} <span className="text-slate-500">{dLabel(worstDay.date)}</span></span>}</div>
          </div>
        </div>
      )}
      {Object.keys(byMode).length > 0 && (
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 border-b border-[#1c2635] px-3 py-1 font-mono text-[10.5px] text-slate-400">
          {Object.entries(byMode).map(([m, v]) => <span key={m}>{m}: TP <b className="text-[#4ade80]">{v.tp}/{v.n}</b>{v.n ? ` (%${Math.round((100 * v.tp) / v.n)})` : ""} · <span className={v.R >= 0 ? "text-[#4ade80]/70" : "text-[#f87171]/70"}>{sgn(v.R)}R</span></span>)}
          {noOpt > 0 && <span className="text-slate-600">{noOpt} işlemin opsiyon kaydı yok (arşiv öncesi)</span>}
        </div>
      )}
      <div className="max-h-[460px] overflow-auto">
        <table className="w-full text-[11.5px]">
          <thead className="sticky top-0 bg-[#0f141d] text-slate-500">
            <tr>
              <th className="px-2 py-1 text-left font-normal">tarih</th><th className="px-2 text-left font-normal">saat</th><th className="px-2 text-left font-normal">yön</th>
              <th className="px-2 text-left font-normal">mod / kurulum</th><th className="px-2 text-right font-normal">giriş</th><th className="px-2 text-right font-normal">stop</th>
              <th className="px-2 text-right font-normal">+1R hedef</th><th className="px-2 text-left font-normal">çıkış (dayanak)</th><th className="px-2 text-right font-normal" title="Dayanak R sonucu — bilgi">R</th>
              <th className="px-2 text-left font-normal">opsiyon · alış</th><th className="px-2 text-left font-normal text-[#4ade80]/80">TP +%20</th>
              <th className="px-2 text-right font-normal">zirve</th><th className="px-2 text-right font-normal" title="TP'ye değdiyse +%20; değmediyse takip sonu (15m yön dönüşü / seans sonu)">sonuç</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={13} className="px-3 py-4 text-center text-slate-500">Kayıtlı işlem yok.</td></tr>}
            {rows.map((t, i) => (
              <tr key={`${t.date}-${t.clock}-${t.mode}-${i}`} className={`border-t border-[#151c28] ${t.date === todayDate ? "bg-sky-500/5" : ""}`}>
                <td className="px-2 py-1 font-mono text-slate-400">{t.date === todayDate ? todayLabel : t.date.slice(5)}</td>
                <td className="px-2 font-mono text-slate-300">{t.clock}</td>
                <td className={`px-2 font-bold ${t.side === "CALL" ? "text-[#4ade80]" : "text-[#f87171]"}`}>{t.side}</td>
                <td className="px-2 text-slate-300"><span className="font-semibold">{t.mode}</span> <span className="text-slate-500">· {t.setup}</span></td>
                <td className="px-2 text-right font-mono text-slate-200">{f2(t.entry)}</td>
                <td className="px-2 text-right font-mono text-slate-400">{f2(t.stop)}</td>
                <td className="px-2 text-right font-mono text-slate-400">{f2(t.target)}</td>
                <td className="px-2 font-mono text-slate-400">{t.exitClock ? `${t.exitClock} ${f2(t.exit)} · ${t.exitWhy ?? ""}` : <span className="text-sky-300">açık</span>}</td>
                <td className={`px-2 text-right font-mono ${t.r == null ? "text-slate-500" : t.r >= 0 ? "text-[#4ade80]/80" : "text-[#f87171]/80"}`}>{t.r == null ? "—" : sgn(t.r)}</td>
                <td className="whitespace-nowrap px-2 font-mono text-slate-300">{t.opt ? <>{t.opt.contract} <span className="text-sky-200">${f2(t.opt.buy)}</span></> : <span className="text-slate-600">—</span>}</td>
                <td className="whitespace-nowrap px-2 font-mono">{!t.opt ? <span className="text-slate-600">—</span> : t.opt.tpClock ? <b className="text-[#4ade80]">✓ {t.opt.tpClock}</b> : t.opt.open ? <span className="text-sky-300">bekleniyor</span> : <span className="text-[#f87171]">✗ değmedi</span>}</td>
                <td className="whitespace-nowrap px-2 text-right font-mono text-emerald-200" title={t.opt?.peakClock ? `zirve ${t.opt.peakClock}` : ""}>{t.opt?.peak != null ? <>{pc(t.opt.peak)} <span className="text-slate-500">{t.opt.peakClock}</span></> : "—"}</td>
                <td className={`whitespace-nowrap px-2 text-right font-mono font-bold ${t.opt?.res == null ? "text-slate-500" : t.opt.res >= t.opt.tpPct - 0.005 ? "text-[#4ade80]" : t.opt.res >= 0 ? "text-amber-200" : "text-[#f87171]"}`}
                  title={t.opt?.carry != null ? `taşısaydık ${t.opt.endClock}: ${pc(t.opt.carry)}` : ""}>
                  {t.opt?.res != null ? pc(t.opt.res) : t.opt?.open ? "açık" : "—"}
                  {t.opt?.tpClock && t.opt.carry != null && <span className="ml-1 text-[11.5px] font-normal text-slate-500">taşıma {pc(t.opt.carry)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="border-t border-[#1c2635] px-3 py-1 text-[10.5px] leading-snug text-slate-500">
        Başarı kriteri TP +%20: opsiyon primi alıştan (tetik kapanışı) sonra +%20&apos;ye değdi mi — Kontrat panelindeki opsiyon takibiyle aynı kayıt. Sermaye: motorun önerdiği kontrat adedi × alış primi × 100 (komisyon ve kayma yok; primler model fiyat). Zirvede satış teorik üst sınırdır. Zirve: alımdan sonra primin en yüksek değeri. R ve +1R hedefi dayanak bilgisidir. Bugünkü satırlar motorun canlı hesabından; geçmiş günler her seans kapanışında karar günlüğüne (Supabase) dondurulan kayıtlardan gelir. Önceki günler o günkü motor sürümüyle üretildiği için bugünkü kurallardan farklı olabilir.
      </div>
    </div>
  );
}
