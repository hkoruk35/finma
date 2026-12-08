/**
 * v3.22 (2026-12-07) — Opsiyon takip arşivi zamanlayıcısı. Next.js üretim sunucusu içinde 10 dk'da bir kontrol eder:
 * sunucu açılışında bir kez ve her seans kapanışından sonra (16:10 ET+) bir kez, TÜM motorların (engines.ts · ENGINE_SYMBOLS)
 * tamamlanmış seanslarını optArchiveStore.freezeOptArchive ile kilitler (eski v1 kayıtlar yeniden hesaplanır, son 10 seans
 * sayfası açılmamış motorlarda da doldurulur). Motorlar sırayla işlenir (Yahoo yükü). Takip Sistemi kararlarına girmez.
 */

import { nyParts } from "./core";
import { ENGINE_SYMBOLS } from "./engines";
import { freezeOptArchive } from "./optArchiveStore";

const TICK_MS = 10 * 60 * 1000;
const state = globalThis as typeof globalThis & { __optArchiveScheduler?: NodeJS.Timeout };

let done = "";
let running = false;

async function tick(): Promise<void> {
  if (running) return;
  const np = nyParts(Math.floor(Date.now() / 1000));
  const key = np.minutes >= 16 * 60 + 10 ? `${np.ymd}:close` : done ? "" : "boot";
  if (!key || key === done) return;
  running = true;
  let n = 0, fail = 0;
  try {
    for (const sym of ENGINE_SYMBOLS) {
      try { n += await freezeOptArchive(sym, true); } catch (e) {
        fail++;
        console.error(`[optarchive] ${sym}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (!fail) done = key;
    console.log(`[optarchive] ${key}: ${n} gün kilitlendi${fail ? ` · ${fail} motor başarısız (yeniden denenecek)` : ""}`);
  } finally {
    running = false;
  }
}

export function startOptArchiveScheduler(): void {
  if (state.__optArchiveScheduler) return;
  state.__optArchiveScheduler = setInterval(() => { void tick(); }, TICK_MS);
  state.__optArchiveScheduler.unref();
  console.log("[optarchive] zamanlayıcı başladı");
  setTimeout(() => { void tick(); }, 60 * 1000).unref();
}
