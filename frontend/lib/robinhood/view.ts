/**
 * ROBINHOOD sayfasının verisi (sunucu, yalnız okuma). Yalnız sayfa açıkken çalışır; arka planda istek atmaz.
 * SPY Engine, Şef, Hunter ve Tradier'dan tamamen bağımsızdır: onların hiçbir verisini okumaz, değiştirmez.
 */
import { nyDateTimeToEpoch, nyParts, type Bar } from "../spyengine/core";
import { connectedAt, NotConnected } from "./auth";
import { epoch, num, type RhAccount, type RhOption, type RhOrder, type RhStock, type RhView } from "./calc";
import { rhRead } from "./mcp";

type Row = Record<string, unknown>;
interface Slot { at: number; v: unknown; busy: Promise<unknown> | null }
const G = globalThis as typeof globalThis & { __rhView?: { m: Map<string, Slot>; ins: Map<string, Row>; gen: number } };
const M = (G.__rhView ??= { m: new Map(), ins: new Map(), gen: 0 });
export const rhForget = (): void => { M.gen++; M.m.clear(); };

/** ttl saniye önbellek; aynı istek bir kez gider. Hata olursa eldeki son değer (varsa) döner, hata `errs`e yazılır */
async function cached<T>(key: string, ttl: number, errs: Set<string>, f: () => Promise<T>): Promise<T | null> {
  let s = M.m.get(key);
  if (!s) { M.m.set(key, (s = { at: 0, v: null, busy: null })); if (M.m.size > 120) M.m.delete(M.m.keys().next().value as string); }
  const slot = s;
  if (Date.now() - slot.at < ttl * 1000) return slot.v as T;
  try {
    slot.busy ??= f().then((v) => { slot.v = v; slot.at = Date.now(); return v; }).finally(() => { slot.busy = null; });
    return (await slot.busy) as T;
  } catch (e) {
    if (e instanceof NotConnected) throw e;
    errs.add(e instanceof Error ? (e.name === "TimeoutError" ? "Robinhood yanıt vermiyor" : e.message) : String(e));
    return slot.v as T | null;
  }
}
const S = (v: unknown) => (typeof v === "string" ? v : "");

interface Acc extends RhAccount { number: string }
async function accounts(errs: Set<string>): Promise<Acc[]> {
  const v = await cached("acc", 600, errs, () => rhRead<{ accounts: Row[] }>("get_accounts"));
  return (v?.accounts ?? []).filter((a) => !a.deactivated && S(a.account_number)).map((a) => ({
    number: S(a.account_number), id: S(a.account_number).slice(-4), name: S(a.nickname) || (a.is_default ? "Ana hesap" : "Hesap"), type: S(a.type), agentic: a.agentic_allowed === true, options: /[23]$/.test(S(a.option_level)),
  })).sort((a, b) => Number(b.agentic) - Number(a.agentic));
}

async function instruments(ids: string[], errs: Set<string>): Promise<void> {
  const miss = ids.filter((i) => i && !M.ins.has(i));
  if (!miss.length) return;
  // süresi dolan kontrat varsayılan listede gelmez, ayrıca sorulur
  for (const state of ["active", "expired"]) {
    const left = miss.filter((i) => !M.ins.has(i));
    if (!left.length) return;
    const v = await cached(`ins${state}${left.join()}`, 60, errs, () => rhRead<{ instruments: Row[] }>("get_option_instruments", { ids: left.join(","), state }));
    for (const x of v?.instruments ?? []) M.ins.set(S(x.id), x);
  }
}

async function optionRows(number: string, now: number, errs: Set<string>): Promise<{ rows: RhOption[] | null; quoteAt: number | null }> {
  const v = await cached(`pos${number}`, 8, errs, () => rhRead<{ positions: Row[] }>("get_option_positions", { account_number: number, nonzero: true }));
  if (!v) return { rows: null, quoteAt: null };
  const open = v.positions.filter((p) => (num(p.quantity) ?? 0) > 0), ids = [...new Set(open.map((p) => S(p.option_id)))].sort();
  if (!ids.length) return { rows: [], quoteAt: null };
  const chart = ids.slice(0, 10), ymd = nyParts(now).ymd, from = nyDateTimeToEpoch(ymd, 570);
  const [, q, h] = await Promise.all([
    instruments(ids, errs),
    cached(`q${ids.join()}`, 2.5, errs, async () => ({ at: Math.floor(Date.now() / 1000), rows: (await rhRead<{ results: { quote?: Row }[] }>("get_option_quotes", { instrument_ids: ids.slice(0, 20) })).results })),
    now >= from ? cached(`h${ymd}${chart.join()}`, 30, errs, () => rhRead<{ results: { instrument_id: string; bars: Row[] }[] }>("get_option_historicals", { instrument_ids: chart, interval: "minute", start_time: new Date(from * 1000).toISOString() })) : null,
  ]);
  const rows = open.map((p): RhOption => {
    const id = S(p.option_id), i = M.ins.get(id), x = q?.rows.find((r) => S(r.quote?.instrument_id) === id)?.quote, mult = num(p.trade_value_multiplier) ?? 100;
    const bars = (h?.results.find((r) => r.instrument_id === id)?.bars ?? []).filter((b) => !b.interpolated).flatMap((b): Bar[] => {
      const t = epoch(b.begins_at), [open_, high, low, close] = [b.open_price, b.high_price, b.low_price, b.close_price].map(num);
      return t == null || open_ == null || high == null || low == null || close == null ? [] : [{ time: t, open: open_, high, low, close, volume: 0 }];
    });
    return { id, sym: S(p.chain_symbol), side: S(i?.type) === "put" ? "PUT" : "CALL", strike: num(i?.strike_price) ?? 0, expiry: S(p.expiration_date), long: p.type !== "short", qty: num(p.quantity) ?? 0, avg: Math.abs(num(p.average_price) ?? 0) / mult, mult,
      pendingSell: num(p.pending_sell_quantity) ?? 0, openedAt: epoch(p.opened_at), bid: num(x?.bid_price), ask: num(x?.ask_price), mark: num(x?.mark_price), prev: num(x?.previous_close_price), quoteAt: epoch(x?.updated_at), bars };
  });
  return { rows, quoteAt: q?.at ?? null };
}

async function stockRows(number: string, errs: Set<string>): Promise<RhStock[] | null> {
  const v = await cached(`eq${number}`, 20, errs, () => rhRead<{ positions: Row[] }>("get_equity_positions", { account_number: number }));
  if (!v) return null;
  const open = v.positions.filter((p) => (num(p.quantity) ?? 0) !== 0), syms = open.map((p) => S(p.symbol)).filter(Boolean).sort().slice(0, 20);
  const q = syms.length ? await cached(`eqq${syms.join()}`, 5, errs, () => rhRead<{ results: { quote?: Row }[] }>("get_equity_quotes", { symbols: syms })) : null;
  return open.map((p) => {
    const x = q?.results?.find((r) => r.quote?.symbol === p.symbol)?.quote, late = (epoch(x?.venue_last_non_reg_trade_time) ?? 0) > (epoch(x?.venue_last_trade_time) ?? 0); // seans dışı fiyat daha yeniyse o
    return { sym: S(p.symbol), qty: (num(p.quantity) ?? 0), avg: num(p.average_buy_price), px: num(late ? x?.last_non_reg_trade_price : x?.last_trade_price), prev: num(x?.adjusted_previous_close) };
  });
}

function optionOrder(o: Row): RhOrder {
  const legs = (o.legs as Row[] | undefined) ?? [], l = legs[0] ?? {}, ex = legs.length === 1 ? ((l.executions as Row[] | undefined) ?? []) : [], n = ex.reduce((a, x) => a + (num(x.quantity) ?? 0), 0), paid = num(o.processed_premium);
  return { id: S(o.id), optId: legs.length === 1 ? S(l.option_id) : null, t: epoch(o.created_at) ?? 0, sym: S(o.chain_symbol), opt: true, agent: o.agent_initiated === true, buy: legs.length === 1 ? l.side === "buy" : o.direction === "debit",
    name: legs.length === 1 ? `${num(l.strike_price) ?? "?"}${l.option_type === "put" ? "P" : "C"} · ${S(l.expiration_date).slice(5).split("-").reverse().join(".")}` : `${legs.length} bacaklı`,
    state: S(o.state), type: o.trigger === "stop" ? "stop" : S(o.type), qty: num(o.quantity) ?? 0, done: num(o.processed_quantity) ?? 0,
    px: n > 0 ? ex.reduce((a, x) => a + (num(x.price) ?? 0) * (num(x.quantity) ?? 0), 0) / n : num(o.price), filledAt: epoch(ex.at(-1)?.timestamp), usd: paid ? paid : null };
}

export async function rhView(want: string | null, days: number): Promise<RhView> {
  const now = Math.floor(Date.now() / 1000), errs = new Set<string>();
  const empty: RhView = { now, connected: false, connectedAt: null, error: null, accounts: [], acc: null, approval: null, balance: null, day: null, options: null, stocks: null, orders: null, quoteAt: null };
  const at = await connectedAt();
  if (at == null) return empty;
  const gen = M.gen;
  try {
    const list = await accounts(errs), a = list.find((x) => x.id === want) ?? list[0], out: RhView = { ...empty, connected: true, connectedAt: at, accounts: list.map(({ id, name, type, agentic, options }) => ({ id, name, type, agentic, options })), acc: a?.id ?? null };
    if (a) {
      const n = a.number, since = new Date((nyDateTimeToEpoch(nyParts(now).ymd, 0) - (days - 1) * 86400) * 1000).toISOString();
      const [p, r, ap, opt, eq, ord] = await Promise.all([
        cached(`pf${n}`, 10, errs, () => rhRead<Row>("get_portfolio", { account_number: n })),
        cached(`pnl${n}`, 20, errs, () => rhRead<Row>("get_realized_pnl", { account_number: n, span: "day" })),
        a.agentic ? cached(`ap${n}`, 120, errs, () => rhRead<{ setting: Row }>("get_trade_approval_setting", { account_number: n })) : null,
        optionRows(n, now, errs), stockRows(n, errs),
        a.options ? cached(`ord${n}${since}`, days > 1 ? 30 : 8, errs, () => rhRead<{ orders: Row[] }>("get_option_orders", { account_number: n, created_at_gte: since, limit: 200 })) : { orders: [] },
      ]);
      if (p) out.balance = { total: num(p.total_value) ?? 0, cash: num(p.cash) ?? 0, options: num(p.options_value) ?? 0, stocks: num(p.equity_value) ?? 0, power: num((p.buying_power as Row | undefined)?.buying_power) ?? 0 };
      if (r) out.day = { pnl: num(r.total_returns) ?? 0, trades: ((r.data_points as Row[] | undefined) ?? []).reduce((s, x) => s + (num(x.number_of_trades) ?? 0), 0) };
      out.approval = ap ? ap.setting.agent_trades_require_approval === true : null;
      out.options = opt.rows; out.quoteAt = opt.quoteAt; out.stocks = eq; out.orders = ord?.orders.map(optionOrder) ?? null;
    }
    out.error = [...errs][0] ?? null;
    return gen === M.gen ? out : empty; // bu sırada bağlantı kesildiyse eski hesabın verisi gösterilmez
  } catch (e) {
    if (e instanceof NotConnected) return { ...empty, error: e.message };
    throw e;
  }
}
