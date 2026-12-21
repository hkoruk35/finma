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
 *  · Kâr al + stop birlikteyse OCO (biri dolunca diğeri iptal). Stop reddedilirse kâr al emri geri konur, stopu sunucu izler
 *    (`soft`: satış fiyatı seviyeye inince piyasadan satar).
 *  · Reddedilen ya da dışarıdan iptal edilen emir kendiliğinden tekrarlanmaz; kullanıcı "yeniden dene" der.
 */

import type { OptSide } from "./optionPick";
import { rthCloseMinOf } from "./core";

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
  /** Tradier'ın kabul etmediği stop: sunucu izler */
  soft?: number | null;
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
  /** alış dolunca konacak stop (alışın altında oran, 0.3 = −%30) */
  sl?: number | null;
  /** otomasyon aldı: limit kaç dk beklenir, dolmazsa ne yapılır, gün sonunda satılır mı */
  auto?: { wait: number | null; after: AutoCfg["after"]; eod: boolean; /** v3.52: tetik anı (5m kapanışı) — 3. dakika teyidi için */ t0?: number; /** v3.54: baştaki ayar (wait/eod işlendikçe değişir) */ wait0?: number | null; eod0?: boolean } | null;
  /** v3.54: kullanıcı elle değiştirdi — canlı karşılık o bölüm için hesaplanmaz */
  man?: "alış" | "çıkış";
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
/** konulan sermaye ve oluşan toplam ($, komisyon hariç): satılanların geliri + eldekinin satış (bid) değeri; bid yoksa açık kısım null */
export function capitalOf(ts: Ticket[], bidOf: (t: Ticket) => number | null): { put: number; now: number | null; open: number } {
  let put = 0, now: number | null = 0, open = 0;
  for (const t of ts) {
    if (!t.buy.filled || t.buy.avg == null) continue;
    put += t.buy.avg * t.buy.filled * 100;
    let got = t.legs.reduce((a, l) => a + l.fills.reduce((x, f) => x + f.px * f.qty * 100, 0), 0);
    const held = t.done ? 0 : heldOf(t);
    if (held > 0) { const b = bidOf(t); open += t.buy.avg * held * 100; if (b == null) now = null; else got += b * held * 100; }
    if (now != null) now += got;
  }
  return { put, now, open };
}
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

function softStop(t: Ticket, l: Leg, now: number, why: string) {
  l.soft = l.stop;
  l.stop = null;
  note(t, now, `Tradier stopu kabul etmedi (${why}); ${usd(l.soft)} stopunu sunucu izliyor`);
}

/** Sunucunun izlediği stoplar: satış fiyatı (bid) seviyeye indiyse parçayı piyasadan sattırır */
export function checkSoft(t: Ticket, bid: number | null, now: number): boolean {
  let hit = false;
  if (bid != null && bid > 0 && !t.done) for (const l of t.legs) if (l.soft != null && !l.mkt && leftOf(l) > 0 && bid <= l.soft) {
    note(t, now, `Stop seviyesine gelindi (${usd(l.soft)}, satış fiyatı ${usd(bid)}): ${leftOf(l)} kontrat piyasadan satılacak`);
    l.mkt = true; l.err = null; l.soft = null; hit = true;
  }
  return hit;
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
    else if (t.sl && b.avg) for (const l of t.legs) l.stop = Math.max(0.01, c2(b.avg * (1 - t.sl)));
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
          for (const x of t.legs) if (x !== l && leftOf(x) > 0 && (x.stop ?? x.soft ?? 0) < c2(entry) && !x.mkt) { x.stop = c2(entry); x.soft = null; note(t, c.now, `İlk kâr alındı, kalan ${leftOf(x)} kontratın stopu alışa çekiliyor (${usd(entry)})`); }
        }
      }
      if (leftOf(l) <= 0) continue;
      if (v.status === "rejected") {
        if (o.stop != null) softStop(t, l, c.now, v.reason ?? "neden yok");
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
        if (want.stop != null) softStop(t, l, c.now, r.rejected);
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

// ── v3.44 otomasyon ──
export interface AutoCfg {
  /** null = motorun tetikte önerdiği kontrat sayısı; o zaman legs adetleri paydır (AUTO_SHARES çeyrek) */
  qty: number | null;
  type: "limit" | "market";
  /** limit: tetik priminin bu kadar altı (0.12 = %12) */
  below: number;
  /** limit en çok kaç dakika beklenir, dolmazsa */
  wait: number;
  after: "market" | "cancel";
  legs: { qty: number; tp: Target }[];
  /** stop: alışın altında oran; null = stopsuz */
  sl: number | null;
  /** ilk kâr alınınca kalanın stopu alışa */
  autoBe: boolean;
  /** 15:50 ET'de elde kalanı sat */
  eod: boolean;
}
export const AUTO_SHARES = 4;
/** v3.45 (kullanıcı kararı): adet motorun önerisi, stop yok */
export const AUTO_DEFAULT: AutoCfg = { qty: null, type: "limit", below: 0.12, wait: 3, after: "market", legs: [{ qty: AUTO_SHARES, tp: { k: "pct", v: 0.2 } }], sl: null, autoBe: false, eod: true };
/** kâr al paylarını n kontrata dağıtır (oran korunur, artanlar en büyük kesirden, eşitlikte yakın satırdan) */
export function legsFor(legs: AutoCfg["legs"], n: number): AutoCfg["legs"] {
  const sum = legs.reduce((a, l) => a + l.qty, 0);
  const out = legs.map((l, i) => ({ i, tp: l.tp, qty: Math.floor((n * l.qty) / sum), rest: (n * l.qty) % sum }));
  let d = n - out.reduce((a, l) => a + l.qty, 0);
  for (const l of [...out].sort((a, b) => b.rest - a.rest || a.i - b.i)) { if (d <= 0) break; l.qty += 1; d -= 1; }
  return out.filter((l) => l.qty > 0).map(({ qty, tp }) => ({ qty, tp }));
}
/** alınacak adet: motorun önerisi adet ve tutar sınırına sığdırılır; `cut` = kısıldıysa nedeni */
export function autoQty(c: AutoCfg, suggested: number | null, prem: number | null): { n: number; cut: string | null } {
  if (c.qty != null) return { n: c.qty, cut: null };
  const want = Math.max(1, Math.floor(suggested ?? 1)), byCost = prem ? Math.max(1, Math.floor(DESK_MAX_COST / (prem * 100))) : Infinity;
  const n = Math.min(want, DESK_MAX_QTY, byCost);
  return { n, cut: n < want ? `öneri ${want}, ${n === byCost ? `$${DESK_MAX_COST} tutar` : `${DESK_MAX_QTY} kontrat`} sınırı için ${n}` : null };
}
/** otomasyonun günde alacağı en çok işlem */
export const AUTO_MAX_DAY = 5;
/** gün sonu satışı: kapanıştan 10 dk önce — 15:50 (v3.51: erken kapanış günü 12:50) */
export const autoEodMin = (ymd: string) => rthCloseMinOf(ymd) - 10;
export interface AutoState { on: boolean; cfg: AutoCfg; onAt: number; /** denenmiş tetikler (`tarih|kapanış anı`) */ seen: string[]; log: { t: number; text: string }[] }
const int = (v: unknown, a: number, b: number) => Number.isInteger(v) && (v as number) >= a && (v as number) <= b;
const frac = (v: unknown, a: number, b: number) => typeof v === "number" && v >= a && v <= b;
/** gelen ayarı doğrular; geçersizse hata metni */
export function autoCfgError(c: AutoCfg | null | undefined): string | null {
  if (!c || (c.qty !== null && !int(c.qty, 1, DESK_MAX_QTY))) return `Kontrat sayısı 1–${DESK_MAX_QTY} olmalı`;
  if (c.type !== "limit" && c.type !== "market") return "Geçersiz emir türü";
  if (!frac(c.below, 0, 0.5)) return "Limit, tetik priminin en çok %50 altı olabilir";
  if (!int(c.wait, 1, 30) || (c.after !== "market" && c.after !== "cancel")) return "Geçersiz bekleme ayarı";
  if (!Array.isArray(c.legs) || !c.legs.length || !c.legs.every((l) => int(l.qty, 1, DESK_MAX_QTY) && l.tp && (l.tp.k === "none" || (l.tp.k === "pct" && frac(l.tp.v, 0.01, 20)))) || c.legs.reduce((a, l) => a + l.qty, 0) !== (c.qty ?? AUTO_SHARES)) return "Kâr al dağılımı kontrat sayısına uymuyor";
  if (c.sl != null && !frac(c.sl, 0.01, 0.95)) return "Stop, alışın %1–%95 altı olmalı";
  return null;
}
export const autoText = (c: AutoCfg) => [
  c.qty == null ? "motorun önerdiği adet" : `${c.qty} kontrat`,
  c.type === "market" ? "piyasadan alış" : `limit tetik priminin %${Math.round(c.below * 100)} altı, ${c.wait} dk dolmazsa ${c.after === "market" ? "1m/5m/15m kontrolü geçerse piyasadan" : "iptal"}`,
  `kâr al ${c.qty == null && c.legs.length === 1 ? `tamamı ${targetLabel(c.legs[0].tp)}` : c.legs.map((l) => `${c.qty == null ? `%${(l.qty / AUTO_SHARES) * 100} → ` : `${l.qty}× `}${targetLabel(l.tp)}`).join(", ")}`,
  c.sl != null ? `stop −%${Math.round(c.sl * 100)}` : "stopsuz",
  ...(c.autoBe && c.legs.length > 1 ? ["ilk kârda stop alışa"] : []),
  ...(c.eod ? ["15:50'de (erken kapanış günü 12:50) kalanı sat"] : []),
].join(" · ");

/** v3.54: aynı emrin canlı 1m fiyatlarla tahmini karşılığı (orderDeskLive.ts) */
export interface LiveSim {
  st: "bekliyor" | "alınmadı" | "açık" | "kapandı" | "yalnız alış";
  why: string | null;
  /** `touch`: fiyat limite yalnız dokundu, altına inmedi (gerçekte dolmayabilirdi) */
  buy: { t: number; px: number; how: "limit" | "piyasa"; touch: boolean } | null;
  sells: { t: number; px: number; qty: number; why: string }[];
  left: number;
  put: number;
  /** $ — açık kısım son işlem fiyatıyla */
  pnl: number | null;
}
export interface DeskQuote { bid: number | null; ask: number | null; last: number | null }
export interface DeskState {
  env: "sandbox";
  /** sunucuda anahtar tanımlı */
  configured: boolean;
  account: string | null;
  error: string | null;
  tickets: Ticket[];
  auto: Pick<AutoState, "on" | "cfg" | "onAt" | "log"> & { /** motor verisi sorunu */ feed: string | null };
  /** sandbox fiyatları (Tradier: 15 dk gecikmeli) — OCC sembolüne göre */
  quotes: Record<string, DeskQuote>;
  /** v3.54: bugünkü fişlerin canlı karşılığı (fiş kimliğine göre) */
  live?: Record<string, LiveSim>;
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
  | { a: "closeAll" }
  | { a: "auto"; on: true; cfg: AutoCfg }
  | { a: "auto"; on: false };
