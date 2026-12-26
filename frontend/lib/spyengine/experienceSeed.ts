/** Şeflerin başlangıç deneyimi: 2026-03-09 – 2026-12-24 gerçek SPY 5m mumları (Robinhood), 203 seans. Sonrası sunucuda her akşam eklenir (experienceStore.ts). */
import type { Experience } from "./experience";

export const EXPERIENCE_SEED: { from: string; upTo: string; days: number; cells: Experience } = {
  from: "2026-03-09", upTo: "2026-12-24", days: 203,
  cells: {
    "TREND|0": { n: 755, win: 393, sum: 28.48 },
    "ENGULF|0": { n: 311, win: 142, sum: -26.29 },
    "PB8|0": { n: 175, win: 97, sum: 17.24 },
    "SWEEP|0": { n: 788, win: 383, sum: -18.33 },
    "RETEST|0": { n: 100, win: 52, sum: 4.3 },
    "FAILED|0": { n: 603, win: 293, sum: -13.09 },
    "REJECT|0": { n: 59, win: 28, sum: -3.59 },
    "PB20|0": { n: 452, win: 220, sum: -7.68 },
    "PB20|1": { n: 924, win: 451, sum: -24.39 },
    "RECLAIM|1": { n: 79, win: 41, sum: 3.04 },
    "TREND|1": { n: 2441, win: 1272, sum: 92.35 },
    "FAILED|1": { n: 103, win: 50, sum: -3.47 },
    "PB8|1": { n: 752, win: 406, sum: 59.15 },
    "ENGULF|1": { n: 221, win: 100, sum: -17.02 },
    "DOUBLE|1": { n: 207, win: 112, sum: 17.05 },
    "RETEST|1": { n: 469, win: 249, sum: 30.85 },
    "EXPAND|0": { n: 72, win: 30, sum: -10.04 },
    "RECLAIM|0": { n: 195, win: 99, sum: 2.07 },
    "DOUBLE|0": { n: 250, win: 121, sum: -7.67 },
    "REJECT|1": { n: 124, win: 61, sum: -3.73 },
    "SWEEP|1": { n: 81, win: 43, sum: 4.58 },
    "EXPAND|1": { n: 57, win: 25, sum: -7 },
    "ORB|0": { n: 45, win: 22, sum: -0.6 },
    "ORB|1": { n: 38, win: 21, sum: 4 },
  },
};
