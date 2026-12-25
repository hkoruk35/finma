/**
 * Emir masası zamanlayıcısı (üretim Next.js sunucusu içinde): seans boyunca 4 sn'de bir açık fişleri seçili Tradier hesabıyla eşitler —
 * sayfa kapalıyken de alış dolunca kâr al/stop emirleri konur. Anahtar ya da açık fiş yoksa Tradier'a istek gitmez.
 * v3.44: otomasyon açıksa motorun yeni tetiklerini de arar (orderDeskAuto.ts).
 */
import { isTradingDay, nyParts } from "./core";
import { autoTick } from "./orderDeskAuto";
import { deskTick } from "./orderDeskStore";
import { deskToken } from "./tradierTrade";

const TICK_MS = 4000;
const state = globalThis as typeof globalThis & { __orderDeskScheduler?: NodeJS.Timeout };

export function startOrderDeskScheduler(): void {
  if (state.__orderDeskScheduler) return;
  let running = false;
  state.__orderDeskScheduler = setInterval(() => {
    const n = nyParts(Math.floor(Date.now() / 1000));
    if (running || !(deskToken("sandbox") || deskToken("live")) || !isTradingDay(n.ymd) || n.minutes < 565 || n.minutes > 16 * 60 + 20) return;
    running = true;
    void deskTick().then(() => autoTick()).catch((e) => console.error(`[orderdesk] ${e instanceof Error ? e.message : String(e)}`)).finally(() => { running = false; });
  }, TICK_MS);
  state.__orderDeskScheduler.unref();
  console.log(`[orderdesk] zamanlayıcı başladı (sandbox anahtarı ${deskToken("sandbox") ? "var" : "yok"}, gerçek hesap anahtarı ${deskToken("live") ? "var" : "yok"})`);
}
