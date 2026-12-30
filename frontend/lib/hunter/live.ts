/**
 * HUNTER → Tradier GERÇEK HESAP bağlantısı. Yalnız Hunter ayarı "live" iken çağrılır (store.ts; v2.4: kullanıcı istediği an bağlar ve kapatır, onay "GERÇEK PARA").
 * Emir yaşam döngüsü yeniden yazılmadı: emir masasının sınanmış çekirdeği (orderDesk.stepTicket) kullanılır — alış limit (o anki satıcı
 * fiyatı), dolunca Tradier'da hedef emri; stop yok (v3.2: 15m yön dönünce sunucu satar), erken çıkışta hedef iptal → piyasadan satış. Fişler Hunter kaydındadır, SPY emir masasına karışmaz.
 */
import { checkSoft, isFinal, leftOf, stepTicket, type OrdView, type Ticket } from "../spyengine/orderDesk";
import { readBalance, spendable } from "../spyengine/tradierBalance";
import { brokerOf, deskOrders, placeBuy, previewBuy } from "../spyengine/tradierTrade";
import { tpOf, type ExitWhy, type HTrade } from "./engine";

/** alış bu sürede dolmazsa iptal (fiyat kaçtı) */
const FILL_SEC = 20;

export async function liveBuy(t: HTrade, now: number, add: (k: Ticket) => Promise<void>): Promise<string | null> {
  const limit = t.ask0, have = spendable(await readBalance("live")), r = await previewBuy("live", t.sym, t.occ, t.qty, limit);
  if ("rejected" in r) return `Tradier ön kontrolü reddetti: ${r.rejected}`;
  if (r.cost > have) return `tutar $${r.cost.toFixed(2)}, hesapta $${have.toFixed(2)} var`;
  const k: Ticket = {
    id: t.id, env: "live", sym: t.sym, side: t.side, strike: t.strike, expiry: t.expiry, occ: t.occ, createdAt: now, src: "hunter",
    qty: t.qty, type: "limit", limit, autoBe: false, sl: null,
    buy: { id: null, tag: `${t.id}-b`, at: now, st: "pending", filled: 0, avg: null, err: null, cancel: false, cancelAt: null, settled: false },
    legs: [{ id: 1, qty: t.qty, tp: { k: "pct", v: tpOf(t) }, stop: null, mkt: false, ord: null, fills: [], err: null, n: 0 }],
    log: [], done: false,
  };
  await add(k); // önce kayıt, sonra emir
  const p = await placeBuy(k);
  if ("id" in p) k.buy.id = p.id;
  else if (!("unknown" in p)) { k.buy.st = "rejected"; k.buy.settled = true; k.legs = []; k.done = true; return `Tradier reddetti: ${"rejected" in p ? p.rejected : p.retry}`; }
  return null;
}

/** erken çıkış isteği: OCO iptal edilip piyasadan satılır; henüz dolmamış alış iptal edilir */
export function liveClose(k: Ticket): void {
  if (!isFinal(k.buy.st)) k.buy.cancel = true;
  for (const l of k.legs) if (!l.mkt) { l.mkt = true; l.err = null; }
}

/** Açık fişlerin Tradier'daki emirleri (tek okuma) */
export const liveOrders = (ks: Ticket[]): Promise<OrdView[]> =>
  deskOrders("live", ks.flatMap((k) => [isFinal(k.buy.st) ? null : k.buy.id, ...k.legs.map((l) => l.ord?.id ?? null)]).filter((x): x is string => !!x));

export async function liveStep(k: Ticket, orders: OrdView[], bid: number | null, now: number, rth: boolean, save: () => Promise<void>): Promise<boolean> {
  let ch = false;
  if (!isFinal(k.buy.st) && !k.buy.cancel && now - k.buy.at > FILL_SEC) { k.buy.cancel = true; ch = true; }
  // insan beklemez: reddedilen satış 15 sn sonra yeniden denenir
  for (const l of k.legs) if (l.err && leftOf(l) > 0 && now - (k.log.at(-1)?.t ?? 0) > 15) { l.err = null; l.mkt = true; ch = true; }
  ch = checkSoft(k, bid, now) || ch;
  return (await stepTicket(k, orders, brokerOf("live"), { now, rth, expired: false, save })) || ch;
}

/** kapanan fişin ortalama satış fiyatı ve nedeni */
export function liveResult(k: Ticket, asked: ExitWhy | null): { px: number; why: ExitWhy } | null {
  const f = k.legs.flatMap((l) => l.fills), n = f.reduce((a, x) => a + x.qty, 0);
  if (!n) return null;
  const last = f[f.length - 1].why;
  return { px: f.reduce((a, x) => a + x.px * x.qty, 0) / n, why: last === "kâr al" ? "TP" : last === "stop" ? "STOP" : asked ?? "STOP" };
}
