/**
 * v3.27 (2026-12-09) — Gece gözlemi zamanlayıcısı (Next.js üretim sunucusu, 30 sn'de bir kontrol):
 *  · hafta içi 14:00 / 15:00 / 15:30 / 15:50 ET (+4 dk pencere) → overnightStore.recordSlot (SPY·QQQ·IWM, CALL+PUT 3DTE gerçek zincir)
 *  · seans içi her 5 dk (09:30–16:00) → trackPaths (vadesi dolmamış kontratların bid/ask yolu)
 *  · 16:10 ET+ ve açılışta bir kez → finalizeEvals (vadesi dolan kayıtlar kesin indekse)
 * Pencere kaçarsa kayıt yazılmaz (sonradan doldurma yok). Motor kararlarına girmez.
 */

import { nyParts } from "./core";
import { ON_SLOTS, slotLabel } from "./overnight";
import { finalizeEvals, recordSlot, trackPaths } from "./overnightStore";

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
  const jobs: [string, () => Promise<string>][] = [];
  if (weekday) {
    for (const m of ON_SLOTS) {
      const k = `${np.ymd}:rec:${m}`;
      if (np.minutes >= m && np.minutes <= m + 4 && !done.has(k)) jobs.push([k, async () => `${slotLabel(m)} kayıt: ${await recordSlot(m, now)} sembol`]);
    }
    if (np.minutes >= 9 * 60 + 30 && np.minutes <= 16 * 60) {
      const k = `${np.ymd}:path:${Math.floor(np.minutes / 5)}`;
      if (!done.has(k)) jobs.push([k, async () => `yol: ${await trackPaths(now)} nokta`]);
    }
  }
  const fk = np.minutes >= 16 * 60 + 10 ? `${np.ymd}:final` : "boot:final";
  if (!done.has(fk) && (fk !== "boot:final" || ![...done].some((x) => x.endsWith(":final")))) jobs.push([fk, async () => `kesinleşen: ${await finalizeEvals(now)}`]);
  if (!jobs.length) return;
  running = true;
  try {
    for (const [k, fn] of jobs) {
      try {
        const msg = await fn();
        done.add(k);
        if (!k.includes(":path:")) console.log(`[overnight] ${k} · ${msg}`);
      } catch (e) {
        console.error(`[overnight] ${k}: ${err(e)} (yeniden denenecek)`);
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
  console.log("[overnight] zamanlayıcı başladı");
  setTimeout(() => { void tick(); }, 60 * 1000).unref();
}
