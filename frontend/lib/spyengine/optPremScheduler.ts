/**
 * Prim arşivi zamanlayıcısı (üretim Next.js sunucusu içinde). SPY: seans boyunca 5 dk'da bir alınan kontratların gerçek 1m
 * primlerini yazar; 16:20 ET'den sonra (opsiyon arşivi kilitlendikten sonra) son kez yazıp kayıtları gerçek prime çevirir.
 */
import { isTradingDay, nyParts } from "./core";
import { capturePremDay } from "./optPremStore";

const TICK_MS = 60 * 1000;
const EVERY_MIN = 5;
const FINAL_MIN = 16 * 60 + 20;
const state = globalThis as typeof globalThis & { __optPremScheduler?: NodeJS.Timeout };

let done = "";
let running = false;
let tries = 0;

async function tick(): Promise<void> {
  const np = nyParts(Math.floor(Date.now() / 1000));
  if (running || !isTradingDay(np.ymd) || np.minutes < 9 * 60 + 36 || np.minutes >= 20 * 60) return;
  const final = np.minutes >= FINAL_MIN;
  if (!final && np.minutes >= 16 * 60 + 16) return;
  const key = `${np.ymd}:${final ? "final" : Math.floor(np.minutes / EVERY_MIN)}`;
  if (key === done) return;
  running = true;
  try {
    const r = await capturePremDay("SPY", final);
    tries = r.ok ? 0 : tries + 1;
    if (r.ok || !final || tries >= 10) { done = key; tries = 0; }
    if (final) console.log(`[optprem] ${np.ymd}: ${r.contracts} kontrat · ${r.realized} kayıt gerçek prime çevrildi${r.ok ? "" : " · eksik veri"}`);
  } catch (e) {
    console.error(`[optprem] ${key}: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    running = false;
  }
}

export function startOptPremScheduler(): void {
  if (state.__optPremScheduler) return;
  state.__optPremScheduler = setInterval(() => { void tick(); }, TICK_MS);
  state.__optPremScheduler.unref();
  console.log("[optprem] zamanlayıcı başladı");
}
