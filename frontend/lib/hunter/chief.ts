/**
 * HIZLI ŞEF (Hunter v2.0, 2026-12-25, kullanıcı: "Şefin bir versiyonunu Hızlı Şef adıyla burada çalıştır, her şeyi şef yönetsin").
 * Hunter'ın kararlarını (engine.ts: yön, tetik, hedef, çıkış) tek cümlede söyler ve 1m · 5m · 15m + VIX okumasını gösterir. Saf.
 * Okuma BİLGİDİR: 15m/VIX kapısı ölçümde kârı düşürdü (18 seans, 2 zarar freniyle $334 → $306), bu yüzden girişi engellemez.
 */
import { readFollow, type FollowRead } from "../spyengine/follow";
import { nyClock, type Bar } from "../spyengine/core";
import { pctOf, RULES, sideOf, slPx, tpOf, tpPx, type DirRead, type HTrade, type Setup, type Trigger } from "./engine";

export type ChiefStep = "KAPALI" | "BEKLE" | "HAZIR" | "AL" | "TUT" | "SAT";
export interface Chief { step: ChiefStep; text: string; read: FollowRead | null }

const usd = (v: number) => `$${v.toFixed(2).replace(".", ",")}`;
const pct = (v: number) => `${v < 0 ? "−" : "+"}%${Math.abs(Math.round(v * 100))}`;
const cap = (s: string) => s.charAt(0).toLocaleUpperCase("tr") + s.slice(1);

export function chiefOf(x: { on: boolean; gate: string | null; dir: DirRead | null; trig: Trigger | null; open: HTrade | null; bid: number | null; last: HTrade | null; m1: Bar[]; vixMove: number | null; now: number; /** v3.1: teyit bekleyen kurulum */ setup?: Setup | null }): Chief {
  const side = x.open?.side ?? (x.setup ? sideOf(x.setup.dir.d) : x.dir ? sideOf(x.dir.d) : null), read = side && x.m1.length ? readFollow(x.m1, side, x.vixMove) : null;
  const say = (step: ChiefStep, text: string): Chief => ({ step, text, read });
  const t = x.open;
  if (t) {
    const g = x.bid == null ? null : pctOf(t, x.bid);
    return say("TUT", `${t.side} ${t.strike} tut${g == null ? "" : ` (${pct(g)})`} · ${usd(tpPx(t))} (+%${Math.round(tpOf(t) * 100)}) gelince sat, ${usd(slPx(t.entry))} altında çık · ${t.note}`);
  }
  if (x.last?.out && x.now - x.last.out.at < 30) return say("SAT", `${x.last.side} ${x.last.strike} satıldı: ${usd(x.last.out.px)} (${pct(pctOf(x.last, x.last.out.px))}) · ${x.last.out.text}`);
  if (x.gate === "seans kapalı") return say("KAPALI", "Seans kapalı. Seans açılınca kendiliğinden okur.");
  const why = x.gate ?? (x.trig ? (x.trig.ok ? "tetik geçti, yeni kurulum bekleniyor" : x.trig.text) : null);
  if (x.setup && !x.gate) return say("HAZIR", `${side} kurulumu (${x.setup.trig.text}) · ${x.setup.note}. ${nyClock(x.setup.sig + RULES.confirm.min * 60)} saatine kadar teyit gelmezse alınmaz.${x.on ? "" : " Otomasyon kapalı."}`);
  if (!x.dir || !x.trig) return say("BEKLE", "İlk 1m kapanışı bekleniyor.");
  if (why) return say(side ? "HAZIR" : "BEKLE", `${side ? `${side} yönü. ` : ""}${cap(why)}.`);
  return say("BEKLE", "Yeni kurulum bekleniyor.");
}
