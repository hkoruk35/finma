/**
 * OPSİYON ŞEFİ — /admin/opsiyonsefi, yalnız simülasyon. Saf fonksiyonlar.
 * v1.1 (2026-12-30, KULLANICI: "Engine ile eş zamanlı düzenle"): otomatik işlemler SPY Engine/BOGA Şef kaydının birebir aynısıdır (followEngine): aynı kontrat, aynı adet,
 *   aynı alış ve satışlar. v1.0'ın kendi 1m VWAP tetiği kalktı: 30 Aralık'ta düşüş gününde üç CALL alıp üçünü de zararla kapattı. 12:00 kuralı ve yön kararı Engine'dedir.
 * ELLE alınan işlem kendi kurallarıyla izlenir: prim −%30 · 10 dk'da +%10 görülmedi · +%20 görülünce en az +%12 kilitli, +%30'dan sonra zirve kârın %60'ı.
 */
import { nyDateTimeToEpoch, nyParts, rthCloseMinOf } from "../spyengine/core";
import { heldOf as engineHeld, type Follow } from "../spyengine/follow";
import { pctOf, type ExitWhy, type HTrade } from "../hunter/engine";

export const CHEF_VERSION = "1.1";
export const CHEF_VERSION_DATE = "2026-12-30";
export const CHEF = {
  /** zorunlu çıkış kapanıştan 10 dk önce */
  eod: 10,
  sl: 0.3, holdMin: 10, go: 0.1, lock: [0.2, 0.12], trail: [0.3, 0.6],
  maxSpread: 0.1, maxQty: 10,
} as const;

const pct = (v: number) => `${v < 0 ? "−" : "+"}%${Math.abs(v * 100).toFixed(0)}`;
export type Side = "CALL" | "PUT";

/** görülen en iyi kârın karşılığı olan taban kâr (yoksa null) */
export const floorOf = (peak: number): number | null => (peak >= CHEF.trail[0] - 1e-9 ? peak * CHEF.trail[1] : peak >= CHEF.lock[0] - 1e-9 ? CHEF.lock[1] : null);
export type ChefTrade = HTrade & {
  /** Engine kaydından gelen işlemin kimliği (yoksa elle alınmıştır) · işlenen Engine satışı sayısı · kısmi satışlar */
  eng?: string; k?: number; sells?: { at: number; px: number; n: number; why: string }[];
  /** stop/kilit bir önceki okumada da görüldü */ low2?: boolean };

/** Her fiyat okumasında. Tek hatalı kotasyon satış yapmasın diye stop ve kilit art arda iki okuma ister. */
export function stepChef(t: ChefTrade, bid: number, now: number): { why: ExitWhy; text: string; px: number } | null {
  const g = pctOf(t, bid), peak = pctOf(t, t.hi), fl = floorOf(peak), hit = g <= -CHEF.sl ? "STOP" : fl != null && g <= fl ? "KÂR KORUMA" : null;
  t.lo = Math.min(t.lo, bid);
  if (hit) {
    if (t.low2) return { why: hit, px: bid, text: hit === "STOP" ? `stop −%${Math.round(CHEF.sl * 100)}` : `en iyi ${pct(peak)}, ${pct(g)} ile satıldı` };
    t.low2 = true;
  } else { t.low2 = false; t.hi = Math.max(t.hi, bid); }
  const best = pctOf(t, t.hi), ymd = nyParts(now).ymd;
  if (now >= nyDateTimeToEpoch(ymd, rthCloseMinOf(ymd) - CHEF.eod)) return { why: "GÜN SONU", px: bid, text: "gün sonu kapanışı" };
  const left = CHEF.holdMin * 60 - (now - t.at);
  if (left <= 0 && best < CHEF.go) return { why: "SÜRE", px: bid, text: `${CHEF.holdMin} dk içinde ${pct(CHEF.go)} görmedi` };
  const f = floorOf(best);
  t.note = f != null ? `en iyi ${pct(best)}, en az ${pct(f)} kilitli` : best >= CHEF.go ? `en iyi ${pct(best)}, +%20'de kâr kilitlenir` : `${Math.max(1, Math.ceil(left / 60))} dk içinde ${pct(CHEF.go)} görmeli`;
  return null;
}
/** şu an satışa neden olacak prim */
export const outPx = (t: ChefTrade): number => t.entry * (1 + (floorOf(pctOf(t, t.hi)) ?? -CHEF.sl));

export const heldOf = (t: ChefTrade): number => (t.out ? 0 : t.qty - (t.sells ?? []).reduce((a, x) => a + x.n, 0));
/** açık işlemin şu anki sonucu ($, ücretsiz): satılanlar + eldeki */
export const openNet = (t: ChefTrade, bid: number): number => ((t.sells ?? []).reduce((a, x) => a + (x.px - t.entry) * x.n, 0) + (bid - t.entry) * heldOf(t)) * 100;
/** n kontrat satıldı; elde kalmadıysa işlem ortalama satış fiyatıyla kapanır */
export function sellPart(t: ChefTrade, n: number, x: { at: number; px: number; why: ExitWhy; text: string }, under: number): void {
  const s = (t.sells ??= []);
  s.push({ at: x.at, px: x.px, n, why: x.text });
  if (heldOf(t) <= 0) t.out = { at: x.at, px: s.reduce((a, y) => a + y.px * y.n, 0) / t.qty, why: x.why, under, text: x.text };
}

/** Engine/BOGA Şef kaydını işler: alış ve satışlar aynı an, aynı fiyat, aynı adet. Elle eklenen/azaltılan kontratta satış oranlanır. create=false: yeni işlem açılmaz. Günlük satırlarını döner. */
export function followEngine(trades: ChefTrade[], f: Follow, create: boolean): { t: number; text: string }[] {
  const b = f.buy, log: { t: number; text: string }[] = [];
  if (!b || f.manual) return log;
  let t = trades.find((x) => x.eng === f.id);
  if (!t) {
    if (!create) return log;
    t = {
      id: `oe${f.trigAt}`, eng: f.id, k: 0, sells: [], sym: "SPY", side: f.side, strike: f.strike, expiry: f.expiry, occ: f.occ, qty: b.n, mode: "sim", sig: f.trigAt, at: b.t, entry: b.prem, under: b.under ?? f.strike, atr1: 0,
      bid0: b.prem, ask0: b.prem, rvol: null, why: "Engine ile aynı anda", stopPx: null, hi: b.prem, lo: b.prem, best: 0, seen: b.t, note: "yeni açıldı", out: null,
    };
    trades.push(t);
    log.push({ t: b.t, text: `${t.side} ${t.strike} Engine ile alındı: ${b.n} kontrat $${b.prem.toFixed(2)}` });
  }
  if (t.out) return log;
  t.hi = Math.max(t.hi, b.prem * (1 + f.hi)); t.lo = Math.min(t.lo, b.prem * (1 + f.lo));
  const all = f.sells ?? [];
  for (let k = t.k ?? 0; k < all.length && !t.out; k++) {
    const s = all[k], before = b.n - all.slice(0, k).reduce((a, x) => a + x.n, 0), held = heldOf(t), last = s.n >= before;
    const n = last ? held : held === before ? s.n : Math.min(held - 1, Math.round((held * s.n) / before));
    t.k = k + 1;
    if (n <= 0) continue;
    sellPart(t, n, { at: s.t, px: s.prem, why: "ENGINE", text: s.why }, f.out?.under ?? t.under);
    log.push({ t: s.t, text: `${t.side} ${t.strike} Engine ile satıldı: ${n} kontrat $${s.prem.toFixed(2)} (${pct(s.prem / t.entry - 1)}) · ${s.why}` });
  }
  if (!t.out) t.note = `elde ${heldOf(t)}/${t.qty} kontrat, Engine satınca satılır (Engine: ${engineHeld(f)})`;
  return log;
}
