"use client";

/**
 * v3.27 (2026-12-09) — GECE GÖZLEMİ paneli (kontrat panelinin altında, aynı tasarım). YÖN ÖNERİSİ VERMEZ — yalnız kayıt ve ölçüm.
 * Veri: /api/admin/engine/{SPY|QQQ|IWM}/overnight (sunucu zamanlayıcısı yazar: lib/spyengine/overnightStore.ts).
 * 14:00 / 15:00 / 15:30 / 15:50 ET'de aynı anda CALL + PUT 3DTE (gerçek zincir; giriş ask, çıkış bid), 5 dk yol, +%20 yarışı,
 * ertesi gün sabit noktaları ve straddle. Geçmiş yön testi kapıyı geçmediği için yön yalnız "TA görüşü" olarak yazılır.
 */

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { nyParts } from "@/lib/spyengine/core";
import { ON_MIN_N, ON_TP, slotLabel, taWord, isOnSym, type OnEval, type OnLeg, type OnSnap, type OnSummary, type Rate } from "@/lib/spyengine/overnight";
import { usePersistedState } from "@/lib/spyengine/usePersistedState";
import { SURFACE } from "@/components/admin/spyengine/panels";

interface Row { snap: OnSnap; ev: OnEval }
interface Resp {
  ok: boolean; error?: string; now: number; rows: Row[];
  summary: { sym: OnSummary; pooled: OnSummary; bySlot: { slot: number; sym: OnSummary; pooled: OnSummary }[] };
}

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

/** TA görüşü: oy toplamı + çerçeve oyları (öneri değil) */
function TaView({ s }: { s: OnSnap }) {
  const f = s.feat;
  const w = taWord(f.taSum);
  const cls = f.taSum == null || f.taSum === 0 ? "text-slate-300" : f.taSum > 0 ? "text-emerald-300" : "text-rose-300";
  const v = (x: number | null) => (x == null ? "·" : x > 0 ? "↑" : x < 0 ? "↓" : "–");
  return (
    <span className="whitespace-nowrap">
      <span className="font-sans text-slate-500">TA görüşü: </span><b className={`font-sans ${cls}`}>{w}</b>
      <span className="ml-1.5 text-[11.5px] text-slate-500" title="5m · 15m · 4s · günlük çerçeve okumaları (birleşik skor = oy toplamı)">
        5m{v(f.ta5)} 15m{v(f.ta15)} 4s{v(f.ta4h)} G{v(f.taD)} ({f.taSum != null ? (f.taSum > 0 ? `+${f.taSum}` : f.taSum) : "—"})
      </span>
    </span>
  );
}

function LegCell({ leg, max, now }: { leg: OnLeg | null; max: number | null; now: number | null }) {
  if (!leg) return <td className="whitespace-nowrap px-2 pt-1.5 text-slate-500">veri yok</td>;
  const e = leg.entry;
  return (
    <td className="whitespace-nowrap px-2 pt-1.5">
      {leg.valid ? (
        <>
          <span className="text-sky-200" title={`alış (ask) $${f2(e.ask)} · satış (bid) $${f2(e.bid)} · orta $${f2(e.mid)}`}>${f2(e.ask)}</span>
          <span className="text-[11.5px] text-slate-500"> / {f2(e.bid)}</span>
          <span className={`ml-1.5 font-bold ${tone(now)}`} title="son 5 dk noktası: bid, giriş ask'ına göre">{pct(now)}</span>
          <span className={`ml-1.5 text-[11.5px] ${tone(max)}`} title="vade boyunca en yüksek (bid)">zirve {pct(max)}</span>
        </>
      ) : <span className="text-slate-500" title={`bid ${f2(e.bid)} · ask ${f2(e.ask)} · son ${f2(e.last)}`}>bid/ask veri yok</span>}
    </td>
  );
}

function raceTxt(ev: OnEval): { txt: string; cls: string } {
  if (!ev.valid) return { txt: "ölçülmez", cls: "border-[#1c2635] text-slate-500" };
  if (ev.race === "CALL") return { txt: `CALL önce ${ev.callTp ? clock(ev.callTp.t) : ""}`, cls: "border-emerald-500/50 bg-emerald-500/10 text-emerald-300" };
  if (ev.race === "PUT") return { txt: `PUT önce ${ev.putTp ? clock(ev.putTp.t) : ""}`, cls: "border-rose-500/50 bg-rose-500/10 text-rose-300" };
  if (ev.race === "AYNI") return { txt: "aynı anda", cls: "border-amber-500/50 text-amber-200" };
  if (ev.race === "YOK") return { txt: "ikisi de değmedi", cls: "border-[#1c2635] text-slate-400" };
  return { txt: "sürüyor", cls: "border-sky-500/40 text-sky-200" };
}

function noteOf(s: OnSnap, ev: OnEval): string[] {
  const f = s.feat, e = s.events;
  const parts: string[] = [];
  if (s.err) parts.push(s.err);
  parts.push(`Dayanak: gün ${pct(f.dayRet, 2)} · günlük aralıkta %${f.rng != null ? Math.round(f.rng * 100) : "—"} · 14:00'dan beri ${pct(f.aft, 2)} · son 30 dk ${pct(f.last30, 2)} · VIX ${f2(f.vix)} (${pct(f.vixChg, 1)})${f.vix9d != null ? ` · VIX9D ${f2(f.vix9d)} (${pct(f.vix9dChg, 1)})` : " · VIX9D veri yok"}`);
  const ev1 = [
    e.nextMorning == null ? "ertesi sabah verisi: veri yok" : e.nextMorning.length ? `ertesi sabah: ${e.nextMorning.join(", ")}` : "ertesi sabah veri yok (takvimde)",
    e.fomc == null ? "FOMC: veri yok" : e.fomc ? "FOMC günü" : "",
    e.earnings == null ? "bilanço: veri yok" : e.earnings.length ? `kapanış sonrası: ${e.earnings.join(", ")}` : "",
    e.weekend ? "Cuma → Pazartesi" : "", "tatil takvimi: veri yok",
  ].filter(Boolean);
  parts.push(`Olay: ${ev1.join(" · ")}`);
  const c = s.call, p = s.put;
  if (c?.entry.delta != null || p?.entry.delta != null) parts.push(`Kontrat: delta C ${f2(c?.entry.delta)} / P ${f2(p?.entry.delta)} · IV %${c?.entry.iv != null ? Math.round(c.entry.iv * 100) : "—"} / %${p?.entry.iv != null ? Math.round(p.entry.iv * 100) : "—"} (delta Yahoo IV'sinden hesaplandı)`);
  const f10 = ev.fixed.find((x) => x.key === "o1000"), f935 = ev.fixed.find((x) => x.key === "o935");
  if (ev.nextDay && (f935?.call != null || f10?.call != null))
    parts.push(`Ertesi gün: 9:35 C ${pct(f935?.call)} / P ${pct(f935?.put)} · 10:00 C ${pct(f10?.call)} / P ${pct(f10?.put)}${ev.taDiff10 != null ? ` · TA tarafı − ters: ${pct(ev.taDiff10)}` : ""}`);
  return parts;
}

/** "n=…, %…, %95 GA" ya da "yetersiz örnek" */
function RateCell({ r }: { r: Rate }) {
  if (!r.n) return <span className="text-slate-500">henüz kayıt yok</span>;
  const body = <>{r.k}/{r.n} · <b>%{Math.round((r.pct ?? 0) * 100)}</b>{r.ci && <span className="text-slate-500"> (GA %{Math.round(r.ci[0] * 100)}–{Math.round(r.ci[1] * 100)})</span>}</>;
  return <span>{body}{!r.enough && <span className="ml-1.5 font-sans text-[11.5px] text-amber-300">yetersiz örnek (n&lt;{ON_MIN_N})</span>}</span>;
}
function MeanCell({ m }: { m: { n: number; mean: number | null; pos: Rate } }) {
  if (!m.n) return <span className="text-slate-500">henüz kayıt yok</span>;
  return <span>ort. <b className={tone(m.mean)}>{pct(m.mean, 1)}</b> · kâr eden <RateCell r={m.pos} /></span>;
}

export default function OvernightPanel({ symbol }: { symbol: string }) {
  const [open, setOpen] = usePersistedState("spyengine:overnight:open", true);
  const [showPast, setShowPast] = useState(false);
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
  const lastDate = rows[0]?.snap.date ?? null;
  const dayRows = lastDate ? rows.filter((r) => r.snap.date === lastDate).sort((a, b) => a.snap.slot - b.snap.slot) : [];
  const past = rows.filter((r) => r.snap.date !== lastDate);
  const S = data?.summary;
  const today = data ? nyParts(data.now).ymd : null;

  return (
    <div className={`${SURFACE} overflow-hidden`}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full flex-wrap items-center justify-between gap-2 border-b border-[#1c2635] px-3 py-2 text-left hover:bg-white/[0.02]">
        <span className="min-w-0">
          <span className="block text-[13px] font-semibold text-slate-200">Gece Gözlemi · 3DTE CALL + PUT kaydı</span>
          <span className="block text-[11.5px] text-slate-500">14:00 · 15:00 · 15:30 · 15:50 — iki taraf aynı anda kaydedilir, +%{Math.round(ON_TP * 100)} yarışı ve ertesi sabah ölçülür. Yön önerisi değildir.</span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <span className="whitespace-nowrap rounded border border-amber-500/50 px-2 py-0.5 font-semibold text-amber-300" title="2,9 yıl (700 seans) + son 56 seans: 8 sabit adaydan hiçbiri 'Hep CALL'u test döneminde anlamlı geçmedi">yön kenarı yok (geçmiş test)</span>
          <span className="whitespace-nowrap rounded border border-[#1c2635] px-2 py-0.5 text-slate-400">gerçek zincir · model yok</span>
          <span className="w-4 text-center text-slate-400">{open ? "▾" : "▸"}</span>
        </span>
      </button>
      {open && (
        <div className="flex flex-col gap-4 p-3">
          {err && <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200">Gözlem verisi alınamadı: {err}</div>}

          {/* ── 1. günün kayıtları ── */}
          <section className="flex flex-col gap-2">
            <SectionHead n={1} title={lastDate ? `${lastDate === today ? "Bugünkü" : `${dmy(lastDate)} tarihli`} kayıtlar — ${symbol}` : "Kayıtlar"}
              sub="Giriş = ask, çıkış ve kâr al = bid. Yüzdeler: son 5 dk bid'in giriş ask'ına göre değişimi. Yarış: +%20'ye önce ulaşan taraf." />
            {!dayRows.length ? (
              <div className="rounded-md border border-[#1c2635] bg-[#0b1019] px-3 py-3 text-[12.5px] text-slate-400">
                {data ? "Henüz kayıt yok — ilk kayıt işlem günü 14:00 ET'de sunucu tarafından alınır." : "Yükleniyor…"}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-md border border-[#1c2635]">
                <table className="w-full min-w-[900px] border-collapse text-[12.5px]">
                  <thead className="bg-[#0b1019]">
                    <tr className="text-left">
                      <th className={TH}>Saat</th><th className={TH}>Görüş</th><th className={TH}>Kontrat</th>
                      <th className={TH}>CALL ask / bid · şimdi · zirve</th><th className={TH}>PUT ask / bid · şimdi · zirve</th>
                      <th className={TH}>Yarış (+%{Math.round(ON_TP * 100)})</th><th className={`${TH} text-right`} title="CALL + PUT birlikte: ertesi 10:00 bid toplamı / giriş ask toplamı">Straddle 10:00</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono">
                    {dayRows.map(({ snap: s, ev }) => {
                      const rc = raceTxt(ev);
                      const st = ev.fixed.find((x) => x.key === "o1000")?.straddle ?? null;
                      const leg = s.call ?? s.put;
                      return (
                        <Fragment key={s.id}>
                          <tr className="border-t border-[#1c2635]">
                            <td className="whitespace-nowrap px-2 pt-1.5 text-slate-300">{slotLabel(s.slot)} <span className="text-[11.5px] text-slate-500">{f2(s.spot)}</span></td>
                            <td className="px-2 pt-1.5"><TaView s={s} /></td>
                            <td className="whitespace-nowrap px-2 pt-1.5 text-slate-100">{leg ? <>{leg.strike} <span className="text-slate-400">{dmy(leg.expiry)} · {leg.dte}g</span></> : <span className="text-slate-500">veri yok</span>}</td>
                            <LegCell leg={s.call} max={ev.max.call} now={ev.now?.call ?? null} />
                            <LegCell leg={s.put} max={ev.max.put} now={ev.now?.put ?? null} />
                            <td className="whitespace-nowrap px-2 pt-1.5"><span className={`rounded border px-2 py-0.5 font-sans text-[11.5px] font-bold ${rc.cls}`}>{rc.txt}</span></td>
                            <td className={`whitespace-nowrap px-2 pt-1.5 text-right font-bold ${tone(st)}`}>{st != null ? pct(st, 1) : ev.nextDay ? "—" : "bekleniyor"}</td>
                          </tr>
                          <tr>
                            <td colSpan={7} className="px-2 pb-1.5 pt-0.5 font-sans text-[12.5px] leading-snug text-slate-400">{noteOf(s, ev).map((x, i) => <div key={i}>{x}</div>)}</td>
                          </tr>
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* ── 2. ölçülmüş isabet ── */}
          <section className="flex flex-col gap-2">
            <SectionHead n={2} title="Ölçülmüş isabet (vadesi dolan kayıtlar)"
              sub={`Havuz: aynı gün ve saatteki SPY · QQQ · IWM tek gözlem sayılır. n < ${ON_MIN_N} ise sonuç "yetersiz örnek" — karar için kullanılmaz.`} />
            <div className="overflow-x-auto rounded-md border border-[#1c2635]">
              <table className="w-full min-w-[760px] border-collapse text-[12.5px]">
                <thead className="bg-[#0b1019]">
                  <tr className="text-left"><th className={TH}>Ölçü</th><th className={TH}>{symbol}</th><th className={TH}>3 sembol (havuz)</th></tr>
                </thead>
                <tbody className="font-mono">
                  {S ? ([
                    ["TA görüşü tarafı +%20'ye önce ulaştı", <RateCell key="a" r={S.sym.taFirst} />, <RateCell key="b" r={S.pooled.taFirst} />],
                    ["Taban: CALL önce ulaştı (yönden bağımsız)", <RateCell key="a" r={S.sym.callFirst} />, <RateCell key="b" r={S.pooled.callFirst} />],
                    ["Ertesi 10:00 — TA tarafı eksi ters taraf", <MeanCell key="a" m={S.sym.taDiff10} />, <MeanCell key="b" m={S.pooled.taDiff10} />],
                    ["Straddle (CALL+PUT) girişten ertesi 9:35'e", <MeanCell key="a" m={S.sym.straddle.o935} />, <MeanCell key="b" m={S.pooled.straddle.o935} />],
                    ["Straddle (CALL+PUT) girişten ertesi 10:00'a", <MeanCell key="a" m={S.sym.straddle.o1000} />, <MeanCell key="b" m={S.pooled.straddle.o1000} />],
                    ["Yarış dağılımı", <span key="a">CALL {S.sym.races.CALL} · PUT {S.sym.races.PUT} · aynı {S.sym.races.AYNI} · yok {S.sym.races.YOK}</span>,
                      <span key="b">CALL {S.pooled.races.CALL} · PUT {S.pooled.races.PUT} · aynı {S.pooled.races.AYNI} · yok {S.pooled.races.YOK}</span>],
                  ] as [string, ReactNode, ReactNode][]).map(([k, a, b]) => (
                    <tr key={k} className="border-t border-[#1c2635]">
                      <td className="min-w-[280px] px-2 py-1.5 font-sans text-slate-300">{k}</td><td className="whitespace-nowrap px-2 py-1.5 text-slate-200">{a}</td><td className="whitespace-nowrap px-2 py-1.5 text-slate-200">{b}</td>
                    </tr>
                  )) : <tr><td colSpan={3} className="px-2 py-2 font-sans text-slate-500">Yükleniyor…</td></tr>}
                  {S && (
                    <tr className="border-t border-[#1c2635]">
                      <td className="px-2 py-1.5 font-sans text-slate-300">Saate göre: TA tarafı önce</td>
                      <td colSpan={2} className="px-2 py-1.5 text-slate-300">
                        {S.bySlot.map((b) => <span key={b.slot} className="mr-3 whitespace-nowrap">{slotLabel(b.slot)}: {b.sym.taFirst.n ? `${b.sym.taFirst.k}/${b.sym.taFirst.n}` : "—"} <span className="text-slate-500">(havuz {b.pooled.taFirst.n ? `${b.pooled.taFirst.k}/${b.pooled.taFirst.n}` : "—"})</span></span>)}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* ── 3. geçmiş kayıtlar ── */}
          {past.length > 0 && (
            <section className="flex flex-col gap-2">
              <button type="button" onClick={() => setShowPast((v) => !v)} className="self-start text-[12.5px] font-semibold text-slate-300 hover:text-white">
                {showPast ? "▾" : "▸"} Önceki kayıtlar <span className="font-normal text-slate-500">({past.length})</span>
              </button>
              {showPast && (
                <div className="overflow-x-auto rounded-md border border-[#1c2635]">
                  <table className="w-full min-w-[860px] border-collapse text-[12.5px]">
                    <thead className="bg-[#0b1019]">
                      <tr className="text-left">
                        <th className={TH}>Tarih</th><th className={TH}>Saat</th><th className={TH}>TA görüşü</th><th className={TH}>Yarış</th>
                        <th className={`${TH} text-right`}>CALL zirve</th><th className={`${TH} text-right`}>PUT zirve</th>
                        <th className={`${TH} text-right`}>Ertesi 10:00 C / P</th><th className={`${TH} text-right`}>Straddle 9:35 / 10:00</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono">
                      {past.map(({ snap: s, ev }) => {
                        const rc = raceTxt(ev);
                        const f10 = ev.fixed.find((x) => x.key === "o1000"), f935 = ev.fixed.find((x) => x.key === "o935");
                        return (
                          <tr key={s.id} className="border-t border-[#1c2635]">
                            <td className="whitespace-nowrap px-2 py-1 text-slate-400">{dmy(s.date)}</td>
                            <td className="whitespace-nowrap px-2 text-slate-300">{slotLabel(s.slot)}</td>
                            <td className="whitespace-nowrap px-2 font-sans">{taWord(s.feat.taSum)}</td>
                            <td className="whitespace-nowrap px-2"><span className={`rounded border px-1.5 py-0.5 font-sans text-[11.5px] font-bold ${rc.cls}`}>{rc.txt}</span></td>
                            <td className={`whitespace-nowrap px-2 text-right ${tone(ev.max.call)}`}>{pct(ev.max.call)}</td>
                            <td className={`whitespace-nowrap px-2 text-right ${tone(ev.max.put)}`}>{pct(ev.max.put)}</td>
                            <td className="whitespace-nowrap px-2 text-right"><span className={tone(f10?.call)}>{pct(f10?.call)}</span> / <span className={tone(f10?.put)}>{pct(f10?.put)}</span></td>
                            <td className="whitespace-nowrap px-2 text-right"><span className={tone(f935?.straddle)}>{pct(f935?.straddle, 1)}</span> / <span className={tone(f10?.straddle)}>{pct(f10?.straddle, 1)}</span></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          <ul className="list-disc space-y-0.5 border-t border-[#1c2635] pl-5 pt-2 text-[11.5px] leading-snug text-slate-500">
            <li>Kontrat seçimi her iki taraf için aynı: zincirdeki ilk ≥ 3 takvim günü vadesi (gün sayısı 3–5 olabilir), dayanağa en yakın strike.</li>
            <li>Fiyatlar yalnız Yahoo zincirinden (gecikmeli olabilir); bid/ask yoksa &quot;veri yok&quot; yazılır, model fiyat üretilmez. Yol seans içinde 5 dk aralıkla vade sonuna kadar saklanır.</li>
            <li>Geçmiş yön testi (2,9 yıl · 700 seans · 60m veri; son 56 seans · 5m): öğleden sonra trendi, son 30 dk, günlük aralıkta konum, gün getirisi, birleşik TA, VIX, haftanın günü — hiçbiri &quot;Hep CALL&quot;u test döneminde anlamlı geçmedi. Olay günü geçmişte test edilemedi (takvim verisi yok). Bu yüzden &quot;CALL/PUT öner&quot; denmez.</li>
            <li>Olay etiketleri: ertesi sabah verisi ve FOMC ForexFactory haftalık takviminden (Cuma kaydında Pazartesi &quot;veri yok&quot;), bilanço mega cap listesinden; tatil takvimi yok.</li>
          </ul>
        </div>
      )}
    </div>
  );
}
