/** SPY Engine'in bugünkü işlem ve uyarıları (sunucu, yalnız okuma): SPY Opsiyon sayfası ve günlük arşivi aynı kaynağı kullanır */
import { liveTrackSpy } from "../spyengine/liveTrack";
import { fetchSpyBundle } from "../spyengine/market";
import { readOptArchive, readOptDeleted } from "../spyengine/optArchiveStore";
import { summarizeLog, updateTrackerLog } from "../spyengine/trackerStore";
import { liveTurnWarns } from "../spyengine/turnWarn";
import type { EngineDay } from "./calc";

export async function engineNow(): Promise<Pick<EngineDay, "date" | "alerts" | "trades">> {
  const { read, date } = await liveTrackSpy();
  return { date,
    alerts: (read?.alerts ?? []).filter((a) => a.level === "HAZIRLAN").map(({ level, t, side, text }) => ({ level, t, side, text })),
    trades: (read?.trades ?? []).map(({ entryTime, exitTime, side, tag, entry, exit, exitReason }) => ({ entryTime, exitTime, side, tag, entry, exit, exitReason })) };
}
/** arşiv için günün bütün işaretleri */
export async function engineDay(date: string): Promise<EngineDay> {
  const [e, raw, days, recs, del] = await Promise.all([engineNow(), fetchSpyBundle(), updateTrackerLog(false, "SPY"), readOptArchive("SPY", 2), readOptDeleted("SPY")]);
  if (e.date !== date) throw new Error(`motor ${e.date} gününde`);
  return { ...e, log: (summarizeLog(days, del).alertLog ?? []).filter((a) => a.date === date), tps: recs.filter((d) => d.date === date).flatMap((d) => d.recs).map((r) => ({ date: r.date, side: r.side, tp: r.tp ? { t: r.tp.t } : null })), turns: liveTurnWarns(raw.m1, date) };
}
