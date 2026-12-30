/**
 * Emir masası deposu ve işlemleri (sunucu tarafı). Çekirdek kurallar: orderDesk.ts.
 * v3.82 (2026-12-26, kullanıcı talebi): iki AYRI masa — desks.sandbox (sanal para, eski hâliyle) ve desks.live (GERÇEK PARA). Her masanın kendi kaydı
 *   (shared_store `tradierdesk:sandbox` / `tradierdesk:live`), sırası, otomasyonu ve geçmişi (`…:hist`) vardır; biri diğerini beklemez, hesap değiştirme yoktur.
 *   Süreç içinde masa başına tek kopya ve tek sıra (aynı anda iki işlem aynı fişe dokunamaz).
 * GERÇEK HESAP: otomatik alışı yalnız BOGA Şef yapar, adet baştan sabittir ("power"). v3.83 (kullanıcı talebi): elle al, kontrat ekle, yarısını sat, hepsini kapat düğmeleri otomasyon açıkken de kapalıyken de çalışır. Alış nakde ve Tradier ön kontrolüne sığmazsa emir gitmez.
 *   Kapalıyken tetik izlenmez, emir döngüsü çalışmaz (yalnız sayfa açıkken bakiye okunur). Kapatıldığında açık pozisyon varsa yeni alış durur, eldeki pozisyon Şef'in planıyla bitirilir, sonra tamamen durur.
 * Yerel çalıştırma ayrı anahtar kullanır — sunucuyla aynı fişi iki süreç yönetmesin.
 */

import { supabaseAdmin } from "@/lib/supabase-admin";
import { isTradingDay, nyClock, nyParts, rthCloseMinOf } from "./core";
import {
  AUTO_DEFAULT, autoEodMin, budgetLeft, mirrorSold, autoCfgError, autoQty, autoText, checkSoft, DESK_MAX_RUNGS, envOf, isFinal, leftOf, onlyRunner, pendingRungs, sellN, stepTicket, targetLabel,
  type Arm, type AutoState, type Budget, type DeskAction, type DeskEnv, type DeskState, type Target, type Ticket,
  guardProfit, LIVE_MAX_QTY, liveBuys, liveCfg, salePlan, trendTicket,
} from "./orderDesk";
import { ticketTrade, type LTrade } from "./ledger";
import { quickPicks } from "./quickPick";
import type { OptSide } from "./optionPick";
import { OPT_CARRY_PCT, usesCarry } from "./optionTrack";
import { occSymbol, tradierBars, tradierFeedStatus } from "./tradier";
import { SIM_TPS } from "./simRules";
import { deskBalances, readBalance, spendable } from "./tradierBalance";
import { brokerOf, deskAccount, deskCallStats, deskOrders, deskQuotes, deskToken, placeBuy, placeRung, previewBuy, repriceBuy } from "./tradierTrade";

const KEEP = 100;
/** iki okuma arası en az süre (sandbox dakikalık kotası) */
const SYNC_MS = 3500;
export const DESK_SYMBOLS: ReadonlySet<string> = new Set(["SPY"]);

interface Mem { tickets: Ticket[] | null; auto?: AutoState; /** kapanan işlemlerin kalıcı özeti (fişler KEEP'te kırpılır) */ hist: LTrade[]; histDirty?: boolean; feed?: string | null; chain: Promise<unknown>; syncedAt: number; error: string | null; /** Şefin alış durumu; paylaşılan bellekte durur, çünkü sayfa istekleri ayrı modül kopyasında çalışır */ hold?: ChiefHold; /** v3.57 son hatalar (sağlık satırı) */ errs?: { t: number; text: string }[] }
const G = globalThis as typeof globalThis & { __orderDesks?: Partial<Record<DeskEnv, Mem>> };
/** gerçek hesap yalnız üretim sunucusunda; yerel çalıştırma gerçek para kullanamaz */
const LIVE_HOST = process.platform === "linux";
/** gerçek hesapta reddedilen satış bu kadar sn sonra yeniden denenir (insan beklenmez) */
const RETRY_SEC = 15;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nowSec = () => Math.floor(Date.now() / 1000);

const session = () => {
  const n = nyParts(nowSec());
  /** v3.51: erken kapanış günü seans 13:00'te biter */
  const close = rthCloseMinOf(n.ymd);
  return { ymd: n.ymd, min: n.minutes, close, rth: isTradingDay(n.ymd) && n.minutes >= 570 && n.minutes < close };
};

const okPrice = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0.01 && v <= 1000;
const okTarget = (x: unknown): x is Target => {
  const t = x as Target | null;
  return !!t && (t.k === "none" || (t.k === "pct" && typeof t.v === "number" && t.v >= 0.01 && t.v <= 20) || (t.k === "price" && okPrice(t.v)));
};
const fail = (m: string): never => { throw new Error(m); };

function closeOne(t: Ticket, now: number, why = "Tümünü kapat istendi") {
  if (!isFinal(t.buy.st)) t.buy.cancel = true;
  if (t.rungs) t.closing = true;
  for (const l of t.legs) { l.mkt = true; l.err = null; }
  t.log.push({ t: now, text: why });
}

/** Şefin aynı işlemdeki alış durumu: "wait" = 15m/VIX bozuk, kalan alış bekler · "stop" = Şef alışı bitirdi */
export type ChiefHold = (t0: number, side: OptSide) => "wait" | "stop" | null;

function makeDesk(ENV: DeskEnv) {
const LIVE = ENV === "live";
const KEY = `tradierdesk:${ENV}${process.platform === "linux" ? "" : ":local"}`;
const mem: Mem = ((G.__orderDesks ??= {})[ENV] ??= { tickets: null, hist: [], chain: Promise.resolve(), syncedAt: 0, error: null });
/** v3.57: hata sağlık satırına düşer (aynı hata art arda yazılmaz) */
const errNote = (text: string) => { const e = (mem.errs ??= []); if (e.at(-1)?.text !== text) e.push({ t: Math.floor(Date.now() / 1000), text: text.slice(0, 200) }); if (e.length > 12) e.splice(0, e.length - 12); };

function lock<T>(fn: () => Promise<T>): Promise<T> {
  const p = mem.chain.then(fn, fn);
  mem.chain = p.catch(() => undefined);
  return p;
}

async function load(): Promise<Ticket[]> {
  if (mem.tickets) return mem.tickets;
  const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", KEY).maybeSingle();
  if (error) throw new Error(`Emir kaydı okunamadı: ${error.message}`);
  const old = await supabaseAdmin.from("shared_store").select("value").eq("key", `${KEY}:hist`).maybeSingle();
  if (old.error) throw new Error(`Emir geçmişi okunamadı: ${old.error.message}`);
  mem.hist = (old.data?.value as { trades?: LTrade[] } | undefined)?.trades ?? [];
  const v = data?.value as { tickets?: Ticket[]; auto?: AutoState } | undefined;
  mem.auto = v?.auto ?? undefined;
  mem.tickets = v?.tickets ?? [];
  keepHist();
  return mem.tickets;
}
/** biten ve dolmuş fişler kalıcı geçmişe eklenir */
function keepHist(): void {
  for (const t of mem.tickets ?? []) if (t.done && t.buy.filled > 0 && !mem.hist.some((x) => x.id === t.id)) { mem.hist.push(ticketTrade(t, nyParts(t.createdAt).ymd)); mem.histDirty = true; }
}

const auto = (): AutoState => (mem.auto ??= { on: false, cfg: LIVE ? liveCfg(1) : AUTO_DEFAULT, onAt: 0, seen: [], log: [] });
const mine = (all: Ticket[]) => all.filter((t) => envOf(t) === ENV);
/** bu masa kullanılabilir mi */
const ready = () => !!deskToken(ENV) && (!LIVE || LIVE_HOST);
const autoNote = (text: string) => { const a = auto(); a.log = [...a.log, { t: nowSec(), text }].slice(-40); };

async function save(): Promise<void> {
  const all = mem.tickets ?? [];
  keepHist(); // kırpılmadan önce
  // açık fişler asla düşmez
  const drop = new Set(all.filter((t) => t.done).slice(0, Math.max(0, all.length - KEEP)).map((t) => t.id));
  // v3.66: liste YERİNDE kırpılır. Yeni diziyle değiştirmek, kayıttan önce alınmış `all`a eklenen fişi kaybettiriyordu (takipsiz pozisyon).
  for (let i = all.length - 1; i >= 0; i--) if (drop.has(all[i].id)) all.splice(i, 1);
  mem.tickets = all;
  const { error } = await supabaseAdmin.from("shared_store").upsert({ key: KEY, value: { tickets: mem.tickets, auto: auto(), updatedAt: new Date().toISOString() } }, { onConflict: "key" });
  if (error) throw new Error(`Emir kaydı yazılamadı: ${error.message}`);
  if (mem.histDirty) {
    const h = await supabaseAdmin.from("shared_store").upsert({ key: `${KEY}:hist`, value: { trades: mem.hist } }, { onConflict: "key" });
    if (h.error) errNote(`Emir geçmişi yazılamadı: ${h.error.message}`); else mem.histDirty = false; // emir akışını durdurmaz, sonraki kayıtta yeniden
  }
}

/** Açık fişleri Tradier'la eşitler (kilit içinde çağrılır) */
async function sync(): Promise<void> {
  const active = (await load()).filter((t) => !t.done);
  mem.syncedAt = Date.now();
  if (!active.length) return;
  const ids = active.flatMap((t) => [isFinal(t.buy.st) ? null : t.buy.id, ...pendingRungs(t).map((r) => r.id), ...t.legs.map((l) => l.ord?.id ?? null)]).filter((x): x is string => !!x);
  const orders = await deskOrders(ENV, ids);
  const s = session();
  let changed = false;
  for (const t of active) if (auto().on || LIVE || t.add || t.mirror) changed = (await autoStep(t, s)) || changed;
  // gerçek hesap: reddedilen satış insan beklemeden yeniden denenir; Şef'in satışı ve gün sonu asla takılı kalmaz
  if (s.rth) for (const t of active) if ((LIVE || t.mirror) && nowSec() - (t.log.at(-1)?.t ?? 0) >= RETRY_SEC) for (const l of t.legs) if (l.err && leftOf(l) > 0 && (l.mkt || l.n < 40)) { errNote(`${t.side} ${t.strike} satışı: ${l.err}`); l.err = null; changed = true; }
  // gerçek hesapta elle alınan pozisyonun kâr koruması; Şef'in işlemlerini Şef korur
  if (LIVE && s.rth) {
    const own = active.filter((t) => t.chief && !t.auto?.t0 && t.buy.settled), q = own.length ? await deskQuotes(ENV, own.map((t) => t.occ)) : {};
    for (const t of own) {
      const was = t.pk, wasCut = t.cutAt, why = guardProfit(t, q[t.occ]?.bid ?? null, nowSec());
      if (why) { closeOne(t, nowSec(), `${why}, kalan piyasadan satılıyor`); autoNote(`${t.side} ${t.strike}: ${why}, kalan kontratlar piyasadan satılıyor`); }
      if (why || t.pk !== was || t.cutAt !== wasCut) changed = true;
    }
  }
  const soft = s.rth ? active.filter((t) => t.legs.some((l) => l.soft != null && !l.mkt && leftOf(l) > 0)) : [];
  if (soft.length) {
    const q = await deskQuotes(ENV, soft.map((t) => t.occ));
    for (const t of soft) changed = checkSoft(t, q[t.occ]?.bid ?? null, nowSec()) || changed;
  }
  for (const t of active) changed = (await stepTicket(t, orders, brokerOf(envOf(t)), { now: nowSec(), rth: s.rth, expired: s.ymd > t.expiry || (s.ymd === t.expiry && s.min >= s.close + 15), save })) || changed;
  if (changed) await save();
}

/** Otomasyonun aldığı fişte zamanı gelen adım: limit süresi doldu · gün sonu. Otomasyon pasifken çalışmaz (kullanıcı yönetir). */
async function autoStep(t: Ticket, s: ReturnType<typeof session>): Promise<boolean> {
  const a = t.auto, b = t.buy, now = nowSec();
  if (!a) return false;
  if (a.eod && s.rth && s.min >= autoEodMin(s.ymd)) { a.eod = false; a.wait = null; t.log.push({ t: now, text: "Gün sonu: kalan pozisyon kapatılıyor" }); closeOne(t, now); return true; }
  const pend = pendingRungs(t);
  if (LIVE && t.chief && a.t0 && pend.length && !b.cancel) {
    const h = mem.hold?.(a.t0, t.side) ?? null;
    if (h === "stop") { b.cancel = true; t.log.push({ t: now, text: "Şef alışı bitirdi, bekleyen kademeler iptal ediliyor" }); return true; }
    if (h === "wait") return false; // 15m yön ya da VIX bozuk: Şef de kalanı almıyor
  }
  if (a.wait == null || isFinal(b.st) || b.cancel || (t.rungs ? !pend.length || pend.some((r) => !r.id) : !b.id) || now - b.at < a.wait * 60) return false;
  const min = a.wait, lim = t.rungs ? `${pend.reduce((x, r) => x + r.qty - r.filled, 0)} kontratlık alış kademesi` : "Limit";
  // v3.55 (kullanıcı kararı 2026-12-21): emir masasında 3. dakika grafik kontrolü yok, süre dolunca doğrudan piyasadan
  a.wait = null;
  let why = "";
  if (a.after === "market" && s.rth) {
    try {
      if (t.rungs) for (const r of pend) { await repriceBuy(envOf(t), r.id as string, null); r.limit = null; }
      else { await repriceBuy(envOf(t), b.id as string, null); t.type = "market"; }
      t.log.push({ t: now, text: `${lim} ${min} dakikada dolmadı, piyasadan alınıyor` });
      return true;
    } catch (e) { why = `, piyasaya çevrilemedi (${e instanceof Error ? e.message : String(e)})`; }
  }
  b.cancel = true;
  t.log.push({ t: now, text: `${lim} ${min} dakikada dolmadı${why}, alış iptal ediliyor` });
  return true;
}

/** v3.52 taşıma kapısı: açık otomatik fiş +%30'a (alışa göre, gerçek 1m işlem fiyatı ya da kâr al dolumu) değdi mi; alış dolmadıysa false */
async function carryReached(t: Ticket, ymd: string): Promise<boolean> {
  const avg = t.buy.avg;
  if (avg == null || !t.buy.filled) return false;
  const lvl = avg * (1 + OPT_CARRY_PCT) - 1e-6;
  if (t.legs.some((l) => l.fills.some((f) => f.px >= lvl))) return true;
  const bars = await tradierBars("SPY", t.occ, ymd, 5000).catch(() => null);
  return !!bars?.some((x) => x[0] >= Math.floor(t.buy.at / 60) * 60 && x[2] >= lvl);
}

let budTry = 0;
/** v3.65: günün bütçesi — 09:30'dan sonraki ilk turda bir kez okunur (okunamazsa 20 sn'de bir, tetik anında hemen yeniden). Kilit içinde çağrılır. */
async function ensureBudget(force = false): Promise<Budget | null> {
  const a = auto(), s = session();
  if (a.bud?.ymd === s.ymd) return a.bud;
  if (!s.rth || (!force && Date.now() - budTry < 20_000)) return null;
  budTry = Date.now();
  try {
    if (LIVE) {
      // gerçek para: yalnız gerçek hesabın kendi parası; yoksa bütçe yazılmaz, para gelene kadar yeniden bakılır
      const own = await readBalance("live"), amount = spendable(own);
      if (amount < 1) { errNote("Gerçek hesapta kullanılabilir para yok"); return null; }
      a.bud = { ymd: s.ymd, at: nowSec(), amount, src: "live", cash: own.type === "cash", own: true };
      autoNote(`Günlük bütçe: $${Math.floor(amount).toLocaleString("en-US")} (gerçek hesap, GERÇEK PARA)`);
      await save();
      return a.bud;
    }
    // gerçek hesap okunamazsa sandbox bakiyesine DÜŞÜLMEZ (yanlış bütçe olmasın); yalnız hesapta para yoksa sandbox kullanılır
    const live = await readBalance("live"), src = live.power >= 1 ? "live" : "sandbox", b = src === "live" ? live : await readBalance("sandbox");
    a.bud = { ymd: s.ymd, at: nowSec(), amount: Math.floor(b.power * 100) / 100, src, cash: b.type === "cash" };
    autoNote(`Günlük bütçe: $${Math.floor(a.bud.amount).toLocaleString("en-US")} (${src === "live" ? "gerçek hesap" : "gerçek hesapta para yok, sandbox bakiyesi"})`);
    await save();
    return a.bud;
  } catch (e) { errNote(`Bütçe okunamadı: ${e instanceof Error ? e.message : String(e)}`); return null; }
}
const leftNow = (b: Budget, all: Ticket[]) => budgetLeft(b, mine(all), (t) => nyParts(t).ymd);

/** Otomasyon açıksa aranacak tetiklerin sınırı; kapalıysa null */
/** bu tetikte toplam alınan kontrat (elle eklenen dahil) */
async function autoPending(): Promise<{ on: boolean; onAt: number; seen: string[]; arm: Arm | null; /** Şefe bağlı açık fişlerin tetik anları */ open: number[]; } | null> {
  if (!mem.tickets) await lock(load);
  if (!ready()) return null;
  const a = auto(), open = mine(mem.tickets ?? []).filter((t) => !t.done && t.chief && !t.chiefOut && t.auto?.t0).map((t) => t.auto?.t0 as number);
  // gerçek hesap: kapatılsa da açık pozisyon Şef'in planıyla bitirilir
  return a.on || a.arm || (open.length && (LIVE || (mem.tickets ?? []).some((t) => !t.done && t.mirror))) ? { on: a.on, onAt: a.onAt, seen: a.seen, arm: a.arm ?? null, open } : null;
}

/** v3.57 TETİKTE AL: kurulan mum tetik verdi → kurulan kontrat piyasadan. Otomasyon aynı tetiği ayrıca almaz (seen). */
function armBuy(g: { id: string; tradeId: string; at: number; late: boolean }): Promise<void> {
  return lock(async () => {
    const all = await load(), a = auto(), x = a.arm, s = session(), now = nowSec();
    if (!x || a.seen.includes(g.id)) return;
    a.seen = [...a.seen, g.id].slice(-60);
    a.arm = null;
    const name = `${nyClock(g.at)} ${x.side} ${x.strike} (${x.expiry.slice(8)}.${x.expiry.slice(5, 7)})`;
    try {
      if (g.late) fail("tetik geç göründü, fiyat kaçmış olabilir");
      await open("SPY", { a: "open", id: `m${g.tradeId.replace(/\D/g, "").slice(0, 12)}${x.side === "CALL" ? "c" : "p"}`, side: x.side, strike: x.strike, expiry: x.expiry, qty: x.qty, type: "market", limit: null, legs: x.legs, autoBe: false, src: g.tradeId }, all, s, now);
      autoNote(`Tetikte al · ${name}: tetik geldi, ${x.qty} kontrat piyasadan alış gönderildi (${now - g.at} sn sonra)`);
      console.log(`[orderdesk] tetikte al ${name}: alış gönderildi`);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      autoNote(`Tetikte al · ${name}: alınmadı, ${m}`);
      errNote(`Tetikte al ${name}: ${m}`);
      console.error(`[orderdesk] tetikte al ${name}: ${m}`);
    }
    try { await save(); for (let i = 0; i < 3; i++) { await sync(); await sleep(500); } mem.error = null; } catch (e) { mem.error = e instanceof Error ? e.message : String(e); }
  });
}

/** kurulan mum tetik vermeden kapandı: kurulum düşer, emir gitmez */
function armDrop(bar: number): Promise<void> {
  return lock(async () => {
    await load();
    const a = auto();
    if (!a.arm || a.arm.bar !== bar) return;
    autoNote(`Tetikte al · ${nyClock(bar + 300)} ${a.arm.side} ${a.arm.strike}: 5m kapanışında tetik gelmedi, emir gönderilmedi`);
    a.arm = null;
    await save();
  });
}

function autoFeed(error: string | null): void {
  if (error && error !== mem.feed) { console.error(`[orderdesk] otomasyon: ${error}`); errNote(error); }
  mem.feed = error;
}

/** v3.66 GERÇEK PARA adedi: hesap parası yeniden okunur; adet, canlı satış fiyatı ve Tradier ön kontrolüne (komisyon dahil) sığana kadar iner */
async function fitLive(occ: string, want: number, prem: number, left: number): Promise<{ n: number; px: number; left: number; why: string | null }> {
  const cash = Math.min(left, spendable(await readBalance("live"))), ask = (await deskQuotes("live", [occ]))[occ]?.ask ?? null;
  const px = Math.max(prem, ask ?? 0), max = cash;
  let n = Math.min(want, Math.floor(max / (px * 100) + 1e-6)), why: string | null = null;
  for (let i = 0; n > 0 && i < 4; i++, n--) {
    const r = await previewBuy("live", "SPY", occ, n, null);
    if ("cost" in r && r.cost <= max + 1e-6) return { n, px, left: cash, why: null };
    why = "cost" in r ? `komisyonla $${r.cost.toFixed(2)} tutuyor` : `Tradier ön kontrolü: ${r.rejected}`;
  }
  return { n: 0, px, left: cash, why };
}

/** bir tetiğin açık, Şef'e bağlı fişleri ve kuralın baktığı adet: 2+ kontrat ve elle seçilmiş hedef yok → trend günü kuralı işler */
const chiefSet = (t0: number) => mine(mem.tickets ?? []).filter((x) => !x.done && x.chief && !x.chiefOut && x.auto?.t0 === t0);
const isMany = (ts: Ticket[]) => !ts.some((t) => t.goal) && ts.reduce((a, t) => a + (isFinal(t.buy.st) ? t.buy.filled : t.qty), 0) > 1;
/** v4.07: motor bu işlemin yönünde trend günü dedi → açık fiş trend kuralına geçer */
function autoTrend(t0: number): Promise<void> {
  const need = () => { const ts = chiefSet(t0); return isMany(ts) ? ts.filter((t) => !t.trend && !t.mirror && t.qty > 1) : []; };
  if (!need().length) return Promise.resolve();
  return lock(async () => {
    if (!auto().on && !LIVE) return;
    const ts = need();
    for (const t of ts) trendTicket(t, nowSec());
    if (!ts.some((t) => t.trend)) return;
    autoNote(`${nyClock(t0)} ${ts[0].side} ${ts[0].strike}: trend günü, kâr koruma yok, son kontrat 15m yön dönene kadar taşınır`);
    await save();
  });
}

/** v3.74: Şef işlemi bitirdi → otomasyonun aynı işlemden elinde kalanı da piyasadan satılır, bekleyen alış iptal edilir. one: tek kontratta ve seçilmiş hedefte, many: 2+ kontratta geçerli satış nedeni (null = tut) */
function autoExit(t0: number, one: string | null, many: string | null = one): Promise<void> {
  const whyOf = () => (isMany(chiefSet(t0)) ? many : one);
  if (!whyOf()) return Promise.resolve();
  return lock(async () => {
    await load();
    const now = nowSec(), why = whyOf();
    if (!why || (!auto().on && !LIVE)) return;
    const ts = chiefSet(t0).filter((t) => !t.mirror); // elle eklenen kontratlar da
    if (!ts.length) return;
    for (const t of ts) {
      t.chiefOut = true;
      if (t.auto) t.auto.wait = null;
      closeOne(t, now, `Şef sattı: ${why}`);
    }
    autoNote(`${nyClock(t0)} ${ts[0].side} ${ts[0].strike}: Şef sattı, kalan kontratlar piyasadan satılıyor (${why})`);
    try { await save(); for (let i = 0; i < 3; i++) { await sync(); await sleep(500); } mem.error = null; } catch (e) { mem.error = e instanceof Error ? e.message : String(e); }
  });
}

/** v4.09 Sandbox = Engine: kayıtta alınan `n`, o ana kadar satılan `sold`; `out` = Engine işlemi bitirdi, `one` = tek kontratlık fişin satış nedeni */
function autoMirror(t0: number, m: { n: number; sold: number; why: string; out: string | null; one: string | null }): Promise<void> {
  const endOf = (t: Ticket) => m.out ?? (t.qty === 1 && m.n > 1 ? m.one : null);
  const short = (t: Ticket) => (t.buy.settled && t.buy.filled ? mirrorSold(t.buy.filled, m.n, m.sold) - (t.buy.filled - t.legs.reduce((a, l) => a + (l.mkt ? 0 : leftOf(l)), 0)) : 0);
  const need = () => chiefSet(t0).filter((t) => t.mirror && !t.closing && (endOf(t) || short(t) > 0));
  if (!need().length) return Promise.resolve();
  return lock(async () => {
    const now = nowSec(), ts = need();
    if (!ts.length) return;
    for (const t of ts) {
      const why = endOf(t);
      if (why) { t.chiefOut = true; closeOne(t, now, `Engine sattı: ${why}`); }
      else { const k = sellN(t, short(t)); t.log.push({ t: now, text: `Engine sattı (${m.why}): ${k} kontrat piyasadan satılıyor` }); }
    }
    if (m.out) autoNote(`${nyClock(t0)} ${ts[0].side} ${ts[0].strike}: Engine işlemi bitirdi, kalan piyasadan satılıyor (${m.out})`);
    try { await save(); for (let i = 0; i < 3; i++) { await sync(); await sleep(500); } mem.error = null; } catch (e) { mem.error = e instanceof Error ? e.message : String(e); }
  });
}

/** v3.73: şef işlemi pas geçti → otomasyon da almaz, nedeni günlüğe yazılır */
function autoPass(f: { id: string; trigAt: number; side: OptSide; strike: number; pass?: { why: string } | null }): Promise<void> {
  return lock(async () => {
    await load();
    const a = auto();
    if (!a.on || a.seen.includes(f.id)) return;
    a.seen = [...a.seen, f.id].slice(-60);
    autoNote(`${nyClock(f.trigAt)} ${f.side} ${f.strike}: Şef pas geçti, alınmadı (${f.pass?.why ?? ""})`);
    await save();
  });
}

/** Şefin AL kararı → alış (v3.73). Her tetik bir kez denenir; alınmadıysa nedeni otomasyon günlüğüne yazılır. `pick` null = geç kalındı.
 *  prem: kademelerin sayılacağı prim (tetik primi) · ask: şefin aldığı andaki satış fiyatı; adet ve bütçe ikisinin yükseğine göre */
function autoBuy(g: { id: string; tradeId: string; side: OptSide; at: number; pick: { strike: number; expiry: string } | null; prem: number | null; ask?: number | null; /** motorun önerdiği adet */ contracts: number | null; /** Şef hepsini tek seferde aldı (kırılım ya da tek kontrat) */ whole?: boolean; /** motor bu yönde trend günü diyor */ trend?: boolean }): Promise<void> {
  return lock(async () => {
    const all = await load(), a = auto(), c = a.cfg, s = session(), now = nowSec(), own = mine(all), real = LIVE, cost = g.prem == null ? null : Math.max(g.prem, g.ask ?? 0);
    if (!a.on || a.seen.includes(g.id)) return;
    a.seen = [...a.seen, g.id].slice(-60);
    const today = own.filter((t) => nyParts(t.createdAt).ymd === s.ymd), clock = nyClock(g.at);
    const name = `${clock} ${g.side}${g.pick ? ` ${g.pick.strike} (${g.pick.expiry.slice(8)}.${g.pick.expiry.slice(5, 7)})` : ""}`;
    try {
      if (!g.pick) fail("Şefin alış kararı geç göründü, fiyat kaçmış olabilir");
      if (today.some((t) => t.src?.slice(0, 15) === g.tradeId.slice(0, 15))) fail("bu tetik için zaten emir var"); // tarih-saat
      if (real && own.some((t) => !t.done && t.add && t.side === g.side && !onlyRunner(t))) fail(`elle alınmış açık ${g.side} pozisyonu var`);
      if (!real) { /* v4.09: Engine aldıysa Sandbox da alır; açık pozisyon kuralını Engine zaten uyguladı */ }
      else if (usesCarry("SPY", s.ymd, g.pick && g.pick.expiry === s.ymd ? 0 : 1)) {
        // v3.52 (kullanıcı kuralı): taşınan otomatik pozisyon +%30'a değmeden yeni işlem açılmaz (yön fark etmez)
        for (const t of own.filter((x) => !x.done && x.auto && !x.add)) {
          if (!(await carryReached(t, s.ymd))) fail(`taşınan ${nyClock(t.auto?.t0 ?? t.createdAt)} ${t.side} ${t.strike} henüz +%${Math.round(OPT_CARRY_PCT * 100)}'a ulaşmadı${t.buy.filled ? "" : " (alış bekliyor)"}`);
        }
      } else if (own.some((t) => !t.done && t.auto && t.side === g.side && !onlyRunner(t))) fail(`açık otomatik ${g.side} pozisyonu var (yalnız son kontrat kalınca yenisi alınır)`);
      if (real && g.prem == null) fail("kontratın primi okunamadı");
      const pick = g.pick as { strike: number; expiry: string };
      let n: number, cut: string | null;
      if (real) {
        // gerçek para: bütçe her ayarda üst sınırdır (elle adet ve tek kontrat dahil)
        const bud = (await ensureBudget(true)) ?? fail("gerçek hesapta kullanılabilir para yok ya da okunamadı"), prem = cost as number;
        const want = Math.min(LIVE_MAX_QTY, c.qty ?? 1); // baştan seçilen sabit adet
        const f = await fitLive(occSymbol("SPY", pick.expiry, g.side, pick.strike), want, prem, leftNow(bud, all));
        if (!f.n) fail(f.why ?? `bütçe yetmedi: 1 kontrat $${Math.round(f.px * 100)}, kalan para $${Math.floor(f.left)}`);
        n = f.n; cut = n < want ? `ayar ${want}, kalan para $${Math.floor(f.left)} için ${n}` : null;
      } else ({ n, cut } = autoQty(c, g.contracts));
      const goal = real ? c.goal : null, trend = real && !!g.trend && n > 1 && !goal, legs: { qty: number; tp: Target }[] = !real ? [{ qty: n, tp: { k: "none" } }] : salePlan(n, goal, trend).map((l) => ({ qty: l.qty, tp: l.tp })); // satış Şefin planı; gerçek hesapta seçiliyse kâr hedefi
      const buys = real ? liveBuys(n, g.prem as number, !!g.whole) : undefined; // Sandbox: Engine gibi hepsi tek seferde piyasadan
      await open("SPY", {
        a: "open", id: `a${g.tradeId.replace(/\D/g, "").slice(0, 12)}${g.side === "CALL" ? "c" : "p"}`, side: g.side, strike: pick.strike, expiry: pick.expiry, qty: n,
        ...(buys ? { buys } : {}),
        type: buys ? "limit" : "market", limit: buys ? Math.max(...buys.map((r) => r.limit ?? (g.prem as number))) : null, legs, autoBe: false, src: g.tradeId,
      }, all, s, now, { sl: real ? c.sl : null, checked: real, chief: true, ...(real ? {} : { mirror: true }), ...(goal ? { goal } : {}), ...(trend ? { trend } : {}), auto: { wait: buys ? c.wait : null, after: c.after, eod: true, t0: g.at } });
      autoNote(`${name}: Şef onayladı (tetikten ${now - g.at} sn sonra), ${n} kontrat alış gönderildi${cut ? ` (${cut})` : ""}${g.prem != null ? `, tetik primi $${g.prem.toFixed(2)}` : ""}, ${real ? `satış planı ${legs.map((l) => `${l.qty}× ${l.tp.k === "none" ? "taşınır" : targetLabel(l.tp)}`).join(", ")}` : "satış Engine ile aynı anda"}`);
      console.log(`[orderdesk:${ENV}] otomasyon ${name}: alış gönderildi`);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      autoNote(`${name}: alınmadı, ${m}`);
      console.error(`[orderdesk:${ENV}] otomasyon ${name}: ${m}`);
    }
    try { await save(); for (let i = 0; i < 3; i++) { await sync(); await sleep(500); } mem.error = null; } catch (e) { mem.error = e instanceof Error ? e.message : String(e); }
  });
}

/** Zamanlayıcı ve sayfa okuması: yeterince yeni değilse eşitler; hata durumu ekranda gösterilir */
function deskTick(): Promise<void> {
  return lock(async () => {
    if (Date.now() - mem.syncedAt < SYNC_MS) return;
    try { await load(); if (!ready()) return; if (LIVE && !auto().on && !(mem.tickets ?? []).some((t) => !t.done)) { mem.error = null; mem.feed = null; return; } await sync(); if (auto().on) await ensureBudget(); mem.error = null; } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (m !== mem.error) { console.error(`[orderdesk] ${m}`); errNote(m); }
      mem.error = m;
    }
  });
}

async function deskState(): Promise<DeskState> {
  if (!mem.tickets) await lock(load);
  const E = ENV;
  if (!ready()) return { env: E, configured: false, account: null, error: null, tickets: [], auto: { on: false, cfg: AUTO_DEFAULT, onAt: 0, log: [], feed: null }, quotes: {} };
  await deskTick();
  const a = auto();
  let account: string | null = null;
  try { account = await deskAccount(E); } catch (e) { mem.error = e instanceof Error ? e.message : String(e); }
  const today = session().ymd, balances = await deskBalances().catch(() => null);
  const tickets = mine(mem.tickets ?? []).filter((t) => !t.done || nyParts(t.createdAt).ymd === today).slice(-30);
  return {
    quick: session().rth ? await quickPicks().catch(() => null) : null,
    balances, budget: a.bud?.ymd === today ? { ...a.bud, left: leftNow(a.bud, mem.tickets ?? []) } : null,
    env: E, configured: true, account: account ? `…${account.slice(-4)}` : null, error: mem.error, tickets,
    auto: { on: a.on, cfg: a.cfg, onAt: a.onAt, log: a.log, feed: a.on || a.arm ? mem.feed ?? null : null, arm: a.arm ?? null },
    health: (() => {
      const c = deskCallStats(E), errs = [...(mem.errs ?? []), ...(c.lastErr ? [c.lastErr] : [])].sort((x, y) => y.t - x.t);
      return { at: nowSec(), syncedAt: Math.floor(mem.syncedAt / 1000), calls: { n: c.n, ok: c.ok, avgMs: c.avgMs, maxMs: c.maxMs, lastOkAt: c.lastOkAt }, feed: tradierFeedStatus(), errors: errs.filter((e, i) => errs.findIndex((y) => y.text === e.text) === i).slice(0, 6) };
    })(),
    quotes: await deskQuotes(E, tickets.filter((t) => !t.done).map((t) => t.occ)),
  };
}

/** Düğme işlemi: isteneni yazar, sonra emirler yerleşene kadar birkaç tur eşitler */
function deskAct(sym: string, x: DeskAction): Promise<void> {
  return lock(async () => {
    if (!DESK_SYMBOLS.has(sym)) fail("Emir masası şimdilik yalnız SPY");
    const s = session(), now = nowSec();
    const all = await load();
    if (!deskToken(ENV)) fail("Tradier anahtarı sunucuda tanımlı değil");
    if (LIVE && !LIVE_HOST) fail("Gerçek hesap yalnız canlı sunucuda çalışır");
    if (LIVE && (x.a === "open" || x.a === "auto" || x.a === "arm" || x.a === "disarm" || x.a === "reprice")) fail("Gerçek hesapta elle alış için Elle müdahale düğmelerini kullan");
    if (!LIVE && x.a === "power") fail("Bu düğme yalnız gerçek hesap içindir");
    if (x.a === "open") await open(sym, x, all, s, now);
    else {
      if (x.a === "auto") {
        const a = auto();
        if (x.on) {
          const bad = autoCfgError(x.cfg);
          if (bad) fail(bad);
          const { qty, type, below, wait, after, legs, sl, autoBe, eod, buys, one, budget } = x.cfg;
          a.cfg = { ...(type === "ladder" && buys ? { buys: buys.map((r) => ({ qty: r.qty, off: r.off })) } : {}), ...(one ? { one: true } : {}), ...(budget === false ? { budget: false } : {}), qty, type, below, wait, after, legs: legs.map((l) => ({ qty: l.qty, tp: l.tp.k === "pct" ? { k: "pct", v: l.tp.v } : { k: "none" } })), sl, autoBe: !!autoBe, eod: !!eod };
          // açıkken ayar değişirse açılış anı korunur: o sırada gelen tetik kaçmaz
          const was = a.on;
          if (!was) { a.on = true; a.onAt = now; mem.feed = null; }
          autoNote(`${was ? "Otomasyon ayarı değişti" : "Otomasyon açıldı"}: ${autoText(a.cfg)}`);
        } else if (a.on) { a.on = false; autoNote(all.some((t) => !t.done && t.mirror) ? "Otomasyon kapatıldı: yeni alış yok, açık pozisyon Engine ile birlikte biter" : "Otomasyon kapatıldı"); }
      } else if (x.a === "power") {
        const a = auto();
        if (x.qty != null && (!Number.isInteger(x.qty) || x.qty < 1 || x.qty > LIVE_MAX_QTY)) fail(`Kontrat sayısı 1–${LIVE_MAX_QTY} olmalı`);
        if (x.goal != null && !(SIM_TPS as readonly unknown[]).includes(x.goal)) fail("Geçersiz kâr hedefi");
        if (x.qty != null && x.qty !== a.cfg.qty) { a.cfg = { ...liveCfg(x.qty), goal: a.cfg.goal ?? null }; autoNote(`Kontrat sayısı ${x.qty} (sonraki alıştan geçerli)`); }
        if (x.goal !== undefined && x.goal !== (a.cfg.goal ?? null)) { a.cfg = { ...a.cfg, goal: x.goal }; autoNote(`Kâr hedefi: ${x.goal ? `+%${Math.round(x.goal * 100)}` : "Şef karar verir"} (sonraki alıştan geçerli)`); }
        if (x.on === true && !a.on) {
          await deskAccount("live");
          const b = await readBalance("live"); // hesap okunamıyorsa açılmaz
          a.on = true; a.onAt = now; a.arm = null; a.bud = null; mem.feed = null; mem.error = null;
          autoNote(`GERÇEK HESAP otomasyonu AÇILDI: her işlemde ${a.cfg.qty} kontrat, alış ve satış Şef'te. Kullanılabilir para $${spendable(b).toFixed(2)}`);
          console.log("[orderdesk:live] otomasyon açıldı");
        } else if (x.on === false && a.on) {
          a.on = false;
          const own = all.filter((t) => !t.done);
          for (const t of own) if (!isFinal(t.buy.st)) { t.buy.cancel = true; t.log.push({ t: now, text: "Otomasyon kapatıldı, bekleyen alış iptal ediliyor" }); }
          autoNote(own.length ? "GERÇEK HESAP otomasyonu KAPATILDI: yeni alış yok, açık pozisyon Şef'in planıyla bitirilecek" : "GERÇEK HESAP otomasyonu KAPATILDI");
          console.log("[orderdesk:live] otomasyon kapatıldı");
        }
      } else if (x.a === "buy" || x.a === "add") {
        if (!Number.isInteger(x.qty) || x.qty < 1 || x.qty > LIVE_MAX_QTY) fail(`Kontrat sayısı 1–${LIVE_MAX_QTY} olmalı`);
        const main = x.a === "add" ? all.find((t) => t.id === x.to && !t.done) : null, goal = (main ? main.goal : LIVE ? auto().cfg.goal : null) ?? null;
        const legs = salePlan(x.qty, goal).map((l) => ({ qty: l.qty, tp: l.tp })), own = goal ? { goal } : {};
        if (x.a === "buy") {
          if (!s.rth || s.min >= autoEodMin(s.ymd)) fail("Seans kapalı ya da kapanışa 10 dakikadan az kaldı");
          const p = (await quickPicks())?.[x.side];
          if (!p) fail("Canlı SPY fiyatı okunamadı");
          else if (x.expiry !== p.expiry || !(Math.abs(x.strike - p.strike) <= 2)) fail("Fiyat değişti, düğmedeki yeni kontratla yeniden dene");
          await open(sym, { a: "open", id: x.id, side: x.side, strike: x.strike, expiry: x.expiry, qty: x.qty, type: "market", limit: null, legs, autoBe: false, src: null }, all, s, now, { chief: true, ...own, add: true, auto: { wait: null, after: "cancel", eod: true } });
          autoNote(`Elle alış: ${x.qty}× ${x.side} ${x.strike} (${x.expiry.slice(8)}.${x.expiry.slice(5, 7)}) piyasadan`);
        } else {
          const p = all.find((t) => t.id === x.to && !t.done) ?? fail("Açık pozisyon bulunamadı");
          if (p.chiefOut || p.closing || (p.buy.settled && p.legs.every((l) => l.mkt))) fail("Bu pozisyon kapanıyor, kontrat eklenmez");
          if (s.min >= autoEodMin(s.ymd)) fail("Kapanışa 10 dakikadan az kaldı");
          // eklenen kontrat ayrı fiştir: kendi alış fiyatından aynı satış planı; Şef o işlemi satınca birlikte satılır
          const tp = p.legs.find((l) => !l.mkt && leftOf(l) > 0)?.tp ?? { k: "none" as const };
          await open(sym, { a: "open", id: x.id, side: p.side, strike: p.strike, expiry: p.expiry, qty: x.qty, type: "market", limit: null, legs: p.chief ? legs : [{ qty: x.qty, tp }], autoBe: false, src: p.src }, all, s, now, { chief: p.chief, ...own, add: true, auto: { wait: null, after: "cancel", eod: true, ...(p.auto?.t0 ? { t0: p.auto.t0 } : {}) } });
          autoNote(`Elle eklendi: ${x.qty}× ${p.side} ${p.strike} piyasadan`);
        }
      } else if (x.a === "half") {
        let k = 0;
        for (const t of all) {
          const free = t.done || !t.buy.settled ? 0 : t.legs.reduce((a, l) => a + (l.mkt ? 0 : leftOf(l)), 0), n = free > 1 ? sellN(t, Math.floor(free / 2)) : 0;
          if (!n) continue;
          k += n; t.man ??= "çıkış";
          if (pendingRungs(t).length) t.buy.cancel = true;
          t.log.push({ t: now, text: `Yarısını kapat: ${n} kontrat piyasadan satılıyor` });
        }
        if (!k) fail("Yarısı satılacak pozisyon yok (en az 2 kontrat gerekir)");
      } else if (x.a === "closeAll") {
        for (const t of all) if (!t.done) closeOne(t, now);
      } else if (x.a === "arm") {
        if (x.side !== "CALL" && x.side !== "PUT") fail("Geçersiz yön");
        if (!(typeof x.strike === "number" && x.strike > 0 && x.strike < 10000) || !/^\d{4}-\d{2}-\d{2}$/.test(x.expiry) || x.expiry < s.ymd) fail("Geçersiz kontrat");
        if (!Number.isInteger(x.qty) || x.qty < 1) fail("Kontrat sayısı en az 1 olmalı");
        if (!Array.isArray(x.legs) || !x.legs.length || !x.legs.every((l) => Number.isInteger(l.qty) && l.qty > 0 && okTarget(l.tp)) || x.legs.reduce((q, l) => q + l.qty, 0) !== x.qty) fail("Kâr al dağılımı kontrat sayısına uymuyor");
        if (!Number.isInteger(x.bar) || x.bar % 300 !== 0 || now < x.bar || now >= x.bar + 300) fail("Erken uyarının 5m mumu kapandı; kurulum yalnız uyarı sürerken yapılır");
        if (!s.rth || s.min >= s.close - 5) fail("Alış emri yalnız seans içinde gönderilir");
        const a = auto();
        a.arm = { side: x.side, strike: x.strike, expiry: x.expiry, qty: x.qty, legs: x.legs.map((l) => ({ qty: l.qty, tp: l.tp })), bar: x.bar, at: now };
        autoNote(`Tetikte al kuruldu · ${nyClock(x.bar + 300)} ${x.side} ${x.strike} (${x.expiry.slice(8)}.${x.expiry.slice(5, 7)}), ${x.qty} kontrat: 5m kapanışında tetik gelirse piyasadan alınır`);
      } else if (x.a === "disarm") {
        const a = auto();
        if (a.arm) { autoNote(`Tetikte al iptal edildi · ${nyClock(a.arm.bar + 300)} ${a.arm.side} ${a.arm.strike}`); a.arm = null; }
      }
      else {
        const t = all.find((y) => y.id === x.id && !y.done) ?? fail("Açık emir bulunamadı");
        const say = (text: string) => t.log.push({ t: now, text });
        const hold = () => { if (!t.buy.settled) fail("Alış emri henüz tamamlanmadı"); };
        const be = async () => {
          const entry = t.buy.avg ?? fail("Alış fiyatı bilinmiyor"), q = (await deskQuotes(envOf(t), [t.occ]))[t.occ];
          if (q?.bid != null && q.bid <= entry) fail(`Alış fiyatı (bid) $${q.bid.toFixed(2)}, girişin altında: stop hemen çalışır`);
          return Math.round(entry * 100) / 100;
        };
        switch (x.a) {
          case "cancelBuy":
            if (isFinal(t.buy.st)) fail("Alış emri zaten kapanmış");
            t.buy.cancel = true; if (t.rungs) t.buy.cancelAt = now; say(t.rungs ? "Bekleyen alış kademelerinin iptali istendi" : "Alış iptali istendi"); break;
          case "reprice": {
            if (t.rungs) fail("Kademeli alışın fiyatı değiştirilemez; bekleyenleri iptal edebilirsin");
            if (isFinal(t.buy.st) || !t.buy.id) fail("Alış emri değiştirilemez durumda");
            if (x.price != null && !okPrice(x.price)) fail("Geçersiz fiyat");
            if (!s.rth) fail("Seans kapalı");
            await repriceBuy(envOf(t), t.buy.id as string, x.price);
            t.type = x.price == null ? "market" : "limit";
            if (x.price != null) t.limit = x.price;
            if (t.auto) t.auto.wait = null;
            t.man = "alış";
            say(x.price == null ? "Alış piyasaya çevrildi" : `Alış limiti $${x.price.toFixed(2)} yapıldı`); break;
          }
          case "sell": {
            hold();
            if (!Number.isInteger(x.qty) || x.qty < 1) fail("Geçersiz adet");
            const stop = x.be ? await be() : null;
            const n = sellN(t, x.qty);
            if (!n) fail("Satılacak kontrat kalmadı");
            t.man ??= "çıkış";
            if (pendingRungs(t).length) t.buy.cancel = true; // satarken yeni alış dolmasın
            if (stop != null) for (const l of t.legs) if (!l.mkt && leftOf(l) > 0) { l.stop = stop; l.soft = null; }
            say(`${n} kontrat için piyasadan satış istendi${stop != null ? `, kalanın stopu alışa ($${stop.toFixed(2)})` : ""}`); break;
          }
          case "be": case "stop": {
            hold();
            if (x.a === "stop" && x.price != null && !okPrice(x.price)) fail("Geçersiz stop");
            const v = x.a === "be" ? await be() : x.price == null ? null : Math.round(x.price * 100) / 100;
            for (const l of t.legs) if (!l.mkt && leftOf(l) > 0) { l.stop = v; l.soft = null; l.err = null; }
            t.man ??= "çıkış";
            say(v == null ? "Stop kaldırıldı" : `Stop $${v.toFixed(2)} yapıldı`); break;
          }
          case "target": {
            const l = t.legs.find((y) => y.id === x.leg && !y.mkt && leftOf(y) > 0) ?? fail("Bu parça kapanmış");
            if (!okTarget(x.tp)) fail("Geçersiz hedef");
            l.tp = x.tp; l.err = null; t.man ??= "çıkış"; say("Kâr al hedefi değiştirildi"); break;
          }
          case "retry": for (const l of t.legs) l.err = null; break;
          case "close": closeOne(t, now); break;
        }
      }
      await save();
    }
    // emirlerin yerleşmesi (iptal → yeni emir) birkaç tur ister; kalanını zamanlayıcı sürdürür
    try { for (let i = 0; i < 4; i++) { await sync(); await sleep(500); } mem.error = null; } catch (e) { mem.error = e instanceof Error ? e.message : String(e); }
  });
}

async function open(sym: string, x: Extract<DeskAction, { a: "open" }>, all: Ticket[], s: ReturnType<typeof session>, now: number, { checked, ...extra }: Pick<Ticket, "sl" | "auto" | "chief" | "add" | "goal" | "trend" | "mirror"> & { /** gerçek para ön kontrolü yapıldı (fitLive) */ checked?: boolean } = {}): Promise<void> {
  if (!/^[a-z0-9]{8,24}$/.test(x.id)) fail("Geçersiz emir kimliği");
  if (all.some((t) => t.id === x.id)) return; // aynı düğmeye iki kez basıldı
  if (x.side !== "CALL" && x.side !== "PUT") fail("Geçersiz yön");
  if (!(typeof x.strike === "number" && x.strike > 0 && x.strike < 10000) || !/^\d{4}-\d{2}-\d{2}$/.test(x.expiry) || x.expiry < s.ymd) fail("Geçersiz kontrat");
  if (!Number.isInteger(x.qty) || x.qty < 1) fail("Kontrat sayısı en az 1 olmalı");
  if (x.type !== "limit" && x.type !== "market") fail("Geçersiz emir türü");
  if (x.type === "limit" && !okPrice(x.limit)) fail("Geçersiz limit fiyatı");
  if (!Array.isArray(x.legs) || !x.legs.length || !x.legs.every((l) => Number.isInteger(l.qty) && l.qty > 0 && okTarget(l.tp)) || x.legs.reduce((a, l) => a + l.qty, 0) !== x.qty) fail("Kâr al dağılımı kontrat sayısına uymuyor");
  if (!s.rth || s.min >= s.close - 5) fail(s.close < 960 ? "Erken kapanış günü: alış emri yalnız 09:30–12:55 ET arasında gönderilir" : "Alış emri yalnız 09:30–15:55 ET arasında gönderilir");
  if (x.buys && (x.type !== "limit" || !Array.isArray(x.buys) || !x.buys.length || x.buys.length > DESK_MAX_RUNGS || !x.buys.every((r) => Number.isInteger(r?.qty) && r.qty > 0 && (r.limit === null || okPrice(r.limit))) || x.buys.reduce((a, r) => a + r.qty, 0) !== x.qty)) fail("Alış kademeleri kontrat sayısına uymuyor");
  const occ = occSymbol(sym, x.expiry, x.side, x.strike);
  const limit = x.type === "limit" ? Math.round((x.limit as number) * 100) / 100 : null;
  const est = limit ?? (await deskQuotes(ENV, [occ]))[occ]?.ask ?? null;
  if (est == null) fail("Kontratın fiyatı okunamadı; limit emir kullan");
  if (LIVE && !checked) {
    // GERÇEK PARA: hesaptaki nakit ve Tradier ön kontrolü geçmeden emir yok
    const have = spendable(await readBalance("live")), r = await previewBuy("live", sym, occ, x.qty, limit);
    if ("rejected" in r) fail(`Tradier ön kontrolü reddetti: ${r.rejected}`);
    else if (r.cost > have) fail(`Tutar komisyonla $${r.cost.toFixed(2)}, gerçek hesapta $${have.toFixed(2)} var`);
  }
  const t: Ticket = {
    id: x.id, env: ENV, sym, side: x.side, strike: x.strike, expiry: x.expiry, occ, createdAt: now, src: typeof x.src === "string" ? x.src.slice(0, 80) : null,
    qty: x.qty, type: x.type, limit, autoBe: !!x.autoBe, ...extra,
    buy: { id: null, tag: `${x.id}-b`, at: now, st: "pending", filled: 0, avg: null, err: null, cancel: false, cancelAt: null, settled: false },
    ...(x.buys ? { plan: x.legs.map((l) => ({ qty: l.qty, tp: l.tp })), rungs: x.buys.map((r, i) => { const px = r.limit == null ? null : Math.round(r.limit * 100) / 100; return { qty: r.qty, limit: px, limit0: px, id: null, tag: `${x.id}-b${i + 1}`, at: now, st: "pending" as const, filled: 0, avg: null, err: null, cancelAt: null }; }) } : {}),
    legs: x.buys ? [] : x.legs.map((l, i) => ({ id: i + 1, qty: l.qty, tp: l.tp, stop: null, mkt: false, ord: null, fills: [], err: null, n: 0 })),
    log: [{ t: now, text: `${extra.add ? "Elle alış" : extra.auto ? "Otomatik alış" : "Alış"} gönderildi: ${x.qty} kontrat ${x.buys ? `kademeli (${x.buys.map((r) => `${r.qty}× ${r.limit != null ? `$${r.limit.toFixed(2)}` : "piyasa"}`).join(", ")})` : limit != null ? `limit $${limit.toFixed(2)}` : "piyasa"}` }], done: false,
  };
  all.push(t);
  // önce kayıt, sonra emir: kayıt yazılamazsa emir gönderilmez
  try { await save(); } catch (e) { const i = all.indexOf(t); if (i >= 0) all.splice(i, 1); throw e; }
  if (t.rungs) {
    // kademeler ayrı emir; biri reddedilirse diğerleri sürer, hiçbiri kabul edilmezse fiş kapanır
    for (const g of t.rungs) {
      const r = await placeRung(t, g);
      if ("id" in r) g.id = r.id;
      else if (!("unknown" in r)) { g.st = "rejected"; g.err = "rejected" in r ? r.rejected : r.retry; t.log.push({ t: now, text: `Alış kademesi reddedildi (${g.limit != null ? `$${g.limit.toFixed(2)}` : "piyasa"}): ${g.err}` }); }
    }
    if (t.rungs.every((g) => g.st === "rejected")) {
      t.buy.st = "rejected"; t.buy.err = t.rungs[0].err; t.buy.settled = true; t.done = true;
      await save();
      throw new Error(`Tradier reddetti: ${t.buy.err}`);
    }
    await save();
    return;
  }
  const r = await placeBuy(t);
  if ("id" in r) t.buy.id = r.id;
  else if (!("unknown" in r)) {
    const why = "rejected" in r ? r.rejected : r.retry;
    t.buy.st = "rejected"; t.buy.err = why; t.buy.settled = true; t.legs = []; t.done = true;
    t.log.push({ t: now, text: `Alış reddedildi: ${why}` });
    await save();
    throw new Error(`Tradier reddetti: ${why}`);
  }
  await save();
}

/** raporlar: geçmiş + bugünün fişleri (Tradier'a istek göndermez) */
async function deskReport(): Promise<{ configured: boolean; on: boolean; qty: number | null; trades: LTrade[] }> {
  if (!mem.tickets) await lock(load);
  const cur = mine(mem.tickets ?? []).filter((t) => !mem.hist.some((x) => x.id === t.id)).map((t) => ticketTrade(t, nyParts(t.createdAt).ymd));
  return { configured: ready(), on: auto().on, qty: auto().cfg.qty, trades: [...mem.hist, ...cur] };
}
return { env: ENV, ready, autoPending, armBuy, armDrop, autoFeed, autoExit, autoTrend, autoMirror, autoPass, autoBuy, deskTick, deskState, deskAct, deskReport, setHold: (f: ChiefHold) => { mem.hold = f; } };
}
export type OrderDeskSide = ReturnType<typeof makeDesk>;
export const desks: Record<DeskEnv, OrderDeskSide> = { sandbox: makeDesk("sandbox"), live: makeDesk("live") };
