/**
 * 2026-12-11 — 3DTE adayları zamanlayıcısı (Next.js üretim sunucusu, 30 sn'de bir kontrol):
 *  · hafta içi 14:00–16:00 ET her 5 dk → overnightStore.scanCandidates (SPY·QQQ·IWM motor tetikleri → 3DTE gerçek zincir kontratı)
 *  · seans içi her 5 dk (09:30–16:00) → trackPaths (açık adayların bid/ask yolu) + archiveDone (biten aday arşive)
 *  · 16:10 ET+ ve açılışta bir kez → archiveDone
 * Pencere kaçarsa (sunucu kapalıyken) tetik geç fark edilir ve fiyatsız yazılır (sonradan doldurma yok). Motor kararlarına girmez.
 */

import { nyParts } from "./core";
import { onFromOf } from "./overnight";
import { archiveDone, scanCandidates, trackPaths } from "./overnightStore";

const TICK_MS = 30 * 1000;
const state = globalThis as typeof globalThis & { __overnightScheduler?: NodeJS.Timeout };
const done = new Set<string>();
let running = false;

const err = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function tick(): Promise<void> {
  if (running) return;
  const now = Math.floor(Date.now() / 1000);
  const np = nyParts(now);
  const dow = new Date(`${np.ymd}T12:00:00Z`).getUTCDay();
  const weekday = dow >= 1 && dow <= 5;
  const slot = Math.floor(np.minutes / 5);
  const jobs: [string, () => Promise<string>][] = [];
  if (weekday) {
    // 5m mum kapanışından ~20 sn sonra (Yahoo mumu tamamlasın)
    const settled = now % 300 >= 20;
    if (np.minutes >= onFromOf(np.ymd) && np.minutes <= 16 * 60 && settled) {
      const k = `${np.ymd}:scan:${slot}`;
      if (!done.has(k)) jobs.push([k, async () => `aday: ${await scanCandidates(now)} yeni`]);
    }
    if (np.minutes >= 9 * 60 + 30 && np.minutes <= 16 * 60) {
      const k = `${np.ymd}:path:${slot}`;
      if (!done.has(k)) jobs.push([k, async () => `yol: ${await trackPaths(now)} nokta · arşiv: ${await archiveDone(now)}`]);
    }
  }
  const fk = np.minutes >= 16 * 60 + 10 ? `${np.ymd}:final` : "boot:final";
  if (!done.has(fk) && (fk !== "boot:final" || ![...done].some((x) => x.endsWith(":final")))) jobs.push([fk, async () => `arşive geçen: ${await archiveDone(now)}`]);
  if (!jobs.length) return;
  running = true;
  try {
    for (const [k, fn] of jobs) {
      try {
        const msg = await fn();
        done.add(k);
        if (!k.includes(":path:") && !(k.includes(":scan:") && msg.startsWith("aday: 0"))) console.log(`[dte3] ${k} · ${msg}`);
      } catch (e) {
        console.error(`[dte3] ${k}: ${err(e)} (yeniden denenecek)`);
      }
    }
    if (done.size > 2000) for (const x of [...done].slice(0, 1000)) done.delete(x);
  } finally {
    running = false;
  }
}

export function startOvernightScheduler(): void {
  if (state.__overnightScheduler) return;
  state.__overnightScheduler = setInterval(() => { void tick(); }, TICK_MS);
  state.__overnightScheduler.unref();
  console.log("[dte3] 3DTE aday zamanlayıcısı başladı");
  setTimeout(() => { void tick(); }, 60 * 1000).unref();
}
