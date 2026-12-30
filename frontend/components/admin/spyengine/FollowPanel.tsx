"use client";

/**
 * BOGA ŞEF paneli (2026-12-24, kullanıcı talebi): sıradaki TEK adım büyük yazıyla, altında 1m/5m/15m okuması ve adım günlüğü.
 * Kararı sunucu verir (lib/spyengine/followStore.ts); burada yalnız gösterilir. Emir göndermez.
 */
import { useEffect, useRef, useState } from "react";
import { nyClock } from "@/lib/spyengine/core";
import { fmtPct, FOLLOW_CFG, gainOf, heldOf, openOn, planOf, zoneText, type Follow, type FollowRead, type FollowStep } from "@/lib/spyengine/follow";
import type { ChiefDesk } from "@/lib/spyengine/marketState";
import type { FollowView } from "@/lib/spyengine/followStore";
import ExperienceBox, { EXP_CLS, PULSE_CLS } from "./ExperienceBox";

const TONE: Record<FollowStep, string> = {
  KIRILIM: "border-orange-400 bg-orange-500/15 text-orange-200", PAS: "border-slate-500 bg-slate-500/10 text-slate-200",
  HAZIRLAN: "border-[#eab308] bg-[#eab308]/10 text-[#facc15]", BEKLE: "border-[#eab308] bg-[#eab308]/10 text-[#facc15]", AL: "border-emerald-400 bg-emerald-500/20 text-emerald-200",
  "KISMİ": "border-emerald-400 bg-emerald-500/20 text-emerald-200",
  TUT: "border-sky-500 bg-sky-500/10 text-sky-200", "TAŞI": "border-emerald-400 bg-emerald-500/10 text-emerald-200", SAT: "border-rose-400 bg-rose-500/20 text-rose-200",
};
const usd = (v: number | null | undefined) => (v == null ? "—" : `$${v.toFixed(2).replace(".", ",")}`);
const name = (f: { strike: number; side: string }) => `${f.strike}${f.side === "CALL" ? "C" : "P"}`;
/** AL ve SAT adımı ekranda bu kadar kalır (sn) */
const HOLD_SEC = 45;
/** PAS kararı daha uzun görünür: motor aynı işlemi açık sayarken "alma" sözü kaybolmasın */
const PAS_SEC = 600;
const LABEL: Partial<Record<FollowStep, string>> = { KIRILIM: "ALMA · KIRILIM BEKLE", PAS: "PAS · ALMA", "KISMİ": "KISMEN SAT" };
const money = (v: number) => `${v >= 0 ? "+" : "−"}$${Math.abs(Math.round(v))}`;

/** Şefin şu anki tek sözü; sayfanın diğer bölümleri (üst bant, uyarı şeridi, kontrat bölümü) bunu gösterir. Söz yoksa null. */
export interface ChefNow { step: FollowStep; label: string; side: "CALL" | "PUT"; name: string; text: string; /** direnç ya da pas: alış yok */ hold: boolean; /** açık işlem olan yönler: bu yönde yeni öneri yok */ busy?: ("CALL" | "PUT")[] }
/** v3.97: Şef'in elindeki açık yönler ve yön başına son sonuç; canlı değilse null */
export type ChefHold = Omit<ChiefDesk, "word">;
function holdOf(v: FollowView): ChefHold | null {
  if (!v.live) return null;
  const last: ChefHold["last"] = {};
  for (const f of v.items) if (!f.pass?.open) last[f.side] = f.out ? `Şef ${name(f)} işlemini kapattı (${fmtPct(f.out.pct)})` : f.pass ? `Şef ${name(f)} almadı: ${f.pass.why.replace(/\.$/, "")}` : `Şef ${name(f)} için henüz alış yapmadı`;
  return { open: (["CALL", "PUT"] as const).filter((s) => v.items.some((f) => f.side === s && !!f.buy && !f.out)), last };
}
export function chefNow(v: FollowView | null): ChefNow | null {
  const c = v ? wordOf(v) : null;
  return c && v ? { ...c, busy: (["CALL", "PUT"] as const).filter((s) => openOn(v.items, s)) } : c;
}
function wordOf(v: FollowView): ChefNow | null {
  if (!v.live) return null;
  const mk = (step: FollowStep, x: { strike: number; side: "CALL" | "PUT" }, text: string): ChefNow => ({ step, label: LABEL[step] ?? step, side: x.side, name: name(x), text, hold: step === "KIRILIM" || step === "PAS" });
  // taşınan işlem gün boyu sürebilir: yeni işlem ve yeni uyarı ondan önce gelir; satış anı kısa süre öne çıkar
  const open = v.items.filter((x) => x.phase !== "BİTTİ"), f = open.filter((x) => x.phase !== "TAŞI").at(-1), run = open.filter((x) => x.phase === "TAŞI").at(-1);
  const say = (x: Follow) => mk(stepOf(x, v.now), x, x.say);
  if (f) return say(f);
  const part = open.find((x) => stepOf(x, v.now) === "KISMİ");
  if (part) return say(part);
  if (v.warn) return mk(v.warn.zone ? "KIRILIM" : "HAZIRLAN", v.warn, warnText(v.warn));
  const l = v.items.filter((x) => !x.pass?.open).at(-1);
  if (!run && l?.pass && v.now - l.pass.t <= PAS_SEC) return mk("PAS", l, l.pass.why);
  const sold = v.items.filter((x) => x.out && v.now - x.out.t <= HOLD_SEC).at(-1);
  if (sold) return mk("SAT", sold, sold.say);
  if (run) return say(run);
  return null;
}
function stepOf(f: Follow, now: number): FollowStep {
  const e = f.events.at(-1);
  return f.pass ? "PAS" : f.out ? "SAT" : f.phase === "KIRILIM" ? "KIRILIM" : f.phase === "BEKLE" ? "BEKLE" : !!e && now - e.t <= HOLD_SEC && (e.step === "AL" || e.step === "KISMİ") ? e.step : f.phase === "TAŞI" && f.targets?.some((x) => x.at == null) ? "TUT" : f.phase === "TAŞI" ? "TAŞI" : "TUT";
}
function warnText(w: NonNullable<FollowView["warn"]>): string {
  const at = nyClock(w.bar + 300);
  return w.zone ? `Uyarı var ama fiyat ${zoneText(w.zone, w.side)} önünde. Tetik gelse de alma; 1m kapanış ${w.zone.brk.toFixed(2).replace(".", ",")} ${w.side === "CALL" ? "üstünde" : "altında"} olursa alınır`
    : `Kontrat seçildi, prim izleniyor${w.first != null ? ` (uyarıda ${usd(w.first)})` : ""}. 5m mum ${at}'de kapanınca tetik kesinleşir ve alınır`;
}

function Reading({ r, side, vix }: { r: FollowRead; side: "CALL" | "PUT"; vix: number | null }) {
  const d = side === "CALL" ? 1 : -1;
  const cell = (v: number, up = "yukarı", dn = "aşağı", flat = "yatay") => <td className={`px-2 py-1 text-[12.5px] font-semibold ${v === 0 ? "text-slate-500" : v * d > 0 ? "text-emerald-300" : "text-rose-300"}`}>{v === 0 ? flat : v > 0 ? `▲ ${up}` : `▼ ${dn}`}</td>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[420px] text-left">
        <thead><tr className="text-[11.5px] text-slate-400">{["", "Mum", "EMA 8/20", "VWAP", "RSI"].map((h) => <th key={h} className="px-2 py-1 font-medium">{h}</th>)}</tr></thead>
        <tbody>{r.tfs.map((t) => (
          <tr key={t.tf} className="border-t border-[#1c2635]">
            <th className="px-2 py-1 text-[12.5px] font-bold text-slate-200">{t.tf}</th>{cell(t.candle)}{cell(t.ema)}{cell(t.vwap, "üstünde", "altında")}{cell(t.rsi, `yukarı ${t.rsiVal ?? ""}`, `aşağı ${t.rsiVal ?? ""}`, `kararsız ${t.rsiVal ?? ""}`)}
          </tr>))}</tbody>
      </table>
      <div className="mt-1 px-2 text-[12.5px] text-slate-300">
        VIX {vix?.toFixed(2).replace(".", ",") ?? "—"} <span className={r.vix === 0 ? "text-slate-500" : -r.vix * d > 0 ? "text-emerald-300" : "text-rose-300"}>{r.vix === 0 ? "yatay" : r.vix > 0 ? "▲ yükseliyor" : "▼ düşüyor"}</span>
        <span className="mx-2 text-slate-600">|</span>{side} yönünü onaylayan: <b className="text-slate-100">{r.yes}/{r.total}</b>
      </div>
    </div>
  );
}

export default function FollowPanel({ onAlarm, onChef, onView, compact = false }: { /** her okumada tüm kayıt (SPY Opsiyon sayfası) */ onView?: (v: FollowView) => void; /** SPY Opsiyon: önerilen kontrat sayısı yazar; gösterge tablosu ve deneyim kutusu gizlenir */ compact?: boolean; /** şefin sözü değişince sayfaya bildirir */ onChef?: (c: ChefNow | null, hold: ChefHold | null) => void; onAlarm?: (kind: "fired" | "imminent" | "cash", text: string) => void }) {
  const [v, setV] = useState<FollowView | null>(null);
  const [err, setErr] = useState(false);
  const told = useRef<Set<string> | null>(null), alarm = useRef(onAlarm), chef = useRef(onChef), view = useRef(onView);
  useEffect(() => { alarm.current = onAlarm; chef.current = onChef; view.current = onView; }, [onAlarm, onChef, onView]);

  useEffect(() => {
    let alive = true, busy = false;
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const j = await (await fetch("/api/admin/spyengine/v2/follow", { credentials: "include", cache: "no-store" })).json();
        if (!alive) return;
        setErr(!j.ok);
        chef.current?.(j.ok ? chefNow(j as FollowView) : null, j.ok ? holdOf(j as FollowView) : null);
        if (j.ok) {
          setV(j as FollowView);
          view.current?.(j as FollowView);
          const evs = (j as FollowView).items.flatMap((f) => f.events.map((e) => ({ k: `${f.id}|${e.t}|${e.step}`, f, e })));
          if (!told.current) told.current = new Set(evs.map((x) => x.k)); // sayfa açılışında eskiler çalmaz
          for (const x of evs) {
            if (told.current.has(x.k)) continue;
            told.current.add(x.k);
            if (x.e.step === "BEKLE" || x.e.step === "PAS") continue; // tetik sesi motorda zaten çalıyor
            alarm.current?.(x.e.step === "SAT" && (x.f.out?.pct ?? 0) > 0 || x.e.step === "KISMİ" ? "cash" : "fired", `BOGA ŞEF · ${name(x.f)} · ${LABEL[x.e.step] ?? x.e.step} · ${x.e.text}`);
          }
        }
      } catch { if (alive) { setErr(true); chef.current?.(null, null); } } finally { busy = false; }
    };
    void load();
    const id = setInterval(() => void load(), 2000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  if (!v) return <section className="rounded-lg border border-[#1c2635] bg-[#0a0e17] px-3 py-2 text-[12.5px] text-slate-400">BOGA Şef {err ? "okunamadı, yeniden deneniyor" : "yükleniyor…"}</section>;
  const open = v.items.filter((f) => f.phase !== "BİTTİ"), last = v.items.filter((f) => !f.pass?.open).at(-1) ?? null;
  const recent = last && ((last.out && v.now - last.out.t <= HOLD_SEC) || (last.pass && !v.warn && v.now - last.pass.t <= PAS_SEC)) ? last : null;
  // yeni işlem üstte, taşınanlar altta; taşınan işlem yeni uyarıyı gizlemez
  const fresh = open.filter((f) => f.phase !== "TAŞI"), runs = open.filter((f) => f.phase === "TAŞI").reverse();
  const shown: Follow[] = [...(fresh.length ? fresh : recent ? [recent] : []), ...runs];
  const warn = fresh.length || recent ? null : v.warn, side = warn?.side ?? shown[0]?.side ?? null;
  const sum = v.items.reduce((a, f) => a + (gainOf(f, v.prem[f.occ]?.bid) ?? 0), 0), done = v.items.filter((f) => f.out), traded = v.items.some((f) => f.buy), read = side ? v.read[side] : null;

  return (
    <section aria-label="BOGA Şef" className="flex flex-col gap-2 rounded-lg border border-[#1c2635] bg-[#0a0e17] px-3 py-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-[15px] font-bold text-slate-100">BOGA Şef</h2>
        <span className="text-[11.5px] text-slate-400">karar ve yönetim · gerçek Tradier fiyatı · emir göndermez</span>
        {traded && <span className="text-[12.5px] text-slate-300">Bugün: <b className={sum >= 0 ? "text-emerald-300" : "text-rose-300"}>{money(sum)}</b>{open.length > 0 ? " (açıklar dahil)" : ""}</span>}
        {(err || v.error) && <span role="alert" className="text-[12.5px] font-semibold text-amber-300">{err ? "Bağlantı koptu, yeniden deneniyor" : v.error}</span>}
      </div>

      {warn && (
        <div role="status" className={`rounded-lg border-2 px-3 py-2 ${TONE[warn.zone ? "KIRILIM" : "HAZIRLAN"]}`}>
          <div className="flex flex-wrap items-center gap-x-3"><span className="text-[22px] font-extrabold leading-tight">{warn.zone ? LABEL.KIRILIM : "HAZIRLAN"}</span><span className="text-[15px] font-bold">{warn.side} {name(warn)}</span><span className="font-mono text-[15px] font-bold">{usd(v.prem[warn.occ]?.ask)}</span>{compact && <span className="text-[15px] font-bold">Öneri: {warn.qty} kontrat</span>}</div>
          <div className="mt-0.5 text-[13px] text-slate-200">{warnText(warn)}</div>
        </div>
      )}
      {shown.map((f) => {
        const q = v.prem[f.occ], step = stepOf(f, v.now);
        const pct = f.buy && q?.bid ? q.bid / f.buy.prem - 1 : null;
        const gain = gainOf(f, q?.bid), held = heldOf(f), wait = f.phase === "TUT" ? (f.rungs ?? []).filter((r) => r.at == null) : [];
        const plan = f.out || !f.buy ? [] : planOf(f);
        const left = Math.max(0, f.trigAt + FOLLOW_CFG.waitSec - v.now);
        return (
          <div key={f.id} role="status" className={`rounded-lg border-2 px-3 py-2 ${TONE[step]}`}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-[22px] font-extrabold leading-tight">{LABEL[step] ?? step}</span>
              <span className="text-[15px] font-bold">{f.side} {name(f)}</span>
              <span className="font-mono text-[15px] font-bold">{f.out ? `${usd(f.out.prem)} (${fmtPct(f.out.pct)})` : f.buy ? `${usd(q?.bid)}${pct != null ? ` (${fmtPct(pct)})` : ""}` : usd(q?.ask)}</span>
              {f.buy && gain != null && <span className={`text-[15px] font-bold ${gain >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{money(gain)}</span>}
              {compact && <span className="text-[15px] font-bold">Öneri: {f.qty} kontrat</span>}
              {f.phase === "BEKLE" && left > 0 && <span className="text-[12.5px]">en geç {left} sn içinde alınır</span>}
            </div>
            <div className="mt-0.5 text-[13px] text-slate-200">{f.say}</div>
            {f.exp && <div className="mt-0.5 text-[12.5px] text-slate-300">Deneyim <b className={EXP_CLS[f.exp.v]}>{f.exp.v === "YOK" ? "" : f.exp.v}</b> · {f.exp.text}</div>}
            {f.pulse && <div className="mt-0.5 text-[12.5px] text-slate-300">Alışta piyasa <b className={PULSE_CLS[f.pulse.v]}>{f.pulse.v}</b> · {f.pulse.text}</div>}
            <div className="mt-1 flex flex-wrap gap-x-4 text-[12.5px] text-slate-300">
              <span>Tetik <b>{usd(f.trig)}</b></span><span>Dip <b>{usd(f.low)}</b></span>
              {f.buy && <><span>Elde <b>{held}/{f.buy.n}</b> kontrat</span><span>Ortalama alış <b>{usd(f.buy.prem)}</b></span></>}
              {plan.length > 0 && f.buy && <span>Satış hedefi <b>{plan.map((x) => `${x.n} × ${usd((f.buy?.prem ?? 0) * (1 + x.pct))}`).join(", ")}</b></span>}
              {wait.length > 0 && <span>Bekleyen alış <b>{wait.map((r) => `${r.n} × ${usd(r.limit)}`).join(", ")}</b></span>}
              {(f.sells ?? []).map((s, i) => <span key={i}>Satıldı <b>{s.n} × {usd(s.prem)}</b></span>)}
            </div>
          </div>
        );
      })}
      {!shown.length && !warn && <div className="text-[13px] text-slate-400">{v.live && v.noon ? `${v.noon}.` : v.live ? "Uyarı bekleniyor. Uyarı gelince kontratı seçip izlemeye başlar." : "Seans kapalı. Seans açılınca kendiliğinden çalışır."}</div>}

      {!compact && read && side && <Reading r={read} side={side} vix={v.vix} />}

      {v.items.length > 0 && (
        <details open={!compact && shown.length > 0} className="text-[12.5px] text-slate-300">
          <summary className="cursor-pointer font-semibold text-slate-200">Bugünün adımları ({v.items.length} işlem{done.length ? `, biten ${done.map((f) => fmtPct(f.out?.pct ?? 0)).join(" ")}` : ""})</summary>
          <ul className="mt-1 max-h-56 overflow-y-auto">
            {v.items.slice().reverse().flatMap((f) => f.events.slice().reverse().map((e) => (
              <li key={`${f.id}${e.t}${e.step}`} className="flex gap-2 border-t border-[#151c28] py-1"><span className="font-mono text-slate-400">{nyClock(e.t, true)}</span><b className="whitespace-nowrap">{name(f)} {LABEL[e.step] ?? e.step}</b><span>{e.text}</span></li>
            )))}
          </ul>
        </details>
      )}
      {!compact && <ExperienceBox who="sef" />}
    </section>
  );
}
