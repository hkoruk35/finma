"use client";

/** v3.96 (2026-12-29, kullanıcı talebi): Genel tablosundaki Opsiyon Şefi ve Hunter özetleri. İki sayfanın kendi uçlarından YALNIZ okur; hata olursa üç hesabı etkilemez. */
import { useEffect, useState } from "react";
import { pctOf, statOf, type HTrade } from "@/lib/hunter/engine";
import type { HView } from "@/lib/hunter/store";
import type { ChefView } from "@/lib/optchef/store";
import { nyParts } from "@/lib/spyengine/core";

export interface SideDay { n: number; win: number; net: number }
export interface SideAccount { key: "opsefi" | "hunter"; name: string; href: string; on: boolean; real: boolean; openN: number; /** açık işlemin şu anki sonucu; fiyat yoksa null */ openNet: number | null; days: Record<string, SideDay> }
export type SideKey = SideAccount["key"];

const get = async <T,>(url: string): Promise<T> => { const j = await (await fetch(url, { credentials: "include", cache: "no-store" })).json(); if (!j.ok) throw new Error(j.error); return j as T; };
const openOf = (ts: HTrade[], bid: (t: HTrade) => number | null | undefined, held: (t: HTrade) => number, fee: number) => {
  const o = ts.filter((t) => !t.out);
  return { openN: o.length, openNet: o.reduce<number | null>((a, t) => { const b = bid(t); return a == null || b == null ? null : a + pctOf(t, b) * t.entry * 100 * held(t) - fee * 2 * held(t); }, 0) };
};

async function chef(): Promise<SideAccount> {
  const v = await get<ChefView>("/api/admin/opsiyonsefi");
  return { key: "opsefi", name: "Opsiyon Şefi", href: "/admin/opsiyonsefi", on: v.state.on, real: false, days: Object.fromEntries(v.days.map((d) => [d.date, { n: d.n, win: d.win, net: d.net }])), openN: Object.keys(v.live).length, openNet: Object.values(v.live).reduce<number | null>((a, x) => (a == null || x.net == null ? null : a + x.net), 0) };
}
async function hunter(): Promise<SideAccount> {
  const [v, r] = await Promise.all([get<HView>("/api/admin/hunter"), get<{ trades: HTrade[]; fee: number }>("/api/admin/hunter?report=1")]), by: Record<string, HTrade[]> = {};
  // Hunter sayfasıyla aynı kayıt: hangi hesaba bağlıysa (simülasyon ya da gerçek) onun işlemleri
  for (const t of r.trades) if (t.mode === v.state.env) (by[nyParts(t.at).ymd] ??= []).push(t);
  return {
    key: "hunter", name: "Hunter", href: "/admin/hunter", on: v.state.on, real: v.state.env === "live",
    days: Object.fromEntries(Object.entries(by).map(([d, ts]) => { const s = statOf(ts, r.fee); return [d, { n: s.n, win: s.win, net: s.net }]; })), ...openOf(v.trades, (t) => v.live[t.id], (t) => v.held[t.id] ?? t.qty, v.fee),
  };
}

/** null = yükleniyor · "hata" = okunamadı */
export type SideState = Record<SideKey, SideAccount | "hata" | null>;
export function useSideAccounts(): SideState {
  const [s, setS] = useState<SideState>({ opsefi: null, hunter: null });
  useEffect(() => {
    let off = false, busy = false;
    const load = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      const [a, b] = await Promise.allSettled([chef(), hunter()]);
      busy = false;
      if (!off) setS((o) => ({ opsefi: a.status === "fulfilled" ? a.value : o.opsefi ?? "hata", hunter: b.status === "fulfilled" ? b.value : o.hunter ?? "hata" }));
    };
    const first = setTimeout(() => void load(), 0), id = setInterval(() => void load(), 10_000);
    return () => { off = true; clearTimeout(first); clearInterval(id); };
  }, []);
  return s;
}
/** dönem toplamı: `pre` tarih başı ("" = hepsi, "2026-12" = ay, tam gün) */
export const sumDays = (a: SideAccount, pre: string): SideDay => Object.entries(a.days).filter(([d]) => d.startsWith(pre)).reduce((x, [, d]) => ({ n: x.n + d.n, win: x.win + d.win, net: x.net + d.net }), { n: 0, win: 0, net: 0 });
