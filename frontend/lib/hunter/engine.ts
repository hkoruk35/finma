/**
 * HUNTER (2026-12-24, kullanıcı talebi) — hızlı scalp avcısının SAF kuralları (SPY · QQQ · IWM). Veri çekmez, kayıt tutmaz, emir göndermez.
 * SPY Engine'den (tracker.ts) tamamen bağımsızdır; yalnız ortak gösterge fonksiyonlarını kullanır.
 *
 *  1. Yön (v1.2): ÖNCE son kapanan 5m mumda isimli formasyon + hacim (≥ 1,2× son 10 mum), SONRA onay: kapanış EMA20'nin, fiyat VWAP'ın
 *     doğru tarafında ve EMA8 eğimi aynı yönde. EMA8×EMA20 kesişimi/dizilimi şart değil (gecikmeli; yalnız bilgi).
 *     Ölçüm 1–24 Ara (18 seans, model prim): SPY eski kural −$376 → +$59; eşik 1,0–1,8 arasında sonuç benzer.
 *  2. Giriş    : 1m EMA8'e geri çekilme, ardından önceki 1m mumu KAPANIŞLA kırma. Hacim bilgi.
 *  3. Kontrat  : ATM, prim ≥ $0,50. Bugünün vadesi ucuzsa bir sonraki vadenin ATM'si.
 *  4. Çıkış    : +%20 / −%20 / en çok 15 dk.
 *  5. Fren     : endeks başına işlem arası 10 dk; art arda 3 stopta gün biter (üç endeks birlikte).
 *  7. Takip    : 3 dk'da momentum yoksa kapat; kârdayken (≥ +%1) kapanan 1m mumlar dönüş gösterirse kârı al.
 */

import { atr, bucketAggregate, ema, isRthBar, nyDateTimeToEpoch, nyParts, rthCloseMinOf, sessionVwap, type Bar } from "../spyengine/core";
import { detectCandlePatterns } from "../spyengine/candlePatterns";
import type { OptSide } from "../spyengine/optionPick";

export const HUNTER_VERSION = "1.2";
export const HUNTER_VERSION_DATE = "2026-12-24";
export const HSYMS = ["SPY", "QQQ", "IWM"] as const;
export type HSym = (typeof HSYMS)[number];
export const isHSym = (s: string): s is HSym => (HSYMS as readonly string[]).includes(s);

export const RULES = {
  tp: 0.2, sl: 0.2, holdMin: 15, gapMin: 10, maxStops: 3, minPrem: 0.5,
  /** momentum kontrolü (dk) ve gereken en az lehte yol (1m ATR katı) */
  flatMin: 3, flatAtr: 0.5,
  /** kâr koruma: en az kâr ve gereken dönüş işareti */
  lockPct: 0.01, lockSigns: 2,
  /** geri çekilme en çok kaç 1m mum önce olabilir */
  pullBars: 5,
  /** 5m formasyon mumunun hacmi: önceki 10 mum ortalamasının en az bu katı */
  volMin: 1.2,
  /** ilk giriş 09:35; son giriş kapanıştan 30 dk, zorunlu çıkış 10 dk önce */
  openAfter: 5, lastEntry: 30, eod: 10,
  /** hedef günlük işlem ve tek kontrat aşaması */
  dayGoal: 20, proveTrades: 50,
} as const;

export type Dir = 1 | -1 | 0;
export const sideOf = (d: Dir): OptSide | null => (d === 1 ? "CALL" : d === -1 ? "PUT" : null);

export interface DirRead {
  d: Dir;
  e8: number | null; e20: number | null; slope8: number; slope20: number;
  vwap: number | null; px: number | null; atr1: number | null;
  /** son 5m EMA8×EMA20 kesişimi (mum kapanış anı) */
  cross: { t: number; d: 1 | -1; ago: number } | null;
  checks: { text: string; ok: boolean }[];
  /** yönü veren 5m formasyon ve hacim katı */
  setup: string | null; vol5: number | null;
}

/** Kapanmış mumlar: 1m serisinden (uzatılmış seans dahil) `now` anına kadar */
export const closedOf = (b: Bar[], step: number, now: number) => { let n = b.length; while (n > 0 && b[n - 1].time + step > now) n--; return n === b.length ? b : b.slice(0, n); };
export const to5m = (m1: Bar[]) => bucketAggregate(m1, 5);

const f2 = (v: number | null) => (v == null ? "—" : v.toFixed(2).replace(".", ","));

/** m1: önceki günler + bugün (kapanmış). Bugünün RTH mumu yoksa yön yok. */
export function readDir(m1c: Bar[], now: number): DirRead {
  const ymd = nyParts(now).ymd, m5 = closedOf(to5m(m1c), 300, now);
  const cl = m5.map((b) => b.close), E8 = ema(cl, 8), E20 = ema(cl, 20), n = m5.length - 1;
  const today = m1c.filter((b) => isRthBar(b) && nyParts(b.time).ymd === ymd);
  const vwap = today.length ? sessionVwap(today).at(-1) ?? null : null, px = today.at(-1)?.close ?? null;
  const e8 = E8[n] ?? null, e20 = E20[n] ?? null;
  const slope8 = e8 != null && E8[n - 1] != null ? e8 - (E8[n - 1] as number) : 0;
  const slope20 = e20 != null && E20[n - 1] != null ? e20 - (E20[n - 1] as number) : 0;
  let cross: DirRead["cross"] = null;
  for (let i = n; i > 0 && nyParts(m5[i].time).ymd === ymd; i--) {
    const a = E8[i], b = E20[i], pa = E8[i - 1], pb = E20[i - 1];
    if (a == null || b == null || pa == null || pb == null) break;
    if (a > b !== pa > pb) { cross = { t: m5[i].time + 300, d: a > b ? 1 : -1, ago: n - i }; break; }
  }
  const atr1 = atr(m1c.slice(-60), 14).at(-1) ?? null;
  // formasyon ve hacim yalnız normal seans mumlarından: seans dışı hacim ortalamayı bozar
  const r5 = closedOf(to5m(m1c.filter(isRthBar).slice(-120)), 300, now), k = r5.length - 1, last5 = r5[k];
  const live5 = last5 != null && last5.time + 600 > now && nyParts(last5.time).ymd === ymd;
  const av5 = k >= 10 ? r5.slice(k - 10, k).reduce((a, b) => a + (b.volume || 0), 0) / 10 : 0;
  const vol5 = live5 && av5 > 0 ? (last5.volume || 0) / av5 : null;
  const hits = live5 ? detectCandlePatterns(r5, k).filter((h) => h.key !== "doji" && h.key !== "inside_bar") : [];
  const w: Dir = !live5 || e20 == null || last5.close === e20 ? 0 : last5.close > e20 ? 1 : -1;
  const hit = hits.filter((h) => (h.direction === "LONG" ? 1 : -1) === w).sort((a, b) => b.strength - a.strength)[0] ?? null;
  const okVol = vol5 != null && vol5 >= RULES.volMin;
  const ok8 = w !== 0 && slope8 * w > 0, okV = w !== 0 && vwap != null && px != null && (px - vwap) * w > 0;
  return {
    d: today.length >= RULES.openAfter && hit && okVol && ok8 && okV ? w : 0, setup: hit?.label ?? null, vol5, e8, e20, slope8, slope20, vwap, px, atr1, cross,
    checks: [
      { text: hit ? `5m ${hit.label}` : hits.length ? `5m ${hits[0].label}: EMA20'ye ters yönde` : "5m formasyon yok", ok: !!hit },
      { text: `5m hacim ${vol5 == null ? "yok" : `${vol5.toFixed(1).replace(".", ",")}× (en az ${String(RULES.volMin).replace(".", ",")}×)`}`, ok: okVol },
      { text: w === 0 ? "5m kapanış EMA20'de" : `5m kapanış EMA20 ${w === 1 ? "üstünde" : "altında"}`, ok: w !== 0 },
      { text: `EMA8 eğimi ${slope8 > 0 ? "yukarı" : slope8 < 0 ? "aşağı" : "yatay"}`, ok: ok8 },
      { text: vwap == null || px == null ? "VWAP yok" : `fiyat VWAP ${px >= vwap ? "üstünde" : "altında"} (${f2(vwap)})`, ok: okV },
    ],
  };
}

export interface Trigger { ok: boolean; pulled: boolean; text: string; rvol: number | null }
/** Son kapanan 1m mum tetik mi: son birkaç mumda EMA8'e değme + bu mumun önceki mumu kapanışla kırması */
export function readTrigger(m1c: Bar[], d: Dir): Trigger {
  const n = m1c.length - 1;
  if (!d || n < 30) return { ok: false, pulled: false, text: "5m formasyon + hacim onayı bekleniyor", rvol: null };
  const E = ema(m1c.slice(-120).map((b) => b.close), 8), off = m1c.length - E.length;
  const b = m1c[n], p = m1c[n - 1], e = E[n - off];
  const touch = (i: number) => { const x = E[i - off]; return x != null && (d === 1 ? m1c[i].low <= x : m1c[i].high >= x); };
  let pulled = false;
  for (let i = Math.max(1, n - RULES.pullBars); i <= n; i++) if (touch(i)) pulled = true;
  const brk = d === 1 ? b.close > p.high : b.close < p.low, side = e != null && (b.close - e) * d > 0;
  const vols = m1c.slice(-21, -1).map((x) => x.volume || 0), av = vols.reduce((a, v) => a + v, 0) / (vols.length || 1);
  const ok = pulled && brk && side && b.time - p.time === 60;
  return { ok, pulled, rvol: av > 0 ? Math.round(((b.volume || 0) / av) * 10) / 10 : null,
    text: ok ? "geri çekilme sonrası önceki mum kapanışla kırıldı" : !pulled ? "1m EMA8'e geri çekilme bekleniyor" : `geri çekildi, ${f2(d === 1 ? p.high : p.low)} ${d === 1 ? "üstünde" : "altında"} kapanış bekleniyor` };
}

export type ExitWhy = "TP" | "STOP" | "SÜRE" | "MOMENTUM YOK" | "KÂR KORUMA" | "GÜN SONU" | "ELLE";
export interface HTrade {
  id: string; sym: HSym; side: OptSide; strike: number; expiry: string; occ: string; qty: number;
  /** sim = canlı Tradier fiyatıyla sanal · live = gerçek hesap */
  mode: "sim" | "live";
  /** tetik mumunun kapanışı ve alış anı (sn) */
  sig: number; at: number; entry: number; under: number; atr1: number;
  /** tetik anındaki kotasyon */
  bid0: number; ask0: number;
  /** son 5m EMA8/20 kesişimi kaç 5m mum önceydi (null = bugün yok) */
  crossAgo: number | null; rvol: number | null; why: string;
  /** yönü veren 5m formasyon (v1.2 öncesi kayıtta yok) */
  setup?: string | null;
  /** lehte en iyi / en kötü satış fiyatı, dayanağın en iyi yolu */
  hi: number; lo: number; best: number;
  /** son değerlendirilen 1m kapanış ve takip notu */
  seen: number; note: string;
  out?: { at: number; px: number; why: ExitWhy; under: number; text: string } | null;
}

export const DIR = (s: OptSide) => (s === "CALL" ? 1 : -1);
export const pctOf = (t: Pick<HTrade, "entry">, px: number) => px / t.entry - 1;
export const tpPx = (entry: number) => Math.ceil(entry * (1 + RULES.tp) * 100 - 1e-6) / 100;
export const slPx = (entry: number) => Math.max(0.01, Math.floor(entry * (1 - RULES.sl) * 100 + 1e-6) / 100);
const pct = (v: number) => `${v < 0 ? "−" : "+"}%${Math.abs(v * 100).toFixed(0)}`;

/** Her fiyat okumasında: hedef, stop, süre, gün sonu */
export function tickExit(t: HTrade, bid: number, under: number | null, now: number): { why: ExitWhy; text: string; px: number } | null {
  t.hi = Math.max(t.hi, bid); t.lo = Math.min(t.lo, bid);
  if (under != null) t.best = Math.max(t.best, (under - t.under) * DIR(t.side));
  // hedef limit satıştır: hedef fiyattan dolar · stop piyasadan: o anki alıcı fiyatı
  if (bid >= tpPx(t.entry)) return { why: "TP", px: tpPx(t.entry), text: "hedef +%20" };
  if (bid <= slPx(t.entry)) return { why: "STOP", px: bid, text: "stop −%20" };
  const ymd = nyParts(now).ymd;
  if (now >= nyDateTimeToEpoch(ymd, rthCloseMinOf(ymd) - RULES.eod)) return { why: "GÜN SONU", px: bid, text: "gün sonu kapanışı" };
  if (now - t.at >= RULES.holdMin * 60) return { why: "SÜRE", px: bid, text: `${RULES.holdMin} dk doldu` };
  return null;
}

/** Yeni kapanan 1m mumda: 3 dk momentum kontrolü ve kâr koruma. m1c = kapanmış mumlar. */
export function barExit(t: HTrade, m1c: Bar[], bid: number, now: number): { why: ExitWhy; text: string; px: number } | null {
  const n = m1c.length - 1, d = DIR(t.side), b = m1c[n], p = m1c[n - 1];
  if (!b || !p || b.time < t.sig || b.time <= t.seen) return null;
  t.seen = b.time;
  t.best = Math.max(t.best, ((d === 1 ? b.high : b.low) - t.under) * d);
  const e = ema(m1c.slice(-120).map((x) => x.close), 8).at(-1) ?? b.close, gain = pctOf(t, bid), peak = pctOf(t, t.hi);
  const signs: string[] = [];
  if ((b.close - e) * d < 0) signs.push("1m EMA8'in ters tarafında kapanış");
  if (d === 1 ? b.close < p.low : b.close > p.high) signs.push("önceki mum ters yönde kırıldı");
  const rng = b.high - b.low, body = (b.open - b.close) * d;
  if (rng > 0 && body / rng >= 0.5 && body >= 0.5 * t.atr1) signs.push("güçlü ters mum");
  if (peak >= 0.05 && gain <= peak * 0.5) signs.push(`kâr ${pct(peak)} tepesinden yarıya indi`);
  if (gain >= RULES.lockPct && signs.length >= RULES.lockSigns) return { why: "KÂR KORUMA", px: bid, text: signs.join(" + ") };
  const age = now - t.at;
  if (age >= RULES.flatMin * 60 - 5) {
    const need = RULES.flatAtr * t.atr1, last = m1c.slice(-RULES.flatMin).filter((x) => x.time >= t.sig);
    const fresh = last.length ? Math.max(...last.map((x) => ((d === 1 ? x.high : x.low) - t.under) * d)) : 0;
    const flat = Math.max(...last.map((x) => x.high)) - Math.min(...last.map((x) => x.low)) < t.atr1;
    if (t.best < need) return { why: "MOMENTUM YOK", px: bid, text: `${RULES.flatMin} dk'da lehte yol yetersiz (${f2(t.best)} < ${f2(need)})` };
    if (flat || (gain <= 0 && fresh < t.best - 1e-6)) return { why: "MOMENTUM YOK", px: bid, text: flat ? "son 3 mum yatay" : "yeni uç yok, işlem ekside" };
  }
  t.note = signs.length ? `uyarı: ${signs.join(" + ")}` : `momentum sürüyor (${pct(gain)}, tepe ${pct(peak)})`;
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
  if (p.weekday < 1 || p.weekday > 5 || p.minutes < 570 || p.minutes >= close) return "seans kapalı";
  if (p.minutes < 570 + RULES.openAfter) return "ilk 5m mum bekleniyor";
  if (p.minutes >= close - RULES.lastEntry) return "son giriş saati geçti";
  if (stopStreak(day) >= RULES.maxStops) return `art arda ${RULES.maxStops} stop: gün bitti`;
  if (day.some((t) => t.sym === sym && !t.out)) return "açık işlem var";
  const last = Math.max(0, ...day.filter((t) => t.sym === sym && t.out).map((t) => t.out!.at)), left = last + RULES.gapMin * 60 - now;
  return left > 0 ? `işlem arası: ${Math.ceil(left / 60)} dk kaldı` : null;
}
