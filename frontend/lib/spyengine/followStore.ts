/**
 * BOGA ŞEF — sunucu (yalnız SPY, üretim). Seans boyunca çalışır, sayfa kapalıyken de izler.
 *  · Erken uyarıda kontratı seçer (motorun kendi seçimi: modelPick) ve primini izlemeye başlar.
 *  · Motor tetik verince follow.ts kurallarıyla adım adım yönetir. Fiyat: gerçek Tradier alış/satışı (3 sn'de bir, yalnız takip varken).
 *  · Mumlar Hunter'ın Tradier 1m akışından; VIX Tradier'dan 30 sn'de bir.
 *  · v4.10 (KULLANICI KURALI 2026-12-30: "Şef hepsini yönetsin"): BOGA SİMÜLASYONU (`sim`) Şef'in kaydının kopyasıdır: aynı an, aynı adet, aynı fiyat, aynı satış.
 *    Yalnız elle al/ekle/yarısını kapat/tümünü kapat (simAct) o kaydı ayırır (`own`); ayrılan işlem aynı kurallarla kendi yürür. Şef'in kaydı bundan etkilenmez.
 * EMİR GÖNDERMEZ. Sistem kaydına ve arşive dokunmaz. Emir otomasyonu alış kararını buradan OKUR (chiefNow, v3.73). Kendi kaydı: shared_store `spyengine_follow:{tarih}`.
 */
import { supabaseAdmin } from "@/lib/supabase-admin";
import { barsOf, quotes, type Quote } from "../hunter/feed";
import { atr, bucketAggregate, isRthBar, isTradingDay, nyDateTimeToEpoch, nyParts, rthCloseMinOf } from "./core";
import { putChiefNoon } from "./chiefNoon";
import { ENGINES } from "./engines";
import { expAt } from "./experienceStore";
import { pulseNow } from "./pulseStore";
import { addFollow, closeFollow, deskOf, halfFollow, heldOf, manualFollow, newFollow, noonShut, NOON_STOP, lateShut, LATE_STOP, boughtByNoon, openOn, passNoon, passOpen, readEntry, readFollow, stepFollow, strongZone, trendOn, type EntryRead, type Follow, type FollowRead, type StrongZone } from "./follow";
import { livePrewarnSpy, liveTrackSpy } from "./liveTrack";
import { dayLevels, levelsNow, type Level } from "./zones";
import { dayIv } from "./optArchiveStore";
import type { OptSide } from "./optionPick";
import { modelPick, trackOption } from "./optionTrack";
import { quickPicks } from "./quickPick";
import { SIM_MAX_QTY, type SimAction } from "./simRules";
import { occSymbol } from "./tradier";
import type { TrackTrade } from "./tracker";

const PRE = process.platform === "linux" ? "spyengine_follow:" : "spyenginedev_follow:";
/** tetik bundan geç görülürse takip açılmaz */
const LATE_SEC = 60;
/** bundan eski alış/satışla karar verilmez */
const STALE_SEC = 30;

export interface FollowWarn { bar: number; side: OptSide; strike: number; expiry: string; occ: string; first: number | null; text: string; /** motorun önerdiği kontrat sayısı */ qty: number; /** yönün önündeki güçlü direnç/destek: varsa kırılmadan alınmaz */ zone: StrongZone | null }
interface Mem {
  date: string; items: Follow[]; /** Boga simülasyonunun kaydı */ sim: Follow[]; warn: FollowWarn | null; q: Record<string, Quote>; qAt: number; vix: [number, number][]; read: Partial<Record<OptSide, FollowRead>>; /** alış anı kontrolü: son 1m kapanış, 15m yön, VIX */ entry: Partial<Record<OptSide, EntryRead>>; readAt: number;
  seen: Record<string, number>; engAt: number; savedAt: number; dirty: boolean; /** motorun canlı trend günü yönü */ tday: number; /** gün başı seviyeleri */ lv: Level[]; lvAt: number; err: string | null; timer?: NodeJS.Timeout;
}
const G = globalThis as typeof globalThis & { __bogaFollow?: Mem };
const M = (G.__bogaFollow ??= { date: "", items: [], sim: [], warn: null, q: {}, qAt: 0, vix: [], read: {}, entry: {}, readAt: 0, seen: {}, tday: 0, engAt: 0, savedAt: 0, dirty: false, lv: [], lvAt: 0, err: null });
const sec = () => Math.floor(Date.now() / 1000);

let loading: Promise<void> | null = null;
const ensure = (date: string): Promise<void> => (M.date === date ? Promise.resolve() : (loading ??= load(date).finally(() => { loading = null; })));
async function load(date: string): Promise<void> {
  const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", PRE + date).maybeSingle();
  if (error) throw new Error(`takip kaydı okunamadı: ${error.message}`);
  const v = data?.value as { items?: Follow[]; sim?: Follow[] } | undefined;
  Object.assign(M, { date, items: v?.items ?? [], sim: v?.sim ?? [], warn: null, vix: [], read: {}, entry: {}, seen: {}, tday: 0, lv: [], lvAt: 0 });
}
async function save(): Promise<void> {
  const { error } = await supabaseAdmin.from("shared_store").upsert({ key: PRE + M.date, value: { date: M.date, items: M.items, sim: M.sim }, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(`takip kaydı yazılamadı: ${error.message}`);
  M.dirty = false; M.savedAt = sec();
}

const pickOf = async (t: TrackTrade, date: string) => {
  const iv = await dayIv("SPY", date);
  if (iv == null) return null;
  const p = modelPick(t, ENGINES.SPY.cfg, date, iv);
  return { p, side: t.side as OptSide, strike: p.strike, expiry: p.expiry, occ: occSymbol("SPY", p.expiry, t.side as OptSide, p.strike) };
};

/** 11:30 kuralı ve 12:00 kuralı; 12:00 kuralı Şef'in kendi alışlarına bakar; simülasyon da aynı karara uyar */
const noonNow = (t: number): string | null => (lateShut(M.date, t) ? LATE_STOP.why : noonShut(M.date, M.items.flatMap((f) => (f.buy ? [f.trigAt] : [])), t) ? NOON_STOP.why : null);
const px = () => M.q.SPY?.last ?? barsOf("SPY").at(-1)?.close ?? null;
/** şu an yönün önündeki güçlü bölge */
function ahead(side: OptSide, t: number): StrongZone | null {
  const p = px(), m1 = barsOf("SPY").filter((b) => b.time + 60 <= t).slice(-900).filter(isRthBar), a = atr(bucketAggregate(m1.slice(-300), 5), 14).at(-1);
  if (p == null || !a || !M.lv.length) return null;
  return strongZone(levelsNow(M.lv, m1.filter((b) => nyParts(b.time).ymd === M.date), p, t), p, side, a);
}
/** son kapanan 1m mumun kapanışı (90 sn'den eskiyse yok sayılır) */
const lastClose = (t: number) => { const b = barsOf("SPY").filter((x) => x.time + 60 <= t).at(-1); return b && t - b.time - 60 < 90 ? b.close : null; };

/** motoru okur: yeni tetik → takip aç, açık takiplerin bitişini güncelle, erken uyarıda kontratı seç */
async function engine(now: number, ends: Map<string, number>): Promise<void> {
  const lt = await liveTrackSpy(now), date = lt.date, lim = nyDateTimeToEpoch(date, rthCloseMinOf(date) - 10);
  if (date !== M.date) return;
  M.tday = lt.read?.trendDay ?? 0;
  if (!M.lv.length || now - M.lvAt > 900) { M.lv = dayLevels([...(lt.hist5 ?? []).filter((b) => nyParts(b.time).ymd < date), ...(lt.inp?.m5 ?? []).filter((b) => nyParts(b.time).ymd === date)], date); M.lvAt = now; }
  for (const t of lt.read?.trades ?? []) {
    const t0 = t.entryTime + 300, id = `${date}|${t0}`, f = M.items.find((x) => x.id === id), both = [f, f?.desk, f?.run, M.sim.find((x) => x.id === id && x.own)];
    if (f ? both.every((x) => !x || x.phase === "BİTTİ") : now - t0 > LATE_SEC) continue;
    const c = await pickOf(t, date);
    if (!c) continue;
    if (f) {
      const endOf = (only15: boolean) => Math.min(trackOption({ date, sym: "SPY", trade: t, pick: c.p, steps: lt.read?.steps ?? [], nowSec: now, by: "server", only15 }).end?.t ?? lim, lim), e = endOf(false);
      ends.set(id, e); ends.set(`trend|${id}`, t.tag === "T5_REV" ? endOf(true) : e); // trend gününde yalnız 15m yön bitirir
      continue;
    }
    // tek okumalık veri hatasıyla takip açılmasın: iki okumada görülmeli
    if (M.seen[id] == null) { M.seen[id] = now; M.engAt = 0; continue; }
    const by = openOn(M.items, c.side), n = newFollow({ id, date, side: c.side, strike: c.strike, expiry: c.expiry, occ: c.occ, qty: t.contracts ?? 1, trigAt: t0, src: t.id, close: t.entry, ...(t.tag === "T5_REV" ? { rev: true } : {}) });
    M.items.push(by ? passOpen(n, by, now) : n);
    void expAt(c.side, now).then((e) => { n.exp = e; M.dirty = true; }); // kararı bekletmez
    M.warn = null; M.dirty = true;
  }
  if (M.warn && now >= M.warn.bar + 300 + LATE_SEC) M.warn = null; // mum kapandı, tetik gelmedi
  if (now % 300 < 120) return;
  const w = livePrewarnSpy(lt, now);
  if (!w || noonNow(now) || openOn(M.items, w.trade.side as OptSide)) { if (M.warn && M.warn.bar + 300 > now) M.warn = null; return; }
  const c = await pickOf(w.trade, date);
  if (!c) return;
  if (M.warn?.bar === w.trade.entryTime && M.warn.occ === c.occ) { M.warn.text = w.alert.text; M.warn.zone = null; M.warn.qty = w.trade.contracts ?? 1; }
  else M.warn = { bar: w.trade.entryTime, side: c.side, strike: c.strike, expiry: c.expiry, occ: c.occ, first: null, text: w.alert.text, zone: null, qty: w.trade.contracts ?? 1 };
}

/** simülasyon = Şef: elle ayrılmamış her işlem Şef'in kaydından olduğu gibi kopyalanır. Kullanıcının elle açtığı aynı yönlü pozisyon varsa yenisi alınmaz */
function mirrorSim(t: number): void {
  for (const f of M.items) {
    const i = M.sim.findIndex((x) => x.id === f.id), old = M.sim[i];
    if (old?.own || (old?.phase === "BİTTİ" && f.phase === "BİTTİ")) continue;
    const s: Follow = structuredClone({ ...f, desk: undefined, run: undefined });
    const by = s.buy && !old?.buy ? M.sim.find((x) => x.id !== f.id && (x.own || x.manual) && openOn([x], f.side)) : undefined;
    if (by) { const p = passOpen({ ...s, buy: null, sells: [], out: null, targets: null, events: s.events.filter((e) => e.step !== "AL") }, by, t); p.own = true; M.sim[i < 0 ? M.sim.length : i] = p; }
    else M.sim[i < 0 ? M.sim.length : i] = s;
  }
}

const ends = new Map<string, number>();
async function tick(): Promise<void> {
  const now = sec(), p = nyParts(now), close = rthCloseMinOf(p.ymd);
  await ensure(p.ymd); // seans dışında da: kapanıştan sonra yeniden başlayan sunucu bugünün kaydını göstersin
  if (!isTradingDay(p.ymd) || p.minutes < 570 || p.minutes >= close) return;
  putChiefNoon(p.ymd, boughtByNoon(p.ymd, M.items));
  let bad: string | null = null;
  if (now - M.engAt >= 6) { M.engAt = now; try { await engine(now, ends); } catch (e) { bad = `motor okunamadı: ${e instanceof Error ? e.message : String(e)}`; } }
  const live = [...M.items, ...M.items.flatMap((f) => [f.desk, f.run].filter((x): x is Follow => !!x)), ...M.sim.filter((x) => x.own || x.manual)].filter((f) => f.phase !== "BİTTİ"), t = sec();
  // ortak Tradier kotası dakikada 120: takipte 3 sn, uyarıda ya da yalnız taşınan işlem varken 5 sn, boşta 30 sn
  if (t - M.qAt >= (live.some((f) => f.phase !== "TAŞI") ? 3 : M.warn || live.length ? 5 : 30)) {
    const q = await quotes(["SPY", "VIX", ...new Set(live.map((f) => f.occ)), ...(M.warn ? [M.warn.occ] : [])]);
    if (Object.keys(q).length) { M.q = q; M.qAt = t; }
    const v = q.VIX?.last;
    if (v && t - (M.vix.at(-1)?.[0] ?? 0) >= 30) { M.vix.push([t, v]); if (M.vix.length > 60) M.vix.shift(); }
    const m1 = barsOf("SPY"), l = m1.at(-1);
    if (l && t - l.time < 150 && m1.length > 300) {
      const old = M.vix.filter((x) => x[0] <= t - 840).at(-1) ?? null, move = v && old ? (v / old[1] - 1) * 100 : null;
      M.read = { CALL: readFollow(m1, "CALL", move), PUT: readFollow(m1, "PUT", move) }; M.readAt = t;
      M.entry = { CALL: readEntry(m1, "CALL", t, move), PUT: readEntry(m1, "PUT", t, move) };
    } else { M.read = {}; M.entry = {}; }
    const ok = (o: string) => { const x = q[o]; return x?.bid != null && x.ask != null && x.bid > 0 && x.ask >= x.bid && t - x.t <= STALE_SEC ? { bid: x.bid, ask: x.ask } : null; };
    if (M.warn && M.warn.first == null) M.warn.first = ok(M.warn.occ)?.ask ?? null;
    for (const f of live) {
      const own = M.sim.includes(f) ? M.sim : M.items, sim = own === M.sim;
      if (f.phase === "BİTTİ") continue; // fiyat okunurken elle kapatıldı
      // v4.07: trend günü kuralı Şef'te ve masaların izinde de (tek kontratlı masanın izi `desk` hariç)
      if (M.tday === (f.side === "CALL" ? 1 : -1) && !M.items.some((x) => x.desk === f)) trendOn(f);
      const by = f.buy ? undefined : openOn(own, f.side, f);
      if (by) { passOpen(f, by, t); M.dirty = true; continue; }
      const shut = !f.buy && f.expiry === f.date ? noonNow(f.trigAt) : null;
      if (shut) { passNoon(f, t, shut); M.dirty = true; continue; }
      const x = ok(f.occ);
      if (!x) { bad ??= `${f.strike} ${f.side} canlı fiyatı gelmiyor, karar verilmiyor`; continue; }
      const e = stepFollow(f, { t, ...x, under: px(), c1: lastClose(t), ahead: ahead(f.side, t), read: M.read[f.side] ?? null, entry: M.entry[f.side] ?? null, endAt: ends.get(f.trend ? `trend|${f.id}` : f.id) ?? nyDateTimeToEpoch(f.date, close - 10) });
      if (e?.step === "AL" && !sim) { f.pulse ??= pulseNow(f.side, t); f.desk = deskOf(f); f.run = deskOf(f); if (f.trend) trendOn(f.run); }
      if (e) { M.dirty = true; console.log(`[${sim ? "simülasyon" : own.includes(f) ? "takip" : "masa izi"}] ${f.side} ${f.strike} ${e.step}: ${e.text}`); }
    }
  }
  mirrorSim(sec());
  M.err = bad;
  if (M.dirty || (live.length && now - M.savedAt >= 30)) await save();
}

export function startFollow(): void {
  if (M.timer) return;
  let running = false;
  M.timer = setInterval(() => {
    if (running) return;
    running = true;
    void tick().catch((e) => { const m = e instanceof Error ? e.message : String(e); if (m !== M.err) console.error(`[takip] ${m}`); M.err = m; }).finally(() => { running = false; });
  }, 2000);
  M.timer.unref();
  console.log("[takip] BOGA şef başladı (emir göndermez)");
}

/** v3.84 simülasyonda elle işlem: gerçek Tradier fiyatıyla kâğıt üstünde alır/satar, EMİR GÖNDERMEZ */
export async function simAct(x: SimAction): Promise<void> {
  const day = nyParts(sec());
  if (!simOpen()) throw new Error("Seans kapalı");
  await ensure(day.ymd);
  const open = () => M.sim.filter((f) => f.phase !== "BİTTİ"), had = () => open().filter((f) => !!f.buy);
  const price = async (occs: string[]) => {
    const q = await quotes(["SPY", ...new Set(occs)]), t = sec();
    return (occ: string) => { const o = q[occ]; if (!o?.bid || !o.ask || o.ask < o.bid || t - o.t > STALE_SEC) throw new Error("Canlı opsiyon fiyatı gelmiyor, yeniden dene"); M.q[occ] = o; return { t, bid: o.bid, ask: o.ask, under: q.SPY?.last ?? px() }; };
  };
  if (x.a === "buy") {
    const busy = () => { const o = had().find((f) => f.side === x.side); if (o) throw new Error(`Açık ${o.side} ${o.strike} var; adet artırmak için +1 kontrat ekle`); };
    busy();
    const p = (await quickPicks())?.[x.side];
    if (!p) throw new Error("Kontrat seçilemedi, yeniden dene");
    const occ = occSymbol("SPY", p.expiry, x.side, p.strike), k = (await price([occ]))(occ);
    busy();
    M.sim.push(manualFollow({ id: `${day.ymd}|m${Date.now()}`, date: day.ymd, side: x.side, strike: p.strike, expiry: p.expiry, occ, qty: 1 }, k));
  } else if (x.a === "add") {
    const find = () => { const f = had().find((o) => o.id === x.id); if (!f) throw new Error("Açık pozisyon yok"); if (heldOf(f) >= SIM_MAX_QTY) throw new Error(`En çok ${SIM_MAX_QTY} kontrat`); return f; };
    const occ = find().occ, k = (await price([occ]))(occ);
    const f = find(); f.own = true; addFollow(f, 1, k);
  } else {
    const at = await price(open().map((f) => f.occ));
    const list = had().filter((f) => x.a === "closeAll" || heldOf(f) > 1).map((f) => ({ f, k: at(f.occ) })); // fiyatı olmayan varsa hiçbiri satılmaz
    if (x.a === "half") { if (!list.length) throw new Error("Bölünecek pozisyon yok"); for (const { f, k } of list) { f.own = true; halfFollow(f, k); } }
    else {
      for (const { f, k } of list) { f.own = true; closeFollow(f, k, k.bid, "elle kapatıldı"); }
      for (const f of open().filter((o) => !o.buy)) { f.own = true; f.pass = { t: sec(), why: "Elle iptal edildi" }; f.phase = "BİTTİ"; f.say = f.pass.why; f.events.push({ t: f.pass.t, step: "PAS", prem: null, under: null, text: f.say }); }
    }
  }
  M.dirty = true;
  await save();
}
/** simülasyonda elle işlem yapılabilir mi (seans içi, son 10 dk hariç) */
export function simOpen(now = sec()): boolean {
  const p = nyParts(now);
  return isTradingDay(p.ymd) && p.minutes >= 570 && p.minutes < rthCloseMinOf(p.ymd) - 10;
}
/** simülasyonun bugünkü kaydı */
export const simToday = (): readonly Follow[] => (M.date === nyParts(sec()).ymd ? M.sim : []);

/** Otomasyon için şefin bugünkü işlemleri. `err`: şef şu an karar veremiyor */
export function chiefNow(date: string, now = sec()): { items: readonly Follow[]; err: string | null } {
  if (M.date !== date) return { items: [], err: "Şef henüz çalışmıyor" };
  return { items: M.items, err: M.err ?? (now - M.qAt > 60 ? "Şef canlı fiyat alamıyor" : null) };
}

/** gerçek hesap: Şef bu işlemi bitirdiyse bekleyen alış iptal edilir */
export function chiefHold(t0: number, side: OptSide): "wait" | "stop" | null {
  const f = M.items.find((x) => x.trigAt === t0 && x.side === side);
  return f && (f.run ?? f.desk ?? f).phase !== "TUT" ? "stop" : null;
}

const pastC = globalThis as typeof globalThis & { __bogaPast?: { date: string; items: Follow[] } };
/** bugünden önceki günlerin simülasyon kayıtları (günde bir kez okunur); v3.84 öncesi günlerde simülasyon = Şef'in kaydı */
export async function simPast(): Promise<Follow[]> {
  const today = nyParts(sec()).ymd;
  if (pastC.__bogaPast?.date !== today) {
    const { data, error } = await supabaseAdmin.from("shared_store").select("key,value").like("key", `${PRE}%`).order("key", { ascending: false }).limit(1000);
    if (error) throw new Error(`takip geçmişi okunamadı: ${error.message}`);
    pastC.__bogaPast = { date: today, items: (data ?? []).map((r) => r.value as { date: string; items?: Follow[]; sim?: Follow[] }).filter((d) => d.date < today).sort((a, b) => a.date.localeCompare(b.date)).flatMap((d) => d.sim ?? d.items ?? []) };
  }
  return pastC.__bogaPast.items;
}

export async function followView(date?: string) {
  const now = sec(), day = date ?? nyParts(now).ymd;
  if (day !== M.date) {
    const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", PRE + day).maybeSingle();
    if (error) throw new Error(error.message);
    return { now, date: day, items: (data?.value as { items?: Follow[] } | undefined)?.items ?? [], warn: null, prem: {}, read: {}, vix: null, error: null, live: false, noon: null };
  }
  const prem = Object.fromEntries(Object.entries(M.q).filter(([k]) => k !== "SPY" && k !== "VIX").map(([k, q]) => [k, { bid: q.bid, ask: q.ask }]));
  return { now, date: day, items: M.items, warn: M.warn, prem, read: M.read, vix: M.q.VIX?.last ?? null, error: M.err, live: now - M.qAt < 60, noon: noonNow(now) };
}
export type FollowView = Awaited<ReturnType<typeof followView>>;
