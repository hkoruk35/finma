/**
 * v3.67 GÜNÜN TARZI + KALAN YOL (saf; 2026-12-23 KULLANICI KARARI — "9:45'te önce günün tarzını belirle, fomoya girmesin; future ve VIX'i kat").
 * Neden: 23 Ara 09:45 CALL — 5 dakikada +2,8 puanlık sıçramanın tepesinden giriş (stop 3,44 puan), sonra prim −%88. Motor o ana kadar
 * vadeli ve VIX'e hiç bakmıyordu, sıçramayı momentum sayıp 7 kontrat önermişti.
 *
 *  1) Dört işaret: açılış hacmi (ilk 15 dk RVOL ≥ 1) · ES gece aralığı ≥ 14 gün ortalaması · |gap| ≥ 0,25 ATR · VIX işlem yönünü destekliyor.
 *     En az 2'si varsa gün HAREKETLİ, yoksa SAKİN.
 *  2) Beklenen yol (puan): log-doğrusal; ATR14 + VIX'in günlük hareketi + gece aralığı + gap + VIX değişimi. Katsayılar 2024-08…2026-10-14
 *     günlerinden kuruldu; sonraki 48 günde r 0,49 (yalnız ATR ile 0,30).
 *  3) SAKİN günde kalan yol (beklenen − günün ters ucundan gidilen) stop mesafesinden azsa giriş yok. O yönde canlı trend günü
 *     (tracker trendNow) oluşursa sınır kalkar.
 *
 * 583 gün: işaretler günün NE KADAR gideceğini ayırt ediyor (0,70 ↔ 1,11 ATR), TREND olup olmayacağını zayıf (%26 ↔ %35) — bu yüzden kural
 * yön/trend tahmini değil, kalan yol üzerinden çalışır.
 */

import { isRthBar, nyDateTimeToEpoch, nyParts, rthCloseMinOf, sessionCloseOf, type Bar } from "./core";

/** Günün donmuş verisi (sunucu 09:40'ta bir kez hesaplar; sayfa, otomasyon ve arşiv aynı kaydı okur) */
export interface DayCtx {
  date: string;
  /** beklenen gün aralığı (SPY puanı) */
  exp: number;
  atr: number;
  /** ES gece aralığı ÷ son 14 gün ortalaması */
  night: number;
  /** açılış gap'i ÷ ATR (işaretli) */
  gap: number;
  vix: number;
  /** dünkü 16:15'e göre VIX değişimi % (09:20'de) */
  dVix: number;
  /** ES gece verisi eksikti: eksik kısım SPY'nin seans dışı mumlarından (2026-12-24, kullanıcı kararı) */
  alt?: boolean;
}

const DAYS = 14;
/** sabit · ln ATR · ln VIX günlük hareket · ln gece · |gap| · |VIX % değişim| ÷ 10 */
const W = [-0.78, 0.35, 0.94, 0.28, -0.15, 0.13];
/** ctx bu saatte kesinleşir (ET dk) — ilk giriş 09:45. Yahoo'da ES ~10, VIX ~15 dk gecikebildiğinden veri daha erken kesilir */
export const DAYCTX_FINAL_MIN = 9 * 60 + 40;
export const DAYCTX_END_MIN = 9 * 60 + 45;
/** ES bu saate kadar tamamlanmadıysa yedek kullanılır (önce geciken gerçek veriye şans) */
export const DAYCTX_ALT_MIN = 9 * 60 + 43;
const ES_CUT = 9 * 60 + 25;
const VIX_CUT = 9 * 60 + 20;
/** kuralın geçerli olduğu ilk gün (önceki günler ve arşiv değişmez) */
export const TRACK_ROOM_FROM = "2026-12-24";
export const DAY_ACTIVE_VOTES = 2;

const mean = (xs: number[]) => xs.reduce((a, x) => a + x, 0) / xs.length;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** yedeğin gerçek ES aralığına oranı (39 gün, 2026-10-27…12-23): SPY 20:00–04:00 işlem görmez, aralık küçük çıkar. partial = akşam ES'i var */
const ALT_BIAS = { partial: 0.9, none: 0.735 };
/**
 * Yedek gece aralığı (ES puanı). Yahoo'da bütün vadeli sözleşmeler aynı anda delik verebiliyor (27 Kas, 24 Ara 2026: 00:00–09:30 yok).
 * Eldeki ES mumları + SPY'nin seans dışı 5m KAPANIŞLARI (ince seansta fitil bozuk olabilir), ES/SPY oranıyla ES'e çevrilir.
 */
function altNight(d: string, prev: string, spy: Bar[], es: Bar[]): number | null {
  const a = nyDateTimeToEpoch(prev, 18 * 60), z = nyDateTimeToEpoch(d, ES_CUT);
  const S = new Map(spy.map((b) => [b.time, b.close]));
  // oran: dünkü seansın son ortak mumu; ES orada da yoksa ondan önceki ortak mum
  let ratio = 0;
  for (const b of es) { const s = b.time < a && isRthBar(b) ? S.get(b.time) : undefined; if (s) ratio = b.close / s; }
  let h = -Infinity, l = Infinity, n = 0, end = 0;
  let eve = 0;
  for (const b of es) if (b.time >= a && b.time < z) { h = Math.max(h, b.high); l = Math.min(l, b.low); eve++; }
  for (const b of spy) if (b.time >= a && b.time < z) { h = Math.max(h, b.close * ratio); l = Math.min(l, b.close * ratio); if (b.time >= nyDateTimeToEpoch(d, 240)) { n++; end = b.time; } }
  // seans öncesi (04:00–09:25) büyük ölçüde dolu ve güncel olmalı
  return ratio > 0 && n >= 40 && z - end <= 900 ? (h - l) / (eve >= 60 ? ALT_BIAS.partial : ALT_BIAS.none) : null;
}

/** 5m mumlardan (SPY · ES=F · ^VIX, pre/post dahil, ~1 ay) günün verisi; eksik veri varsa null (kural o an uygulanmaz, yeniden denenir).
 *  alt: ES gece verisi eksikse yedek kullanılabilir */
export function buildDayCtx(date: string, spy: Bar[], es: Bar[], vix: Bar[], alt = false): DayCtx | null {
  const by = new Map<string, { o: number; h: number; l: number; c: number; n: number }>();
  for (const b of spy) {
    if (!isRthBar(b)) continue;
    const d = nyParts(b.time).ymd;
    const x = by.get(d);
    if (!x) by.set(d, { o: b.open, h: b.high, l: b.low, c: b.close, n: 1 });
    else { x.h = Math.max(x.h, b.high); x.l = Math.min(x.l, b.low); x.c = b.close; x.n++; }
  }
  const days = [...by.keys()].sort().filter((d) => d < date);
  const T = by.get(date);
  if (!T || days.length < DAYS + 1) return null;
  const first = spy.find((b) => isRthBar(b) && nyParts(b.time).ymd === date);
  if (!first || nyParts(first.time).minutes !== 570) return null;
  const last = days.slice(-DAYS);
  const pc = sessionCloseOf(spy, days[days.length - 1]) ?? by.get(days[days.length - 1])!.c;
  const atr = mean(last.map((d, k) => {
    const p = by.get(days[days.length - DAYS + k - 1])!, x = by.get(d)!;
    return Math.max(x.h - x.l, Math.abs(x.h - p.c), Math.abs(x.l - p.c));
  }));
  const nightOf = (d: string, prev: string): number | null => {
    const a = nyDateTimeToEpoch(prev, 18 * 60), z = nyDateTimeToEpoch(d, ES_CUT);
    let h = -Infinity, l = Infinity, n = 0, end = 0;
    for (const b of es) if (b.time >= a && b.time < z) { h = Math.max(h, b.high); l = Math.min(l, b.low); n++; end = b.time; }
    // son 10 dk gelmediyse veri henüz tamam değil
    return n >= 60 && z - end <= 600 ? h - l : null;
  };
  const prevDay = days[days.length - 1];
  const real = nightOf(date, prevDay), on = real ?? (alt ? altNight(date, prevDay, spy, es) : null);
  const hist = last.map((d, k) => nightOf(d, days[days.length - DAYS + k - 1])).filter((x): x is number => x != null);
  const vixAt = (d: string, min: number): number | null => {
    const a = nyDateTimeToEpoch(d, 180), z = nyDateTimeToEpoch(d, min);
    let v: number | null = null;
    let end = 0;
    for (const b of vix) if (b.time >= a && b.time < z) { v = b.close; end = b.time; }
    return z - end <= 1800 ? v : null;
  };
  const v0 = vixAt(prevDay, rthCloseMinOf(prevDay) + 15), vNow = vixAt(date, VIX_CUT);
  if (on == null || on <= 0 || hist.length < 8 || !v0 || !vNow || !(atr > 0)) return null;
  const night = on / mean(hist), gap = (T.o - pc) / atr;
  const x = [1, Math.log(atr), Math.log(((v0 / 100) * pc) / Math.sqrt(252)), Math.log(night), Math.abs(gap), Math.abs(vNow / v0 - 1) * 10];
  // yarım gün (13:00): beklenen yol seans süresinin karekökü kadar kısalır
  const half = Math.sqrt((rthCloseMinOf(date) - 570) / 390);
  return { date, exp: r2(Math.exp(x.reduce((a, v, i) => a + v * W[i], 0)) * half), atr: r2(atr), night: r2(night), gap: r2(gap), vix: r2(vNow), dVix: r2((vNow / v0 - 1) * 100), ...(real == null ? { alt: true } : {}) };
}

// ── süreç içi kayıt: sunucuda yükleyici (dayStyleStore) doldurur, motor okur ──
const G = globalThis as typeof globalThis & { __bogaDayCtx?: Record<string, DayCtx> };
export const dayCtxOf = (date: string): DayCtx | null => G.__bogaDayCtx?.[date] ?? null;
export function putDayCtx(c: DayCtx): void { (G.__bogaDayCtx ??= {})[c.date] = c; }

export interface DaySign { ok: boolean; text: string }
export interface DayRoom { active: boolean; votes: number; signs: DaySign[]; exp: number; left: number }

const n1 = (v: number) => v.toFixed(1).replace(".", ",");
const pc0 = (v: number) => `%${Math.round(v * 100)}`;

/** d yönünde günün tarzı ve kalan yol. used = günün ters ucundan bu yöne gidilen puan · openRvol = ilk 15 dk RVOL */
export function dayRoom(x: DayCtx, d: 1 | -1, used: number, openRvol: number | null): DayRoom {
  const signs: DaySign[] = [
    { ok: (openRvol ?? 0) >= 1, text: `açılış hacmi ${openRvol != null ? pc0(openRvol) : "—"}` },
    { ok: x.night >= 1, text: `${x.alt ? "gece aralığı (yedek veri: SPY)" : "vadeli gece aralığı"} ${pc0(x.night)}` },
    { ok: Math.abs(x.gap) >= 0.25, text: `gap ${n1(Math.abs(x.gap))} ATR` },
    { ok: d * x.dVix < -1, text: `VIX ${n1(x.vix)} (${x.dVix > 0 ? "+" : "−"}%${n1(Math.abs(x.dVix))})` },
  ];
  const votes = signs.filter((s) => s.ok).length;
  return { active: votes >= DAY_ACTIVE_VOTES, votes, signs, exp: x.exp, left: r2(x.exp - used) };
}
