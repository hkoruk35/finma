/**
 * SPY Engine — Tradier opsiyon verisi (sunucu tarafı, yalnız okuma; emir ucu YOK).
 * KULLANICI KURALI (2026-12-16): yalnız SPY Tradier'dan; diğer semboller Yahoo'dan.
 *
 * Anahtar `TRADIER_TOKEN` ortam değişkeninden okunur; yoksa bu modül her çağrıda null döner ve optionFetch.ts
 * Yahoo'ya düşer. Hata / kota durumunda kısa süre devre dışı kalır (yine Yahoo).
 *
 * Greeks/IV: Tradier'ınki ORATS'tan SAATLİK gelir (0DTE'de kullanılamaz) — istenmez; IV burada canlı alış/satış
 * ortasından hesaplanır (optionPick.impliedVol).
 */

import { impliedVol, yearsToExpiry, type OptSide } from "./optionPick";
import type { LadderQuote } from "./optionFetch";
import type { PremBar } from "./optionTrack";

const HOST = "https://api.tradier.com";

const TRADIER_SYMBOLS = new Set(["SPY"]);
export const usesTradier = (symbol: string) => TRADIER_SYMBOLS.has(symbol);

let pausedUntil = 0;
/** art arda ağ hatası: tek hata yalnız o okumayı düşürür, ikincisi kısa duraklatma */
let netFails = 0;
let lastPause: { at: number; why: string } | null = null;
/** v3.57: emir masasının sağlık satırı için — veri akışı duraklatıldı mı, son neden */
export const tradierFeedStatus = () => ({ paused: Date.now() < pausedUntil, last: lastPause });
const pause = (ms: number, why: string) => {
  lastPause = { at: Math.floor(Date.now() / 1000), why };
  if (Date.now() >= pausedUntil) console.warn(`[tradier] ${Math.round(ms / 1000)} sn duraklatıldı: ${why}`);
  pausedUntil = Date.now() + ms;
};

async function get(path: string, params: Record<string, string>): Promise<unknown> {
  const token = process.env.TRADIER_TOKEN?.trim();
  if (!token || Date.now() < pausedUntil) return null;
  try {
    const res = await fetch(`${HOST}${path}?${new URLSearchParams(params)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    // dakikalık kota bitmek üzereyse kalanını harcamadan Yahoo'ya geç
    const left = res.headers.get("x-ratelimit-available");
    if (left != null && Number(left) <= 3) pause(15_000, `dakikalık kota doldu (kalan ${left})`);
    if (!res.ok) {
      if (res.status === 400) return null; // geçersiz/vadesi geçmiş sembol: bağlantı sorunu değil
      if (res.status === 401) pause(5 * 60_000, "anahtar reddedildi (401)");
      else pause(20_000, `HTTP ${res.status} ${path}`);
      return null;
    }
    const body: unknown = await res.json();
    netFails = 0;
    return body;
  } catch (e) {
    if (++netFails >= 2) pause(10_000, `${e instanceof Error ? e.name : "hata"} ${path}`);
    return null;
  }
}

/** Tradier tek elemanlı listeyi dizi yerine nesne döndürür */
const list = <T>(v: T | T[] | null | undefined): T[] => (Array.isArray(v) ? v : v ? [v] : []);
const num = (v: unknown) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);

const expCache = new Map<string, { at: number; value: string[] }>();

/** Vade tarihleri (YYYY-MM-DD, artan). 10 dk önbellek. */
export async function tradierExpirations(symbol: string): Promise<string[] | null> {
  if (!usesTradier(symbol)) return null;
  const c = expCache.get(symbol);
  if (c && Date.now() - c.at < 10 * 60_000) return c.value;
  const j = (await get("/v1/markets/options/expirations", { symbol, includeAllRoots: "true" })) as
    { expirations?: { date?: string | string[] } } | null;
  const value = list(j?.expirations?.date).sort();
  if (!value.length) return null;
  expCache.set(symbol, { at: Date.now(), value });
  return value;
}

const spotCache = new Map<string, { at: number; value: number }>();

async function spotOf(symbol: string): Promise<number | null> {
  const c = spotCache.get(symbol);
  if (c && Date.now() - c.at < 2000) return c.value;
  const j = (await get("/v1/markets/quotes", { symbols: symbol })) as { quotes?: { quote?: unknown } } | null;
  const q = list(j?.quotes?.quote)[0] as Record<string, unknown> | undefined;
  const value = num(q?.last);
  if (value == null || value <= 0) return null;
  spotCache.set(symbol, { at: Date.now(), value });
  return value;
}

/** OCC sembolü: SPY261216C00693000 */
export const occSymbol = (symbol: string, expiry: string, side: OptSide, strike: number) =>
  `${symbol}${expiry.slice(2).replace(/-/g, "")}${side === "CALL" ? "C" : "P"}${String(Math.round(strike * 1000)).padStart(8, "0")}`;

const barCache = new Map<string, { at: number; value: PremBar[] }>();

/** Günün 1m işlem mumları (hisse ya da OCC sembolü; seans içi). Vadesi geçen kontratı Tradier vermez → null. */
export async function tradierBars(underlying: string, sym: string, date: string, ttlMs = 10_000): Promise<PremBar[] | null> {
  if (!usesTradier(underlying)) return null;
  const key = `${sym}|${date}`;
  const c = barCache.get(key);
  if (c && Date.now() - c.at < ttlMs) return c.value;
  const j = (await get("/v1/markets/timesales", { symbol: sym, interval: "1min", start: `${date} 09:30`, end: `${date} 16:15`, session_filter: "all" })) as
    { series?: { data?: unknown } | null } | null;
  const value: PremBar[] = [];
  for (const x of list(j?.series?.data) as Record<string, unknown>[]) {
    const v = [x.timestamp, x.open, x.high, x.low, x.close, x.volume].map(Number);
    if (v.every(Number.isFinite) && v[4] > 0) value.push(v as PremBar);
  }
  if (!value.length) return c?.value ?? null;
  if (barCache.size > 60) barCache.clear();
  barCache.set(key, { at: Date.now(), value });
  return value;
}

export interface PremQuote { bid: number | null; ask: number | null; last: number | null; t: number }
const quoteCache = new Map<string, { at: number; value: Record<string, PremQuote> }>();

/** Canlı alış/satış — tek istekte birden çok kontrat. 4 sn önbellek. */
export async function tradierOptionQuotes(occ: string[]): Promise<Record<string, PremQuote>> {
  if (!occ.length) return {};
  const key = [...occ].sort().join(",");
  const c = quoteCache.get(key);
  if (c && Date.now() - c.at < 4000) return c.value;
  const j = (await get("/v1/markets/quotes", { symbols: key })) as { quotes?: { quote?: unknown } } | null;
  const value: Record<string, PremQuote> = {};
  for (const q of list(j?.quotes?.quote) as Record<string, unknown>[]) {
    value[String(q.symbol)] = { bid: num(q.bid), ask: num(q.ask), last: num(q.last), t: Math.max(num(q.bid_date) ?? 0, num(q.ask_date) ?? 0) / 1000 };
  }
  if (quoteCache.size > 60) quoteCache.clear();
  quoteCache.set(key, { at: Date.now(), value });
  return value;
}

export interface TradierChain { spot: number; /** zincirdeki en yeni kotasyonun anı (unix sn) */ quotedSec: number; calls: LadderQuote[]; puts: LadderQuote[] }

const chainCache = new Map<string, { at: number; value: TradierChain }>();

/** Tek vadenin tam zinciri. 5 sn önbellek (aynı anda birden çok panel aynı zinciri istemesin). */
export async function tradierChain(symbol: string, expiry: string): Promise<TradierChain | null> {
  if (!usesTradier(symbol)) return null;
  const key = `${symbol}|${expiry}`;
  const c = chainCache.get(key);
  if (c && Date.now() - c.at < 5000) return c.value;
  const [spot, j] = await Promise.all([
    spotOf(symbol),
    get("/v1/markets/options/chains", { symbol, expiration: expiry, greeks: "false" }),
  ]);
  const raw = list((j as { options?: { option?: unknown } } | null)?.options?.option) as Record<string, unknown>[];
  if (spot == null || !raw.length) return null;

  // Endekste (SPX) aynı gün iki kök olabilir (SPX sabah, SPXW öğleden sonra uzlaşır) → W kökü yeğlenir
  const weekly = raw.some((o) => o.root_symbol === `${symbol}W`);
  const calls: LadderQuote[] = [], puts: LadderQuote[] = [];
  let newest = 0;
  for (const o of raw) {
    if (weekly && o.root_symbol !== `${symbol}W`) continue;
    const side: OptSide = o.option_type === "put" ? "PUT" : "CALL";
    const strike = num(o.strike);
    if (strike == null) continue;
    const bid = num(o.bid), ask = num(o.ask);
    const quotedMs = Math.max(num(o.bid_date) ?? 0, num(o.ask_date) ?? 0);
    newest = Math.max(newest, quotedMs / 1000);
    const quotedSec = quotedMs > 0 ? quotedMs / 1000 : Date.now() / 1000;
    const iv = bid != null && ask != null && bid > 0 && ask >= bid
      ? impliedVol(side, (bid + ask) / 2, spot, strike, yearsToExpiry(expiry, quotedSec))
      : null;
    (side === "CALL" ? calls : puts).push({
      strike, bid, ask, last: num(o.last), iv, volume: num(o.volume) ?? 0, openInterest: num(o.open_interest) ?? 0,
    });
  }
  const byStrike = (a: LadderQuote, b: LadderQuote) => a.strike - b.strike;
  const value: TradierChain = { spot, quotedSec: newest || Date.now() / 1000, calls: calls.sort(byStrike), puts: puts.sort(byStrike) };
  chainCache.set(key, { at: Date.now(), value });
  return value;
}
