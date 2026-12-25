/**
 * v3.24 (2026-12-08) — Kendi kendine öğrenme zamanlayıcısı (gözlem modu). Next.js üretim sunucusu içinde 2 dk'da bir kontrol eder:
 * seans günü her saat sonunda (10:00 … 15:00 ET, 3 dk veri payıyla) ve kapanışta (16:07 ET+) bir kez, sunucu açılışında da bir kez,
 * TÜM motorlar (engines.ts · ENGINE_SYMBOLS) için learnStore.runLearn: o saatte biten işlemler DOĞRU / YANLIŞ analiz edilir,
 * dersler güncellenir (yeni ders / yanlış çıkan dersin kaldırılması). Motorlar sırayla işlenir (Yahoo yükü). Motor kararına girmez.
 */

import { isTradingDay, nyParts, rthCloseMinOf } from "./core";
import { ENGINE_SYMBOLS } from "./engines";
import { hourSlotOf, runLearn } from "./learnStore";

const TICK_MS = 2 * 60 * 1000;
const state = globalThis as typeof globalThis & { __learnScheduler?: NodeJS.Timeout };

let done = "";
let running = false;

async function tick(): Promise<void> {
  if (running) return;
  const np = nyParts(Math.floor(Date.now() / 1000));
  const slot = isTradingDay(np.ymd) ? hourSlotOf(np.minutes, rthCloseMinOf(np.ymd)) : null;
  const key = slot != null ? `${np.ymd}:${slot}` : done ? "" : "boot";
  if (!key || key === done) return;
  running = true;
  let n = 0, fail = 0;
  try {
    for (const sym of ENGINE_SYMBOLS) {
      try { if (await runLearn(sym)) n++; } catch (e) {
        fail++;
        console.error(`[learn] ${sym}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (!fail) done = key;
    console.log(`[learn] ${key}: ${n} motor saat sonu raporu${fail ? ` · ${fail} motor başarısız (yeniden denenecek)` : ""}`);
  } finally {
    running = false;
  }
}

export function startLearnScheduler(): void {
  if (state.__learnScheduler) return;
  state.__learnScheduler = setInterval(() => { void tick(); }, TICK_MS);
  state.__learnScheduler.unref();
  console.log("[learn] zamanlayıcı başladı");
  setTimeout(() => { void tick(); }, 90 * 1000).unref();
}
