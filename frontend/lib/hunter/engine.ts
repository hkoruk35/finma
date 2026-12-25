/**
 * HUNTER (2026-12-24, kullanıcı talebi) — hızlı scalp avcısının SAF kuralları (SPY · QQQ · IWM). Veri çekmez, kayıt tutmaz, emir göndermez.
 * SPY Engine'den (tracker.ts) tamamen bağımsızdır; yalnız ortak gösterge fonksiyonlarını kullanır.
 *
 * v1.4 (kullanıcı tarifi, SPY + ATM): 5m grafik yönü ve günün tarzını, 1m grafik girişi, opsiyon primi çıkışı belirler.
 *  1. Rejim    : TREND (altı koşulun hepsi) hedef +%20 · NORMAL hedef +%10 · YATAY işlem yok. Yalnız kapanmış 5m mumlar.
 *  2. Giriş    : kapanan 1m mum: EMA8/EMA20 ve VWAP yönünde, güçlü gövde, hacim, önceki mumun ucunu kapanışla kırma.
 *                Normal günde ayrıca VWAP teması ya da 30 dk'lık seviyenin kırılması. 12:00 sonrası hacim ≥ 1,5×.
 *  3. Kontrat  : ATM, prim ≥ $0,50. Bugünün vadesi ucuzsa bir sonraki vadenin ATM'si. Yalnız ACTIVE endeksler işlem açar.
 *  4. Çıkış    : hedef / −%20 / en çok 5 dk; 30 saniyede bir yanlış giriş ve momentum kontrolü.
 *  5. Fren     : kapanıştan sonra bir 5m mum kapanışı beklenir; art arda 3 stopta gün biter.
 * Ölçüm 1–24 Ara (18 seans, SPY + ATM, model prim): 71 işlem, %62 kazanan, +$316; önceki kural −$515.
 */

import { atr, bucketAggregate, ema, isRthBar, isTradingDay, nyClock, nyDateTimeToEpoch, nyParts, rthCloseMinOf, sessionVwap, type Bar } from "../spyengine/core";
import type { OptSide } from "../spyengine/optionPick";

export const HUNTER_VERSION = "1.4";
export const HUNTER_VERSION_DATE = "2026-12-24";
export const HSYMS = ["SPY", "QQQ", "IWM"] as const;
export type HSym = (typeof HSYMS)[number];
/** yeni işlem açan endeksler: ölçümde QQQ ve IWM ekside kaldı (kullanıcı kararı 2026-12-24) */
export const ACTIVE: readonly HSym[] = ["SPY"];
export const isHSym = (s: string): s is HSym => (HSYMS as readonly string[]).includes(s);

export const RULES = {
  tpTrend: 0.2, tpNormal: 0.1, sl: 0.2, holdMin: 5, maxStops: 3, minPrem: 0.5,
  /** 1m tetik: gövde/aralık, aralık (ATR katı), hacim (son 20 muma göre) */
  body: 0.5, rng: 0.8, volTrend: 1, volNormal: 1.2,
  /** öğleden sonra: hem son 20 muma hem aynı dakikanın önceki günlerine göre hacim */
  pmFrom: 720, volPm: 1.5,
  /** çıkış kontrolü: kaç sn'de bir; ekside iken kaç sn yeni uç yoksa momentum bitmiş sayılır */
  checkSec: 30, staleSec: 90,
  /** ilk giriş 09:35; son giriş kapanıştan 30 dk, zorunlu çıkış 10 dk önce */
  openAfter: 5, lastEntry: 30, eod: 10,
  /** gerçek hesap ve adet kilidi: yeni kurallarla bu kadar işlem net artıda bitmeli */
  proveTrades: 50,
} as const;

export type Dir = 1 | -1 | 0;
export const sideOf = (d: Dir): OptSide | null => (d === 1 ? "CALL" : d === -1 ? "PUT" : null);

export type Regime = "TREND" | "NORMAL" | "YATAY";
export interface DirRead {
  /** işlem aranan yön (yatayda ya da EMA ile VWAP çelişince 0) */
  d: Dir; regime: Regime; tp: number;
  vwap: number | null; px: number | null; atr1: number | null; atr5: number | null;
  /** son 5m EMA8×EMA20 kesişimi (mum kapanış anı): bilgi */
  cross: { t: number; d: 1 | -1; ago: number } | null;
  checks: { text: string; ok: boolean }[];
}

/** Kapanmış mumlar: 1m serisinden (uzatılmış seans dahil) `now` anına kadar */
export const closedOf = (b: Bar[], step: number, now: number) => { let n = b.length; while (n > 0 && b[n - 1].time + step > now) n--; return n === b.length ? b : b.slice(0, n); };
export const to5m = (m1: Bar[]) => bucketAggregate(m1, 5);

const f2 = (v: number | null) => (v == null ? "—" : v.toFixed(2).replace(".", ","));

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const sgn = (v: number): Dir => (v > 0 ? 1 : v < 0 ? -1 : 0);
const todayOf = (m1c: Bar[], now: number) => { const o = nyDateTimeToEpoch(nyParts(now).ymd, 570); return m1c.filter((b) => b.time >= o && isRthBar(b)); };

/** 5m okuması. m1c: önceki günler + bugün (kapanmış 1m). */
export function readDir(m1c: Bar[], now: number): DirRead {
  const w = m1c.slice(-900), day = todayOf(w, now), atr1 = atr(w.slice(-60), 14).at(-1) ?? null;
  const m5 = closedOf(to5m(w), 300, now), cl = m5.map((b) => b.close), E8 = ema(cl, 8), E20 = ema(cl, 20), n = m5.length - 1;
  const r5 = closedOf(to5m(m1c.filter(isRthBar).slice(-600)), 300, now), atr5 = atr(r5.slice(-40), 14).at(-1) ?? null;
  const vw = sessionVwap(day), vwap = vw.at(-1) ?? null, px = day.at(-1)?.close ?? null;
  const none = (text: string): DirRead => ({ d: 0, regime: "YATAY", tp: 0, vwap, px, atr1, atr5, cross: null, checks: [{ text, ok: false }] });
  if (n < 25 || day.length < RULES.openAfter || vwap == null || px == null || !atr5) return none("ilk 5m mum bekleniyor");
  const e8 = (i: number) => E8[i] as number, e20 = (i: number) => E20[i] as number, o = day[0].time;
  const t5 = r5.filter((b) => b.time >= o), off = m5.length - t5.length;
  let cross: DirRead["cross"] = null;
  for (let i = n; i > off; i--) if (e8(i) > e20(i) !== e8(i - 1) > e20(i - 1)) { cross = { t: m5[i].time + 300, d: e8(i) > e20(i) ? 1 : -1, ago: n - i }; break; }
  // son bir saatte VWAP ve EMA kesişim sayısı, iki ortalamanın arası
  const vAt = (b: Bar) => vw[Math.min(vw.length - 1, Math.round((b.time + 300 - o) / 60) - 1)] as number, from = Math.max(0, t5.length - 12);
  let xV = 0, xE = 0;
  for (let k = from; k < t5.length; k++) {
    const q = k + off;
    if (k > from && t5[k].close > vAt(t5[k]) !== t5[k - 1].close > vAt(t5[k - 1])) xV++;
    if (e8(q) > e20(q) !== e8(q - 1) > e20(q - 1)) xE++;
  }
  const gap = Math.abs(e8(n) - e20(n)) / atr5, V = sgn(px - vwap), E = sgn(e8(n) - e20(n)), s8 = sgn(e8(n) - e8(n - 1)), s20 = sgn(e20(n) - e20(n - 1));
  const dir: Dir = E === V ? E : 0, up = dir === 1, last6 = m5.slice(-6), last8 = r5.slice(-8);
  const vUp = mean(last8.filter((b) => b.close > b.open).map((b) => b.volume || 0)), vDn = mean(last8.filter((b) => b.close < b.open).map((b) => b.volume || 0));
  const two = dir !== 0 && t5.length >= 2 && [n, n - 1].every((q) => (m5[q].close - e8(q)) * dir > 0 && (m5[q].close - m5[q].open) * dir >= 0);
  const hold = dir !== 0 && last6.every((b, k) => (b.close - e20(n - last6.length + 1 + k)) * dir >= 0);
  const vol = dir !== 0 && (vUp && vDn ? sgn(vUp - vDn) : vUp ? 1 : vDn ? -1 : 0) === dir;
  const checks = [
    { text: `fiyat VWAP ${V >= 0 ? "üstünde" : "altında"} (${f2(vwap)})`, ok: dir !== 0 },
    { text: `5m EMA8, EMA20 ${E >= 0 ? "üstünde" : "altında"}`, ok: dir !== 0 },
    { text: "iki EMA da aynı yöne eğimli", ok: dir !== 0 && s8 === dir && s20 === dir },
    { text: "son iki 5m kapanış yönü destekliyor", ok: two },
    { text: "geri çekilmede EMA20 korundu", ok: hold },
    { text: `${up ? "yükseliş" : "düşüş"} mumlarında hacim daha yüksek`, ok: vol },
  ];
  const flat = xE >= 2 ? "EMA8 ile EMA20 dolanmış" : xV >= 4 ? "VWAP sürekli kesiliyor" : gap < 0.1 ? "EMA8 ile EMA20 iç içe" : null;
  const regime: Regime = checks.every((c) => c.ok) ? "TREND" : flat ? "YATAY" : "NORMAL";
  if (regime === "YATAY") checks.unshift({ text: `yatay: ${flat}`, ok: false });
  return { d: regime === "YATAY" ? 0 : dir, regime, tp: regime === "TREND" ? RULES.tpTrend : RULES.tpNormal, vwap, px, atr1, atr5, cross, checks };
}

export interface Trigger { ok: boolean; text: string; rvol: number | null; /** tetik mumunun ters ucu: burası aşılırsa giriş yanlıştı */ stopPx: number | null }
/** Son kapanan 1m mum tetik mi. Eksik olan ilk koşul yazıyla döner. */
export function readTrigger(m1c: Bar[], r: DirRead, now: number): Trigger {
  const d = r.d, rth = m1c.filter(isRthBar).slice(-600), day = todayOf(m1c.slice(-900), now), b = day.at(-1), p = rth.at(-2);
  const no = (text: string, rvol: number | null = null): Trigger => ({ ok: false, text, rvol, stopPx: null });
  if (!d) return no(r.regime === "YATAY" ? "yatay piyasa: işlem aranmıyor" : "EMA ve VWAP aynı yönü göstermiyor");
  if (!b || !p || day.length < 5 || r.vwap == null || !r.atr1 || !r.atr5) return no("1m mum bekleniyor");
  const c1 = m1c.slice(-150).map((x) => x.close), e8 = ema(c1, 8).at(-1) ?? null, e20 = ema(c1, 20).at(-1) ?? null, above = d === 1;
  const av = mean(rth.slice(-21, -1).map((x) => x.volume || 0)), rv = av > 0 ? (b.volume || 0) / av : 0, rvol = Math.round(rv * 10) / 10;
  if (e8 == null || e20 == null || sgn(e8 - e20) !== d) return no(`1m EMA8, EMA20'nin ${above ? "üstüne" : "altına"} geçmeli`, rvol);
  if (d === 1 ? b.close <= p.high : b.close >= p.low) return no(`${f2(d === 1 ? p.high : p.low)} ${above ? "üstünde" : "altında"} 1m kapanış bekleniyor`, rvol);
  const rng = b.high - b.low;
  if (!(rng > 0) || ((b.close - b.open) * d) / rng < RULES.body || rng / r.atr1 < RULES.rng) return no("güçlü gövdeli 1m mum bekleniyor", rvol);
  const mins = nyParts(b.time).minutes, pm = mins + 1 >= RULES.pmFrom, need = Math.max(r.regime === "TREND" ? RULES.volTrend : RULES.volNormal, pm ? RULES.volPm : 0);
  if (rv < need) return no(`hacim ${f2(rv)}×, en az ${f2(need)}× gerekli`, rvol);
  if (pm) {
    // aynı dakikanın önceki 5 seanstaki hacmi: öğle saatinin sakinliği hesaba katılır
    const at = new Map(rth.length ? m1c.map((x) => [x.time, x.volume || 0] as const) : []), prev: number[] = [];
    for (let k = 1; k <= 12 && prev.length < 5; k++) { const v = at.get(nyDateTimeToEpoch(nyParts(b.time - k * 86400).ymd, mins)); if (v) prev.push(v); }
    const base = mean(prev), rt = base > 0 ? (b.volume || 0) / base : 0;
    if (rt < RULES.volPm) return no(base > 0 ? `12:00 sonrası hacim bu saatin normaline göre ${f2(rt)}×, en az ${f2(RULES.volPm)}× gerekli` : "bu saatin geçmiş hacmi yok", rvol);
  }
  let how = "önceki mum kırıldı";
  if (r.regime === "NORMAL") {
    const vw = sessionVwap(day), near = 0.1 * r.atr5, last = day.slice(-8), prev30 = day.slice(-31, -1);
    const touch = last.some((x, k) => { const v = vw[vw.length - last.length + k] as number; return x.low <= v + near && x.high >= v - near; });
    const lvl = d === 1 ? b.close > Math.max(...prev30.map((x) => x.high)) : b.close < Math.min(...prev30.map((x) => x.low));
    if (!touch && !lvl) return no("VWAP teması ya da seviye kırılması bekleniyor", rvol);
    how = lvl ? "seviye kırıldı" : "VWAP'tan döndü";
  }
  return { ok: true, rvol, stopPx: d === 1 ? b.low : b.high, text: `${r.regime === "TREND" ? "trend" : "normal gün"} · ${how} · hacim ${f2(rv)}×` };
}

export type ExitWhy = "TP" | "STOP" | "SÜRE" | "MOMENTUM YOK" | "YANLIŞ GİRİŞ" | "KÂR KORUMA" | "GÜN SONU" | "ELLE";
export interface HTrade {
  id: string; sym: HSym; side: OptSide; strike: number; expiry: string; occ: string; qty: number;
  /** sim = canlı Tradier fiyatıyla sanal · live = gerçek hesap */
  mode: "sim" | "live";
  /** tetik mumunun kapanışı ve alış anı (sn) */
  sig: number; at: number; entry: number; under: number; atr1: number;
  /** tetik anındaki kotasyon */
  bid0: number; ask0: number;
  rvol: number | null; why: string;
  /** v1.4: günün tarzı, hedef oranı ve yanlış giriş seviyesi (önceki kurallarla açılan kayıtta yok) */
  regime?: Regime; tp?: number; stopPx?: number | null;
  /** lehte en iyi / en kötü satış fiyatı, dayanağın en iyi yolu ve anı */
  hi: number; lo: number; best: number; bestAt?: number;
  /** son 30 sn kontrolünün anı ve takip notu */
  seen: number; note: string;
  out?: { at: number; px: number; why: ExitWhy; under: number; text: string } | null;
}

export const DIR = (s: OptSide) => (s === "CALL" ? 1 : -1);
export const pctOf = (t: Pick<HTrade, "entry">, px: number) => px / t.entry - 1;
export const tpOf = (t: Pick<HTrade, "tp">) => t.tp ?? RULES.tpTrend;
export const tpPx = (t: Pick<HTrade, "entry" | "tp">) => Math.ceil(t.entry * (1 + tpOf(t)) * 100 - 1e-6) / 100;
export const slPx = (entry: number) => Math.max(0.01, Math.floor(entry * (1 - RULES.sl) * 100 + 1e-6) / 100);
const pct = (v: number) => `${v < 0 ? "−" : "+"}%${Math.abs(v * 100).toFixed(0)}`;

/** Her fiyat okumasında: hedef, stop, gün sonu, süre; 30 saniyede bir yanlış giriş ve momentum kontrolü */
export function tickExit(t: HTrade, bid: number, under: number | null, now: number): { why: ExitWhy; text: string; px: number } | null {
  t.hi = Math.max(t.hi, bid); t.lo = Math.min(t.lo, bid);
  const d = DIR(t.side), way = under == null ? null : (under - t.under) * d, gain = pctOf(t, bid);
  if (way != null && way > t.best + 1e-6) { t.best = way; t.bestAt = now; }
  // hedef limit satıştır: hedef fiyattan dolar · stop piyasadan: o anki alıcı fiyatı
  if (bid >= tpPx(t)) return { why: "TP", px: tpPx(t), text: `hedef ${pct(tpOf(t))}` };
  if (bid <= slPx(t.entry)) return { why: "STOP", px: bid, text: "stop −%20" };
  const ymd = nyParts(now).ymd;
  if (now >= nyDateTimeToEpoch(ymd, rthCloseMinOf(ymd) - RULES.eod)) return { why: "GÜN SONU", px: bid, text: "gün sonu kapanışı" };
  if (now - t.at >= RULES.holdMin * 60) return { why: "SÜRE", px: bid, text: `${RULES.holdMin} dk doldu` };
  if (now - Math.max(t.at, t.seen) < RULES.checkSec) return null;
  t.seen = now;
  if (under != null && t.stopPx != null && (under - t.stopPx) * d < 0) return { why: "YANLIŞ GİRİŞ", px: bid, text: `fiyat tetik mumunun ${d === 1 ? "dibinin altına indi" : "tepesinin üstüne çıktı"} (${f2(t.stopPx)})` };
  const stale = now - (t.bestAt ?? t.at);
  if (gain <= 0 && stale >= RULES.staleSec) return { why: "MOMENTUM YOK", px: bid, text: `${Math.round(stale)} sn'dir yeni uç yok, işlem ekside` };
  t.note = stale >= RULES.checkSec ? `yavaşladı: ${Math.round(stale)} sn'dir yeni uç yok (${pct(gain)})` : `momentum sürüyor (${pct(gain)}, tepe ${pct(pctOf(t, t.hi))})`;
  return null;
}

/** ── Kayıt özeti ve rapor ── */
export interface Stat { n: number; win: number; tp: number; stop: number; net: number; gross: number; avgPct: number; pf: number | null; avgMin: number; maxDd: number; byWhy: Record<string, { n: number; net: number }> }
export const usdOf = (t: HTrade) => (t.out ? (t.out.px - t.entry) * 100 * t.qty : 0);
export function statOf(ts: HTrade[], fee: number): Stat {
  const c = ts.filter((t) => t.out).sort((a, b) => a.out!.at - b.out!.at);
  let net = 0, gross = 0, plus = 0, minus = 0, top = 0, dd = 0, win = 0;
  const byWhy: Stat["byWhy"] = {};
  for (const t of c) {
    const g = usdOf(t), v = g - fee * 2 * t.qty;
    gross += g; net += v; if (v > 0) { win++; plus += v; } else minus -= v;
    top = Math.max(top, net); dd = Math.max(dd, top - net);
    const w = (byWhy[t.out!.why] ??= { n: 0, net: 0 }); w.n++; w.net += v;
  }
  const avg = (f: (t: HTrade) => number) => (c.length ? c.reduce((a, t) => a + f(t), 0) / c.length : 0);
  return { n: c.length, win, tp: byWhy.TP?.n ?? 0, stop: byWhy.STOP?.n ?? 0, net, gross, avgPct: avg((t) => pctOf(t, t.out!.px)), pf: minus > 0 ? plus / minus : null, avgMin: avg((t) => (t.out!.at - t.at) / 60), maxDd: dd, byWhy };
}

/** art arda stop: STOP sayacı artırır, kârlı kapanış sıfırlar, küçük zararlı diğer çıkışlar sayacı değiştirmez */
export function stopStreak(ts: HTrade[]): number {
  let k = 0;
  for (const t of ts.filter((x) => x.out).sort((a, b) => a.out!.at - b.out!.at)) { if (t.out!.why === "STOP") k++; else if (t.out!.px > t.entry) k = 0; if (k >= RULES.maxStops) return k; }
  return k;
}

/** Bu endekste şimdi giriş açık mı (yön/tetik dışındaki frenler) */
export function gateOf(sym: HSym, day: HTrade[], now: number): string | null {
  const p = nyParts(now), close = rthCloseMinOf(p.ymd);
  if (!isTradingDay(p.ymd) || p.minutes < 570 || p.minutes >= close) return "seans kapalı";
  if (p.minutes < 570 + RULES.openAfter) return "ilk 5m mum bekleniyor";
  if (p.minutes >= close - RULES.lastEntry) return "son giriş saati geçti";
  if (!ACTIVE.includes(sym)) return `yeni işlem kapalı (yalnız ${ACTIVE.join(", ")})`;
  if (stopStreak(day) >= RULES.maxStops) return `art arda ${RULES.maxStops} stop: gün bitti`;
  if (day.some((t) => t.sym === sym && !t.out)) return "açık işlem var";
  const last = Math.max(0, ...day.filter((t) => t.sym === sym && t.out).map((t) => t.out!.at)), free = Math.ceil(last / 300) * 300;
  return now < free ? `${nyClock(free)} 5m kapanışı bekleniyor` : null;
}
