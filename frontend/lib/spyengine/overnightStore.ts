/**
 * 2026-12-11 — 3DTE ADAYLARI sunucu deposu (yalnız sunucu). Saf mantık: overnight.ts.
 *
 * shared_store anahtarları (v3.27 Gece Gözlemi'nin `overnight_*` anahtarlarına dokunulmaz — eski kayıt olarak kalır):
 *  · `dte3_cands:{YYYY-MM-DD}`      → { v, date, cands: OnCand[], updatedAt }   (o günün 14:00–15:55 motor tetiklerinden adaylar)
 *  · `dte3_path:{SYM}:{vade}`       → { v, sym, expiry, legs: Record<"CALL|600", PathPt[]>, updatedAt }  (5 dk bid/ask yolu, seans içi)
 *  · `dte3_archive`                 → { v, rows: Record<id, { cand, ev }>, updatedAt }  (biten kayıtlar — donar)
 * Fiyat yalnız Yahoo zincirinden (gerçek bid/ask). Zincir gelmezse aday "veri yok" (err) olarak yazılır, doldurulmaz.
 */

import "server-only";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { dropBadPrints, normalizeBars, nyParts, snapToInterval, type Bar } from "./core";
import { chart } from "./openForecastFetch";
import { fetchExpiryChain, type ExpiryChain } from "./optionFetch";
import { bs, targetDelta, yearsToExpiry } from "./optionPick";
import { rvolBaseline } from "./ladder";
import { trackerRead, refSide15Of, TAG_TEXT, type TrackTrade } from "./tracker";
import { ENGINES } from "./engines";
import { refSymbolOf } from "./trackerStore";
import {
  ON_DTE, ON_MAX_LAG, ON_SYMS, ON_TO, evalCand, onFromOf, onToOf, hmOf, type OnCand, type OnContract, type OnEval, type OnSide, type OnSym, type PathPt,
} from "./overnight";

const CANDS = (d: string) => `dte3_cands:${d}`;
const PATH = (sym: string, exp: string) => `dte3_path:${sym}:${exp}`;
const ARCHIVE = "dte3_archive";

interface CandDoc { v: 1; date: string; cands: OnCand[]; updatedAt: number }
interface PathDoc { v: 1; sym: string; expiry: string; legs: Record<string, PathPt[]>; updatedAt: number }
export interface OnRow { cand: OnCand; ev: OnEval }
interface ArchiveDoc { v: 1; rows: Record<string, OnRow>; updatedAt: number }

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
const sideKey = (side: OnSide, strike: number) => `${side}|${strike}`;
const m5Of = async (sym: string, range: string): Promise<Bar[]> => dropBadPrints(snapToInterval(normalizeBars(await chart(sym, range)), 300)).bars;

// ── tespit: motor tetikleri ──

/** Sembolün bugünkü motor işlemleri; son giriş yalnız bu kayıt için 15:55'e uzatılır (motorun kendi işlemleri değişmez). */
async function engineTrades(sym: OnSym, now: number): Promise<TrackTrade[]> {
  const D = nyParts(now).ymd;
  const m5 = await m5Of(sym, "1mo");
  if (!m5.length) return [];
  const refSym = refSymbolOf(sym);
  const refSide15 = refSym ? refSide15Of(await m5Of(refSym, "1mo"), D, now) : null;
  const base = ENGINES[sym].cfg;
  // 3DTE kaydı 0DTE'nin 12:00 ve 11:30 kurallarına (noonStopFrom, lastNew) bağlı değildir
  const cfg = { ...base, noonStopFrom: "", lastNew: 0, lastEntry: Math.max(base.lastEntry, ON_TO), trackEnd: Math.max(base.trackEnd, ON_TO) };
  if (sym === "SPY") await (await import("./dayStyleStore")).loadDayCtx(now);
  const r = trackerRead({ date: D, m5, nowSec: now, rvol: rvolBaseline(m5, D), cfg, refSide15 });
  return r?.trades ?? [];
}

/** Kontrat: tetik yönünde, ilk ≥ 3 gün vadesi, Yahoo IV deltası hedefe en yakın ve alış/satışı olan strike. */
function pickContract(ch: ExpiryChain, side: OnSide, now: number): OnContract | null {
  const S = ch.spot;
  const T = yearsToExpiry(ch.expiry, now);
  const want = targetDelta(ch.dte);
  let best: { c: OnContract; gap: number } | null = null;
  for (const q of side === "CALL" ? ch.calls : ch.puts) {
    const bid = q.bid != null && q.bid > 0 ? q.bid : null, ask = q.ask != null && q.ask > 0 ? q.ask : null;
    if (bid == null || ask == null || ask < bid) continue;
    if (Math.abs(q.strike - S) / S > 0.05) continue;
    const iv = q.iv != null && q.iv > 0.03 && q.iv < 5 ? q.iv : null;
    const delta = iv != null ? bs(side, S, q.strike, T, iv).delta : null;
    // IV yoksa ATM'ye uzaklıkla sıralanır (delta bilinmiyor)
    const gap = delta != null ? Math.abs(Math.abs(delta) - want) : 1 + Math.abs(q.strike - S) / S;
    if (!best || gap < best.gap) {
      best = { gap, c: { strike: q.strike, expiry: ch.expiry, dte: ch.dte, bid, ask, iv: r4(iv), delta: r4(delta), volume: q.volume, oi: q.openInterest } };
    }
  }
  return best?.c ?? null;
}

/** 14:00–16:00 arası her 5 dk: yeni motor tetiklerini aday olarak yazar (aynı işlem iki kez yazılmaz). */
export async function scanCandidates(now = Math.floor(Date.now() / 1000)): Promise<number> {
  const D = nyParts(now).ymd;
  const doc = (await get<CandDoc>(CANDS(D))) ?? { v: 1, date: D, cands: [], updatedAt: 0 };
  const have = new Set(doc.cands.map((c) => c.id));
  let n = 0;
  for (const sym of ON_SYMS) {
    let trades: TrackTrade[];
    try { trades = await engineTrades(sym, now); } catch (e) { console.error(`[dte3] ${sym} motor: ${e instanceof Error ? e.message : e}`); continue; }
    for (const t of trades) {
      const sigT = t.entryTime + 300;
      const m = nyParts(sigT).minutes;
      if (nyParts(sigT).ymd !== D || m < onFromOf(D) || m > onToOf(D)) continue;
      const id = `${D}|${sym}|${t.id}`;
      if (have.has(id)) continue;
      const side = t.side as OnSide;
      const cand: OnCand = {
        id, sym, date: D, tradeId: t.id, tag: TAG_TEXT[t.tag] ?? t.tag, side, sigT, sigClock: hmOf(m), under: t.entry,
        why: t.why ?? null, t: now, spot: null, contract: null,
      };
      if (now - sigT > ON_MAX_LAG) cand.err = `tetik ${Math.round((now - sigT) / 60)} dk geç fark edildi — o anın fiyatı yok, kontrat yazılmadı`;
      else {
        const ch = await fetchExpiryChain(sym, { minDte: ON_DTE }).catch(() => null);
        if (!ch) cand.err = "opsiyon zinciri alınamadı (veri yok)";
        else {
          cand.t = ch.fetchedAt;
          cand.spot = r2(ch.spot);
          cand.contract = pickContract(ch, side, ch.fetchedAt);
          if (!cand.contract) cand.err = "zincirde alış/satışı olan uygun strike yok (veri yok)";
          else await appendPath(sym, ch.expiry, [[sideKey(side, cand.contract.strike), [ch.fetchedAt, cand.contract.bid, cand.contract.ask]]]);
        }
      }
      doc.cands.push(cand);
      have.add(id);
      n++;
    }
  }
  if (n) { doc.updatedAt = now; await put(CANDS(D), doc); }
  return n;
}

// ── takip ──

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

/** son `days` takvim gününün aday dokümanları */
async function recentDocs(days: number, now: number): Promise<CandDoc[]> {
  const from = nyParts(now - days * 86400).ymd;
  const { data, error } = await supabaseAdmin.from("shared_store").select("key,value").like("key", "dte3_cands:%").gte("key", CANDS(from));
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.value as CandDoc).filter((d) => d?.cands).sort((a, b) => a.date.localeCompare(b.date));
}

/** Arşive geçmemiş (açık) adaylar */
async function openCands(now: number): Promise<{ open: OnCand[]; archive: ArchiveDoc }> {
  const [docs, archive] = await Promise.all([recentDocs(10, now), get<ArchiveDoc>(ARCHIVE)]);
  const arc = archive ?? { v: 1, rows: {}, updatedAt: 0 };
  return { open: docs.flatMap((d) => d.cands).filter((c) => !arc.rows[c.id]), archive: arc };
}

/** Seans içi 5 dk: açık adayların kontratlarının bid/ask noktası (sembol × vade başına tek zincir çağrısı). */
export async function trackPaths(now = Math.floor(Date.now() / 1000)): Promise<number> {
  const today = nyParts(now).ymd;
  const { open } = await openCands(now);
  const want = new Map<string, { sym: OnSym; expiry: string; keys: Set<string> }>();
  for (const c of open) {
    const k = c.contract;
    if (!k || k.expiry < today) continue;
    const w = want.get(`${c.sym}:${k.expiry}`) ?? { sym: c.sym, expiry: k.expiry, keys: new Set<string>() };
    w.keys.add(sideKey(c.side, k.strike));
    want.set(`${c.sym}:${k.expiry}`, w);
  }
  let n = 0;
  for (const w of want.values()) {
    const ch = await fetchExpiryChain(w.sym, w.expiry).catch(() => null);
    if (!ch) continue;
    const pts: [string, PathPt][] = [];
    for (const sk of w.keys) {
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

async function pathsFor(cands: OnCand[]): Promise<Record<string, PathPt[]>> {
  const need = new Set<string>();
  for (const c of cands) if (c.contract) need.add(PATH(c.sym, c.contract.expiry));
  const out: Record<string, PathPt[]> = {};
  if (!need.size) return out;
  const { data, error } = await supabaseAdmin.from("shared_store").select("key,value").in("key", [...need]);
  if (error) throw new Error(error.message);
  for (const r of data ?? []) {
    const d = r.value as PathDoc;
    for (const [sk, pts] of Object.entries(d.legs ?? {})) out[`${d.sym}|${d.expiry}|${sk}`] = pts;
  }
  return out;
}
const pathOf = (paths: Record<string, PathPt[]>, c: OnCand) => (c.contract ? paths[`${c.sym}|${c.contract.expiry}|${sideKey(c.side, c.contract.strike)}`] ?? [] : []);

/** Biten adayları (TP ALINDI / VADE SONU / ölçülmez) arşive yazar — arşivdeki kayıt bir daha değişmez. */
export async function archiveDone(now = Math.floor(Date.now() / 1000)): Promise<number> {
  const { open, archive } = await openCands(now);
  if (!open.length) return 0;
  const paths = await pathsFor(open);
  let n = 0;
  for (const c of open) {
    const ev = evalCand(c, pathOf(paths, c), now);
    if (!ev.done) continue;
    archive.rows[c.id] = { cand: c, ev };
    n++;
  }
  if (n) { archive.updatedAt = now; await put(ARCHIVE, archive); }
  return n;
}

export interface DteView { open: OnRow[]; done: OnRow[] }

/** Panel verisi: arşiv + son 10 günün açık adayları (canlı değerlendirme). */
export async function dteView(now = Math.floor(Date.now() / 1000)): Promise<DteView> {
  const { open, archive } = await openCands(now);
  const paths = await pathsFor(open);
  return { open: open.map((c) => ({ cand: c, ev: evalCand(c, pathOf(paths, c), now) })), done: Object.values(archive.rows) };
}
