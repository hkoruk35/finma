/**
 * v3.44 — Canlı motor okuması (sunucu): otomasyon için. SPY sayfasının (TrackerEnginePage) motora verdiği girdinin AYNISI:
 * aynı paket (1m, canlı tik, iğne kırpma → 5m), aynı RVOL tabanı, önceki kapanış, 1h geçmişi ve "kapanmış mum" kuralı.
 * (liveStatus.ts / trackerStore Yahoo 5m ile oynatır, tetik saatleri kayabilir — emir için kullanılmaz.)
 */

import { bucketAggregate, clipIsolatedSpikes, detectSession, fromCompact, isRthBar, nyDateTimeToEpoch, POST_CLOSE_MIN, toCompact, type Bar } from "./core";
import { chiefNoonOf } from "./chiefNoon";
import { dayCtxOf } from "./dayStyle";
import { loadDayCtx } from "./dayStyleStore";
import { ENGINES } from "./engines";
import { rvolBaseline } from "./ladder";
import { overlayLiveTick } from "./liveTicks";
import { fetchChart, fetchSpy5mHistory, fetchSpyBundle } from "./market";
import { mergeHourly } from "./setup15";
import { trackerRead, trackPrewarnLive, type TrackAlert, type TrackInput, type TrackRead, type TrackTrade } from "./tracker";

export interface TrackFeed { m1: Bar[]; prevClose: number | null; hist5: Bar[]; h1: Bar[] }
export interface LiveTrack { read: TrackRead | null; date: string; /** son 1m mumun başlangıcı */ lastM1: number | null; /** motora verilen girdi (erken uyarı için) */ inp?: TrackInput; /** geçmiş 5m mumlar (direnç seviyeleri için) */ hist5?: Bar[] }

let rvolCache: { key: string; value: ReturnType<typeof rvolBaseline> } | null = null;
let last: { sig: string; read: TrackRead } | null = null;

/** Sayfanın hesabı: 1m (iğnesiz) → 5m; bir 5m mum, bitişinden sonraki dakika 1m akışında görülünce kapanmış sayılır */
export function trackFrom(f: TrackFeed, nowSec: number): LiveTrack {
  const date = detectSession(f.m1, nowSec).date;
  const cutoff = nyDateTimeToEpoch(date, POST_CLOSE_MIN);
  const m1 = clipIsolatedSpikes(fromCompact(toCompact(f.m1.filter((b) => b.time <= cutoff)))).bars;
  const lastM1 = m1.at(-1)?.time ?? null;
  if (lastM1 == null) return { read: null, date, lastM1 };
  const trackNow = Math.min(nowSec, lastM1);
  const m5 = bucketAggregate(m1, 5);
  const c = m5.filter((b) => b.time + 300 <= trackNow).at(-1);
  const sig = `${date}|${Math.floor(trackNow / 300)}|${c?.close}|${c?.volume}|${dayCtxOf(date)?.exp ?? "-"}|${chiefNoonOf(date)}`;
  const key = `${date}:${f.hist5.length}:${f.hist5.at(-1)?.time ?? 0}`;
  if (rvolCache?.key !== key) {
    const b = rvolBaseline(f.hist5, date);
    rvolCache = { key, value: b ? { ...b, slot: b.slot.map(Math.round), cum: b.cum.map(Math.round), med: (b.med ?? []).map(Math.round) } : b };
  }
  const cfg = ENGINES.SPY.cfg;
  const inp: TrackInput = { date, m5, nowSec: trackNow, h1: mergeHourly(f.h1, m1, trackNow), fine: m1, prevClose: f.prevClose, rvol: rvolCache.value, riskUsd: cfg.riskUsd, cfg };
  if (last?.sig === sig) return { read: last.read, date, lastM1, inp };
  const read = trackerRead(inp);
  last = { sig, read };
  return { read, date, lastM1, inp };
}

/** Erken uyarı: oluşan 5m mum şu anki haliyle kapanırsa motor giriş veriyor mu (sayfadaki uyarının aynısı) — kontrat seçimi için işlemiyle */
export function livePrewarnSpy(t: LiveTrack, nowSec: number): { alert: TrackAlert; trade: TrackTrade } | null {
  const inp = t.inp, cur = inp?.m5.at(-1);
  if (!inp || !cur || cur.time + 300 <= nowSec) return null;
  let trade: TrackTrade | null = null;
  const alert = trackPrewarnLive(inp, cur, nowSec, (x) => { trade = x; });
  return alert && trade ? { alert, trade } : null;
}

export async function liveTrackSpy(nowSec = Math.floor(Date.now() / 1000)): Promise<LiveTrack> {
  const [raw, hist, h1] = await Promise.all([fetchSpyBundle(), fetchSpy5mHistory(), fetchChart("SPY", "60m", "6mo", false, 5 * 60 * 1000)]);
  await loadDayCtx(nowSec);
  if (!raw.m1.length) throw new Error(raw.errors[0] ?? "1m veri yok");
  if (!hist.bars.length) throw new Error("hacim geçmişi yok");
  const b = overlayLiveTick("SPY", raw, nowSec);
  return { ...trackFrom({ m1: b.m1, prevClose: b.previousClose, hist5: hist.bars, h1: h1.bars.filter(isRthBar) }, nowSec), hist5: hist.bars };
}
