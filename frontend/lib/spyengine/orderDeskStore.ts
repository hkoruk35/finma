/**
 * Emir masası deposu ve işlemleri (sunucu tarafı, yalnız Tradier sandbox). Fişler shared_store `tradierdesk:sandbox` altında;
 * süreç içinde tek kopya ve tek sıra (aynı anda iki işlem aynı fişe dokunamaz). Çekirdek kurallar: orderDesk.ts.
 * Yerel çalıştırma ayrı anahtar kullanır — sunucuyla aynı fişi iki süreç yönetmesin.
 */

import { supabaseAdmin } from "@/lib/supabase-admin";
import { nyParts } from "./core";
import {
  DESK_MAX_COST, DESK_MAX_OPEN, DESK_MAX_QTY, isFinal, leftOf, sellN, stepTicket, type DeskAction, type DeskState, type Target, type Ticket,
} from "./orderDesk";
import { occSymbol } from "./tradier";
import { broker, deskAccount, deskOrders, deskQuotes, deskToken, placeBuy, repriceBuy } from "./tradierTrade";

const KEY = process.platform === "linux" ? "tradierdesk:sandbox" : "tradierdesk:sandbox:local";
const KEEP = 100;
/** iki okuma arası en az süre (sandbox dakikalık kotası) */
const SYNC_MS = 3500;
export const DESK_SYMBOLS: ReadonlySet<string> = new Set(["SPY"]);

interface Mem { tickets: Ticket[] | null; chain: Promise<unknown>; syncedAt: number; error: string | null }
const G = globalThis as typeof globalThis & { __orderDesk?: Mem };
const mem = (G.__orderDesk ??= { tickets: null, chain: Promise.resolve(), syncedAt: 0, error: null });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nowSec = () => Math.floor(Date.now() / 1000);

function lock<T>(fn: () => Promise<T>): Promise<T> {
  const p = mem.chain.then(fn, fn);
  mem.chain = p.catch(() => undefined);
  return p;
}

async function load(): Promise<Ticket[]> {
  if (mem.tickets) return mem.tickets;
  const { data, error } = await supabaseAdmin.from("shared_store").select("value").eq("key", KEY).maybeSingle();
  if (error) throw new Error(`Emir kaydı okunamadı: ${error.message}`);
  mem.tickets = (data?.value as { tickets?: Ticket[] } | undefined)?.tickets ?? [];
  return mem.tickets;
}

async function save(): Promise<void> {
  const all = mem.tickets ?? [];
  // açık fişler asla düşmez
  const drop = new Set(all.filter((t) => t.done).slice(0, Math.max(0, all.length - KEEP)).map((t) => t.id));
  mem.tickets = all.filter((t) => !drop.has(t.id));
  const { error } = await supabaseAdmin.from("shared_store").upsert({ key: KEY, value: { tickets: mem.tickets, updatedAt: new Date().toISOString() } }, { onConflict: "key" });
  if (error) throw new Error(`Emir kaydı yazılamadı: ${error.message}`);
}

const session = () => {
  const n = nyParts(nowSec());
  return { ymd: n.ymd, min: n.minutes, rth: n.weekday >= 1 && n.weekday <= 5 && n.minutes >= 570 && n.minutes < 960 };
};

/** Açık fişleri Tradier'la eşitler (kilit içinde çağrılır) */
async function sync(): Promise<void> {
  const active = (await load()).filter((t) => !t.done);
  mem.syncedAt = Date.now();
  if (!active.length) return;
  const ids = active.flatMap((t) => [isFinal(t.buy.st) ? null : t.buy.id, ...t.legs.map((l) => l.ord?.id ?? null)]).filter((x): x is string => !!x);
  const orders = await deskOrders(ids);
  const s = session();
  let changed = false;
  for (const t of active) changed = (await stepTicket(t, orders, broker, { now: nowSec(), rth: s.rth, expired: s.ymd > t.expiry || (s.ymd === t.expiry && s.min >= 975), save })) || changed;
  if (changed) await save();
}

/** Zamanlayıcı ve sayfa okuması: yeterince yeni değilse eşitler; hata durumu ekranda gösterilir */
export function deskTick(): Promise<void> {
  return lock(async () => {
    if (!deskToken() || Date.now() - mem.syncedAt < SYNC_MS) return;
    try { await sync(); mem.error = null; } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (m !== mem.error) console.error(`[orderdesk] ${m}`);
      mem.error = m;
    }
  });
}

export async function deskState(): Promise<DeskState> {
  if (!deskToken()) return { env: "sandbox", configured: false, account: null, error: null, tickets: [], quotes: {} };
  await deskTick();
  let account: string | null = null;
  try { account = await deskAccount(); } catch (e) { mem.error = e instanceof Error ? e.message : String(e); }
  const today = session().ymd;
  const tickets = (mem.tickets ?? []).filter((t) => !t.done || nyParts(t.createdAt).ymd === today).slice(-30);
  return {
    env: "sandbox", configured: true, account: account ? `…${account.slice(-4)}` : null, error: mem.error, tickets,
    quotes: await deskQuotes(tickets.filter((t) => !t.done).map((t) => t.occ)),
  };
}

const okPrice = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0.01 && v <= 1000;
const okTarget = (x: unknown): x is Target => {
  const t = x as Target | null;
  return !!t && (t.k === "none" || (t.k === "pct" && typeof t.v === "number" && t.v >= 0.01 && t.v <= 20) || (t.k === "price" && okPrice(t.v)));
};
const fail = (m: string): never => { throw new Error(m); };

/** Düğme işlemi: isteneni yazar, sonra emirler yerleşene kadar birkaç tur eşitler */
export function deskAct(sym: string, x: DeskAction): Promise<void> {
  return lock(async () => {
    if (!DESK_SYMBOLS.has(sym)) fail("Emir masası şimdilik yalnız SPY");
    if (!deskToken()) fail("Sandbox anahtarı sunucuda tanımlı değil");
    const s = session(), now = nowSec();
    const all = await load();
    if (x.a === "open") await open(sym, x, all, s, now);
    else {
      if (x.a === "closeAll") { for (const t of all) if (!t.done) closeOne(t, now); }
      else {
        const t = all.find((y) => y.id === x.id && !y.done) ?? fail("Açık emir bulunamadı");
        const say = (text: string) => t.log.push({ t: now, text });
        const hold = () => { if (!t.buy.settled) fail("Alış emri henüz tamamlanmadı"); };
        const be = async () => {
          const entry = t.buy.avg ?? fail("Alış fiyatı bilinmiyor"), q = (await deskQuotes([t.occ]))[t.occ];
          if (q?.bid != null && q.bid <= entry) fail(`Alış fiyatı (bid) $${q.bid.toFixed(2)}, girişin altında: stop hemen çalışır`);
          return Math.round(entry * 100) / 100;
        };
        switch (x.a) {
          case "cancelBuy":
            if (isFinal(t.buy.st)) fail("Alış emri zaten kapanmış");
            t.buy.cancel = true; say("Alış iptali istendi"); break;
          case "reprice": {
            if (isFinal(t.buy.st) || !t.buy.id) fail("Alış emri değiştirilemez durumda");
            if (x.price != null && !okPrice(x.price)) fail("Geçersiz fiyat");
            if (!s.rth) fail("Seans kapalı");
            if (x.price != null && x.price * t.qty * 100 > DESK_MAX_COST) fail(`Tutar sınırı $${DESK_MAX_COST}`);
            await repriceBuy(t.buy.id as string, x.price);
            t.type = x.price == null ? "market" : "limit";
            if (x.price != null) t.limit = x.price;
            say(x.price == null ? "Alış piyasaya çevrildi" : `Alış limiti $${x.price.toFixed(2)} yapıldı`); break;
          }
          case "sell": {
            hold();
            if (!Number.isInteger(x.qty) || x.qty < 1) fail("Geçersiz adet");
            const stop = x.be ? await be() : null;
            const n = sellN(t, x.qty);
            if (!n) fail("Satılacak kontrat kalmadı");
            if (stop != null) for (const l of t.legs) if (!l.mkt && leftOf(l) > 0) l.stop = stop;
            say(`${n} kontrat için piyasadan satış istendi${stop != null ? `, kalanın stopu alışa ($${stop.toFixed(2)})` : ""}`); break;
          }
          case "be": case "stop": {
            hold();
            if (x.a === "stop" && x.price != null && !okPrice(x.price)) fail("Geçersiz stop");
            const v = x.a === "be" ? await be() : x.price == null ? null : Math.round(x.price * 100) / 100;
            for (const l of t.legs) if (!l.mkt && leftOf(l) > 0) { l.stop = v; l.err = null; }
            say(v == null ? "Stop kaldırıldı" : `Stop $${v.toFixed(2)} yapıldı`); break;
          }
          case "target": {
            const l = t.legs.find((y) => y.id === x.leg && !y.mkt && leftOf(y) > 0) ?? fail("Bu parça kapanmış");
            if (!okTarget(x.tp)) fail("Geçersiz hedef");
            l.tp = x.tp; l.err = null; say("Kâr al hedefi değiştirildi"); break;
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

function closeOne(t: Ticket, now: number) {
  if (!isFinal(t.buy.st)) t.buy.cancel = true;
  for (const l of t.legs) { l.mkt = true; l.err = null; }
  t.log.push({ t: now, text: "Tümünü kapat istendi" });
}

async function open(sym: string, x: Extract<DeskAction, { a: "open" }>, all: Ticket[], s: ReturnType<typeof session>, now: number): Promise<void> {
  if (!/^[a-z0-9]{8,24}$/.test(x.id)) fail("Geçersiz emir kimliği");
  if (all.some((t) => t.id === x.id)) return; // aynı düğmeye iki kez basıldı
  if (x.side !== "CALL" && x.side !== "PUT") fail("Geçersiz yön");
  if (!(typeof x.strike === "number" && x.strike > 0 && x.strike < 10000) || !/^\d{4}-\d{2}-\d{2}$/.test(x.expiry) || x.expiry < s.ymd) fail("Geçersiz kontrat");
  if (!Number.isInteger(x.qty) || x.qty < 1 || x.qty > DESK_MAX_QTY) fail(`Kontrat sayısı 1–${DESK_MAX_QTY} olmalı`);
  if (x.type !== "limit" && x.type !== "market") fail("Geçersiz emir türü");
  if (x.type === "limit" && !okPrice(x.limit)) fail("Geçersiz limit fiyatı");
  if (!Array.isArray(x.legs) || !x.legs.length || x.legs.length > DESK_MAX_QTY || !x.legs.every((l) => Number.isInteger(l.qty) && l.qty > 0 && okTarget(l.tp)) || x.legs.reduce((a, l) => a + l.qty, 0) !== x.qty) fail("Kâr al dağılımı kontrat sayısına uymuyor");
  if (!s.rth || s.min >= 955) fail("Alış emri yalnız 09:30–15:55 ET arasında gönderilir");
  if (all.filter((t) => !t.done).length >= DESK_MAX_OPEN) fail(`En çok ${DESK_MAX_OPEN} açık emir olabilir`);
  const occ = occSymbol(sym, x.expiry, x.side, x.strike);
  const limit = x.type === "limit" ? Math.round((x.limit as number) * 100) / 100 : null;
  const est = limit ?? (await deskQuotes([occ]))[occ]?.ask ?? null;
  if (est == null) fail("Kontratın fiyatı okunamadı; limit emir kullan");
  if ((est as number) * x.qty * 100 > DESK_MAX_COST) fail(`Tutar $${Math.round((est as number) * x.qty * 100)}, sınır $${DESK_MAX_COST}`);
  const t: Ticket = {
    id: x.id, sym, side: x.side, strike: x.strike, expiry: x.expiry, occ, createdAt: now, src: typeof x.src === "string" ? x.src.slice(0, 80) : null,
    qty: x.qty, type: x.type, limit, autoBe: !!x.autoBe,
    buy: { id: null, tag: `${x.id}-b`, at: now, st: "pending", filled: 0, avg: null, err: null, cancel: false, cancelAt: null, settled: false },
    legs: x.legs.map((l, i) => ({ id: i + 1, qty: l.qty, tp: l.tp, stop: null, mkt: false, ord: null, fills: [], err: null, n: 0 })),
    log: [{ t: now, text: `Alış gönderildi: ${x.qty} kontrat ${limit != null ? `limit $${limit.toFixed(2)}` : "piyasa"}` }], done: false,
  };
  all.push(t);
  // önce kayıt, sonra emir: kayıt yazılamazsa emir gönderilmez
  try { await save(); } catch (e) { mem.tickets = (mem.tickets ?? []).filter((y) => y !== t); throw e; }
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
