/**
 * PİYASA NABZI — sunucu. Endeksler + büyük şirketler + VIX tek Tradier isteğiyle, seansta 15 sn'de bir (09:10'dan itibaren).
 * BOGA Şef ve Hızlı Şef aynı kaynaktan okur; her işleme alış anındaki nabız yazılır. İşlemi ENGELLEMEZ.
 * ÖLÇÜM (2026-12-26, Robinhood 5m): yalnız nabız destekliyorken almak Şef $28207 → $27947 (110 → 105 işlem), Hızlı Şef $334 → $175;
 *  "TERS"te almamak Şef'te hiçbir işlemi değiştirmedi, Hızlı Şef $334 → $265. Günün yönüne göre elemek de kârı düşürdü ($27430 / $230) → kapı yok.
 */
import { feedTight, quotes } from "../hunter/feed";
import { isTradingDay, nyParts, rthCloseMinOf } from "./core";
import { PULSE_SYMS, readPulse, type PulseItem, type PulseWord } from "./pulse";

/** işleme yazılan not */
export interface PulseNote { v: PulseWord; text: string }
const G = globalThis as typeof globalThis & { __bogaPulse?: { at: number; tryAt: number; q: Partial<Record<string, PulseItem>>; hist: Record<string, [number, number][]>; timer?: NodeJS.Timeout } };
const M = (G.__bogaPulse ??= { at: 0, tryAt: 0, q: {}, hist: {} });
const sec = () => Math.floor(Date.now() / 1000);
/** bundan eski nabızla söz söylenmez */
const STALE = 90;

async function refresh(now: number): Promise<void> {
  if (now - M.tryAt < 10) return;
  M.tryAt = now;
  const q = await quotes([...PULSE_SYMS]), next: typeof M.q = {};
  for (const s of PULSE_SYMS) {
    const x = q[s];
    if (!x?.last) continue;
    const h = (M.hist[s] ??= []);
    h.push([now, x.last]);
    while (h.length && h[0][0] < now - 1500) h.shift();
    // 13–17 dk önceki okuma; boşluk varsa ölçülmez
    const old = h.filter((y) => y[0] <= now - 900).at(-1);
    next[s] = { px: x.last, day: x.prev ? (x.last / x.prev - 1) * 100 : null, m15: old && old[0] >= now - 1020 ? (x.last / old[1] - 1) * 100 : null };
  }
  if (Object.keys(next).length) { M.q = next; M.at = now; }
}

export function pulseNow(side: "CALL" | "PUT", now = sec()): PulseNote | null {
  const r = now - M.at > STALE ? null : readPulse(M.q, side === "CALL" ? 1 : -1);
  return r && { v: r.word, text: r.text };
}

export async function pulseView() {
  const now = sec(), p = nyParts(now), open = isTradingDay(p.ymd) && p.minutes >= 570 && p.minutes < rthCloseMinOf(p.ymd);
  if (now - M.at > 60) await refresh(now);
  return { at: M.at, open, stale: now - M.at > STALE, items: M.q, CALL: open ? pulseNow("CALL", now) : null, PUT: open ? pulseNow("PUT", now) : null };
}

export function startPulse(): void {
  if (M.timer) return;
  M.timer = setInterval(() => {
    const now = sec(), p = nyParts(now);
    if (!isTradingDay(p.ymd) || p.minutes < 550 || p.minutes >= rthCloseMinOf(p.ymd) || (feedTight() && now - M.at < 45)) return;
    void refresh(now).catch((e) => console.error(`[nabız] ${e instanceof Error ? e.message : String(e)}`));
  }, 15_000);
  M.timer.unref();
  console.log("[nabız] endeks, büyük şirket ve VIX akışı başladı");
}
