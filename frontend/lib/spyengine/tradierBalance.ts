/**
 * v3.65 (2026-12-22, kullanıcı talebi) — Tradier hesap bakiyeleri (sunucu tarafı, YALNIZ OKUMA: bu dosyada GET dışında istek yok).
 *  gerçek hesap → api.tradier.com (TRADIER_TOKEN) · sandbox → sandbox.tradier.com (TRADIER_SANDBOX_TOKEN).
 * Piyasa verisi istemcisinden (tradier.ts) ayrı: buradaki bir hata canlı veri akışını duraklatmaz.
 */
import type { AccountBalance, DeskBalances } from "./orderDesk";

const SIDES = {
  live: { host: "https://api.tradier.com", token: () => process.env.TRADIER_TOKEN?.trim(), account: () => process.env.TRADIER_LIVE_ACCOUNT?.trim() },
  sandbox: { host: "https://sandbox.tradier.com", token: () => process.env.TRADIER_SANDBOX_TOKEN?.trim(), account: () => process.env.TRADIER_SANDBOX_ACCOUNT?.trim() },
};
type Side = keyof typeof SIDES;
type Obj = Record<string, unknown>;
const num = (v: unknown) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const ids: Partial<Record<Side, { token: string; id: string }>> = {};

async function get(side: Side, path: string): Promise<Obj> {
  const res = await fetch(`${SIDES[side].host}${path}`, { headers: { Authorization: `Bearer ${SIDES[side].token()}`, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(res.status === 401 ? "anahtar reddedildi (401)" : `HTTP ${res.status}`);
  return (await res.json()) as Obj;
}

/** Yeni alışa ayrılabilecek para: alım gücü, ama hesaptaki nakitten fazla değil (borçla alış yapılmaz) */
export const spendable = (b: AccountBalance) => Math.floor(Math.min(b.power, b.cash) * 100) / 100;

/** Tradier yanıtı → bakiye. Günlük değişim = bugün kapananlar + açık pozisyonlar; para yatırma/çekme sayılmaz. */
export function balanceOf(b: Obj, id: string): AccountBalance {
  const type = String(b.account_type ?? "margin"), part = (b[type] ?? b.margin ?? b.pdt ?? b.cash ?? {}) as Obj;
  const equity = num(b.total_equity) ?? 0, day = (num(b.close_pl) ?? 0) + (num(b.open_pl) ?? 0), base = equity - day;
  const power = type === "cash" ? num(part.cash_available) : num(part.option_buying_power);
  return { account: `…${id.slice(-4)}`, type, equity, power: Math.max(0, power ?? num(b.total_cash) ?? 0), cash: Math.max(0, num(b.total_cash) ?? 0), day, dayPct: base > 0 ? day / base : null };
}

export async function readBalance(side: Side): Promise<AccountBalance> {
  const c = SIDES[side], token = c.token();
  if (!token) throw new Error("anahtar tanımlı değil");
  if (ids[side]?.token !== token) {
    const raw = ((await get(side, "/v1/user/profile")).profile as Obj | undefined)?.account, all = (Array.isArray(raw) ? raw : raw ? [raw] : []) as Obj[];
    const want = c.account(), a = want ? all.find((x) => String(x.account_number) === want) : all.find((x) => x.status === "active") ?? all[0];
    if (!a?.account_number) throw new Error("hesap bulunamadı");
    ids[side] = { token, id: String(a.account_number) };
  }
  const id = (ids[side] as { id: string }).id;
  const b = (await get(side, `/v1/accounts/${encodeURIComponent(id)}/balances`)).balances as Obj | undefined;
  if (!b || typeof b !== "object") throw new Error("bakiye boş döndü");
  return balanceOf(b, id);
}

const TTL_MS = 30_000;
let cache: DeskBalances | null = null, tried = 0, running: Promise<void> | null = null;

/** Gösterim için bakiyeler: 30 sn önbellek, tazeleme arka planda (yalnız ilk okuma beklenir) */
export async function deskBalances(): Promise<DeskBalances | null> {
  if (Date.now() - tried > TTL_MS && !running) {
    tried = Date.now();
    running = (async () => {
      const [l, s] = await Promise.allSettled([readBalance("live"), readBalance("sandbox")]);
      const err = (r: PromiseSettledResult<AccountBalance>) => (r.status === "rejected" ? (r.reason instanceof Error ? r.reason.message : String(r.reason)) : null);
      // okunamayan tarafta son bilinen değer kalır, hata yanında gösterilir
      cache = {
        at: Math.floor(Date.now() / 1000),
        live: l.status === "fulfilled" ? l.value : cache?.live ?? null, liveErr: err(l),
        sandbox: s.status === "fulfilled" ? s.value : cache?.sandbox ?? null, sandboxErr: err(s),
      };
    })().finally(() => { running = null; });
  }
  if (!cache && running) await running;
  return cache;
}
