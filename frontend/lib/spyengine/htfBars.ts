/**
 * v3.50 (2026-12-18) — 4H·Haftalık analiz için Yahoo günlük/haftalık mumlarının damga düzeltmesi (htfta rotası).
 * Günlük damga 00:00 UTC geliyordu (New York'ta önceki gün); haftalık serinin sonunda bugünün mumu ayrı "hafta" olarak duruyordu.
 */

import { nyDateTimeToEpoch, type Bar } from "./core";

const utcYmd = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
/** günlük: damga o işlem gününün 09:30'u (NY) */
export const dayBars = (b: Bar[]): Bar[] => b.map((x) => ({ ...x, time: nyDateTimeToEpoch(utcYmd(x.time), 570) }));
/** haftalık: damga haftanın Pazartesi 09:30'u; aynı haftaya düşen ek mum (Yahoo'nun günlük eki) o haftaya katılır */
export function weekBars(b: Bar[]): Bar[] {
  const monday = (t: number) => { const d = new Date(`${utcYmd(t)}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
  const out: Bar[] = [];
  for (const x of b) {
    const t = nyDateTimeToEpoch(monday(x.time), 570);
    const p = out[out.length - 1];
    if (p && p.time === t) { p.high = Math.max(p.high, x.high); p.low = Math.min(p.low, x.low); p.close = x.close; p.volume = Math.max(p.volume, x.volume); }
    else out.push({ ...x, time: t });
  }
  return out;
}
