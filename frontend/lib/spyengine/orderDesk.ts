/**
 * v3.42 (2026-12-16, kullanıcı talebi) — EMİR MASASI çekirdeği (saf, izomorfik): alış emri + kademeli kâr al + stop.
 *
 * Fiş (Ticket) = tek alış emri ve onun çıkış parçaları (Leg). Parça "isteneni" tutar (adet, kâr al, stop, piyasadan sat);
 * `stepTicket` her turda Tradier'daki gerçek emirlerle karşılaştırır ve farkı tek adım kapatır:
 *   yanlış emir açık → iptal et · iptal görüldü → doğru emri koy · doldu → parçayı kapat.
 * Düğmeler yalnız isteneni değiştirir; emirleri her zaman bu döngü gönderir (tek yol, yarış durumu yok).
 *
 * Güvenceler:
 *  · Emir kimliği gönderilmeden ÖNCE kaydedilir (etiket); yanıt gelmezse emir etiketinden bulunur. Belirsiz alış tekrar gönderilmez.
 *  · Satışların toplamı eldeki adedi aşamaz (dolan − satılan − açık satış emirleri).
 *  · Kâr al + stop birlikteyse OCO (biri dolunca diğeri iptal). Stop reddedilirse kâr al emri geri konur.
 *  · Reddedilen ya da dışarıdan iptal edilen emir kendiliğinden tekrarlanmaz; kullanıcı "yeniden dene" der.
 */

import type { OptSide } from "./optionPick";

export type Target = { k: "pct"; v: number } | { k: "price"; v: number } | { k: "none" };
export type OrdStatus = "pending" | "open" | "filled" | "canceled" | "expired" | "rejected";
export type FillWhy = "kâr al" | "stop" | "piyasa";

/** Tradier'daki bir emrin sadeleştirilmiş hâli */
export interface OrdView { id: string; tag: string | null; status: OrdStatus; exec: number; avg: number | null; why: FillWhy; reason: string | null }

export interface LegOrder { id: string | null; tag: string; qty: number; tp: number | null; stop: number | null; mkt: boolean; at: number; exec: number; cancelAt: number | null }
export interface Leg {
  id: number;
  qty: number;
  tp: Target;
  stop: number | null;
  /** piyasadan sat istendi */
  mkt: boolean;
  ord: LegOrder | null;
  fills: { qty: number; px: number; t: number; why: FillWhy }[];
  /** kullanıcı bakana kadar bekler (red, dışarıdan iptal) */
  err: string | null;
  /** etiket sayacı */
  n: number;
}

export interface Ticket {
  id: string;
  sym: string;
  side: OptSide;
  strike: number;
  expiry: string;
  occ: string;
  createdAt: number;
  /** bağlı motor işlemi (varsa) */
  src: string | null;
  qty: number;
  type: "limit" | "market";
  limit: number | null;
  /** ilk kâr al dolunca kalanların stopu alışa */
  autoBe: boolean;
  buy: { id: string | null; tag: string; at: number; st: OrdStatus; filled: number; avg: number | null; err: string | null; cancel: boolean; cancelAt: number | null; settled: boolean };
  legs: Leg[];
  log: { t: number; text: string }[];
  done: boolean;
}

export const DESK_MAX_QTY = 20;
export const DESK_MAX_COST = 5000;
export const DESK_MAX_OPEN = 5;

export const isFinal = (s: OrdStatus) => s === "filled" || s === "canceled" || s === "expired" || s === "rejected";
const c2 = (v: number) => Math.round(v * 100) / 100;
export const tpPrice = (tp: Target, entry: number): number | null =>
  tp.k === "none" ? null : Math.max(0.01, tp.k === "price" ? c2(tp.v) : Math.ceil(entry * (1 + tp.v) * 100 - 1e-6) / 100);
export const soldOf = (l: Leg) => l.fills.reduce((a, f) => a + f.qty, 0);
/** parçada kalan adet (açık emrin kısmi dolumu düşülmüş) */
export const leftOf = (l: Leg) => l.qty - soldOf(l) - (l.ord?.exec ?? 0);
export const heldOf = (t: Ticket) => (t.buy.settled ? t.legs.reduce((a, l) => a + leftOf(l), 0) : t.buy.filled);
/** gerçekleşen kâr/zarar ($, komisyon hariç) */
export const realizedOf = (t: Ticket) => t.legs.reduce((a, l) => a + l.fills.reduce((x, f) => x + (f.px - (t.buy.avg ?? f.px)) * f.qty * 100, 0), 0);

export interface LegSpec { qty: number; tp: number | null; stop: number | null; mkt: boolean }
export type PlaceResult = { id: string } | { rejected: string } | { retry: string } | { unknown: true };
export interface Broker {
  sell(t: Ticket, s: LegSpec, tag: string): Promise<PlaceResult>;
  cancel(id: string): Promise<boolean>;
}
export interface StepCtx { now: number; /** seans açık (satış emri konabilir) */ rth: boolean; /** kontratın vadesi doldu */ expired: boolean; save: () => Promise<void> }

const note = (t: Ticket, now: number, text: string) => { t.log.push({ t: now, text }); if (t.log.length > 60) t.log.splice(0, t.log.length - 60); };
const usd = (v: number | null) => (v == null ? "—" : `$${v.toFixed(2)}`);
const RECANCEL = 10;

/** Parçaların adedini gerçekte dolana indirir (son parçadan kırpar) */
function fitLegs(t: Ticket, n: number) {
  let cut = t.legs.reduce((a, l) => a + l.qty, 0) - n;
  for (let i = t.legs.length - 1; i >= 0 && cut > 0; i--) { const k = Math.min(cut, t.legs[i].qty); t.legs[i].qty -= k; cut -= k; }
  t.legs = t.legs.filter((l) => l.qty > 0);
}

/** Bir tur: emirlerin son hâlini işler, gereken tek sonraki adımı gönderir. Değişen bir şey olduysa true. */
export async function stepTicket(t: Ticket, orders: OrdView[], B: Broker, c: StepCtx): Promise<boolean> {
  if (t.done) return false;
  const before = JSON.stringify(t);
  const find = (id: string | null, tag: string) => orders.find((o) => (id ? o.id === id : o.tag === tag)) ?? null;
  const b = t.buy;

  // ── alış ──
  if (!isFinal(b.st)) {
    const v = find(b.id, b.tag);
    if (v) {
      b.id = v.id;
      if (v.exec > b.filled) note(t, c.now, `Alış doldu: ${v.exec}/${t.qty} kontrat, ortalama ${usd(v.avg)}`);
      b.filled = v.exec;
      b.avg = v.avg ?? b.avg;
      b.st = v.status;
      if (v.status === "rejected") { b.err = v.reason ?? "Tradier reddetti"; note(t, c.now, `Alış reddedildi: ${b.err}`); }
      if (v.status === "canceled" || v.status === "expired") note(t, c.now, v.status === "expired" ? "Alış emrinin süresi doldu" : "Alış emri iptal edildi");
    } else if (!b.id && c.now - b.at > 60) {
      b.st = "rejected";
      b.err = "Emrin Tradier'a ulaştığı doğrulanamadı. Yeniden göndermeden önce Tradier hesabına bak.";
      note(t, c.now, b.err);
    }
    if (!isFinal(b.st) && b.cancel && b.id && (b.cancelAt == null || c.now - b.cancelAt >= RECANCEL)) { b.cancelAt = c.now; await B.cancel(b.id); }
  }
  if (isFinal(b.st) && !b.settled) {
    b.settled = true;
    fitLegs(t, b.filled);
    if (!b.filled) t.done = true;
  }

  // ── çıkış parçaları (alış emri kapanmadan satış emri konmaz: kısmi dolumda adet değişmesin) ──
  if (b.settled && !t.done) {
    const entry = b.avg ?? t.limit ?? 0;
    // 1) emirlerin sonucu
    for (const l of t.legs) {
      const o = l.ord;
      if (!o) continue;
      const v = find(o.id, o.tag);
      if (!v) {
        if (!o.id && c.now - o.at > 30) { l.ord = null; note(t, c.now, "Satış emri Tradier'da bulunamadı, yeniden konacak"); }
        continue;
      }
      o.id = v.id;
      o.exec = v.exec;
      if (!isFinal(v.status)) continue;
      l.ord = null;
      if (v.exec > 0) {
        l.fills.push({ qty: v.exec, px: v.avg ?? 0, t: c.now, why: v.why });
        note(t, c.now, `${v.exec} kontrat satıldı (${v.why}): ${usd(v.avg)}`);
        if (v.why === "kâr al" && t.autoBe) {
          for (const x of t.legs) if (x !== l && leftOf(x) > 0 && x.stop == null && !x.mkt) { x.stop = c2(entry); note(t, c.now, `İlk kâr alındı, kalan ${leftOf(x)} kontratın stopu alışa çekiliyor (${usd(entry)})`); }
        }
      }
      if (leftOf(l) <= 0) continue;
      if (v.status === "rejected") {
        if (o.tp != null && o.stop != null) { l.stop = null; note(t, c.now, `Stop reddedildi (${v.reason ?? "neden yok"}); yalnız kâr al emri konuyor`); }
        else { l.err = v.reason ?? "Tradier reddetti"; note(t, c.now, `Satış reddedildi: ${l.err}`); }
      } else if (v.status === "canceled" && o.cancelAt == null) { l.err = "Emir Tradier tarafında iptal edilmiş"; note(t, c.now, l.err); }
    }
    // 2) farkı kapat
    for (const l of t.legs) {
      const left = leftOf(l);
      if (left <= 0 || c.expired) continue;
      const want: LegSpec = { qty: left, tp: l.mkt ? null : tpPrice(l.tp, entry), stop: l.mkt ? null : l.stop, mkt: l.mkt };
      const o = l.ord;
      if (o) {
        const same = o.qty - o.exec === left && o.tp === want.tp && o.stop === want.stop && o.mkt === want.mkt;
        if (!same && o.id && c.rth && (o.cancelAt == null || c.now - o.cancelAt >= RECANCEL)) { o.cancelAt = c.now; await B.cancel(o.id); }
        continue;
      }
      if (!c.rth || l.err || (!want.mkt && want.tp == null && want.stop == null)) continue;
      // açık satış emirleri + bu emir ≤ eldeki adet
      const open = t.legs.reduce((a, x) => a + (x.ord ? x.ord.qty - x.ord.exec : 0), 0);
      if (left + open > t.legs.reduce((a, x) => a + leftOf(x), 0)) continue;
      l.n += 1;
      const ord: LegOrder = { id: null, tag: `${t.id}-s${l.id}-${l.n}`, ...want, at: c.now, exec: 0, cancelAt: null };
      l.ord = ord;
      try { await c.save(); } catch (e) { l.ord = null; throw e; }
      const r = await B.sell(t, want, ord.tag);
      if ("id" in r) ord.id = r.id;
      else if ("retry" in r) l.ord = null;
      else if ("rejected" in r) {
        l.ord = null;
        if (want.tp != null && want.stop != null) { l.stop = null; note(t, c.now, `Stop reddedildi (${r.rejected}); yalnız kâr al emri konuyor`); }
        else { l.err = r.rejected; note(t, c.now, `Satış reddedildi: ${r.rejected}`); }
      }
      if ("id" in r) note(t, c.now, want.mkt ? `${left} kontrat piyasadan satılıyor` : `${left} kontrat için emir kondu:${want.tp != null ? ` kâr al ${usd(want.tp)}` : ""}${want.stop != null ? ` stop ${usd(want.stop)}` : ""}`);
    }
    if (t.legs.every((l) => leftOf(l) <= 0 && !l.ord)) { t.done = true; note(t, c.now, `Pozisyon kapandı, sonuç ${realizedOf(t) >= 0 ? "+" : "−"}$${Math.abs(realizedOf(t)).toFixed(0)}`); }
  }
  if (c.expired && !t.done) { t.done = true; note(t, c.now, heldOf(t) > 0 ? `${heldOf(t)} kontrat vadeye kaldı` : "Vade doldu"); }
  return JSON.stringify(t) !== before;
}

/** n kontratı (en yakın hedeften başlayarak) piyasadan satılacak parçalara ayırır */
export function sellN(t: Ticket, n: number): number {
  const entry = t.buy.avg ?? 0;
  const order = t.legs.filter((l) => !l.mkt && leftOf(l) > 0).sort((a, b) => (tpPrice(a.tp, entry) ?? Infinity) - (tpPrice(b.tp, entry) ?? Infinity));
  let need = n;
  for (const l of order) {
    if (!need) break;
    const left = leftOf(l), k = Math.min(need, left);
    if (k === left) { l.mkt = true; l.err = null; }
    else {
      l.qty -= k;
      t.legs.push({ id: Math.max(...t.legs.map((x) => x.id)) + 1, qty: k, tp: { k: "none" }, stop: null, mkt: true, ord: null, fills: [], err: null, n: 0 });
    }
    need -= k;
  }
  return n - need;
}

/** satır adetlerini toplam n olacak şekilde ayarlar (fazlası sondan düşer, eksiği sona eklenir) */
export function fitRows<T extends { qty: number }>(rows: T[], n: number): T[] {
  const out = rows.map((r) => ({ ...r }));
  let d = n - out.reduce((a, r) => a + r.qty, 0);
  if (d > 0) out[out.length - 1].qty += d;
  for (let i = out.length - 1; i >= 0 && d < 0; i--) { const k = Math.min(-d, out[i].qty); out[i].qty -= k; d += k; }
  return out.filter((r) => r.qty > 0);
}

/** hazır kademeli dağılım: 1 tanesi +%10, 1 tanesi +%20, 1 tanesi +%50, kalanı 2x */
export function ladderRows(n: number): { qty: number; tp: Target }[] {
  const steps = [0.1, 0.2, 0.5, 1].slice(0, Math.min(4, n));
  return steps.map((v, i) => ({ qty: i === steps.length - 1 ? n - i : 1, tp: { k: "pct", v } }));
}

export const targetLabel = (tp: Target) => (tp.k === "none" ? "hedefsiz" : tp.k === "price" ? `$${tp.v.toFixed(2)}` : tp.v >= 1 && Number.isInteger(tp.v) ? `${1 + tp.v}x` : `+%${Math.round(tp.v * 100)}`);

export interface DeskQuote { bid: number | null; ask: number | null; last: number | null }
export interface DeskState {
  env: "sandbox";
  /** sunucuda anahtar tanımlı */
  configured: boolean;
  account: string | null;
  error: string | null;
  tickets: Ticket[];
  /** sandbox fiyatları (Tradier: 15 dk gecikmeli) — OCC sembolüne göre */
  quotes: Record<string, DeskQuote>;
}

export type DeskAction =
  | { a: "open"; id: string; side: OptSide; strike: number; expiry: string; qty: number; type: "limit" | "market"; limit: number | null; legs: { qty: number; tp: Target }[]; autoBe: boolean; src: string | null }
  | { a: "cancelBuy"; id: string }
  | { a: "reprice"; id: string; price: number | null }
  | { a: "sell"; id: string; qty: number; be?: boolean }
  | { a: "be"; id: string }
  | { a: "stop"; id: string; price: number | null }
  | { a: "target"; id: string; leg: number; tp: Target }
  | { a: "retry"; id: string }
  | { a: "close"; id: string }
  | { a: "closeAll" };
