/**
 * v3.40 (2026-12-16, kullanıcı talebi) — PRİM ARŞİVİ (sunucu): alınan kontratların gerçek 1m opsiyon fiyatları.
 * Supabase `shared_store` anahtarı `{sembol}engine_optprem:{tarih}` = PremDoc. Kaynak Tradier; KULLANICI KURALI gereği yalnız SPY.
 *
 * Tradier vadesi geçen kontratın geçmişini VERMEZ: 0DTE mumları aynı gün alınmazsa kaybolur. Bu yüzden optPremScheduler seans
 * boyunca 5 dk'da bir yazar. Kontrat listesi: sayfanın bugünkü kayıtları + sunucunun kendi motor oynatması (sayfa kapalıyken de
 * kontrat kaçmasın). Kapanıştan sonra günün model primli kayıtları gerçek primle değiştirilir (optArchiveStore.realizeDay).
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { dropBadPrints, normalizeBars, nyParts, snapToInterval, type Bar } from "./core";
import { ENGINES, type EngineSymbol } from "./engines";
import { chart } from "./openForecastFetch";
import { dayIv, readOptDay, realizeDay } from "./optArchiveStore";
import type { OptSide } from "./optionPick";
import { modelPick, type OptRec, type PremBar } from "./optionTrack";
import { occSymbol, tradierBars, tradierOptionQuotes, usesTradier, type PremQuote } from "./tradier";
import { refSymbolOf, replayTrackDay } from "./trackerStore";

export interface PremContract { side: OptSide; strike: number; expiry: string; bars: PremBar[] }
export interface PremDoc { date: string; sym: string; contracts: Record<string, PremContract>; /** dayanak 1m */ under: PremBar[]; updatedAt: string }

export const contractKey = (c: { side: OptSide; strike: number; expiry: string }) => `${c.side}|${c.strike}|${c.expiry}`;
const prefix = (sym: string) => `${sym.toLowerCase()}engine_optprem:`;

export async function readPremDoc(sym: string, date: string): Promise<PremDoc | null> {
  const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", prefix(sym) + date).maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.value as PremDoc | undefined) ?? null;
}

/** arşivi olan günler (yeniden eskiye) */
export async function listPremDays(sym: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin.from("shared_store").select("key").like("key", `${prefix(sym)}%`);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => String(r.key).slice(prefix(sym).length)).sort().reverse();
}

const asBar = ([time, open, high, low, close, volume]: PremBar): Bar => ({ time, open, high, low, close, volume });
const underMap = (u: PremBar[]) => new Map(u.map((b) => [b[0], asBar(b)]));

export interface PremLive { contracts: Record<string, { bars: PremBar[]; quote: PremQuote | null }>; at: number }

/** Sayfa için canlı: bugünün istenen kontratları (en çok 8) */
export async function premLive(sym: string, want: { side: OptSide; strike: number; expiry: string }[]): Promise<PremLive | null> {
  if (!usesTradier(sym)) return null;
  const date = nyParts(Math.floor(Date.now() / 1000)).ymd;
  const list = want.filter((c) => c.expiry >= date).slice(0, 8);
  const occ = list.map((c) => occSymbol(sym, c.expiry, c.side, c.strike));
  const [quotes, ...bars] = await Promise.all([tradierOptionQuotes(occ), ...occ.map((o) => tradierBars(sym, o, date))]);
  const contracts: PremLive["contracts"] = {};
  list.forEach((c, i) => { contracts[contractKey(c)] = { bars: bars[i] ?? [], quote: quotes[occ[i]] ?? null }; });
  return { contracts, at: Math.floor(Date.now() / 1000) };
}

/** Bugün alınan kontratlar: arşiv kayıtları + sunucunun motor oynatması */
async function todaysContracts(sym: EngineSymbol, date: string, now: number): Promise<{ side: OptSide; strike: number; expiry: string }[]> {
  const out = new Map<string, { side: OptSide; strike: number; expiry: string }>();
  const add = (c: { side: OptSide; strike: number; expiry: string }) => out.set(contractKey(c), { side: c.side, strike: c.strike, expiry: c.expiry });
  (await readOptDay(sym, date)).recs.forEach(add);
  try {
    const iv = await dayIv(sym, date);
    const m5 = dropBadPrints(snapToInterval(normalizeBars(await chart(sym, "1mo")), 300)).bars;
    if (sym === "SPY") await (await import("./dayStyleStore")).loadDayCtx(now);
    if (iv != null && !refSymbolOf(sym)) {
      for (const t of replayTrackDay(m5, date, sym, null, null, now)?.trades ?? []) {
        const k = modelPick(t, ENGINES[sym].cfg, date, iv);
        add({ side: t.side as OptSide, strike: k.strike, expiry: k.expiry });
      }
    }
  } catch { /* yedek liste; asıl liste sayfanın kayıtları */ }
  return [...out.values()];
}

/** Bugünün kontratlarını yazar; `final` ise model primli kayıtları gerçek primle değiştirir. Eksik kontrat kaldıysa ok=false. */
export async function capturePremDay(sym: EngineSymbol, final: boolean): Promise<{ ok: boolean; contracts: number; realized: number }> {
  const now = Math.floor(Date.now() / 1000);
  const date = nyParts(now).ymd;
  const want = await todaysContracts(sym, date, now);
  if (!want.length) return { ok: true, contracts: 0, realized: 0 };
  const doc: PremDoc = (await readPremDoc(sym, date)) ?? { date, sym, contracts: {}, under: [], updatedAt: "" };
  const u = await tradierBars(sym, sym, date);
  if (u && u.length >= doc.under.length) doc.under = u;
  let ok = !!u;
  for (const c of want) {
    const bars = await tradierBars(sym, occSymbol(sym, c.expiry, c.side, c.strike), date);
    const k = contractKey(c);
    // kısa gelen yanıt eldeki kaydı kısaltmasın
    if (bars && bars.length >= (doc.contracts[k]?.bars.length ?? 0)) doc.contracts[k] = { ...c, bars };
    if (!bars) ok = false;
  }
  doc.updatedAt = new Date().toISOString();
  const { error } = await supabaseAdmin.from("shared_store").upsert({ key: prefix(sym) + date, value: doc }, { onConflict: "key" });
  if (error) throw new Error(error.message);
  const realized = final ? await realizeDay(sym, date, (r: OptRec) => doc.contracts[contractKey(r)]?.bars, underMap(doc.under)) : 0;
  return { ok, contracts: want.length, realized };
}
