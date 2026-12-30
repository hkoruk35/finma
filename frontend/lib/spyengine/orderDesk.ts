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

import { FOLLOW_CFG, hardCut, splitTargets } from "./follow";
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

/** v3.55 alış kademesi: kendi emri olan alış parçası */
export interface Rung { qty: number; /** null = piyasa */ limit: number | null; /** baştaki fiyat (süre dolunca `limit` piyasaya çevrilebilir) */ limit0: number | null; id: string | null; tag: string; at: number; st: OrdStatus; filled: number; avg: number | null; err: string | null; cancelAt: number | null }

/** v3.66 emirlerin gittiği hesap: sandbox = sanal para, live = GERÇEK PARA */
export type DeskEnv = "sandbox" | "live";
/** gerçek hesaba bağlanırken yazılması gereken söz (Hunter) */
export const LIVE_WORD = "GERÇEK PARA";
export const envOf = (t: { env?: DeskEnv }): DeskEnv => t.env ?? "sandbox";

export interface Ticket {
  id: string;
  /** yok = sandbox (v3.66 öncesi) */
  env?: DeskEnv;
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
  auto?: { wait: number | null; after: AutoCfg["after"]; eod: boolean; /** tetik anı (5m kapanışı) */ t0?: number; } | null;
  /** v3.55 kademeli alış: `buy` bunların toplamıdır (dolan adet, ortalama; `settled` = en az bir kontrat doldu) */
  rungs?: Rung[];
  /** kademeli alışta kâr al planı (tam adet); parçalar doldukça buna göre büyür */
  plan?: { qty: number; tp: Target }[];
  /** v3.74 satış BOGA Şef'e göre: hedefler chiefLegs, kalanı Şef SAT deyince satılır (autoExit) */
  chief?: boolean;
  /** Şefin son satışı bu fişe uygulandı */
  chiefOut?: boolean;
  /** v4.07 trend günü: kâr koruma yok, son kontrat hedefsiz taşınır, dolmayan alış satış başlasa da iptal edilmez */
  trend?: boolean;
  /** Tradier bekleyen alış varken satışı kabul etmedi: alışlar kapanmadan satış konmaz */
  noMix?: boolean;
  /** tümünü kapat istendi: sonradan dolan kademe de piyasadan satılır */
  closing?: boolean;
  /** v3.83 elle düğmesiyle alındı ya da otomatik işleme elle eklendi (günlük otomatik işlem sayısına girmez) */
  add?: boolean;
  /** v3.87 gerçek hesap: alışta seçili kâr hedefi (yok = Şefin satış planı) */
  goal?: number;
  /** v3.87 kâr koruma: alıcı fiyatıyla görülen en iyi kazanç ve anı */
  pk?: number;
  pkAt?: number;
  /** kesin en iyi kazanç · fiyatın zararı gösterdiği ilk okuma (kâr koruma teyidi) */
  top?: number;
  cutAt?: number | null;
  /** v3.54: kullanıcı elle değiştirdi */
  man?: "alış" | "çıkış";
  buy: { id: string | null; tag: string; at: number; st: OrdStatus; filled: number; avg: number | null; err: string | null; cancel: boolean; cancelAt: number | null; settled: boolean };
  legs: Leg[];
  log: { t: number; text: string }[];
  done: boolean;
}

/** elle alış düğmesinin kontratı: canlı fiyata en yakın strike */
export interface QuickPick { strike: number; expiry: string; ask: number | null }

export const isFinal = (s: OrdStatus) => s === "filled" || s === "canceled" || s === "expired" || s === "rejected";
const c2 = (v: number) => Math.round(v * 100) / 100;
export const tpPrice = (tp: Target, entry: number): number | null =>
  tp.k === "none" ? null : Math.max(0.01, tp.k === "price" ? c2(tp.v) : Math.ceil(entry * (1 + tp.v) * 100 - 1e-6) / 100);
export const soldOf = (l: Leg) => l.fills.reduce((a, f) => a + f.qty, 0);
/** parçada kalan adet (açık emrin kısmi dolumu düşülmüş) */
export const leftOf = (l: Leg) => l.qty - soldOf(l) - (l.ord?.exec ?? 0);
export const heldOf = (t: Ticket) => (t.buy.settled ? t.legs.reduce((a, l) => a + leftOf(l), 0) : t.buy.filled);
/** v3.75: Şefin planıyla alınan işlemde alış bitti, elde yalnız taşınan son kontrat var → aynı yönde yeni işleme engel değil */
export const onlyRunner = (t: Ticket) => !!t.chief && t.buy.settled && isFinal(t.buy.st) && !(t.rungs ?? []).some((r) => !isFinal(r.st)) && heldOf(t) <= 1;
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

/** hedefsiz taşınan son kontratın parça no'su */
const RUNNER = FOLLOW_CFG.targets.length + 1;
/** satış planı (Şef ile aynı, follow.splitTargets): seçilen hedef varsa hepsi orada; trend gününde son kontrat hedefsiz; yoksa 1 kontrat +%20, daha çoğu +%20…+%50 kademeli. id hedefe sabittir. */
export const salePlan = (n: number, goal?: number | null, trend?: boolean): { id: number; qty: number; tp: Target }[] => (n < 1 ? [] : goal ? [{ id: 1, qty: n, tp: { k: "pct", v: goal } }]
  : trend && n > 1 ? [...salePlan(n - 1), { id: RUNNER, qty: 1, tp: { k: "none" } }] : splitTargets(n).map((x) => ({ id: FOLLOW_CFG.targets.indexOf(x.pct as (typeof FOLLOW_CFG.targets)[number]) + 1, qty: x.n, tp: { k: "pct" as const, v: x.pct } })));
/** Gerçek hesapta ELLE alınan pozisyonun kâr koruması (Şef onu izlemez): Şef'in basamaklarıyla aynı. Tepeyi günceller; satılacaksa nedeni döner.
 *  Şef'in işlemlerine bakmaz: onları Şef'in kendi koruması satar (v3.92, iki kural çakışmasın). Çok kontratlı işlemde son kontrat hariç. */
export function guardProfit(t: Ticket, bid: number | null, now: number): string | null {
  if (!t.chief || t.auto?.t0 || t.done || t.chiefOut || t.closing || !t.buy.settled || !t.buy.avg || !bid || bid <= 0 || !t.legs.some((l) => !l.mkt && leftOf(l) > 0)) return null;
  const g = bid / t.buy.avg - 1;
  if (t.pk == null || g > t.pk + 0.01) { t.pk = g; t.pkAt = now; }
  return hardCut(t, undefined, g, now);
}
/** yeni dolan kontratlar Şefin planına göre eklenir: toplam `was` → `now`. Hedef adetleri dolan adetle hiç azalmaz. */
function growChief(legs: Leg[], was: number, now: number, goal: number | undefined, trend: boolean | undefined, make: (id: number, tp: Target) => Leg): void {
  const old = salePlan(was, goal, trend);
  for (const p of salePlan(now, goal, trend)) {
    const add = p.qty - (old.find((x) => x.id === p.id)?.qty ?? 0);
    if (add <= 0) continue;
    let l = legs.find((x) => x.id === p.id);
    if (!l) { l = make(p.id, p.tp); legs.push(l); legs.sort((a, b) => a.id - b.id); }
    l.qty += add;
  }
}

/** Trend günü kuralını açar (Şef'in planıyla alınan, hedefi elle değişmemiş fiş): elde kalan yeniden bölünür, son kontrat hedefsiz kalır. Değişen emirleri stepTicket iptal edip yeniden koyar. */
export function trendTicket(t: Ticket, now: number): void {
  if (t.trend || t.done || !t.chief || t.goal || t.chiefOut || t.closing || t.qty < 2) return;
  t.trend = true;
  note(t, now, "Trend günü: kâr koruma yok, son kontrat 15m yön dönene kadar taşınır");
  const make = (id: number, tp: Target, stop: number | null): Leg => ({ id, qty: 0, tp, stop, mkt: false, ord: null, fills: [], err: null, n: 0 });
  if (!t.buy.settled) { if (!t.rungs) t.legs = salePlan(t.qty, null, true).map((x) => ({ ...make(x.id, x.tp, null), qty: x.qty })); return; }
  const free = t.legs.filter((l) => !l.mkt && leftOf(l) > 0), held = free.reduce((a, l) => a + leftOf(l), 0);
  if (t.man === "çıkış" || !held || t.buy.filled < 2) return;
  const T = FOLLOW_CFG.targets as readonly number[], above = Math.max(-1, ...t.legs.filter((l) => l.fills.length || l.ord?.exec).map((l) => (l.tp.k === "pct" ? l.tp.v : -1))), stop = free[0].stop ?? free[0].soft ?? null;
  for (const l of free) l.qty -= leftOf(l);
  for (const x of [...(held > 1 ? splitTargets(held - 1, above).map((y) => ({ id: T.indexOf(y.pct) + 1, qty: y.n, tp: { k: "pct" as const, v: y.pct } })) : []), { id: RUNNER, qty: 1, tp: { k: "none" as const } }]) {
    let l = t.legs.find((y) => y.id === x.id && !y.mkt);
    if (!l) { l = make(t.legs.some((y) => y.id === x.id) ? Math.max(RUNNER, ...t.legs.map((y) => y.id)) + 1 : x.id, x.tp, stop); t.legs.push(l); }
    l.qty += x.qty;
  }
  t.legs = t.legs.filter((l) => l.qty > 0 || l.ord || l.fills.length).sort((a, b) => a.id - b.id);
}

export const pendingRungs = (t: Ticket) => (t.rungs ?? []).filter((r) => !isFinal(r.st));

/** Yeni dolan her kontratı planda payı en eksik kalan parçaya ekler (parça hiç küçülmez). Piyasadan satılan parçaya yalnız başka yer yoksa eklenir. */
export function growLegs<T extends { id: number; qty: number; mkt?: boolean }>(plan: { qty: number }[], legs: T[], filled: number, make: (i: number) => T): void {
  const total = plan.reduce((a, p) => a + p.qty, 0);
  const have = () => legs.reduce((a, l) => a + l.qty, 0);
  while (have() < filled) {
    const n = have() + 1, of = (i: number) => legs.find((l) => l.id === i + 1);
    const c = plan.map((p, i) => ({ i, mkt: !!of(i)?.mkt, need: (p.qty * n) / total - (of(i)?.qty ?? 0) }));
    const best = (c.some((x) => !x.mkt) ? c.filter((x) => !x.mkt) : c).reduce((a, x) => (x.need > a.need + 1e-9 ? x : a));
    let l = of(best.i);
    if (!l) { l = make(best.i); legs.push(l); legs.sort((a, b) => a.id - b.id); }
    l.qty += 1;
  }
}

/** Kademeli alış turu: emirlerin sonucu → toplam (`buy`) → satış parçaları */
async function stepRungs(t: Ticket, orders: OrdView[], B: Broker, c: StepCtx): Promise<void> {
  const b = t.buy, rungs = t.rungs as Rung[], was = b.filled;
  for (const r of rungs) {
    if (isFinal(r.st)) continue;
    const v = orders.find((o) => (r.id ? o.id === r.id : o.tag === r.tag));
    if (v) {
      r.id = v.id;
      if (v.exec > r.filled) note(t, c.now, `Alış kademesi doldu (${r.limit != null ? `limit ${usd(r.limit)}` : "piyasa"}): ${v.exec}/${r.qty} kontrat, ${usd(v.avg)}`);
      r.filled = v.exec; r.avg = v.avg ?? r.avg; r.st = v.status;
      if (v.status === "rejected") { r.err = v.reason ?? "Tradier reddetti"; note(t, c.now, `Alış kademesi reddedildi (${usd(r.limit)}): ${r.err}`); }
    } else if (!r.id && c.now - r.at > 60) { r.st = "rejected"; r.err = "Emrin Tradier'a ulaştığı doğrulanamadı"; note(t, c.now, `${r.err} (${usd(r.limit)} kademesi). Tradier hesabına bak.`); }
  }
  b.filled = rungs.reduce((a, r) => a + r.filled, 0);
  b.avg = b.filled ? rungs.reduce((a, r) => a + r.filled * (r.avg ?? r.limit ?? 0), 0) / b.filled : null;
  // fiyat hedefe gitti: aşağıdaki alışların anlamı kalmadı
  if (!t.trend && pendingRungs(t).length && !b.cancel && t.legs.some((l) => l.fills.length || (l.ord?.exec ?? 0) > 0)) { b.cancel = true; note(t, c.now, "Satış başladı, bekleyen alış kademeleri iptal ediliyor"); }
  if (b.cancel) for (const r of pendingRungs(t)) if (r.id && (r.cancelAt == null || c.now - r.cancelAt >= RECANCEL)) { r.cancelAt = c.now; await B.cancel(r.id); }
  const open = pendingRungs(t).length > 0;
  b.st = open ? "open" : b.filled ? "filled" : rungs.every((r) => r.st === "rejected") ? "rejected" : "canceled";
  if (!open && !b.filled) { b.settled = true; t.legs = []; t.done = true; b.err = rungs.find((r) => r.err)?.err ?? null; note(t, c.now, "Hiçbir alış kademesi dolmadı"); return; }
  if (b.filled > was) {
    b.settled = true;
    // elle ya da alışa çekilen stop korunur, yoksa yeni ortalamaya göre
    const keep = t.legs.find((l) => !l.mkt && leftOf(l) > 0);
    const own = t.man === "çıkış" || t.legs.some((l) => l.fills.length > 0);
    const stop = own && keep ? keep.stop ?? keep.soft ?? null : t.sl && b.avg ? Math.max(0.01, c2(b.avg * (1 - t.sl))) : null;
    if (t.chief) growChief(t.legs, was, b.filled, t.goal, t.trend, (id, tp) => ({ id, qty: 0, tp, stop: null, mkt: !!t.closing, ord: null, fills: [], err: null, n: 0 }));
    else growLegs(t.plan ?? [{ qty: t.qty }], t.legs, b.filled, (i) => ({ id: i + 1, qty: 0, tp: t.plan?.[i].tp ?? { k: "none" }, stop: null, mkt: !!t.closing, ord: null, fills: [], err: null, n: 0 }));
    for (const l of t.legs) if (!l.mkt && leftOf(l) > 0) { if (l.soft != null) l.soft = stop; else l.stop = stop; }
  }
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
  if (t.rungs) await stepRungs(t, orders, B, c);
  else if (!isFinal(b.st)) {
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
  if (!t.rungs && isFinal(b.st) && !b.settled) {
    b.settled = true;
    if (t.chief && !t.legs.some((l) => l.mkt)) { const p = salePlan(b.filled, t.goal, t.trend); t.legs = t.legs.map((l) => ({ ...l, qty: p.find((x) => JSON.stringify(x.tp) === JSON.stringify(l.tp))?.qty ?? 0 })).filter((l) => l.qty > 0); }
    else fitLegs(t, b.filled);
    if (!b.filled) t.done = true;
    else if (t.sl && b.avg) for (const l of t.legs) l.stop = Math.max(0.01, c2(b.avg * (1 - t.sl)));
  }

  /** kademeli alış beklerken satış reddi: alışlar iptal edilir, satış onlar kapanınca yeniden konur */
  const mixed = (why: string): boolean => {
    if (t.noMix || !pendingRungs(t).length) return false;
    t.noMix = true;
    if (t.trend && t.auto?.wait != null && t.auto.after === "market") { note(t, c.now, `Bekleyen alış varken satış kabul edilmedi (${why}); trend günü: satış alış tamamlanınca konacak`); return true; }
    b.cancel = true;
    note(t, c.now, `Bekleyen alış varken satış kabul edilmedi (${why}); alış kademeleri iptal ediliyor, satış ardından konacak`);
    return true;
  };

  // ── çıkış parçaları (tek alışta alış emri kapanmadan satış emri konmaz: kısmi dolumda adet değişmesin) ──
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
      if (v.status === "rejected" && mixed(v.reason ?? "neden yok")) continue;
      if (v.status === "rejected") {
        if (o.stop != null) softStop(t, l, c.now, v.reason ?? "neden yok");
        else { l.err = v.reason ?? "Tradier reddetti"; note(t, c.now, `Satış reddedildi: ${l.err}`); }
      } else if (v.status === "canceled" && o.cancelAt == null) { l.err = "Emir Tradier tarafında iptal edilmiş"; note(t, c.now, l.err); }
    }
    // plan değişirken eski emir dolduysa fazla satılan, kalan parçalardan düşülür
    for (const l of t.legs) for (let k = -leftOf(l); k > 0; k--) { const x = t.legs.findLast((y) => y !== l && !y.mkt && leftOf(y) > 0); if (!x) break; x.qty--; l.qty++; }
    // 2) farkı kapat
    for (const l of t.legs) {
      const left = leftOf(l);
      if (left <= 0 && l.ord?.id && l.ord.qty > l.ord.exec && c.rth && (l.ord.cancelAt == null || c.now - l.ord.cancelAt >= RECANCEL)) { l.ord.cancelAt = c.now; await B.cancel(l.ord.id); }
      if (left <= 0 || c.expired) continue;
      const want: LegSpec = { qty: left, tp: l.mkt ? null : tpPrice(l.tp, entry), stop: l.mkt ? null : l.stop, mkt: l.mkt };
      const o = l.ord;
      if (o) {
        const same = o.qty - o.exec === left && o.tp === want.tp && o.stop === want.stop && o.mkt === want.mkt;
        if (!same && o.id && c.rth && (o.cancelAt == null || c.now - o.cancelAt >= RECANCEL)) { o.cancelAt = c.now; await B.cancel(o.id); }
        continue;
      }
      if (t.noMix && pendingRungs(t).length) continue;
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
        if (mixed(r.rejected)) continue;
        if (want.stop != null) softStop(t, l, c.now, r.rejected);
        else { l.err = r.rejected; note(t, c.now, `Satış reddedildi: ${r.rejected}`); }
      }
      if ("id" in r) note(t, c.now, want.mkt ? `${left} kontrat piyasadan satılıyor` : `${left} kontrat için emir kondu:${want.tp != null ? ` kâr al ${usd(want.tp)}` : ""}${want.stop != null ? ` stop ${usd(want.stop)}` : ""}`);
    }
    if (!pendingRungs(t).length && t.legs.every((l) => leftOf(l) <= 0 && !l.ord)) { t.done = true; note(t, c.now, `Pozisyon kapandı, sonuç ${realizedOf(t) >= 0 ? "+" : "−"}$${Math.abs(realizedOf(t)).toFixed(0)}`); }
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
      t.legs.push({ id: Math.max(t.plan?.length ?? 0, ...t.legs.map((x) => x.id)) + 1, qty: k, tp: { k: "none" }, stop: null, mkt: true, ord: null, fills: [], err: null, n: 0 });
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

// ── v3.55 kademeli alış ──
/** `off`: null = tetik anında PİYASADAN (kullanıcı kararı 2026-12-21: tetik fiyatı = piyasa fiyatı); sayı = tetik fiyatının altında limit */
export interface BuyRow { qty: number; off: number | null }
export const DESK_MAX_RUNGS = 8;
export const offLabel = (off: number | null, mkt = "tetikte piyasa") => (off == null ? mkt : `−%${Math.round(off * 100)}`);
export const rungPrice = (off: number | null, base: number) => (off == null ? null : Math.max(0.01, c2(base * (1 - off))));
/** hazır dağılımlar; adet dağılamazsa ilk kademelerde kalır */
export type BuyPreset = "tetik" | "yarı" | "kademe" | "alt";
const PRESETS: Record<BuyPreset, BuyRow[]> = {
  tetik: [{ qty: 1, off: null }],
  yarı: [{ qty: 2, off: null }, { qty: 1, off: 0.04 }, { qty: 1, off: 0.08 }],
  kademe: [null, 0.04, 0.08, 0.12].map((off) => ({ qty: 1, off })),
  alt: [{ qty: 1, off: 0.12 }],
};
export const buyPreset = (k: BuyPreset, n: number): BuyRow[] => shareOut(PRESETS[k], n);
export const buyLadder = (n: number): BuyRow[] => buyPreset("kademe", n);
export const samePreset = (rows: BuyRow[] | undefined, k: BuyPreset, n: number) => JSON.stringify((rows ?? []).map((r) => [r.qty, r.off])) === JSON.stringify(buyPreset(k, n).map((r) => [r.qty, r.off]));
const buyRowsOk = (rows: unknown, n: number) => Array.isArray(rows) && rows.length > 0 && rows.length <= DESK_MAX_RUNGS
  && rows.every((r: BuyRow) => int(r?.qty, 1, Infinity) && (r.off === null || frac(r.off, 0, 0.5))) && rows.reduce((a: number, r: BuyRow) => a + r.qty, 0) === n;

// ── v3.44 otomasyon ──
export interface AutoCfg {
  /** null = motorun tetikte önerdiği kontrat sayısı; o zaman legs adetleri paydır (AUTO_SHARES çeyrek) */
  qty: number | null;
  /** ladder (v3.55): `buys` kademeleri; bekleme ve `after` dolmayan kademelere uygulanır */
  type: "limit" | "market" | "ladder";
  buys?: BuyRow[];
  /** v3.55: her işlemde en çok 1 kontrat (motor önerisi ya da elle adet ne olursa olsun) */
  one?: boolean;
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
  /** v3.65 bütçeye göre adet ve kâr al (yok = açık); false → eski dağılım (`legs`) */
  budget?: boolean;
  /** v3.87 gerçek hesap: kâr hedefi (yok/null = Şefin satış planı); lock v3.92'den beri okunmaz (koruma Şef'te) */
  goal?: number | null;
  lock?: number[];
}
export const AUTO_SHARES = 4;
/** v3.45 (kullanıcı kararı): adet motorun önerisi, stop yok */
export const AUTO_DEFAULT: AutoCfg = { qty: null, type: "limit", below: 0.12, wait: 3, after: "market", legs: [{ qty: AUTO_SHARES, tp: { k: "pct", v: 0.2 } }], sl: null, autoBe: false, eod: true };
/** payları n kontrata dağıtır (oran korunur, artanlar en büyük kesirden, eşitlikte yakın satırdan) */
export function shareOut<T extends { qty: number }>(legs: T[], n: number): T[] {
  const sum = legs.reduce((a, l) => a + l.qty, 0);
  const out = legs.map((l, i) => ({ i, l, qty: Math.floor((n * l.qty) / sum), rest: (n * l.qty) % sum }));
  let d = n - out.reduce((a, l) => a + l.qty, 0);
  for (const l of [...out].sort((a, b) => b.rest - a.rest || a.i - b.i)) { if (d <= 0) break; l.qty += 1; d -= 1; }
  return out.filter((x) => x.qty > 0).map(({ qty, l }) => ({ ...l, qty }));
}
export const legsFor = (legs: AutoCfg["legs"], n: number): AutoCfg["legs"] => shareOut(legs, n);
/** alınacak adet: motorun önerisi adet ve tutar sınırına sığdırılır; `cut` = kısıldıysa nedeni */
export function autoQty(c: AutoCfg, suggested: number | null): { n: number; cut: string | null } {
  if (c.one) return { n: 1, cut: (c.qty ?? suggested ?? 1) > 1 ? `tek kontrat sınırı, ${c.qty != null ? "ayar" : "öneri"} ${c.qty ?? suggested}` : null };
  if (c.qty != null) return { n: c.qty, cut: null };
  return { n: Math.max(1, Math.floor(suggested ?? 1)), cut: null };
}
/**
 * v3.65 (2026-12-22, kullanıcı kuralı) — BÜTÇEYE GÖRE ADET VE KÂR AL.
 *  · Her işlem günü 09:30'da gerçek hesabın opsiyon alım gücü okunur, o günün bütçesi budur (hesapta para yoksa sandbox bakiyesi).
 *  · Adet = motorun önerisi, bütçenin yettiği kadar. Bir kontrata yetmiyorsa alınmaz.
 *  · Kâr al motorun ÖNERİSİNE bakar (alınan adede değil): öneri ≥ STRONG_MIN (momentum/hacim puanı 5+) → +%20'den başlar, +%10 yok;
 *    daha az öneri → +%10'dan başlar. Adetler basamaklara eşit dağılır, artan yakın hedefe.
 */
export const STRONG_MIN = 5;
export const TP_STRONG = [0.2, 0.3, 0.5, 1];
export const TP_WEAK = [0.1, 0.2, 0.3, 0.5];
export interface AccountBalance { account: string; type: string; equity: number; /** opsiyon alım gücü */ power: number; /** hesaptaki nakit */ cash: number; /** bugünkü değişim $ (kapanan + açık) */ day: number; dayPct: number | null }
export interface DeskBalances { at: number; live: AccountBalance | null; liveErr: string | null; sandbox: AccountBalance | null; sandboxErr: string | null }
/** günün bütçesi: 09:30 okuması */
export interface Budget { ymd: string; at: number; amount: number; src: "live" | "sandbox"; /** nakit hesap: satıştan gelen para ertesi gün kullanılır */ cash: boolean; /** v3.66 bütçe, emirlerin gittiği hesabın kendi parası: okumadan önceki alışlar zaten düşülmüştür */ own?: boolean }
/** bütçe planı: elle adet ve tek kontrat sınırı seçiliyken uygulanmaz */
export const usesBudget = (c: AutoCfg) => c.budget !== false && c.qty == null && !c.one;
export const budgetLegs = (n: number, suggested: number): { qty: number; tp: Target }[] =>
  shareOut((suggested >= STRONG_MIN ? TP_STRONG : TP_WEAK).slice(0, n).map((v) => ({ qty: 1, tp: { k: "pct" as const, v } })), n);
export function budgetPlan(suggested: number | null, prem: number, left: number): { n: number; want: number; strong: boolean; legs: { qty: number; tp: Target }[]; cut: string | null } {
  const want = Math.max(1, Math.floor(suggested ?? 1)), one = prem * 100;
  const byBudget = Math.max(0, Math.floor(left / one + 1e-6)), n = Math.min(want, byBudget);
  return {
    n, want, strong: want >= STRONG_MIN, legs: n > 0 ? budgetLegs(n, want) : [],
    cut: n < want ? `öneri ${want}, kalan bütçe $${Math.floor(left)} için ${n}` : null,
  };
}
/** bütçeden kalan ($): bugünkü alışlar düşülür, satışlar eklenir (nakit hesapta eklenmez), bekleyen alışlar ayrılmış sayılır */
export function budgetLeft(b: Budget, tickets: Ticket[], ymdOf: (t: number) => string): number {
  let left = b.amount;
  for (const t of tickets) {
    if (b.own && t.createdAt < b.at) continue;
    const px = t.buy.avg ?? t.limit ?? 0, today = ymdOf(t.createdAt) === b.ymd;
    if (today) {
      left -= t.buy.filled * px * 100;
      if (!b.cash) left += t.legs.reduce((a, l) => a + l.fills.reduce((x, f) => x + f.px * f.qty * 100, 0), 0);
    } else if (!t.done && b.src === "live") left -= heldOf(t) * px * 100;
    if (!t.done && !isFinal(t.buy.st)) left -= t.rungs ? pendingRungs(t).reduce((a, r) => a + (r.qty - r.filled) * (r.limit ?? t.limit ?? px) * 100, 0) : (t.qty - t.buy.filled) * (t.limit ?? px) * 100;
  }
  return Math.max(0, left);
}
/** otomasyonun günde alacağı en çok işlem */
/** gün sonu satışı: kapanıştan 10 dk önce — 15:50 (v3.51: erken kapanış günü 12:50) */
export const autoEodMin = (ymd: string) => rthCloseMinOf(ymd) - 10;
/**
 * v3.57 (2026-12-22, kullanıcı talebi) — TETİKTE AL: erken uyarıda kontrat sabitlenir, tek dokunuşla kurulur; o 5m mum aynı yönde
 * TETİK verirse sunucu anında piyasadan alır (otomasyon kapalıyken de). Tetik gelmezse kendiliğinden düşer, emir gitmez.
 */
export interface Arm { side: OptSide; strike: number; expiry: string; qty: number; legs: { qty: number; tp: Target }[]; /** uyarının 5m mumu (başlangıç anı) */ bar: number; at: number }
/** kurulumun beklediği en geç an: mum kapanışından bu kadar sn sonra tetik görülmediyse düşer */
export const ARM_GRACE_SEC = 90;
export interface AutoState { on: boolean; cfg: AutoCfg; onAt: number; /** denenmiş tetikler (`tarih|kapanış anı`) */ seen: string[]; log: { t: number; text: string }[]; arm?: Arm | null; bud?: Budget | null; /** v3.66–v3.81: kullanılmıyor, v3.82'den beri her hesabın kendi masası var */ env?: DeskEnv }
/** v3.57 emir iletimi sağlığı (yalnız gösterim) */
export interface DeskHealth {
  /** sunucu saati */
  at: number;
  /** son Tradier eşitlemesi */
  syncedAt: number;
  /** emir API'si (seçili hesap): son çağrılar */
  calls: { n: number; ok: number; avgMs: number | null; maxMs: number | null; lastOkAt: number | null };
  /** canlı piyasa verisi (Tradier, SPY): duraklatıldıysa neden */
  feed: { paused: boolean; last: { at: number; why: string } | null };
  /** son hatalar (yeniden eskiye) */
  errors: { t: number; text: string }[];
}
const int = (v: unknown, a: number, b: number) => Number.isInteger(v) && (v as number) >= a && (v as number) <= b;
const frac = (v: unknown, a: number, b: number) => typeof v === "number" && v >= a && v <= b;
/** gelen ayarı doğrular; geçersizse hata metni */
export function autoCfgError(c: AutoCfg | null | undefined): string | null {
  if (!c || (c.qty !== null && !int(c.qty, 1, Infinity))) return "Kontrat sayısı en az 1 olmalı";
  if (c.type !== "limit" && c.type !== "market" && c.type !== "ladder") return "Geçersiz emir türü";
  if (c.type === "ladder" && !buyRowsOk(c.buys, c.qty ?? AUTO_SHARES)) return "Alış kademeleri kontrat sayısına uymuyor";
  if (!frac(c.below, 0, 0.5)) return "Limit, tetik priminin en çok %50 altı olabilir";
  if (!int(c.wait, 1, 30) || (c.after !== "market" && c.after !== "cancel")) return "Geçersiz bekleme ayarı";
  if (!Array.isArray(c.legs) || !c.legs.length || !c.legs.every((l) => int(l.qty, 1, Infinity) && l.tp && (l.tp.k === "none" || (l.tp.k === "pct" && frac(l.tp.v, 0.01, 20)))) || c.legs.reduce((a, l) => a + l.qty, 0) !== (c.qty ?? AUTO_SHARES)) return "Kâr al dağılımı kontrat sayısına uymuyor";
  if (c.sl != null && !frac(c.sl, 0.01, 0.95)) return "Stop, alışın %1–%95 altı olmalı";
  return null;
}
// ── v3.82 gerçek hesap: BOGA Şef'in planı, adet kullanıcının baştan seçtiği sabit sayı ──
export const LIVE_MAX_QTY = 10;
/** kademeler Şefinki gibi (tetik primi, −%4, −%8, −%12); dolmayan kademe Şef'in süresi dolunca piyasadan */
export const liveCfg = (qty: number): AutoCfg => ({ qty, type: "ladder", buys: shareOut([0, 0.04, 0.08, 0.12].map((off) => ({ qty: 1, off: off || null })), qty), below: 0.12, wait: 2, after: "market", legs: [{ qty, tp: { k: "none" } }], sl: null, autoBe: false, eod: true, budget: false });
/** alış kademeleri; Şef hepsini birden aldıysa ya da tek kontratsa undefined (tamamı piyasadan) */
export const liveBuys = (n: number, prem: number, whole: boolean): { qty: number; limit: number | null }[] | undefined =>
  whole || n < 2 ? undefined : (liveCfg(n).buys as BuyRow[]).map((r) => ({ qty: r.qty, limit: rungPrice(r.off, prem) }));
/** otomasyonun satış kuralı (ayarı yok) */
export const CHIEF_SELL = "satış Şef ile aynı: 1 kontrat +%20, daha çoğu +%20 / +%30 / +%40 / +%50 kademeli, kâr koruma açık; trend gününde koruma yok, son kontrat 15m yön dönene kadar";
export const autoText = (c: AutoCfg) => [
  c.one ? "her işlemde 1 kontrat" : usesBudget(c) ? "motorun önerdiği adet, bütçenin yettiği kadar" : c.qty == null ? "motorun önerdiği adet" : `${c.qty} kontrat`,
  c.type === "market" ? "piyasadan alış" : c.type === "ladder" ? ((c.buys ?? []).every((r) => r.off == null) ? "tamamı Şef onayında piyasadan" : `alış ${(c.buys ?? []).map((r) => `${c.qty == null ? `%${(r.qty / AUTO_SHARES) * 100} → ` : `${r.qty}× `}${r.off == null ? "Şef onayında piyasa" : offLabel(r.off)}`).join(", ")}, ${c.wait} dk dolmayanlar ${c.after === "market" ? "piyasadan" : "iptal"}`) : `limit tetik priminin %${Math.round(c.below * 100)} altı, ${c.wait} dk dolmazsa ${c.after === "market" ? "piyasadan" : "iptal"}`,
  CHIEF_SELL,
  c.sl != null ? `stop −%${Math.round(c.sl * 100)}` : "stopsuz",
].join(" · ");

export interface DeskQuote { bid: number | null; ask: number | null; last: number | null }
export interface DeskState {
  /** v3.83 elle al düğmelerinin kontratları (seans kapalıysa ya da okunamazsa null) */
  quick?: Record<OptSide, QuickPick> | null;
  env: DeskEnv;
  /** sunucuda anahtar tanımlı */
  configured: boolean;
  account: string | null;
  error: string | null;
  tickets: Ticket[];
  auto: Pick<AutoState, "on" | "cfg" | "onAt" | "log"> & { /** motor verisi sorunu */ feed: string | null; arm?: Arm | null };
  health?: DeskHealth;
  /** v3.65 */
  balances?: DeskBalances | null;
  budget?: (Budget & { left: number }) | null;
  /** seçili hesabın fiyatları (sandbox 15 dk gecikmeli) — OCC sembolüne göre */
  quotes: Record<string, DeskQuote>;
}

export type DeskAction =
  | { a: "open"; id: string; side: OptSide; strike: number; expiry: string; qty: number; type: "limit" | "market"; limit: number | null; legs: { qty: number; tp: Target }[]; autoBe: boolean; src: string | null; /** v3.55 kademeli alış (fiyat null = piyasa); type limit, limit = en yüksek kademe */ buys?: { qty: number; limit: number | null }[] }
  | { a: "cancelBuy"; id: string }
  | { a: "reprice"; id: string; price: number | null }
  | { a: "sell"; id: string; qty: number; be?: boolean }
  | { a: "be"; id: string }
  | { a: "stop"; id: string; price: number | null }
  | { a: "target"; id: string; leg: number; tp: Target }
  | { a: "retry"; id: string }
  | { a: "close"; id: string }
  | { a: "closeAll" }
  /** v3.83 elle müdahale: piyasadan al · açık pozisyona kontrat ekle · bütün açık pozisyonların yarısını sat */
  | { a: "buy"; id: string; side: OptSide; strike: number; expiry: string; qty: number }
  | { a: "add"; id: string; to: string; qty: number }
  | { a: "half" }
  | { a: "arm"; side: OptSide; strike: number; expiry: string; qty: number; legs: { qty: number; tp: Target }[]; bar: number }
  | { a: "disarm" }
  /** v3.82 yalnız gerçek hesap: aç/kapat ve/veya sabit kontrat sayısı */
  | { a: "power"; on?: boolean; qty?: number; /** v3.87 */ goal?: number | null }
  | { a: "auto"; on: true; cfg: AutoCfg }
  | { a: "auto"; on: false };
