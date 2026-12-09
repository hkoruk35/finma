/**
 * v3.27 (2026-12-09) — GECE GÖZLEMİ sunucu deposu (yalnız sunucu). Saf mantık: overnight.ts.
 *
 * shared_store anahtarları:
 *  · `overnight_obs:{YYYY-MM-DD}`            → { v, date, snaps: OnSnap[], updatedAt }  (o günün 14:00/15:00/15:30/15:50 kayıtları)
 *  · `overnight_path:{SYM}:{vade}`           → { v, sym, expiry, legs: Record<"CALL|600", PathPt[]>, updatedAt }  (5 dk bid/ask yolu, seans içi)
 *  · `overnight_evals`                       → { v, evals: Record<snapId, OnEvalRow>, updatedAt }  (vadesi dolan kayıtların kesin değerlendirmesi)
 * Fiyat yalnız Yahoo zincirinden (gerçek bid/ask). Zincir gelmezse kayıt "veri yok" (err) olarak yazılır, doldurulmaz.
 */

import "server-only";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { isRthBar, nyDateTimeToEpoch, nyParts, type Bar } from "./core";
import { fetchChart } from "./market";
import { fetchExpiryChain, type ExpiryChain } from "./optionFetch";
import { bs, yearsToExpiry } from "./optionPick";
import { techRead } from "./techAnalysis";
import { readTf, periodPivots } from "./htfTa";
import { sessionAggregate } from "./setup15";
import { macroEvents, megaEarnings } from "./dayPlanFetch";
import {
  ON_DTE, ON_SYMS, evalSnap, type Dir, type OnEval, type OnEvents, type OnFeat, type OnLeg, type OnQuote, type OnSide, type OnSnap,
  type OnSym, type PathPt,
} from "./overnight";

const OBS = (d: string) => `overnight_obs:${d}`;
const PATH = (sym: string, exp: string) => `overnight_path:${sym}:${exp}`;
const EVALS = "overnight_evals";
const TTL = 60 * 1000;

interface ObsDoc { v: 1; date: string; snaps: OnSnap[]; updatedAt: number }
interface PathDoc { v: 1; sym: string; expiry: string; legs: Record<string, PathPt[]>; updatedAt: number }
/** kesinleşen kayıt: kayıt + değerlendirme (yol olmadan) */
export interface OnEvalRow { snap: OnSnap; ev: OnEval }
interface EvalDoc { v: 1; evals: Record<string, OnEvalRow>; updatedAt: number }

async function get<T>(key: string): Promise<T | null> {
  const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(`shared_store ${key}: ${error.message}`);
  return (data?.value as T | undefined) ?? null;
}
async function put(key: string, value: unknown): Promise<void> {
  const { error } = await supabaseAdmin.from("shared_store").upsert({ key, value }, { onConflict: "key" });
  if (error) throw new Error(`shared_store ${key}: ${error.message}`);
}

const r2 = (v: number | null) => (v == null ? null : Math.round(v * 100) / 100);
const r4 = (v: number | null) => (v == null ? null : Math.round(v * 10000) / 10000);
const legKey = (sym: string, side: OnSide, strike: number, exp: string) => `${sym}|${side}|${strike}|${exp}`;
const sideKey = (side: OnSide, strike: number) => `${side}|${strike}`;
/** sonraki hafta içi günü (tatil takvimi yok) */
export function nextWeekday(d: string): string {
  const x = new Date(`${d}T12:00:00Z`);
  do x.setUTCDate(x.getUTCDate() + 1); while (x.getUTCDay() === 0 || x.getUTCDay() === 6);
  return x.toISOString().slice(0, 10);
}

// ── özellikler (TA görüşü + dayanak ölçüleri) ──

async function features(sym: OnSym, now: number): Promise<{ feat: OnFeat; spot: number | null }> {
  const [m5r, h1r, d1r, vx, v9, vxd, v9d] = await Promise.all([
    fetchChart(sym, "5m", "60d", false, TTL), fetchChart(sym, "60m", "730d", false, 5 * TTL), fetchChart(sym, "1d", "3y", false, 5 * TTL),
    fetchChart("^VIX", "5m", "1d", false, TTL), fetchChart("^VIX9D", "5m", "1d", false, TTL),
    fetchChart("^VIX", "1d", "1mo", false, 5 * TTL), fetchChart("^VIX9D", "1d", "1mo", false, 5 * TTL),
  ]);
  const D = nyParts(now).ymd;
  const m5 = m5r.bars.filter((b) => isRthBar(b) && b.time + 300 <= now);
  const h1 = h1r.bars.filter((b) => isRthBar(b) && b.time < now);
  const dPrev = d1r.bars.filter((b) => nyParts(b.time).ymd < D);
  const today = m5.filter((b) => nyParts(b.time).ymd === D);
  const spot = today.length ? today[today.length - 1].close : null;
  const ext = periodPivots(dPrev);
  const ta5 = m5.length ? techRead(m5.slice(-400), "5m", ext)?.verdict.dir ?? null : null;
  const ta15 = m5.length ? techRead(sessionAggregate(m5, 15).slice(-300), "15m", ext)?.verdict.dir ?? null : null;
  const ta4h = h1.length ? readTf(sessionAggregate(h1, 240).slice(-400), "4h", ext, true)?.verdict.dir ?? null : null;
  let taD: Dir | null = null, rng: number | null = null, aft: number | null = null, last30: number | null = null, dayRet: number | null = null;
  if (today.length && spot != null) {
    const hi = Math.max(...today.map((b) => b.high)), lo = Math.min(...today.map((b) => b.low));
    const form: Bar = { time: nyDateTimeToEpoch(D, 0), open: today[0].open, high: hi, low: lo, close: spot, volume: today.reduce((a, b) => a + b.volume, 0) };
    taD = readTf([...dPrev.slice(-400), form], "1d", ext, true)?.verdict.dir ?? null;
    rng = hi > lo ? (spot - lo) / (hi - lo) : null;
    const at = (m: number) => today.find((b) => nyParts(b.time).minutes === m)?.open ?? null;
    const a14 = at(14 * 60);
    aft = a14 != null && nyParts(now).minutes > 14 * 60 ? (spot - a14) / a14 : null;
    const m = nyParts(now).minutes - 30;
    const b30 = today.find((b) => nyParts(b.time).minutes >= m - (m % 5));
    last30 = b30 ? (spot - b30.open) / b30.open : null;
    const pc = dPrev.length ? dPrev[dPrev.length - 1].close : null;
    dayRet = pc ? (spot - pc) / pc : null;
  }
  const lastBefore = (bars: Bar[]) => { const xs = bars.filter((b) => b.time < now && nyParts(b.time).ymd === D); return xs.length ? xs[xs.length - 1].close : null; };
  const prevDay = (bars: Bar[]) => { const xs = bars.filter((b) => nyParts(b.time).ymd < D); return xs.length ? xs[xs.length - 1].close : null; };
  const vix = lastBefore(vx.bars), vixP = prevDay(vxd.bars), vix9d = lastBefore(v9.bars), v9P = prevDay(v9d.bars);
  const votes = [ta5, ta15, ta4h, taD];
  const taSum = votes.every((v) => v == null) ? null : votes.reduce<number>((a, v) => a + (v ?? 0), 0);
  return {
    spot: r2(spot),
    feat: {
      ta5, ta15, ta4h, taD, taSum, aft: r4(aft), last30: r4(last30), rng: r4(rng), dayRet: r4(dayRet),
      vix: r2(vix), vixChg: vix != null && vixP ? r4((vix - vixP) / vixP) : null,
      vix9d: r2(vix9d), vix9dChg: vix9d != null && v9P ? r4((vix9d - v9P) / v9P) : null,
    },
  };
}

async function events(D: string): Promise<OnEvents> {
  const N = nextWeekday(D);
  const weekend = new Date(`${D}T12:00:00Z`).getUTCDay() === 5;
  const [mac, earn] = await Promise.all([macroEvents().catch(() => null), megaEarnings().catch(() => null)]);
  // ForexFactory dosyası yalnız bu haftayı kapsar → Cuma kaydında Pazartesi sabahı "veri yok"
  const nextMorning = !mac || weekend ? null : mac.filter((e) => e.date === N && e.time != null && e.time < "09:30").map((e) => `${e.time} ${e.name}`);
  const fomc = !mac ? null : mac.some((e) => (e.date === D || (!weekend && e.date === N)) && /FOMC|Federal Funds Rate/i.test(e.name));
  const earnings = !earn ? null : earn.filter((e) => e.date === D && (e.time == null || e.time >= "16:00")).map((e) => `${e.name}${e.time ? ` ${e.time}` : " (saat veri yok)"}`);
  return { nextMorning, fomc, earnings, preHoliday: null, weekend };
}

// ── kayıt ──

function quoteOf(q: ExpiryChain["calls"][number] | undefined, side: OnSide, spot: number, expiry: string, now: number): OnQuote {
  if (!q) return { bid: null, ask: null, mid: null, last: null, iv: null, delta: null, volume: null, oi: null };
  const bid = q.bid != null && q.bid > 0 ? q.bid : null, ask = q.ask != null && q.ask > 0 ? q.ask : null;
  const iv = q.iv != null && q.iv > 0.03 && q.iv < 5 ? q.iv : null;
  return {
    bid, ask, mid: bid != null && ask != null && ask >= bid ? r2((bid + ask) / 2) : null, last: q.last, iv: r4(iv),
    delta: iv != null ? r4(bs(side, spot, q.strike, yearsToExpiry(expiry, now), iv).delta) : null,
    volume: q.volume, oi: q.openInterest,
  };
}

/** Bir sembolün o anki kaydı: aynı vade (ilk ≥ 3 gün), dayanağa en yakın strike — CALL ve PUT aynı strike. */
export async function takeSnap(sym: OnSym, slot: number, now = Math.floor(Date.now() / 1000)): Promise<OnSnap> {
  const D = nyParts(now).ymd;
  const id = `${D}|${slot}|${sym}`;
  const [{ feat, spot }, ev, ch] = await Promise.all([features(sym, now), events(D), fetchExpiryChain(sym, { minDte: ON_DTE }).catch(() => null)]);
  const base: OnSnap = { id, sym, date: D, slot, t: now, spot, feat, events: ev, call: null, put: null };
  if (!ch) return { ...base, err: "opsiyon zinciri alınamadı (veri yok)" };
  const S = ch.spot;
  const strikes = ch.calls.map((c) => c.strike).filter((k) => ch.puts.some((p) => p.strike === k));
  if (!strikes.length) return { ...base, spot: base.spot ?? r2(S), err: "zincirde ortak strike yok (veri yok)" };
  const K = strikes.reduce((a, k) => (Math.abs(k - S) < Math.abs(a - S) ? k : a), strikes[0]);
  const leg = (side: OnSide): OnLeg => {
    const q = (side === "CALL" ? ch.calls : ch.puts).find((x) => x.strike === K);
    const entry = quoteOf(q, side, S, ch.expiry, now);
    return { side, key: legKey(sym, side, K, ch.expiry), strike: K, expiry: ch.expiry, dte: ch.dte, entry, valid: entry.ask != null && entry.bid != null };
  };
  return { ...base, spot: base.spot ?? r2(S), call: leg("CALL"), put: leg("PUT") };
}

/** Saat dilimi kaydı: 3 sembol sırayla, günün dokümanına eklenir (aynı id varsa yazılmaz). */
export async function recordSlot(slot: number, now = Math.floor(Date.now() / 1000)): Promise<number> {
  const D = nyParts(now).ymd;
  const doc = (await get<ObsDoc>(OBS(D))) ?? { v: 1, date: D, snaps: [], updatedAt: 0 };
  let n = 0;
  for (const sym of ON_SYMS) {
    const id = `${D}|${slot}|${sym}`;
    if (doc.snaps.some((s) => s.id === id)) continue;
    const s = await takeSnap(sym, slot, now);
    doc.snaps.push(s);
    n++;
    // giriş anı yolun ilk noktası
    for (const l of [s.call, s.put]) if (l) await appendPath(sym, l.expiry, [[sideKey(l.side, l.strike), [s.t, l.entry.bid, l.entry.ask]]]);
  }
  doc.updatedAt = now;
  await put(OBS(D), doc);
  return n;
}

async function appendPath(sym: string, expiry: string, pts: [string, PathPt][]): Promise<void> {
  const k = PATH(sym, expiry);
  const doc = (await get<PathDoc>(k)) ?? { v: 1, sym, expiry, legs: {}, updatedAt: 0 };
  for (const [sk, p] of pts) {
    const arr = (doc.legs[sk] ??= []);
    if (arr.length && Math.abs(arr[arr.length - 1][0] - p[0]) < 120) continue;
    arr.push(p);
  }
  doc.updatedAt = Math.floor(Date.now() / 1000);
  await put(k, doc);
}

/** son `days` takvim gününün kayıtları */
async function recentObs(days: number, now: number): Promise<ObsDoc[]> {
  const from = nyParts(now - days * 86400).ymd;
  const { data, error } = await supabaseAdmin.from("shared_store").select("key,value").like("key", "overnight_obs:%").gte("key", OBS(from));
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.value as ObsDoc).filter((d) => d?.snaps).sort((a, b) => a.date.localeCompare(b.date));
}

/** Seans içi 5 dk: vadesi dolmamış her kontratın bid/ask noktası (sembol × vade başına tek zincir çağrısı). */
export async function trackPaths(now = Math.floor(Date.now() / 1000)): Promise<number> {
  const today = nyParts(now).ymd;
  const docs = await recentObs(8, now);
  const want = new Map<string, { sym: OnSym; expiry: string; strikes: Set<string> }>();
  for (const d of docs) for (const s of d.snaps) for (const l of [s.call, s.put]) {
    if (!l || l.expiry < today) continue;
    const k = `${s.sym}:${l.expiry}`;
    const w = want.get(k) ?? { sym: s.sym, expiry: l.expiry, strikes: new Set<string>() };
    w.strikes.add(sideKey(l.side, l.strike));
    want.set(k, w);
  }
  let n = 0;
  for (const w of want.values()) {
    const ch = await fetchExpiryChain(w.sym, w.expiry).catch(() => null);
    if (!ch) continue;
    const pts: [string, PathPt][] = [];
    for (const sk of w.strikes) {
      const [side, ks] = sk.split("|");
      const q = (side === "CALL" ? ch.calls : ch.puts).find((x) => x.strike === Number(ks));
      const bid = q?.bid != null && q.bid > 0 ? q.bid : null, ask = q?.ask != null && q.ask > 0 ? q.ask : null;
      pts.push([sk, [ch.fetchedAt, bid, ask]]);
    }
    await appendPath(w.sym, w.expiry, pts);
    n += pts.length;
  }
  return n;
}

async function pathsFor(snaps: OnSnap[]): Promise<Record<string, PathPt[]>> {
  const need = new Set<string>();
  for (const s of snaps) for (const l of [s.call, s.put]) if (l) need.add(`${s.sym}:${l.expiry}`);
  const out: Record<string, PathPt[]> = {};
  if (!need.size) return out;
  const { data, error } = await supabaseAdmin.from("shared_store").select("key,value").in("key", [...need].map((x) => `overnight_path:${x}`));
  if (error) throw new Error(error.message);
  for (const r of data ?? []) {
    const d = r.value as PathDoc;
    for (const [sk, pts] of Object.entries(d.legs ?? {})) {
      const [side, ks] = sk.split("|");
      out[legKey(d.sym, side as OnSide, Number(ks), d.expiry)] = pts;
    }
  }
  return out;
}

/** Vadesi dolan kayıtların değerlendirmesini kalıcı indekse yazar. */
export async function finalizeEvals(now = Math.floor(Date.now() / 1000)): Promise<number> {
  const docs = await recentObs(14, now);
  const idx = (await get<EvalDoc>(EVALS)) ?? { v: 1, evals: {}, updatedAt: 0 };
  const pend = docs.flatMap((d) => d.snaps).filter((s) => !idx.evals[s.id]);
  if (!pend.length) return 0;
  const paths = await pathsFor(pend);
  let n = 0;
  for (const s of pend) {
    const ev = evalSnap(s, paths, now);
    if (!ev.done && s.call) continue;
    idx.evals[s.id] = { snap: s, ev };
    n++;
  }
  if (n) { idx.updatedAt = now; await put(EVALS, idx); }
  return n;
}

export interface OvernightView {
  /** açık (değerlendirmesi sürüyor) kayıtlar — canlı yoldan */
  open: OnEvalRow[];
  /** kesinleşen kayıtlar */
  done: OnEvalRow[];
}

/** Panel verisi: kesin indeks + son 8 günün açık kayıtları (canlı değerlendirme). */
export async function overnightView(now = Math.floor(Date.now() / 1000)): Promise<OvernightView> {
  const [idx, docs] = await Promise.all([get<EvalDoc>(EVALS), recentObs(8, now)]);
  const done = Object.values(idx?.evals ?? {});
  const doneIds = new Set(done.map((r) => r.snap.id));
  const pend = docs.flatMap((d) => d.snaps).filter((s) => !doneIds.has(s.id));
  const paths = await pathsFor(pend);
  const open = pend.map((s) => ({ snap: s, ev: evalSnap(s, paths, now) }));
  return { open, done };
}

