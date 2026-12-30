"use client";

import { useSyncExternalStore } from "react";
/** SPY canlı fiyatı (tarayıcı): sayfadaki bütün grafikler TEK akış bağlantısını paylaşır; oluşan 1m ve 5m mumu burada tutulur. Yalnız gösterim. */
import { isRthBar, type Bar } from "@/lib/spyengine/core";

type Tick = { p: number; h: number; l: number; t: number; s: number };
const subs = new Set<() => void>();
let es: EventSource | null = null, skew = 0, at = 0, price: number | null = null, bound = false;
const cur: Record<number, Bar | null> = { 60: null, 300: null };

const setSkew = (serverMs: number) => { if (serverMs > 0) skew = serverMs - Date.now(); };
/** sunucu saatine göre şimdi (ms) */
export const liveNow = () => Date.now() + skew;
/** akıştan son birkaç saniyede fiyat geldi mi */
export const tickFresh = () => es != null && Date.now() - at < 6000;
export const tickPrice = () => (tickFresh() ? price : null);

function onTick(x: Tick): void {
  setSkew(x.s); at = Date.now(); price = x.p;
  for (const st of [60, 300]) {
    const time = Math.floor(x.t / 1000 / st) * st, b = cur[st];
    if (b && time < b.time) continue;
    cur[st] = b && b.time === time ? { ...b, high: Math.max(b.high, x.h), low: Math.min(b.low, x.l), close: x.p } : { time, open: b ? b.close : x.p, high: x.h, low: x.l, close: x.p, volume: 0 };
  }
  for (const f of subs) f();
}
const close = () => { es?.close(); es = null; cur[60] = cur[300] = null; };
function open(): void {
  if (es || !subs.size || document.visibilityState !== "visible") return;
  es = new EventSource("/api/admin/spyengine/v2/stream", { withCredentials: true });
  es.onmessage = (e) => { try { onTick(JSON.parse(e.data as string) as Tick); } catch { /* bozuk satır */ } };
  es.addEventListener("saat", (e) => setSkew(Number((e as MessageEvent<string>).data)));
  // kopukken araya giren mumlar eksik olur: baştan toplanır (EventSource kendisi yeniden bağlanır)
  es.onerror = () => { cur[60] = cur[300] = null; if (es?.readyState === EventSource.CLOSED) { es = null; setTimeout(open, 30_000); } };
}
export function watchTick(f: () => void): () => void {
  subs.add(f);
  if (!bound) { bound = true; document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") open(); else close(); }); }
  open();
  return () => { subs.delete(f); if (!subs.size) close(); };
}

const none = () => () => {}, nil = () => null;
/** canlı fiyat; akış yoksa null. on: yalnız SPY ve canlı seans */
export const useTickPrice = (on: boolean): number | null => useSyncExternalStore(on ? watchTick : none, on ? tickPrice : nil, nil);

/** Yoklamayla gelen son muma canlı fiyat işlenir ya da yeni dakikanın mumu açılır; uygun değilse null. step: 60 | 300 */
export function liveBar(last: Bar | undefined, step: 60 | 300): Bar | null {
  const c = cur[step];
  if (!c || !last || !tickFresh() || c.time < last.time || Math.abs(c.close / last.close - 1) > 0.01) return null;
  if (c.time === last.time) return { ...last, high: Math.max(last.high, c.high), low: Math.min(last.low, c.low), close: c.close };
  // yalnız hemen sonraki mum açılır ve seans dışı mum seans grafiğine eklenmez
  return c.time - last.time === step && isRthBar(c) === isRthBar(last) ? c : null;
}
