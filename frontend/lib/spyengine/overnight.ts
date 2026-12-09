/**
 * v3.27 (2026-12-09, kullanıcı kararı) — GECE GÖZLEMİ · 3DTE (saf, izomorfik). YÖN ÖNERİSİ DEĞİLDİR.
 *
 * Her işlem günü 14:00 / 15:00 / 15:30 / 15:50 ET'de SPY · QQQ · IWM için aynı anda HEM CALL HEM PUT 3DTE kontratı kaydedilir
 * (aynı seçim kuralı: zincirdeki ilk ≥ 3 takvim günü vadesi, dayanağa en yakın strike — iki taraf aynı strike). Fiyatlar yalnız
 * GERÇEK ZİNCİR (Yahoo bid/ask/IV; model fiyat YOK): giriş = ask, çıkış / TP = bid. Kontrat yolu vade boyunca 5 dk aralıkla
 * saklanır (overnightStore). Bid/ask yoksa "veri yok" — doldurulmaz.
 *
 * Ölçüler (kayıttan sonradan, parametrik — saklanmaz, her okumada hesaplanır):
 *  · BİRİNCİL — YARIŞ: CALL ve PUT'tan hangisi +%20'ye (bid ≥ giriş ask × 1,2) ÖNCE ulaştı
 *  · İKİNCİL: ertesi gün 10:00'da (TA tarafı − ters taraf) getiri farkı
 *  · Sabit noktalar: ertesi gün 9:35 · 10:00 · 11:00 · gün sonu; vade boyunca en yüksek / en düşük
 *  · YÖNSÜZ KONTROL (straddle): CALL + PUT birlikte — girişten ertesi 9:35 ve 10:00'a toplam değer değişimi
 *
 * Neden yön önerisi yok (B testi, 2026-12-09): 2,9 yıl (Yahoo 60m, 700 seans) ve 60 seans (5m) üzerinde sabit 8 aday (öğleden sonra
 * trendi, son 30 dk, günlük aralıkta konum, gün getirisi, birleşik TA, VIX, haftanın günü; olay günü = geçmiş takvim yok) ilk %70'te
 * kalibre edilip son %30'da test edildi; hiçbiri "Hep CALL"u anlamlı geçmedi (kapı: p < 0,05 + iki dönemde de üstte). Kural eklenmez;
 * panel yalnız "TA görüşü" der. Delta Yahoo IV'sinden Black-Scholes ile HESAPLANIR (fiyat değil, bilgi; ayrıca işaretlenir).
 */

import { nyDateTimeToEpoch, nyParts } from "./core";

export const ON_SYMS = ["SPY", "QQQ", "IWM"] as const;
export type OnSym = (typeof ON_SYMS)[number];
export const isOnSym = (s: string): s is OnSym => (ON_SYMS as readonly string[]).includes(s);
/** kayıt saatleri (dk, NY) */
export const ON_SLOTS = [14 * 60, 15 * 60, 15 * 60 + 30, 15 * 60 + 50] as const;
export const ON_TP = 0.2;
/** seçim kuralı: zincirdeki ilk ≥ ON_DTE takvim günü vadesi */
export const ON_DTE = 3;
/** "yetersiz örnek" sınırı */
export const ON_MIN_N = 30;

export type OnSide = "CALL" | "PUT";
export type Dir = 1 | -1 | 0;
export const slotLabel = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export interface OnQuote {
  bid: number | null; ask: number | null; mid: number | null; last: number | null;
  /** Yahoo impliedVolatility (ondalık) */
  iv: number | null;
  /** Yahoo IV'sinden hesaplanan delta (Black-Scholes) — bilgi */
  delta: number | null;
  volume: number | null; oi: number | null;
}
export interface OnLeg {
  side: OnSide;
  /** yol anahtarı: `${sym}|${side}|${strike}|${expiry}` */
  key: string;
  strike: number; expiry: string; dte: number;
  entry: OnQuote;
  /** giriş ask + bid var mı (yoksa ölçülmez) */
  valid: boolean;
}
export interface OnFeat {
  ta5: Dir | null; ta15: Dir | null; ta4h: Dir | null; taD: Dir | null;
  /** birleşik TA (oy toplamı, −4…+4) */
  taSum: number | null;
  /** 14:00 → şimdi (%) */
  aft: number | null;
  /** son 30 dk (%) */
  last30: number | null;
  /** günlük aralıkta konum (0 = dip, 1 = tepe) */
  rng: number | null;
  /** dünkü kapanışa göre (%) */
  dayRet: number | null;
  vix: number | null; vixChg: number | null; vix9d: number | null; vix9dChg: number | null;
}
export interface OnEvents {
  /** ertesi işlem günü sabah (açılış öncesi) ABD yüksek etkili verileri — kaynak yoksa null (veri yok) */
  nextMorning: string[] | null;
  /** bugün ya da ertesi gün FOMC — kaynak yoksa null */
  fomc: boolean | null;
  /** bugün kapanış sonrası (ya da saati bilinmeyen) büyük bilanço — kaynak yoksa null */
  earnings: string[] | null;
  /** tatil takvimi kaynağı yok → her zaman null (veri yok) */
  preHoliday: null;
  /** Cuma → Pazartesi (takvimden) */
  weekend: boolean;
}
export interface OnSnap {
  id: string; sym: OnSym; date: string; slot: number; t: number;
  spot: number | null;
  feat: OnFeat;
  events: OnEvents;
  call: OnLeg | null; put: OnLeg | null;
  /** zincir alınamadıysa neden */
  err?: string;
}
/** yol noktası: [zaman, bid, ask] */
export type PathPt = [number, number | null, number | null];
export interface OnDay { v: 1; date: string; snaps: OnSnap[]; paths: Record<string, PathPt[]>; updatedAt: number }

export const taWord = (s: number | null) => (s == null ? "veri yok" : s > 0 ? "yukarı" : s < 0 ? "aşağı" : "kararsız");

// ── değerlendirme ──

export interface Fixed { key: "o935" | "o1000" | "o1100" | "close"; label: string; call: number | null; put: number | null; straddle: number | null }
export interface OnEval {
  id: string; sym: OnSym; date: string; slot: number;
  /** ertesi işlem günü (yol verisinden) */
  nextDay: string | null;
  callTp: { t: number; pct: number } | null;
  putTp: { t: number; pct: number } | null;
  /** YARIŞ: +%20'ye önce ulaşan · AYNI = aynı yol noktasında · YOK = vade bitti, ikisi de değmedi · null = sürüyor / veri yok */
  race: OnSide | "AYNI" | "YOK" | null;
  fixed: Fixed[];
  max: { call: number | null; put: number | null };
  min: { call: number | null; put: number | null };
  /** TA tarafı: taSum işareti */
  taSide: Dir;
  /** ertesi 10:00 (TA tarafı − ters taraf), puan (getiri farkı) */
  taDiff10: number | null;
  /** son yol noktası: giriş ask'ına göre bid getirisi */
  now: { t: number; call: number | null; put: number | null } | null;
  /** vade bitti mi (ya da vade günü kapanışı yolda) */
  done: boolean;
  valid: boolean;
}

const pctOf = (leg: OnLeg, bid: number | null) => (bid != null && bid > 0 && leg.entry.ask ? bid / leg.entry.ask - 1 : null);

/** noktanın değeri: hedef zamana ±4 dk içindeki en yakın yol noktası (yoksa null) */
function at(path: PathPt[], t: number): PathPt | null {
  let best: PathPt | null = null;
  for (const p of path) if (Math.abs(p[0] - t) <= 240 && (!best || Math.abs(p[0] - t) < Math.abs(best[0] - t))) best = p;
  return best;
}

export function evalSnap(s: OnSnap, paths: Record<string, PathPt[]>, nowSec: number, tp = ON_TP): OnEval {
  const base: OnEval = {
    id: s.id, sym: s.sym, date: s.date, slot: s.slot, nextDay: null, callTp: null, putTp: null, race: null, fixed: [],
    max: { call: null, put: null }, min: { call: null, put: null }, taSide: (s.feat.taSum == null ? 0 : Math.sign(s.feat.taSum)) as Dir,
    taDiff10: null, now: null, done: false, valid: !!(s.call?.valid && s.put?.valid),
  };
  if (!s.call || !s.put) return base;
  const pc = (paths[s.call.key] ?? []).filter((p) => p[0] > s.t);
  const pp = (paths[s.put.key] ?? []).filter((p) => p[0] > s.t);
  const expEnd = nyDateTimeToEpoch(s.call.expiry, 16 * 60);
  base.done = nowSec > expEnd + 600 || [...pc, ...pp].some((p) => nyParts(p[0]).ymd === s.call!.expiry && nyParts(p[0]).minutes >= 15 * 60 + 55);
  const nextDay = [...pc, ...pp].map((p) => nyParts(p[0]).ymd).filter((d) => d > s.date).sort()[0] ?? null;
  base.nextDay = nextDay;
  const first = (leg: OnLeg, path: PathPt[]) => {
    for (const p of path) { const v = pctOf(leg, p[1]); if (v != null && v >= tp) return { t: p[0], pct: v }; }
    return null;
  };
  if (base.valid) {
    base.callTp = first(s.call, pc);
    base.putTp = first(s.put, pp);
    const c = base.callTp, p = base.putTp;
    base.race = c && p ? (c.t < p.t ? "CALL" : p.t < c.t ? "PUT" : "AYNI") : c ? "CALL" : p ? "PUT" : base.done ? "YOK" : null;
    const ext = (leg: OnLeg, path: PathPt[]) => {
      const xs = path.map((q) => pctOf(leg, q[1])).filter((v): v is number => v != null);
      return xs.length ? { hi: Math.max(...xs), lo: Math.min(...xs) } : null;
    };
    const ec = ext(s.call, pc), ep = ext(s.put, pp);
    base.max = { call: ec?.hi ?? null, put: ep?.hi ?? null };
    base.min = { call: ec?.lo ?? null, put: ep?.lo ?? null };
    const lc = pc[pc.length - 1], lp = pp[pp.length - 1];
    if (lc || lp) base.now = { t: Math.max(lc?.[0] ?? 0, lp?.[0] ?? 0), call: lc ? pctOf(s.call, lc[1]) : null, put: lp ? pctOf(s.put, lp[1]) : null };
    if (nextDay) {
      const entrySum = (s.call.entry.ask ?? 0) + (s.put.entry.ask ?? 0);
      const pts: [Fixed["key"], string, number][] = [
        ["o935", "ertesi 9:35", nyDateTimeToEpoch(nextDay, 9 * 60 + 35)], ["o1000", "ertesi 10:00", nyDateTimeToEpoch(nextDay, 10 * 60)],
        ["o1100", "ertesi 11:00", nyDateTimeToEpoch(nextDay, 11 * 60)],
      ];
      for (const [key, label, t] of pts) {
        const a = at(pc, t), b = at(pp, t);
        const call = a ? pctOf(s.call, a[1]) : null, put = b ? pctOf(s.put, b[1]) : null;
        const straddle = a && b && a[1] != null && b[1] != null && a[1] > 0 && b[1] > 0 && entrySum > 0 ? (a[1] + b[1]) / entrySum - 1 : null;
        base.fixed.push({ key, label, call, put, straddle });
      }
      // gün sonu: ertesi günün 16:00'ya kadarki son noktası
      const lastOf = (path: PathPt[]) => path.filter((q) => nyParts(q[0]).ymd === nextDay && nyParts(q[0]).minutes <= 16 * 60).slice(-1)[0] ?? null;
      const a = lastOf(pc), b = lastOf(pp);
      const closeDone = nowSec > nyDateTimeToEpoch(nextDay, 16 * 60);
      const call = a && closeDone ? pctOf(s.call, a[1]) : null, put = b && closeDone ? pctOf(s.put, b[1]) : null;
      base.fixed.push({ key: "close", label: "ertesi gün sonu", call, put,
        straddle: a && b && closeDone && a[1] && b[1] && entrySum > 0 ? (a[1] + b[1]) / entrySum - 1 : null });
      const f10 = base.fixed.find((f) => f.key === "o1000");
      if (f10 && f10.call != null && f10.put != null && base.taSide !== 0) base.taDiff10 = base.taSide > 0 ? f10.call - f10.put : f10.put - f10.call;
    }
  }
  return base;
}

// ── özet istatistik ──

export function wilson(k: number, n: number, z = 1.96): [number, number] | null {
  if (!n) return null;
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [(c - h) / d, (c + h) / d];
}
export interface Rate { k: number; n: number; pct: number | null; ci: [number, number] | null; enough: boolean }
const rate = (k: number, n: number): Rate => ({ k, n, pct: n ? k / n : null, ci: wilson(k, n), enough: n >= ON_MIN_N });
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null);

export interface OnSummary {
  n: number;
  /** yarış: TA tarafı önce mi (yalnız TA görüşü olan ve yarışı sonuçlanan kayıtlar; AYNI/YOK hariç) */
  taFirst: Rate;
  /** yarış: CALL önce (yön bağımsız taban) */
  callFirst: Rate;
  /** sonuçlanan yarış dağılımı */
  races: { CALL: number; PUT: number; AYNI: number; YOK: number };
  /** ertesi 10:00 TA tarafı − ters taraf: ortalama ve pozitif oranı */
  taDiff10: { n: number; mean: number | null; pos: Rate };
  /** straddle: ertesi 9:35 / 10:00 ortalama değişim ve kâr oranı */
  straddle: { o935: { n: number; mean: number | null; pos: Rate }; o1000: { n: number; mean: number | null; pos: Rate } };
}

export function summarize(evals: OnEval[]): OnSummary {
  const ok = evals.filter((e) => e.valid);
  const decided = ok.filter((e) => e.race === "CALL" || e.race === "PUT");
  const taDec = decided.filter((e) => e.taSide !== 0);
  const races = { CALL: 0, PUT: 0, AYNI: 0, YOK: 0 };
  for (const e of ok) if (e.race) races[e.race]++;
  const d10 = ok.map((e) => e.taDiff10).filter((v): v is number => v != null);
  const st = (key: Fixed["key"]) => {
    const xs = ok.map((e) => e.fixed.find((f) => f.key === key)?.straddle).filter((v): v is number => v != null);
    return { n: xs.length, mean: mean(xs), pos: rate(xs.filter((x) => x > 0).length, xs.length) };
  };
  return {
    n: ok.length,
    taFirst: rate(taDec.filter((e) => (e.race === "CALL" ? 1 : -1) === e.taSide).length, taDec.length),
    callFirst: rate(decided.filter((e) => e.race === "CALL").length, decided.length),
    races,
    taDiff10: { n: d10.length, mean: mean(d10), pos: rate(d10.filter((x) => x > 0).length, d10.length) },
    straddle: { o935: st("o935"), o1000: st("o1000") },
  };
}

/**
 * Havuz özeti: aynı gün + aynı saatteki SPY/QQQ/IWM kayıtları TEK gözlem (birbirine bağlı hareket ederler).
 * Grup sonucu çoğunluk oyuyla (eşitlikte grup sayılmaz); farklar ve straddle grup ortalaması.
 */
export function summarizePooled(evals: OnEval[]): OnSummary {
  const groups = new Map<string, OnEval[]>();
  for (const e of evals) if (e.valid) (groups.get(`${e.date}|${e.slot}`) ?? groups.set(`${e.date}|${e.slot}`, []).get(`${e.date}|${e.slot}`)!).push(e);
  const races = { CALL: 0, PUT: 0, AYNI: 0, YOK: 0 };
  let taK = 0, taN = 0, cK = 0, cN = 0;
  const d10: number[] = [], s935: number[] = [], s1000: number[] = [];
  for (const g of groups.values()) {
    const dec = g.filter((e) => e.race === "CALL" || e.race === "PUT");
    const ta = dec.filter((e) => e.taSide !== 0).map((e) => ((e.race === "CALL" ? 1 : -1) === e.taSide ? 1 : -1));
    const t = ta.reduce<number>((a, x) => a + x, 0);
    if (t !== 0) { taN++; if (t > 0) taK++; }
    const c = dec.reduce<number>((a, e) => a + (e.race === "CALL" ? 1 : -1), 0);
    if (c !== 0) { cN++; if (c > 0) cK++; races[c > 0 ? "CALL" : "PUT"]++; } else if (dec.length) races.AYNI++;
    else if (g.every((e) => e.race === "YOK")) races.YOK++;
    const m = (xs: (number | null | undefined)[]) => { const v = xs.filter((x): x is number => x != null); return v.length ? v.reduce((a, x) => a + x, 0) / v.length : null; };
    const a = m(g.map((e) => e.taDiff10)); if (a != null) d10.push(a);
    const b = m(g.map((e) => e.fixed.find((f) => f.key === "o935")?.straddle)); if (b != null) s935.push(b);
    const c2 = m(g.map((e) => e.fixed.find((f) => f.key === "o1000")?.straddle)); if (c2 != null) s1000.push(c2);
  }
  const st = (xs: number[]) => ({ n: xs.length, mean: mean(xs), pos: rate(xs.filter((x) => x > 0).length, xs.length) });
  return { n: groups.size, taFirst: rate(taK, taN), callFirst: rate(cK, cN), races, taDiff10: st(d10), straddle: { o935: st(s935), o1000: st(s1000) } };
}
