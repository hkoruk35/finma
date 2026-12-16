/**
 * Önerilen İşlemler — satır modeli ve sermaye istatistikleri (tek kaynak). 2026-12-10: TradeLogPanel'den ayrıldı; motor sayfası
 * (TrackerEnginePage), dönem seçimi / gün grafiği (TradeLogPanel) ve haftalık karşılaştırma sayfası (/admin/merkez/haftalik)
 * aynı hesabı kullanır.
 *
 * Sermaye: motorun önerdiği kontrat adedi × alış primi × 100 (sonuçlanmış opsiyon kayıtları; komisyon/kayma yok, model prim).
 * Başarı: opsiyon TP +%20 (lib/spyengine/optionTrack — Kontrat panelinin opsiyon takibiyle aynı kayıt).
 */

import { OPT_TP_PCT, type OptRec } from "./optionTrack";
import type { TrackTrade } from "./tracker";

export interface TradeRow {
  date: string; clock: string; side: string; mode: string; setup: string;
  /** motorun önerdiği kontrat adedi (sermaye istatistikleri) */
  contracts: number;
  entry: number; stop: number; target: number;
  exitClock: string | null; exit: number | null; exitWhy: string | null; r: number | null;
  /** opsiyon takip kaydı (yoksa null: arşivde bu işlemin kaydı yok) */
  opt?: {
    contract: string; buy: number; tpClock: string | null; tpPct: number;
    /** v3.41: 20 dk süre sınırında kapandıysa saati */
    cutClock: string | null;
    cutWhy: string | null;
    /** başarı sonucu: TP'ye değdiyse +%20, süre dolduysa o anki prim, değmediyse takip sonu; açık ve TP'siz ise null */
    res: number | null;
    peak: number | null; peakClock: string | null;
    /** taşısaydık: takip sonundaki prim (alışa göre) */
    carry: number | null; endClock: string | null; open: boolean;
  } | null;
}

/** İşlemin opsiyon takip kaydı: önce işlem kimliği, yoksa aynı gün + yön + alış zamanı (±15 dk; sunucu oynatması saatleri kaydırabilir) */
export type OptIndex = Map<string, OptRec[]>;
export const optIndexOf = (recs: OptRec[]): OptIndex => {
  const m: OptIndex = new Map();
  for (const r of recs) (m.get(r.date) ?? m.set(r.date, []).get(r.date)!).push(r);
  return m;
};
function optOfTrade(idx: OptIndex, date: string, a: TrackTrade): OptRec | null {
  const day = idx.get(date);
  if (!day?.length) return null;
  return day.find((r) => r.tradeId === a.id)
    ?? day.filter((r) => r.side === a.side && Math.abs(r.buy.t - (a.entryTime + 300)) <= 900).sort((x, y) => Math.abs(x.buy.t - a.entryTime) - Math.abs(y.buy.t - a.entryTime))[0]
    ?? null;
}

/** Takip işlemi → Önerilen İşlemler satırı (R kontrat başına; kontrat önerisi kurulum metninde) · v3.26: başarı = opsiyon TP +%20 */
export function tradeRow(date: string, a: TrackTrade, idx?: OptIndex): TradeRow {
  const o = idx ? optOfTrade(idx, date, a) : null;
  return {
    date, clock: a.entryClock, side: a.side, mode: a.tag, contracts: a.contracts ?? 2,
    setup: `${a.contracts ?? 2} kontrat · ${a.why ?? ""}${a.momWhy?.length ? ` · ${a.contracts === 1 ? "" : "momentum: "}${a.momWhy.join(", ")}` : ""}`,
    entry: a.entry, stop: a.stop0, target: a.h1,
    exitClock: a.exitClock, exit: a.exit, exitWhy: a.exitReason, r: a.resultR,
    opt: o ? {
      contract: `${o.dte === 0 ? "0DTE" : `${o.dte}DTE`} ${o.strike}${o.side === "CALL" ? "C" : "P"}`, buy: o.buy.prem,
      tpClock: o.tp?.clock ?? null, tpPct: OPT_TP_PCT, cutClock: o.cut?.clock ?? null, cutWhy: o.cut?.why ?? null,
      res: o.tp ? OPT_TP_PCT : o.cut ? o.cut.pct : o.end ? o.end.pct : null,
      peak: o.peak?.pct ?? null, peakClock: o.peak?.clock ?? null,
      carry: o.end ? o.end.pct : null, endClock: o.end?.clock ?? null, open: !o.end,
    } : null,
  };
}

/** sonuçlanmış opsiyon kaydı (TP alındı, süre doldu ya da takip bitti) */
export const optDoneOf = (t: TradeRow) => !!t.opt && (t.opt.tpClock != null || t.opt.cutClock != null || !t.opt.open);

export interface DayStat {
  date: string;
  /** işlem sayısı (tümü) · sonuçlanmış opsiyon kaydı · TP +%20 */
  n: number; done: number; tp: number;
  cap: number; pnlTp: number; pnlCarry: number; pnlPeak: number;
}

/** gün bazında sermaye özeti (tarih sırasıyla) */
export function dailyStats(rows: TradeRow[]): DayStat[] {
  const m = new Map<string, DayStat>();
  for (const t of rows) {
    const d = m.get(t.date) ?? { date: t.date, n: 0, done: 0, tp: 0, cap: 0, pnlTp: 0, pnlCarry: 0, pnlPeak: 0 };
    d.n++;
    if (optDoneOf(t)) {
      const cap = t.contracts * t.opt!.buy * 100;
      d.done++; if (t.opt!.tpClock != null) d.tp++;
      d.cap += cap; d.pnlTp += cap * (t.opt!.res ?? 0);
      d.pnlCarry += cap * (t.opt!.carry ?? 0);
      d.pnlPeak += cap * Math.max(0, t.opt!.peak ?? 0);
    }
    m.set(t.date, d);
  }
  return [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** YYYY-MM-DD + n gün (takvim) */
export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** haftanın pazartesisi (YYYY-MM-DD) */
export function weekStart(ymd: string): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  return addDays(ymd, -((d.getUTCDay() + 6) % 7));
}

export interface WeekStat extends Omit<DayStat, "date"> {
  week: string;
  /** seans (işlem olan gün) · +%20 sonucuna göre kârlı gün */
  days: number; posDays: number;
}

/** hafta bazında (pazartesi başlangıç) sermaye özeti, eskiden yeniye */
export function weeklyStats(rows: TradeRow[]): WeekStat[] {
  const m = new Map<string, WeekStat>();
  for (const d of dailyStats(rows)) {
    const k = weekStart(d.date);
    const w = m.get(k) ?? { week: k, n: 0, done: 0, tp: 0, cap: 0, pnlTp: 0, pnlCarry: 0, pnlPeak: 0, days: 0, posDays: 0 };
    w.n += d.n; w.done += d.done; w.tp += d.tp; w.cap += d.cap; w.pnlTp += d.pnlTp; w.pnlCarry += d.pnlCarry; w.pnlPeak += d.pnlPeak;
    w.days++; if (d.pnlTp > 0) w.posDays++;
    m.set(k, w);
  }
  return [...m.values()].sort((a, b) => a.week.localeCompare(b.week));
}

const AYLAR = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
/** "2026-12" → "Aralık 2026" */
export const monthLabel = (ym: string) => `${AYLAR[Number(ym.slice(5, 7)) - 1] ?? ym.slice(5, 7)} ${ym.slice(0, 4)}`;
/** "2026-12-08" → "08.12" */
export const dm = (ymd: string) => `${ymd.slice(8, 10)}.${ymd.slice(5, 7)}`;
