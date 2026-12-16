"use client";

/**
 * 2026-12-11 — 3DTE ADAYLARI paneli (kontrat panelinin altında, aynı tasarım). v3.27 "Gece Gözlemi"nin yerine.
 * Veri: /api/admin/engine/{SPY|QQQ|IWM}/overnight (sunucu zamanlayıcısı yazar: lib/spyengine/overnightStore.ts).
 * Motorun 14:00–15:55 ET tetikleri → tetik yönünde tek 3DTE kontrat (gerçek zincir; giriş ask, çıkış bid) → 5 dk takip →
 * +%20'de TP ALINDI, değmezse vade günü 15:55 bid (VADE SONU) → arşiv.
 */

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { nyParts } from "@/lib/spyengine/core";
import { ON_TP, isOnSym, type OnCand, type OnEval, type OnSummary } from "@/lib/spyengine/overnight";
import { usePersistedState } from "@/lib/spyengine/usePersistedState";
import { SURFACE } from "@/components/admin/spyengine/panels";

interface Row { cand: OnCand; ev: OnEval }
interface Resp { ok: boolean; error?: string; now: number; rows: Row[]; summary: { sym: OnSummary; pooled: OnSummary } }

const f2 = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(2));
const pct = (v: number | null | undefined, d = 0) => (v == null ? "—" : `${v >= 0 ? "+" : "−"}%${Math.abs(v * 100).toFixed(d)}`);
const clock = (t: number) => { const m = nyParts(t).minutes; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const dmy = (d: string) => d.slice(5).split("-").reverse().join(".");
const tone = (v: number | null | undefined) => (v == null ? "text-slate-500" : v >= ON_TP - 0.005 ? "text-emerald-300" : v >= 0 ? "text-emerald-200" : "text-rose-300");
const TH = "whitespace-nowrap px-2 py-1.5 text-[11.5px] font-semibold text-slate-500";

function SectionHead({ n, title, sub, right }: { n: number; title: string; sub?: string; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
      <div className="min-w-0">
        <div className="text-[13px] font-semibold text-slate-200"><span className="mr-1.5 text-slate-500">{n}.</span>{title}</div>
        {sub && <div className="text-[11.5px] leading-snug text-slate-500">{sub}</div>}
      </div>
      {right}
    </div>
  );
}

function SideBadge({ side }: { side: OnCand["side"] }) {
  return <span className={`rounded border px-1.5 py-0.5 font-sans text-[11.5px] font-bold ${side === "CALL" ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-300" : "border-rose-500/50 bg-rose-500/10 text-rose-300"}`}>{side}</span>;
}

function StatusBadge({ ev }: { ev: OnEval }) {
  const m: Record<OnEval["status"], string> = {
    "TAKİPTE": "border-sky-500/40 text-sky-200",
    "TP ALINDI": "border-emerald-500/50 bg-emerald-500/10 text-emerald-300",
    "VADE SONU": "border-[#1c2635] text-slate-300",
    "ÖLÇÜLMEZ": "border-[#1c2635] text-slate-500",
  };
  const extra = ev.status === "TP ALINDI" && ev.tp ? ` ${dmy(nyParts(ev.tp.t).ymd)} ${clock(ev.tp.t)}` : ev.status === "VADE SONU" ? ` ${pct(ev.result)}` : "";
  return <span className={`whitespace-nowrap rounded border px-2 py-0.5 font-sans text-[11.5px] font-bold ${m[ev.status]}`}>{ev.status}{extra}</span>;
}

function ContractCell({ c }: { c: OnCand }) {
  const k = c.contract;
  if (!k) return <span className="font-sans text-slate-500">{c.err ?? "veri yok"}</span>;
  return (
    <span title={`IV %${k.iv != null ? Math.round(k.iv * 100) : "—"} · hacim ${k.volume ?? "—"} · OI ${k.oi ?? "—"} (delta zincir IV'sinden hesaplandı)`}>
      {k.strike} <span className="text-slate-400">{dmy(k.expiry)} · {k.dte}g</span>
      {k.delta != null && <span className="ml-1 text-[11.5px] text-slate-500">Δ{Math.abs(k.delta).toFixed(2)}</span>}
    </span>
  );
}

function SummaryLine({ label, s }: { label: string; s: OnSummary }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[12.5px]">
      <span className="font-semibold text-slate-300">{label}</span>
      {!s.n ? <span className="text-slate-500">henüz biten kayıt yok</span> : (
        <>
          <span className="text-slate-300">biten <b>{s.n}</b></span>
          <span className="text-emerald-300">TP ALINDI <b>{s.tp}</b> (%{Math.round((s.tpRate ?? 0) * 100)})</span>
          <span className="text-slate-300">ort. sonuç <b className={tone(s.avg)}>{pct(s.avg, 1)}</b></span>
          <span className="text-slate-500">CALL {s.call.tp}/{s.call.n} · PUT {s.put.tp}/{s.put.n}</span>
          {s.n < 30 && <span className="text-[11.5px] text-amber-300">az örnek (n&lt;30)</span>}
        </>
      )}
    </div>
  );
}

export default function OvernightPanel({ symbol }: { symbol: string }) {
  const [open, setOpen] = usePersistedState("spyengine:overnight:open", true);
  const [showArc, setShowArc] = useState(true);
  const [data, setData] = useState<Resp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const enabled = isOnSym(symbol);

  useEffect(() => {
    if (!enabled || !open) return;
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch(`/api/admin/engine/${symbol}/overnight`, { cache: "no-store" });
        const j = (await r.json()) as Resp;
        if (!alive) return;
        if (j.ok) { setData(j); setErr(null); } else setErr(j.error ?? "veri yok");
      } catch (e) { if (alive) setErr(e instanceof Error ? e.message : String(e)); }
    };
    void load();
    const id = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(id); };
  }, [symbol, enabled, open]);

  if (!enabled) return null;
  const rows = data?.rows ?? [];
  const live = rows.filter((r) => !r.ev.done);
  const arc = rows.filter((r) => r.ev.done);
  const S = data?.summary;

  return (
    <div className={`${SURFACE} overflow-hidden`}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full flex-wrap items-center justify-between gap-2 border-b border-[#1c2635] px-3 py-2 text-left hover:bg-white/[0.02]">
        <span className="min-w-0">
          <span className="block text-[13px] font-semibold text-slate-200">3DTE Adayları · 14:00–16:00</span>
          <span className="block text-[11.5px] text-slate-500">Motor 14:00–15:55 arasında tetik verince, tetik yönünde 3+ gün vadeli tek kontrat kaydedilir; +%{Math.round(ON_TP * 100)}&apos;ye ya da vade sonuna kadar izlenir, sonra arşive geçer.</span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <span className="whitespace-nowrap rounded border border-[#1c2635] px-2 py-0.5 text-slate-400">gerçek zincir · model yok</span>
          <span className="w-4 text-center text-slate-400">{open ? "▾" : "▸"}</span>
        </span>
      </button>
      {open && (
        <div className="flex flex-col gap-4 p-3">
          {err && <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200">Aday verisi alınamadı: {err}</div>}

          {/* ── 1. takipteki adaylar ── */}
          <section className="flex flex-col gap-2">
            <SectionHead n={1} title={`Takipteki adaylar — ${symbol}`}
              sub="Giriş = ask, şimdi ve kâr al = bid. Yüzdeler: son 5 dk bid'in giriş ask'ına göre değişimi. SL yok." />
            {!live.length ? (
              <div className="rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-3 text-[12.5px] text-slate-400">
                {data ? "Takipte aday yok — motor 14:00–15:55 ET arasında tetik verince burada görünür." : "Yükleniyor…"}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-md border border-[#1c2635]">
                <table className="w-full min-w-[860px] border-collapse text-[12.5px]">
                  <thead className="bg-[#0b1019]">
                    <tr className="text-left">
                      <th className={TH}>Tetik</th><th className={TH}>Yön</th><th className={TH}>Dayanak</th><th className={TH}>Kontrat</th>
                      <th className={TH}>Giriş ask / bid</th><th className={`${TH} text-right`}>Şimdi</th><th className={`${TH} text-right`}>Zirve</th><th className={TH}>Durum</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono">
                    {live.map(({ cand: c, ev }) => (
                      <Fragment key={c.id}>
                        <tr className="border-t border-[#1c2635]">
                          <td className="whitespace-nowrap px-2 pt-1.5 text-slate-300">{dmy(c.date)} {c.sigClock}</td>
                          <td className="px-2 pt-1.5"><SideBadge side={c.side} /></td>
                          <td className="whitespace-nowrap px-2 pt-1.5 text-slate-300">{f2(c.under)}</td>
                          <td className="whitespace-nowrap px-2 pt-1.5 text-slate-100"><ContractCell c={c} /></td>
                          <td className="whitespace-nowrap px-2 pt-1.5">{c.contract ? <><span className="text-sky-200">${f2(c.contract.ask)}</span><span className="text-[11.5px] text-slate-500"> / {f2(c.contract.bid)}</span></> : "—"}</td>
                          <td className={`whitespace-nowrap px-2 pt-1.5 text-right font-bold ${tone(ev.now?.pct)}`} title={ev.now ? `son nokta ${clock(ev.now.t)}` : undefined}>{pct(ev.now?.pct)}</td>
                          <td className={`whitespace-nowrap px-2 pt-1.5 text-right ${tone(ev.max)}`}>{pct(ev.max)}</td>
                          <td className="px-2 pt-1.5"><StatusBadge ev={ev} /></td>
                        </tr>
                        <tr>
                          <td colSpan={8} className="px-2 pb-1.5 pt-0.5 font-sans text-[11.5px] leading-snug text-slate-500">{c.tag}{c.why ? ` · ${c.why}` : ""}</td>
                        </tr>
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* ── 2. arşiv ── */}
          <section className="flex flex-col gap-2">
            <SectionHead n={2} title={`Arşiv (${arc.length})`}
              sub={`Sonuç: TP ALINDI = bid giriş ask'ının +%${Math.round(ON_TP * 100)}'sine değdi · VADE SONU = değmedi, vade günü 15:55 bid'i.`}
              right={arc.length > 0 ? (
                <button type="button" onClick={() => setShowArc((v) => !v)} className="text-[12.5px] font-semibold text-slate-300 hover:text-white">
                  {showArc ? "▾ gizle" : "▸ göster"}
                </button>
              ) : undefined} />
            {S && (
              <div className="flex flex-col gap-1 rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-2">
                <SummaryLine label={symbol} s={S.sym} />
                <SummaryLine label="SPY · QQQ · IWM" s={S.pooled} />
              </div>
            )}
            {showArc && arc.length > 0 && (
              <div className="overflow-x-auto rounded-md border border-[#1c2635]">
                <table className="w-full min-w-[820px] border-collapse text-[12.5px]">
                  <thead className="bg-[#0b1019]">
                    <tr className="text-left">
                      <th className={TH}>Tetik</th><th className={TH}>Yön</th><th className={TH}>Kontrat</th><th className={TH}>Giriş ask</th>
                      <th className={TH}>Sonuç</th><th className={`${TH} text-right`}>Zirve</th><th className={`${TH} text-right`}>Dip</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono">
                    {arc.map(({ cand: c, ev }) => (
                      <tr key={c.id} className="border-t border-[#1c2635]" title={`${c.tag}${c.why ? ` · ${c.why}` : ""}`}>
                        <td className="whitespace-nowrap px-2 py-1 text-slate-300">{dmy(c.date)} {c.sigClock}</td>
                        <td className="px-2"><SideBadge side={c.side} /></td>
                        <td className="whitespace-nowrap px-2 text-slate-100"><ContractCell c={c} /></td>
                        <td className="whitespace-nowrap px-2 text-sky-200">{c.contract ? `$${f2(c.contract.ask)}` : "—"}</td>
                        <td className="px-2"><StatusBadge ev={ev} /></td>
                        <td className={`whitespace-nowrap px-2 text-right ${tone(ev.max)}`}>{pct(ev.max)}</td>
                        <td className={`whitespace-nowrap px-2 text-right ${tone(ev.min)}`}>{pct(ev.min)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <ul className="list-disc space-y-0.5 border-t border-[#1c2635] pl-5 pt-2 text-[11.5px] leading-snug text-slate-500">
            <li>Aday = Takip Sisteminin kendi tetiği (aynı motor kuralları). Motorun 15:00 son giriş kuralı yalnız bu kayıt için 15:55&apos;e uzatılır; motorun kendi işlemleri değişmez.</li>
            <li>Kontrat: zincirdeki ilk ≥ 3 takvim günü vadesi, delta ≈ 0,55&apos;e en yakın ve alış/satışı olan strike. Fiyatlar yalnız gerçek zincirden (SPY: Tradier, diğerleri Yahoo — gecikmeli olabilir); veri yoksa &quot;veri yok&quot; yazılır, model fiyat üretilmez.</li>
            <li>Sunucu her 5 dk kontrol eder; tetik 15 dk&apos;dan geç fark edilirse (sunucu kapalıydı) o anın fiyatı olmadığı için kontrat yazılmaz.</li>
          </ul>
        </div>
      )}
    </div>
  );
}
