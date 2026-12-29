/**
 * OPSİYON ŞEFİ (v1.0, 2026-12-29, kullanıcı talebi) — /admin/opsiyonsefi. SPY Engine, BOGA Şef ve Hunter'dan AYRI, yalnız simülasyon. Saf fonksiyonlar.
 * Neden: 29 Aralık 10:01–10:14 düşüşünde 15m yön zayıf olduğu için diğer sistemler onay bekledi; 737 PUT o arada 0,43'ten 0,97'ye çıktı.
 * GİRİŞ (kapanan 1m mum, iki yön): VWAP KAYBI / GERİ ALIŞI — aşağıdakilerin hepsi:
 *   · kapanış VWAP'ın ve 1m EMA20'nin işlem yönünde, son 4 mumda en az bir kapanış öbür tarafta (hareketin başı)
 *   · kapanış son 5 mumun en uç kapanışını geçti ve mum işlem yönünde
 *   · son 7 mumun ucu önceki 18 mumunkinden geride (PUT: alçalan tepe · CALL: yükselen dip)
 *   15m yön, hacim ve "günün tarzı" şartı YOKTUR: zayıf yönlü günleri kaçırmamak bu sistemin amacıdır.
 * ÇIKIŞ: prim −%30 · 1m kapanış son 7 mumun ucunun gerisinde · 10 dk'da +%10 görülmedi · +%20 görülünce en az +%12 kilitli, +%30'dan sonra zirve kârın %60'ı.
 */
import { ema, isRthBar, isTradingDay, nyClock, nyDateTimeToEpoch, nyParts, rthCloseMinOf, sessionVwap, type Bar } from "../spyengine/core";
import { noonShut, NOON_STOP } from "../spyengine/follow";
import { DIR, pctOf, type ExitWhy, type HTrade } from "../hunter/engine";

export const CHEF_VERSION = "1.0";
export const CHEF_VERSION_DATE = "2026-12-29";
export const CHEF = {
  /** ilk karar 09:40 · son giriş kapanıştan 60 dk, zorunlu çıkış 10 dk önce */
  first: 580, lastEntry: 60, eod: 10,
  near: 4, closes: 5, swing: 6, back: 25, pad: 0.2,
  sl: 0.3, holdMin: 10, go: 0.1, lock: [0.2, 0.12], trail: [0.3, 0.6],
  minPrem: 0.2, maxSpread: 0.1, lateSec: 25, maxQty: 10,
} as const;

const f2 = (v: number) => v.toFixed(2).replace(".", ",");
const pct = (v: number) => `${v < 0 ? "−" : "+"}%${Math.abs(v * 100).toFixed(0)}`;
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
export type Side = "CALL" | "PUT";

/** bir yönün şu anki hâli: tetik oluştu mu, oluşması için sıradaki 1m kapanış nerede olmalı */
export interface SideRead { side: Side; ok: boolean; /** gereken kapanış (sıradaki mum) */ need: number; /** tetik olabilir mi; değilse neden */ wait: string | null; stopPx: number }
export interface ChefRead { at: number; px: number; vwap: number; e20: number; sides: Record<Side, SideRead> }

/** m1c: kapanmış 1m mumlar (önceki günler + bugün) */
export function readChef(m1c: Bar[], now: number): ChefRead | null {
  const ymd = nyParts(now).ymd, o = nyDateTimeToEpoch(ymd, 570), rth = m1c.slice(-1500).filter(isRthBar).slice(-520), day = rth.filter((b) => b.time >= o), i = day.length - 1;
  if (i < 9) return null;
  const vw = sessionVwap(day) as number[], w = rth.slice(-(day.length + 120)), off = w.length - day.length, e = ema(w.map((b) => b.close), 20), e20 = e[i + off];
  if (e20 == null || vw[i] == null) return null;
  const a = mean(rth.slice(-14).map((b) => b.high - b.low)), z = day[i];
  const one = (side: Side): SideRead => {
    const d = DIR(side), lo = (b: Bar) => (d === 1 ? b.low : -b.high), c = d * z.close;
    const ext = (from: number, to: number) => { let m = Infinity; for (let k = Math.max(0, from); k < to; k++) m = Math.min(m, lo(day[k])); return m; };
    const top = (from: number, to: number) => { let m = -Infinity; for (let k = Math.max(0, from); k < to; k++) m = Math.max(m, d * day[k].close); return m; };
    const other = (from: number, to: number) => { for (let k = Math.max(0, from); k < to; k++) if (d * (day[k].close - vw[k]) <= 0) return true; return false; };
    const s = ext(i - CHEF.swing, i + 1), old = ext(i - CHEF.back, i - CHEF.swing);
    const ok = c > d * vw[i] && c > d * e20 && other(i - CHEF.near, i) && c > d * z.open && s > old && c > top(i - CHEF.closes, i);
    // sıradaki mum için
    const s1 = ext(i + 1 - CHEF.swing, i + 1), old1 = ext(i + 1 - CHEF.back, i + 1 - CHEF.swing);
    const wait = !other(i + 1 - CHEF.near, i + 1) ? `fiyat zaten VWAP'ın ${d === 1 ? "üstünde" : "altında"}, yeni kesişim bekleniyor` : s1 <= old1 ? (d === 1 ? "yükselen dip yok" : "alçalan tepe yok") : null;
    return { side, ok, need: d * Math.max(d * vw[i], d * e20, top(i + 1 - CHEF.closes, i + 1)), wait, stopPx: d * (s - CHEF.pad * a) };
  };
  return { at: z.time + 60, px: z.close, vwap: vw[i], e20, sides: { CALL: one("CALL"), PUT: one("PUT") } };
}
export const whyOf = (r: ChefRead, side: Side) => `1m kapanış ${f2(r.px)}, VWAP ${f2(r.vwap)} ${side === "CALL" ? "üstüne çıktı, yükselen dip" : "altına indi, alçalan tepe"}`;

/** Otomatik giriş şu an kapalıysa nedeni */
export function chefGate(day: HTrade[], now: number): string | null {
  const p = nyParts(now), close = rthCloseMinOf(p.ymd);
  if (!isTradingDay(p.ymd) || p.minutes < 570 || p.minutes >= close) return "seans kapalı";
  if (p.minutes < CHEF.first) return `ilk karar ${nyClock(nyDateTimeToEpoch(p.ymd, CHEF.first))}`;
  if (day.some((t) => !t.out)) return "açık işlem var";
  if (p.minutes > close - CHEF.lastEntry) return "son giriş saati geçti";
  return noonShut(p.ymd, day.map((t) => t.at), now) ? NOON_STOP.why : null;
}

/** görülen en iyi kârın karşılığı olan taban kâr (yoksa null) */
export const floorOf = (peak: number): number | null => (peak >= CHEF.trail[0] - 1e-9 ? peak * CHEF.trail[1] : peak >= CHEF.lock[0] - 1e-9 ? CHEF.lock[1] : null);
export type ChefTrade = HTrade & { /** stop/kilit bir önceki okumada da görüldü */ low2?: boolean };

/** Her fiyat okumasında. bar: son kapanan 1m mum. Tek hatalı kotasyon satış yapmasın diye stop ve kilit art arda iki okuma ister. */
export function stepChef(t: ChefTrade, bid: number, now: number, bar: Bar | undefined): { why: ExitWhy; text: string; px: number } | null {
  const g = pctOf(t, bid), peak = pctOf(t, t.hi), fl = floorOf(peak), hit = g <= -CHEF.sl ? "STOP" : fl != null && g <= fl ? "KÂR KORUMA" : null;
  t.lo = Math.min(t.lo, bid);
  if (hit) {
    if (t.low2) return { why: hit, px: bid, text: hit === "STOP" ? `stop −%${Math.round(CHEF.sl * 100)}` : `en iyi ${pct(peak)}, ${pct(g)} ile satıldı` };
    t.low2 = true;
  } else { t.low2 = false; t.hi = Math.max(t.hi, bid); }
  const best = pctOf(t, t.hi), d = DIR(t.side), ymd = nyParts(now).ymd;
  if (bar && bar.time >= t.sig && t.stopPx != null && (bar.close - t.stopPx) * d < 0) return { why: "YANLIŞ GİRİŞ", px: bid, text: `1m mum ${f2(t.stopPx)} ${d === 1 ? "altında" : "üstünde"} kapandı` };
  if (now >= nyDateTimeToEpoch(ymd, rthCloseMinOf(ymd) - CHEF.eod)) return { why: "GÜN SONU", px: bid, text: "gün sonu kapanışı" };
  const left = CHEF.holdMin * 60 - (now - t.at);
  if (left <= 0 && best < CHEF.go) return { why: "SÜRE", px: bid, text: `${CHEF.holdMin} dk içinde ${pct(CHEF.go)} görmedi` };
  const f = floorOf(best);
  t.note = f != null ? `en iyi ${pct(best)}, en az ${pct(f)} kilitli` : best >= CHEF.go ? `en iyi ${pct(best)}, +%20'de kâr kilitlenir` : `${Math.max(1, Math.ceil(left / 60))} dk içinde ${pct(CHEF.go)} görmeli`;
  return null;
}
/** şu an satışa neden olacak prim */
export const outPx = (t: ChefTrade): number => t.entry * (1 + (floorOf(pctOf(t, t.hi)) ?? -CHEF.sl));
