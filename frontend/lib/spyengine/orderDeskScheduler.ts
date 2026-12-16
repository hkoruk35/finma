/**
 * Emir masası zamanlayıcısı (üretim Next.js sunucusu içinde): seans boyunca 4 sn'de bir açık fişleri Tradier sandbox ile eşitler —
 * sayfa kapalıyken de alış dolunca kâr al/stop emirleri konur. Anahtar ya da açık fiş yoksa Tradier'a istek gitmez.
 */
import { nyParts } from "./core";
import { deskTick } from "./orderDeskStore";
import { deskToken } from "./tradierTrade";

const TICK_MS = 4000;
const state = globalThis as typeof globalThis & { __orderDeskScheduler?: NodeJS.Timeout };

export function startOrderDeskScheduler(): void {
  if (state.__orderDeskScheduler) return;
  let running = false;
  state.__orderDeskScheduler = setInterval(() => {
    const n = nyParts(Math.floor(Date.now() / 1000));
    if (running || !deskToken() || n.weekday < 1 || n.weekday > 5 || n.minutes < 565 || n.minutes > 16 * 60 + 20) return;
    running = true;
    void deskTick().finally(() => { running = false; });
  }, TICK_MS);
  state.__orderDeskScheduler.unref();
  console.log(`[orderdesk] zamanlayıcı başladı (sandbox anahtarı ${deskToken() ? "var" : "yok"})`);
}
