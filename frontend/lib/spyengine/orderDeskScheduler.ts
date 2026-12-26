/**
 * Emir masası zamanlayıcısı (üretim Next.js sunucusu içinde): seans boyunca 4 sn'de bir açık fişleri Tradier'la eşitler (sandbox ve gerçek hesap ayrı döngü, biri diğerini bekletmez) —
 * sayfa kapalıyken de alış dolunca kâr al/stop emirleri konur. Anahtar ya da açık fiş yoksa Tradier'a istek gitmez.
 * v3.44: otomasyon açıksa motorun yeni tetiklerini de arar (orderDeskAuto.ts).
 */
import { isTradingDay, nyParts } from "./core";
import { autoTick } from "./orderDeskAuto";
import { desks } from "./orderDeskStore";
import { deskToken } from "./tradierTrade";

const TICK_MS = 4000;
const state = globalThis as typeof globalThis & { __orderDeskScheduler?: NodeJS.Timeout };

export function startOrderDeskScheduler(): void {
  if (state.__orderDeskScheduler) return;
  const running = { sandbox: false, live: false };
  state.__orderDeskScheduler = setInterval(() => {
    const n = nyParts(Math.floor(Date.now() / 1000));
    if (!isTradingDay(n.ymd) || n.minutes < 565 || n.minutes > 16 * 60 + 20) return;
    for (const d of [desks.live, desks.sandbox]) {
      if (running[d.env] || !d.ready()) continue;
      running[d.env] = true;
      void d.deskTick().then(() => autoTick(d)).catch((e) => console.error(`[orderdesk:${d.env}] ${e instanceof Error ? e.message : String(e)}`)).finally(() => { running[d.env] = false; });
    }
  }, TICK_MS);
  state.__orderDeskScheduler.unref();
  console.log(`[orderdesk] zamanlayıcı başladı (sandbox anahtarı ${deskToken("sandbox") ? "var" : "yok"}, gerçek hesap anahtarı ${deskToken("live") ? "var" : "yok"})`);
}
