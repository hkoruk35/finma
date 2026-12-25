/** Mum arşivi zamanlayıcısı: açılışta sağlayıcıdaki tüm geçmişi alır, sonra her iş günü kapanıştan sonra (16:25 ET) günü ekler. */
import { isTradingDay, nyParts } from "./core";
import { captureBars } from "./barStore";
import { ENGINES, type EngineSymbol } from "./engines";

const state = globalThis as typeof globalThis & { __barScheduler?: NodeJS.Timeout };
let done = "";
let running = false;

async function run(deep: boolean): Promise<boolean> {
  let ok = true;
  for (const sym of Object.keys(ENGINES) as EngineSymbol[]) {
    for (const tf of ["5m", "1m"] as const) {
      try { await captureBars(sym, tf, deep); } catch (e) { ok = false; console.error(`[bars] ${sym} ${tf}: ${e instanceof Error ? e.message : String(e)}`); }
    }
  }
  return ok;
}

async function tick(): Promise<void> {
  const np = nyParts(Math.floor(Date.now() / 1000));
  if (running) return;
  const boot = done === "";
  if (!boot && (!isTradingDay(np.ymd) || np.minutes < 16 * 60 + 25 || done === np.ymd)) return;
  running = true;
  try {
    const ok = await run(boot);
    const after = np.minutes >= 16 * 60 + 25;
    if (ok) done = after ? np.ymd : "boot";
    if (boot) console.log(`[bars] ilk doldurma ${ok ? "tamam" : "eksik"}`);
  } finally {
    running = false;
  }
}

export function startBarScheduler(): void {
  if (state.__barScheduler) return;
  state.__barScheduler = setInterval(() => { void tick(); }, 10 * 60 * 1000);
  state.__barScheduler.unref();
  setTimeout(() => { void tick(); }, 45_000).unref();
  console.log("[bars] zamanlayıcı başladı");
}
