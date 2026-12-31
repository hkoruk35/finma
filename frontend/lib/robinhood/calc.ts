/** Robinhood sayfasının biçimleri ve hesapları (saf; istemci + sunucu). Emir üretmez. */
import type { Bar } from "../spyengine/core";
import type { OptSide } from "../spyengine/optionPick";

/** id: numaranın son 4 hanesi; tam hesap numarası tarayıcıya gönderilmez */
export interface RhAccount { id: string; name: string; type: string; /** ajan emirlerine açık (Agentic) hesap */ agentic: boolean; options: boolean }
export interface RhBalance { total: number; cash: number; options: number; stocks: number; power: number }
export interface RhOption { id: string; sym: string; side: OptSide; strike: number; expiry: string; long: boolean; qty: number; /** pay başına ortalama maliyet */ avg: number; mult: number; pendingSell: number; openedAt: number | null; bid: number | null; ask: number | null; mark: number | null; prev: number | null; quoteAt: number | null; bars: Bar[] }
export interface RhStock { sym: string; qty: number; /** Robinhood henüz hesaplamadıysa null */ avg: number | null; px: number | null; prev: number | null }
export interface RhOrder { id: string; /** tek bacaklı emirde kontrat */ optId: string | null; t: number; sym: string; name: string; buy: boolean; opt: boolean; state: string; type: string; qty: number; done: number; /** gerçekleşen ortalama fiyat, yoksa limit */ px: number | null; filledAt: number | null; usd: number | null; agent: boolean }
export interface RhView {
  now: number; connected: boolean; connectedAt: number | null; error: string | null;
  accounts: RhAccount[]; acc: string | null; approval: boolean | null;
  balance: RhBalance | null; day: { pnl: number; trades: number } | null; options: RhOption[] | null; stocks: RhStock[] | null; orders: RhOrder[] | null;
  /** son başarılı fiyat okuması */ quoteAt: number | null;
}
export const num = (v: unknown): number | null => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
export const epoch = (v: unknown): number | null => { const t = typeof v === "string" ? Date.parse(v) : NaN; return Number.isFinite(t) ? Math.floor(t / 1000) : null; };

/** açık kâr/zarar ($ ve oran), Robinhood'un işaret fiyatıyla */
export function openPnl(p: { qty: number; avg: number | null; long?: boolean; mult?: number }, px: number | null): { usd: number; pct: number | null } | null {
  if (px == null || p.avg == null) return null;
  const d = (px - p.avg) * (p.long === false ? -1 : 1);
  return { usd: d * p.qty * (p.mult ?? 1), pct: p.avg > 0 ? d / p.avg : null };
}
export const STATES: Record<string, string> = { queued: "sırada", unconfirmed: "gönderildi", confirmed: "bekliyor", partially_filled: "kısmen doldu", filled: "doldu", rejected: "reddedildi", cancelled: "iptal", canceled: "iptal", failed: "başarısız", voided: "geçersiz", pending_cancelled: "iptal ediliyor" };
export const isOpenOrder = (s: string) => ["queued", "unconfirmed", "confirmed", "partially_filled", "pending_cancelled"].includes(s);
