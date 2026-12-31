/**
 * v3.20 (2026-12-03) — Opsiyon takip arşivi (sunucu): Supabase `shared_store` anahtarı `{sembol}engine_optarchive`
 * (spyengine_optarchive, qqqengine_optarchive, …). Değer: { days: Record<tarih, OptRec[]>, iv, built, updatedAt }.
 *
 * v3.22 (2026-12-07, kullanıcı talebi: "fiyatları tutarlı hale getir, verileri sabitle, her baktığımda değişmesin"):
 *  · GÜNÜN SABİT IV'Sİ (`iv[tarih]`) burada bir kez hesaplanır (optionTrack.dayIvOf, Yahoo 5m) ve hiç değişmez; sayfa bunu okur.
 *  · Biten kayıt (end != null) DONAR: sayfadan gelen güncelleme üzerine yazmaz.
 *  · Seans bitince (16:05 ET sonrası) gün sunucuda canlı motorla yeniden oynatılır (trackerStore.replayTrackDay, Yahoo 5m + 1m)
 *    ve eksik / bitmemiş / eski modelli (v1) kayıtlar tamamlanır; gün `built[tarih]` ile kilitlenir, sonra hiç değişmez.
 *  · ASIL KAYIT SAYFANIN MOTOR İŞLEMLERİDİR (by "page"): sayfa canlı motorun (1m'den 5m) işlemlerini gösterir ve yazar. Sunucu
 *    oynatması (Yahoo 5m, by "server") işlem saatlerini kaydırabilir (7 Ara: sayfada 12:35 PUT → oynatmada 12:55) — yalnız hiç sayfa
 *    kaydı olmayan günü doldurur; o güne sayfa kaydı gelince sunucu kayıtlarının yerini alır.
 *  · Son BACKFILL_SESSIONS seans her motor için (sayfası hiç açılmamış olsa da) aynı yolla doldurulur; eski v1 kayıtlar
 *    (3–7 Ara, zincir offset'li — $0,01 stop primi hatası) bu yolla düzeltilir.
 *
 * 2026-12-09 (kullanıcı talebi: "bunu silmen gerekiyor"): SİLİNEN KAYITLAR `deleted[tarih]` (kayıt id'leri) listesinde tutulur.
 *  Silinen kayıt arşivde gösterilmez, sayfadan tekrar yazılamaz, sunucu oynatmasıyla geri eklenmez; sayfa (ContractPanel) o
 *  işlemi bugünkü opsiyon takibinde göstermez. Sayfa motoru işlemi üretmeye devam etse bile kayıt geri gelmez.
 *
 * v3.49 (2026-12-18, tutarlılık denetimi): sayfa gün içinde kapanınca o an açık olan sayfa kayıtları kilitlenirken açık kalıyordu
 *  (sonuç istatistiğine hiç girmiyordu: SPY 3, QQQ 14, IWM 21 kayıt). Artık kilitlemede tamamlanır (completeRec): kaydın KENDİ
 *  tetik anı, giriş, stop ve kontratıyla, sunucunun gün sonu adımları ve 1m mumlarıyla seans sonuna kadar izlenir; gerçek primli
 *  (SPY) kayıt prim arşivi varsa gerçek primle (yoksa dokunulmaz). Kaydın canlıda yazılmış kısmı (alış, kâr al, değen seviyeler, zirve/dip,
 *  çıkış önerisi) DEĞİŞMEZ; yalnız kaydın son güncellemesinden (updatedAt) sonrası eklenir. Biten kayıt hiç değişmez; kilitli ama açık
 *  kayıt kalan günler de bir kez onarılır.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { dropBadPrints, isRthBar, normalizeBars, nyDateTimeToEpoch, nyParts, snapToInterval, type Bar } from "./core";
import { chart } from "./openForecastFetch";
import { applyReal, carryGate, dayIvOf, modelPick, OPT_REC_V, OPT_TP_MORE, OPT_TP_PCT, OPT_CHIEF_FROM, trackOption, withChief, type ChiefFill, type OptEvent, type OptPick, type OptRec, type PremBar } from "./optionTrack";
import type { TrackStep, TrackTrade } from "./tracker";
import { ENGINES, type EngineSymbol } from "./engines";
import { refSymbolOf, replayTrackDay } from "./trackerStore";

const keyOf = (sym: string) => `${sym.toLowerCase()}engine_optarchive`;
const MAX_PER_DAY = 80;
/** sayfası açılmamış motorlarda da doldurulan son seans sayısı — 2026-12-09: 10 → 60 (kullanıcı: "ne kadar kayda ulaşabiliyorsan");
 *  pratikte Yahoo 60 günlük 5m'nin ısınma (15 gün) sonrası tüm seansları */
const BACKFILL_SESSIONS = 60;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = new Set(["AÇIK", "TP ALINDI", "STOP", "KAPANDI"]);
const BUILT_TAG = `v${OPT_REC_V}`;

interface Store { days: Record<string, OptRec[]>; iv: Record<string, number>; built: Record<string, string>; deleted: Record<string, string[]>; updatedAt: string }

async function readStore(sym: string): Promise<Store> {
  try {
    const { data } = await supabaseAdmin.from("shared_store").select("value").eq("key", keyOf(sym)).maybeSingle();
    const v = data?.value as Partial<Store> | undefined;
    if (v && typeof v === "object" && v.days) return { days: v.days, iv: v.iv ?? {}, built: v.built ?? {}, deleted: v.deleted ?? {}, updatedAt: v.updatedAt ?? "" };
  } catch {
    // Supabase erişilemiyorsa boş — sayfa yine çalışsın
  }
  return { days: {}, iv: {}, built: {}, deleted: {}, updatedAt: "" };
}

async function writeStore(sym: string, s: Store): Promise<void> {
  // eski günler SİLİNMEZ (kullanıcı kuralı)
  s.updatedAt = new Date().toISOString();
  await supabaseAdmin.from("shared_store").upsert({ key: keyOf(sym), value: s }, { onConflict: "key" });
}

const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const okEv = (e: unknown) => e == null || (typeof e === "object" && num((e as { t: unknown }).t) && num((e as { prem: unknown }).prem));
const isFinal = (r: OptRec | undefined) => !!r && r.v === OPT_REC_V && r.end != null;
/** kullanıcının sildiği kayıt (2026-12-09) — gösterilmez, geri yazılmaz */
const isDeleted = (s: Store, date: string, id: string) => (s.deleted[date] ?? []).includes(id);
const visible = (s: Store, date: string) => (s.days[date] ?? []).filter((r) => r.v === OPT_REC_V && !isDeleted(s, date, r.id));

/** gelen kaydın şeklini doğrular (fazla alan/uzun metin kırpılır) — yalnız güncel model sürümü */
export function cleanRec(x: unknown, sym: string): OptRec | null {
  if (!x || typeof x !== "object") return null;
  const r = x as OptRec;
  if (r.v !== OPT_REC_V || typeof r.id !== "string" || r.id.length > 80 || !DATE_RE.test(r.date) || r.sym !== sym) return null;
  if (r.side !== "CALL" && r.side !== "PUT") return null;
  if (!STATUSES.has(r.status) || !num(r.strike) || !num(r.tpPrem) || !num(r.stopPrem) || !r.buy || !okEv(r.buy)) return null;
  if (r.pending || r.skip || !["model", "zincir", "tradier"].includes(r.src)) return null;
  if (![r.tp, r.stop, r.peak, r.low, r.end, r.trig, r.cut, ...Object.values(r.tps ?? {})].every(okEv)) return null;
  if (r.cutAt != null && !num(r.cutAt)) return null;
  if (r.cut && (!["sıkışma", "süre"].includes(r.cut.why) || !num(r.cut.pct))) return null;
  if (r.m5x != null && !(Array.isArray(r.m5x) && r.m5x.length <= 14 && r.m5x.every((b) => Array.isArray(b) && b.length === 4 && b.every(num)))) return null;
  const s = JSON.stringify(r);
  if (s.length > 3000) return null;
  const c = JSON.parse(s) as OptRec;
  if (c.end) c.end.reason = String(c.end.reason).slice(0, 80);
  c.tag = String(c.tag).slice(0, 16);
  c.label = String(c.label).slice(0, 8);
  c.by = "page";
  return c;
}

/** sayfadan gelen kayıtlar: biten (donmuş) sayfa kaydı değişmez; sunucu oynatması kayıtları sayfa kaydı gelince silinir; IV günün sabit IV'si olmalı */
export async function upsertOptRecs(sym: string, recs: OptRec[]): Promise<number> {
  if (!recs.length) return 0;
  const store = await readStore(sym);
  let n = 0;
  for (const r of recs) {
    const iv = store.iv[r.date];
    if (iv == null || Math.abs(r.iv - iv) > 0.0015) continue;
    if (isDeleted(store, r.date, r.id)) continue;
    if ((store.days[r.date] ?? []).some((x) => x.by === "server")) { store.days[r.date] = store.days[r.date].filter((x) => x.by !== "server"); n++; }
    const day = (store.days[r.date] ??= []);
    const i = day.findIndex((x) => x.id === r.id);
    if (i >= 0) {
      if (day[i].src === "tradier" && r.src !== "tradier") continue; // gerçek prim model primiyle ezilmez
      // biten kayıt donar; tek istisna: model kaydının yerine aynı işlemin gerçek primli kaydı
      if ((isFinal(day[i]) && !(r.src === "tradier" && day[i].src !== "tradier")) || JSON.stringify(day[i]) === JSON.stringify(r)) continue;
      day[i] = r;
    } else if (day.length < MAX_PER_DAY) day.push(r);
    else continue;
    n++;
  }
  if (!n) return 0;
  await writeStore(sym, store);
  return n;
}

const m5Of = async (sym: string, range: string): Promise<Bar[]> => dropBadPrints(snapToInterval(normalizeBars(await chart(sym, range)), 300)).bars;

/** günün sabit IV'si — kayıtlıysa o, değilse Yahoo 5m'den bir kez hesaplanıp kaydedilir */
export async function dayIv(sym: EngineSymbol, date: string): Promise<number | null> {
  if (!DATE_RE.test(date)) return null;
  const store = await readStore(sym);
  if (store.iv[date] != null) return store.iv[date];
  const iv = dayIvOf(await m5Of(sym, "1mo"), date);
  if (iv == null) return null;
  const fresh = await readStore(sym);
  if (fresh.iv[date] != null) return fresh.iv[date];
  fresh.iv[date] = iv;
  await writeStore(sym, fresh);
  return iv;
}

const memo: Partial<Record<string, number>> = {};

/**
 * Tamamlanmış seansları kilitler: son BACKFILL_SESSIONS seans + arşivde kilitsiz kalan her gün (5m kapsamı içinde).
 * Her gün için motor yeniden oynatılır; donmuş (biten, güncel modelli) kayıtlar korunur, diğerleri sunucu verisiyle yeniden hesaplanır.
 * 10 dk önbellekli (süreç başına).
 */
interface DayCtx { sym: string; date: string; steps: TrackStep[]; fine: Bar[]; nowSec: number; prem: Record<string, PremBar[]> | null; under: Map<number, Bar> }

/** v3.49: açık kalmış sayfa kaydını kaydın kendi değerleriyle seans sonuna kadar tamamlar (tamamlanamazsa kaydı olduğu gibi bırakır) */
function completeRec(x: OptRec, c: DayCtx): OptRec {
  const m = followRec(x, c);
  if (!m?.end) return x;
  // canlıda yazılan kısım korunur; yeniden izlemeden yalnız kaydın son güncellemesinden sonrası alınır
  const r2 = (v: number) => Math.round(v * 100) / 100, rp = (v: number) => Math.round(v * 1000) / 1000;
  const pctOf = (v: number) => rp(v / x.buy.prem - 1);
  const later = <T extends OptEvent>(e: T | null | undefined): T | null => (e && e.t > x.updatedAt ? e : null);
  const hit = (lvl: number) => {
    const e = [later(m.tp), ...Object.values(m.tps ?? {}).map(later), later(m.peak)].filter((y): y is OptEvent => !!y && y.prem >= lvl - 0.005).sort((a, b) => a.t - b.t)[0];
    return e ? { ...e, prem: lvl } : null;
  };
  const tp = x.tp ?? hit(x.tpPrem);
  const tps = { ...(x.tps ?? { "30": null, "40": null, "50": null }) };
  for (const q of OPT_TP_MORE) { const k = String(Math.round(q * 100)) as keyof typeof tps; tps[k] ??= hit(r2(x.buy.prem * (1 + q))); }
  const pk = later(m.peak), lw = later(m.low);
  const peak = pk && (!x.peak || pk.prem > x.peak.prem) ? { ...pk, pct: pctOf(pk.prem) } : x.peak;
  const low = lw && (!x.low || lw.prem < x.low.prem) ? { ...lw, pct: pctOf(lw.prem) } : x.low;
  const end = { ...m.end, pct: pctOf(m.end.prem) };
  return { ...x, tp, tps, peak, low, end, status: tp ? "TP ALINDI" : "KAPANDI", resultPct: tp ? OPT_TP_PCT : end.pct, updatedAt: c.nowSec };
}

/** kaydın kendi tetik/kontrat değerleriyle günü sonuna kadar izler (gerçek primli kayıtta yalnız gerçek primle) */
function followRec(x: OptRec, c: DayCtx): OptRec | null {
  const trig = x.trig ?? x.buy;
  const trade = { id: x.tradeId, tag: x.tag, side: x.side, entryTime: trig.t - 300, entry: trig.under, stop0: x.stopUnder } as unknown as TrackTrade;
  const pick: OptPick = { strike: x.strike, expiry: x.expiry, iv: x.iv, offset: x.offset, label: x.label, dte: x.dte, src: x.src === "zincir" ? "zincir" : "model" };
  const lock = x.cut ? { t: x.cut.t, why: x.cut.why } : null;
  const m = trackOption({ date: c.date, sym: c.sym, trade, pick, steps: c.steps, fine: c.fine.length ? c.fine : undefined, nowSec: c.nowSec, by: "page", lock });
  if (!m.end || x.src !== "tradier") return m;
  const bars = c.prem?.[`${x.side}|${x.strike}|${x.expiry}`];
  const real = bars?.length ? applyReal(m, bars, c.nowSec, c.under, lock) : null;
  return real && !real.pending && !real.skip ? real : null;
}

export async function freezeOptArchive(sym: EngineSymbol, force = false): Promise<number> {
  if (!force && memo[sym] && Date.now() - memo[sym]! < 10 * 60 * 1000) return 0;
  memo[sym] = Date.now();
  const store = await readStore(sym);
  const m5 = await m5Of(sym, "60d");
  if (!m5.length) return 0;
  const np = nyParts(Math.floor(Date.now() / 1000));
  const done = (d: string) => d < np.ymd || (d === np.ymd && np.minutes >= 16 * 60 + 5);
  const dates = Array.from(new Set(m5.filter(isRthBar).map((b) => nyParts(b.time).ymd))).sort().filter(done);
  // ilk ~15 gün göstergelerin ısınması için (trackerStore ile aynı)
  const usable = new Set(dates.slice(Math.min(15, Math.max(0, dates.length - 1))));
  // v3.49: kilitli ama sonu yazılmamış sayfa kaydı kalan gün de (bir kez) yeniden işlenir
  const open = (d: string) => visible(store, d).some((x) => x.by !== "server" && !isFinal(x));
  const want = new Set([...dates.slice(-BACKFILL_SESSIONS), ...Object.keys(store.days)].filter((d) => usable.has(d) && (store.built[d] !== BUILT_TAG || open(d))));
  if (!want.size) return 0;
  const refSym = refSymbolOf(sym);
  const refM5 = refSym ? await m5Of(refSym, "60d") : null;
  // 1m mumlar (Yahoo yalnız son ~7 gün) — mum içi TP/stop sırası; yoksa 5m
  let m1: Bar[] = [];
  try { m1 = normalizeBars(await chart(sym, "7d", "1m")); } catch { m1 = []; }
  const cfg = ENGINES[sym].cfg;
  if (sym === "SPY") await (await import("./dayStyleStore")).loadDayCtx();
  let n = 0;
  for (const d of [...want].sort()) {
    const iv = store.iv[d] ?? dayIvOf(m5, d);
    if (iv == null) continue;
    const r = replayTrackDay(m5, d, sym, refM5);
    if (!r) continue;
    const nowSec = nyDateTimeToEpoch(d, 16 * 60 + 5);
    const fine = m1.filter((b) => nyParts(b.time).ymd === d);
    // sayfa kaydı olan gün sayfanınkiyle kalır (asıl kayıt) — yalnız kilitlenir
    const pageRecs = visible(store, d).filter((x) => x.by !== "server");
    if (pageRecs.length) {
      // v3.49: açık kalanlar tamamlanır; biten kayıt aynen kalır
      let prem: DayCtx["prem"] = null, under = new Map<number, Bar>();
      if (pageRecs.some((x) => !isFinal(x) && x.src === "tradier")) {
        try {
          const { readPremDoc } = await import("./optPremStore");
          const doc = await readPremDoc(sym, d);
          if (doc) {
            prem = Object.fromEntries(Object.entries(doc.contracts).map(([k, c]) => [k, c.bars]));
            under = new Map(doc.under.map(([time, open, high, low, close, volume]): [number, Bar] => [time, { time, open, high, low, close, volume }]));
          }
        } catch { /* prim arşivi yoksa model primle */ }
      }
      const ctx: DayCtx = { sym, date: d, steps: r.steps, fine, nowSec, prem, under };
      store.days[d] = pageRecs.map((x) => (isFinal(x) ? x : completeRec(x, ctx)));
      store.iv[d] = iv; store.built[d] = BUILT_TAG; n++; continue;
    }
    const old = new Map((store.days[d] ?? []).map((x) => [x.tradeId, x]));
    const out: OptRec[] = [];
    for (const t of r.trades) {
      if (isDeleted(store, d, `${d}|${t.id}`)) continue;
      const prev = old.get(t.id);
      if (isFinal(prev) && Math.abs(prev!.iv - iv) <= 0.0015) { out.push(prev!); continue; }
      out.push(trackOption({ date: d, sym, trade: t, pick: modelPick(t, cfg, d, iv), steps: r.steps, fine: fine.length ? fine : undefined, nowSec, by: "server" }));
    }
    // v3.52: 3. dakika teyidi / taşıma kapısıyla alınmayan işlem arşive yazılmaz
    const kept = carryGate(out).filter((x) => !x.skip && !x.pending);
    kept.sort((a, b) => a.buy.t - b.buy.t);
    store.days[d] = kept.slice(0, MAX_PER_DAY);
    store.iv[d] = iv;
    store.built[d] = BUILT_TAG;
    n++;
  }
  if (n) await writeStore(sym, store);
  return n;
}

/** v3.98: Şef'in günlük kayıtları (motor kaydı onunla aynı gösterilir) */
async function chiefDocs(sym: string): Promise<Map<string, ChiefFill[]>> {
  if (sym !== "SPY") return new Map();
  const pre = process.platform === "linux" ? "spyengine_follow:" : "spyenginedev_follow:";
  const { data, error } = await supabaseAdmin.from("shared_store").select("key,value").like("key", `${pre}%`).gte("key", pre + OPT_CHIEF_FROM).order("key", { ascending: false }).limit(300);
  if (error) throw new Error(`Şef kayıtları okunamadı: ${error.message}`);
  return new Map((data ?? []).map((x) => [String(x.key).slice(pre.length), (x.value as { items?: ChiefFill[] } | null)?.items ?? []]));
}

export async function readOptArchive(sym: string, days = 60): Promise<{ date: string; recs: OptRec[]; iv: number | null; frozen: boolean }[]> {
  const store = await readStore(sym), chief = await chiefDocs(sym);
  return Object.keys(store.days).sort().reverse().slice(0, days)
    .map((d) => ({ date: d, recs: visible(store, d).map((r) => withChief(r, chief.get(d) ?? null)).filter((r) => !r.skip && !r.wait), iv: store.iv[d] ?? null, frozen: store.built[d] === BUILT_TAG }));
}

/** Günün model primli kayıtlarını gerçek 1m primle değiştirir (sayfa kapalıyken oluşanlar dahil). barsOf: kontratın mumları. */
export async function realizeDay(sym: string, date: string, barsOf: (r: OptRec) => PremBar[] | undefined, under: Map<number, Bar>): Promise<number> {
  const store = await readStore(sym);
  const day = store.days[date];
  if (!day?.length) return 0;
  const nowSec = Math.floor(Date.now() / 1000);
  let n = 0;
  store.days[date] = day.map((r) => {
    if (r.v !== OPT_REC_V || r.src === "tradier" || isDeleted(store, date, r.id)) return r;
    const bars = barsOf(r);
    const real = bars ? applyReal(r, bars, nowSec, under) : null;
    if (!real || real.pending || real.skip) return r;
    n++;
    return real;
  });
  if (n) await writeStore(sym, store);
  return n;
}

/** kullanıcının sildiği işlemler (`tarih|tradeId`) — Önerilen İşlemler ve Takip günlüğü özetleri de bunları dışarıda bırakır */
export async function readOptDeleted(sym: string): Promise<Set<string>> {
  const store = await readStore(sym);
  return new Set(Object.values(store.deleted).flat());
}

/** tek gün: kayıtlar + sabit IV + kilit durumu */
export async function readOptDay(sym: string, date: string): Promise<{ date: string; recs: OptRec[]; iv: number | null; frozen: boolean; deleted: string[] }> {
  const store = await readStore(sym);
  return { date, recs: visible(store, date), iv: store.iv[date] ?? null, frozen: store.built[date] === BUILT_TAG, deleted: store.deleted[date] ?? [] };
}
