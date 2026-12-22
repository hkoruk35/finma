/**
 * Tradier EMİR istemcisi (sunucu tarafı) — YALNIZ SANDBOX (sanal para). Adres bilerek sabit: gerçek hesaba geçiş ortam
 * değişkeniyle değil, kullanıcı onayıyla yapılacak ayrı bir kod değişikliğiyle olur. Piyasa verisi istemcisi ayrı: tradier.ts.
 *
 * Anahtar: `TRADIER_SANDBOX_TOKEN` (sandbox anahtarı; canlı anahtar burada 401 alır). Hesap numarası profilden okunur,
 * birden çok hesap varsa `TRADIER_SANDBOX_ACCOUNT` ile seçilir.
 * Belgeler: docs.tradier.com — sandbox verisi 15 dk gecikmeli, dolumlar bu veriye göre.
 */

import type { Broker, DeskQuote, FillWhy, LegSpec, OrdStatus, OrdView, PlaceResult, Rung, Ticket } from "./orderDesk";

const HOST = "https://sandbox.tradier.com";

const list = <T>(v: T | T[] | null | undefined | string): T[] => (Array.isArray(v) ? v : v && typeof v === "object" ? [v as T] : []);
const num = (v: unknown) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

export const deskToken = () => process.env.TRADIER_SANDBOX_TOKEN?.trim() || null;

interface Reply { ok: boolean; status: number; body: Record<string, unknown> | null; text: string }

/** v3.57: son çağrıların süresi ve sonucu (emir iletimi sağlığı) */
const calls: { at: number; ms: number; ok: boolean }[] = [];
let callErr: { t: number; text: string } | null = null;
export function deskCallStats() {
  const ok = calls.filter((c) => c.ok), ms = ok.map((c) => c.ms);
  return {
    n: calls.length, ok: ok.length, avgMs: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : null,
    maxMs: ms.length ? Math.max(...ms) : null, lastOkAt: ok.at(-1)?.at ?? null, lastErr: callErr,
  };
}
const track = (t0: number, ok: boolean, text?: string) => {
  calls.push({ at: Math.floor(Date.now() / 1000), ms: Date.now() - t0, ok });
  if (calls.length > 40) calls.splice(0, calls.length - 40);
  if (!ok && text) callErr = { t: Math.floor(Date.now() / 1000), text: text.slice(0, 200) };
};

async function call(method: "GET" | "POST" | "PUT" | "DELETE", path: string, form?: Record<string, string>): Promise<Reply> {
  const t0 = Date.now(), where = `${method} ${path.split("?")[0].replace(/\/accounts\/[^/]+/, "/accounts/…").replace(/\/\d+/g, "/…")}`;
  let r: Reply;
  try { r = await callRaw(method, path, form); } catch (e) { track(t0, false, `${where}: ${e instanceof Error ? e.message : String(e)}`); throw e; }
  const err = errorOf(r);
  track(t0, r.ok, err ? `${where}: ${err}` : undefined);
  return r;
}

async function callRaw(method: "GET" | "POST" | "PUT" | "DELETE", path: string, form?: Record<string, string>): Promise<Reply> {
  const token = deskToken();
  if (!token) throw new Error("Sandbox anahtarı tanımlı değil");
  const res = await fetch(`${HOST}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  let body: Reply["body"] = null;
  try { body = JSON.parse(text) as Record<string, unknown>; } catch { /* düz metin hata */ }
  return { ok: res.ok, status: res.status, body, text };
}

function errorOf(r: Reply): string | null {
  const e = (r.body?.errors as { error?: string | string[] } | undefined)?.error ?? (r.body?.fault as { faultstring?: string } | undefined)?.faultstring;
  if (e) return (Array.isArray(e) ? e.join(" · ") : e).slice(0, 300);
  if (r.ok) return null;
  return r.status === 401 ? "Sandbox anahtarı reddedildi (401)" : `Tradier HTTP ${r.status}${r.body ? "" : ` ${r.text.slice(0, 120)}`}`;
}

async function need(method: "GET" | "PUT", path: string, form?: Record<string, string>): Promise<Record<string, unknown>> {
  const r = await call(method, path, form), err = errorOf(r);
  if (err) throw new Error(err);
  return r.body ?? {};
}

let account: { token: string; id: string } | null = null;

export async function deskAccount(): Promise<string> {
  const token = deskToken();
  if (account && account.token === token) return account.id;
  const j = await need("GET", "/v1/user/profile");
  const all = list((j.profile as { account?: Record<string, unknown> | Record<string, unknown>[] } | undefined)?.account);
  const wanted = process.env.TRADIER_SANDBOX_ACCOUNT?.trim();
  const a = wanted ? all.find((x) => String(x.account_number) === wanted) : all.find((x) => x.status === "active") ?? all[0];
  if (!a?.account_number || !token) throw new Error("Sandbox hesabı bulunamadı");
  account = { token, id: String(a.account_number) };
  return account.id;
}

const STATUS: Record<string, OrdStatus> = { pending: "pending", filled: "filled", canceled: "canceled", cancelled: "canceled", expired: "expired", rejected: "rejected", error: "rejected" };
const statusOf = (v: unknown): OrdStatus => STATUS[String(v).toLowerCase()] ?? "open";
const done = (s: OrdStatus) => s !== "open" && s !== "pending";
const whyOf = (type: unknown): FillWhy => (type === "limit" ? "kâr al" : type === "market" ? "piyasa" : "stop");

/** Tradier emri → OrdView; OCO'da sonuç alt emirlerden toplanır */
export function viewOf(o: Record<string, unknown>): OrdView {
  const legs = list(o.leg as Record<string, unknown> | Record<string, unknown>[] | null);
  const base = { id: String(o.id), tag: o.tag != null ? String(o.tag) : null };
  const reason = [o, ...legs].map((x) => x.reason_description).find((x) => typeof x === "string" && x) as string | undefined;
  if (!legs.length) return { ...base, status: statusOf(o.status), exec: num(o.exec_quantity) ?? 0, avg: num(o.avg_fill_price) || null, why: whyOf(o.type), reason: reason ?? null };
  const ex = legs.filter((l) => (num(l.exec_quantity) ?? 0) > 0);
  const exec = ex.reduce((a, l) => a + (num(l.exec_quantity) ?? 0), 0);
  const avg = exec ? ex.reduce((a, l) => a + (num(l.exec_quantity) ?? 0) * (num(l.avg_fill_price) ?? 0), 0) / exec : null;
  const st = legs.map((l) => statusOf(l.status)), parent = statusOf(o.status);
  const status: OrdStatus = st.includes("filled") ? (st.every(done) || done(parent) ? "filled" : "open")
    : st.every(done) ? (st.includes("rejected") ? "rejected" : st[0]) : done(parent) ? parent : "open";
  return { ...base, status, exec, avg, why: ex.length ? whyOf(ex[0].type) : "kâr al", reason: reason ?? null };
}

/** Bugünün emirleri; `ids` içinde olup listede bulunmayanlar tek tek sorulur. Okunamazsa hata fırlatır (karar verilmez). */
export async function deskOrders(ids: string[]): Promise<OrdView[]> {
  const acc = await deskAccount();
  const j = await need("GET", `/v1/accounts/${acc}/orders?includeTags=true&limit=1000`);
  const out = list((j.orders as { order?: Record<string, unknown> | Record<string, unknown>[] } | string | null) as { order?: Record<string, unknown> | Record<string, unknown>[] })
    .flatMap((x) => list(x.order)).map(viewOf);
  const have = new Set(out.map((o) => o.id));
  for (const id of ids.filter((x) => !have.has(x)).slice(0, 5)) {
    const r = await call("GET", `/v1/accounts/${acc}/orders/${encodeURIComponent(id)}?includeTags=true`);
    const o = r.body?.order;
    if (r.ok && o && typeof o === "object") out.push(viewOf(o as Record<string, unknown>));
  }
  return out;
}

async function place(form: Record<string, string>): Promise<PlaceResult> {
  let r: Reply;
  const acc = await deskAccount();
  try { r = await call("POST", `/v1/accounts/${acc}/orders`, form); } catch { return { unknown: true }; }
  if (r.status >= 500) return { unknown: true };
  const err = errorOf(r);
  if (err) return /quota/i.test(err + r.text) ? { retry: err } : { rejected: err };
  const id = (r.body?.order as { id?: unknown } | undefined)?.id;
  return id != null ? { id: String(id) } : { unknown: true };
}

export const placeBuy = (t: Ticket): Promise<PlaceResult> => place({
  class: "option", symbol: t.sym, option_symbol: t.occ, side: "buy_to_open", quantity: String(t.qty), type: t.type, duration: "day",
  ...(t.type === "limit" ? { price: (t.limit as number).toFixed(2) } : {}), tag: t.buy.tag,
});

/** v3.55: tek alış kademesi */
export const placeRung = (t: Ticket, r: Rung): Promise<PlaceResult> => place({
  class: "option", symbol: t.sym, option_symbol: t.occ, side: "buy_to_open", quantity: String(r.qty), type: r.limit != null ? "limit" : "market", duration: "day",
  ...(r.limit != null ? { price: r.limit.toFixed(2) } : {}), tag: r.tag,
});

/** Bekleyen alışın fiyatını değiştirir; price null → piyasa */
export async function repriceBuy(id: string, price: number | null): Promise<void> {
  const acc = await deskAccount();
  await need("PUT", `/v1/accounts/${acc}/orders/${encodeURIComponent(id)}`, price == null ? { type: "market", duration: "day" } : { type: "limit", duration: "day", price: price.toFixed(2) });
}

export const broker: Broker = {
  sell(t: Ticket, s: LegSpec, tag: string) {
    const one = { class: "option", symbol: t.sym, option_symbol: t.occ, side: "sell_to_close", quantity: String(s.qty), duration: "day", tag };
    if (s.mkt) return place({ ...one, type: "market" });
    if (s.tp != null && s.stop != null) {
      const form: Record<string, string> = { class: "oco", duration: "day", tag };
      [{ type: "limit", price: s.tp.toFixed(2) }, { type: "stop", stop: s.stop.toFixed(2) }].forEach((x, i) => {
        Object.entries({ symbol: t.sym, option_symbol: t.occ, side: "sell_to_close", quantity: String(s.qty), ...x }).forEach(([k, v]) => { form[`${k}[${i}]`] = v; });
      });
      return place(form);
    }
    return s.tp != null ? place({ ...one, type: "limit", price: s.tp.toFixed(2) }) : place({ ...one, type: "stop", stop: (s.stop as number).toFixed(2) });
  },
  async cancel(id: string) {
    try {
      const acc = await deskAccount();
      const r = await call("DELETE", `/v1/accounts/${acc}/orders/${encodeURIComponent(id)}`);
      return !errorOf(r);
    } catch { return false; }
  },
};

let quoteCache: { key: string; at: number; value: Record<string, DeskQuote> } | null = null;

/** Sandbox fiyatları (15 dk gecikmeli) — dolumlar bunlardan; 5 sn önbellek. Okunamazsa boş. */
export async function deskQuotes(occ: string[]): Promise<Record<string, DeskQuote>> {
  const key = [...new Set(occ)].sort().join(",");
  if (!key) return {};
  if (quoteCache && quoteCache.key === key && Date.now() - quoteCache.at < 5000) return quoteCache.value;
  try {
    const j = await need("GET", `/v1/markets/quotes?${new URLSearchParams({ symbols: key })}`);
    const value: Record<string, DeskQuote> = {};
    for (const q of list((j.quotes as { quote?: Record<string, unknown> | Record<string, unknown>[] } | undefined)?.quote)) value[String(q.symbol)] = { bid: num(q.bid), ask: num(q.ask), last: num(q.last) };
    quoteCache = { key, at: Date.now(), value };
    return value;
  } catch { return quoteCache?.key === key ? quoteCache.value : {}; }
}
