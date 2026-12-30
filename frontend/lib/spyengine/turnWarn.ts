/**
 * v4.00 DÖNÜŞ UYARISI (saf; 2026-12-30, KULLANICI: "736'da POC'ta direnmiş, yeşil mum dirençle karşılaşmış; işlem açmasa bile PUT diye uyarması lazım").
 * İŞLEM AÇMAZ, emir hazırlamaz, motor tetiğini ve Şef'i etkilemez: yalnız grafikte işaret + ekranda bir satır.
 * PUT (CALL simetrik), yalnız KAPANMIŞ 1m mumlarla:
 *   1) Son 6 dakikada fiyat ÜST ÜSTE GELEN en az iki direnci denedi (VWAP · POC · dün kapanış · günün tepesi): değdi ya da en çok 0,8 ATR5 aştı, tutunamadı.
 *      Son 13 dakikada en az İKİ ayrı deneme olmalı ve fiyat 15m EMA20'nin de o yöndeki tarafında olmalı.
 *   2) Bu 1m mum satıcılı ve güçlü kapandı (gövde ≥ %50), önceki 3 mumun dibini kırdı, seviyenin ve 1m EMA20'nin altında.
 *   3) Hacmi önceki 10 mumun ortalamasının en az 1,2 katı.
 * Aynı yönde 15 dakikada bir kez.
 * Ölçüm (21 seans, sonraki 20 dk'da 0,6 puan önce hangi yöne): 5 uyarı, 4 doğru · 1 ters (30 Ara 10:26 PUT dahil). İki deneme ve 15m şartı olmadan 35 uyarı,
 *  12 doğru · 19 ters. Örnek çok küçük ve şartlar aynı günlere bakılarak seçildi: bu yüzden yalnız uyarıdır, kural yapılmadan önce ileriye dönük izlenmeli.
 */
import { bucketAggregate, atr, ema, isRthBar, lastNum, nyParts, sessionCloseOf, sessionVwap, type Bar } from "./core";
import { Profile } from "./tracker";

export interface TurnWarn { t: number; side: "CALL" | "PUT"; px: number; level: string; levelPx: number; text: string }
export const TURN = { look: 6, over: 0.8, body: 0.5, brk: 3, vol: 1.2, gapSec: 900, min: 2, tries: 2, tryBars: 13, near: 0.15, from: 9 * 60 + 45, until: 15 * 60 };
const f2 = (n: number) => n.toFixed(2).replace(".", ",");

/** m1: birkaç günün 1m mumları (yalnız kapanmışlar) · date: gün */
export function turnWarns(m1: Bar[], date: string, C = TURN): TurnWarn[] {
  const rth = m1.filter(isRthBar), day = rth.filter((b) => nyParts(b.time).ymd === date);
  if (day.length < 12) return [];
  const prev = rth.filter((b) => b.time < day[0].time).at(-1), prevClose = prev ? sessionCloseOf(rth, nyParts(prev.time).ymd) : null;
  const first = rth.indexOf(day[0]), vw = sessionVwap(day), e20 = ema(rth.map((b) => b.close), 20), out: TurnWarn[] = [], last: Record<string, number> = {};
  for (let i = 10; i < day.length; i++) {
    const z = day[i], m = nyParts(z.time).minutes + 1, rng = z.high - z.low;
    if (m < C.from || m > C.until || !(rng > 0) || !(Math.abs(z.close - z.open) / rng >= C.body)) continue;
    const d = z.close < z.open ? -1 : 1, side = d < 0 ? "PUT" : "CALL";
    if (last[side] && z.time - last[side] < C.gapSec) continue;
    const p3 = day.slice(i - C.brk, i), e = e20[first + i], vol = day.slice(i - 10, i).reduce((a, b) => a + b.volume, 0) / 10;
    if (e == null || (z.close - e) * d <= 0 || z.volume < C.vol * vol || p3.some((b) => (z.close - (d < 0 ? b.low : b.high)) * d <= 0)) continue;
    const a5 = lastNum(atr(bucketAggregate(rth.slice(0, first + i + 1).slice(-120), 5), 14));
    if (!a5) continue;
    const seg = day.slice(Math.max(0, i - C.look + 1), i + 1), end = d < 0 ? Math.max(...seg.map((b) => b.high)) : Math.min(...seg.map((b) => b.low));
    const old = day.slice(0, Math.max(1, i - C.look - 8)), v = vw[i], prof = new Profile();
    for (const b of day.slice(0, i + 1)) prof.add(b);
    const poc = prof.poc();
    const lv: [string, number][] = [];
    if (poc != null) lv.push(["POC", poc]);
    if (v != null) lv.push(["VWAP", v]);
    if (prevClose) lv.push(["dün kapanış", prevClose]);
    lv.push([d < 0 ? "günün tepesi" : "günün dibi", d < 0 ? Math.max(...old.map((b) => b.high)) : Math.min(...old.map((b) => b.low))]);
    // over: ucun seviyeyi aşması (yönün tersine) — değmeli, ama fazla aşıp kırmamış olmalı
    const hit = lv.filter(([, x]) => { const over = (x - end) * d; return over >= -0.1 * a5 && over <= C.over * a5 && (z.close - x) * d > 0; });
    if (hit.length < C.min) continue;
    // en az iki ayrı deneme: seviyeye yaklaşıp uzaklaşan ayrı dokunuşlar (POC varsa ona göre)
    const px = hit[0][1];
    let tries = 0, on = false;
    for (const b of day.slice(Math.max(0, i - C.tryBars + 1), i + 1)) { const n = ((d < 0 ? b.high : b.low) - px) * -d >= -C.near * a5; if (n && !on) tries++; on = n; }
    if (tries < C.tries) continue;
    // 15m EMA20'nin işlem yönündeki tarafı (yalnız kapanmış 15m mumlar)
    const c15 = bucketAggregate(rth.slice(Math.max(0, first + i - 1200), first + i + 1), 15).filter((b) => b.time + 900 <= z.time + 60), e15 = lastNum(ema(c15.map((b) => b.close), 20));
    if (e15 == null || (z.close - e15) * d <= 0) continue;
    last[side] = z.time;
    const names = hit.map((x) => x[0]).join(" + ");
    out.push({ t: z.time + 60, side, px: z.close, level: names, levelPx: px, text: `${side} uyarı: ${names} ${d < 0 ? "direncinden" : "desteğinden"} döndü (${f2(px)})` });
  }
  return out;
}
/** sayfa için: son mum hâlâ oluşuyor, hesaba katılmaz */
export const liveTurnWarns = (m1: Bar[], date: string): TurnWarn[] => turnWarns(m1.slice(0, -1), date);
