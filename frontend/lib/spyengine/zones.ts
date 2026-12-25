/**
 * DİRENÇ / DESTEK BÖLGELERİ (saf) — BOGA Şef için (2026-12-24, kullanıcı: "740 birkaç açıdan dirençti, orayı kırmadan alınmazdı").
 * Tek seviye bölge sayılmaz: birbirinden bağımsız kaynaklar üst üste gelirse güçlü bölgedir.
 * Kaynaklar: son 20 seansın zirve/dipleri · dünkü kapanış · seans öncesi zirve/dip · bugünün 30 dakikadan eski zirve/dibi · klasik pivotlar · 5'in katı yuvarlak fiyat.
 */
import { isRthBar, nyParts, type Bar } from "./core";

export interface Level { px: number; text: string }
export interface Zone { lo: number; hi: number; n: number; levels: Level[] }

const dm = (d: string) => `${Number(d.slice(8))}.${d.slice(5, 7)}`;

/** Gün başında bir kez hesaplanabilen seviyeler. hist: 5m ya da 1m mumlar (seans öncesi dahil), date: bugün */
export function dayLevels(hist: Bar[], date: string): Level[] {
  const days = new Map<string, { hi: number; lo: number; close: number }>();
  let preHi = -Infinity, preLo = Infinity;
  for (const b of hist) {
    const p = nyParts(b.time);
    if (p.ymd > date) continue;
    if (p.ymd === date) { if (p.minutes < 570 && p.minutes >= 240) { preHi = Math.max(preHi, b.high); preLo = Math.min(preLo, b.low); } continue; }
    if (!isRthBar(b)) continue;
    const q = days.get(p.ymd);
    if (!q) days.set(p.ymd, { hi: b.high, lo: b.low, close: b.close });
    else { q.hi = Math.max(q.hi, b.high); q.lo = Math.min(q.lo, b.low); q.close = b.close; }
  }
  const ds = [...days.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-20), out: Level[] = [];
  ds.forEach(([d, q], i) => {
    const y = i === ds.length - 1;
    out.push({ px: q.hi, text: y ? "dünkü zirve" : `${dm(d)} zirvesi` }, { px: q.lo, text: y ? "dünkü dip" : `${dm(d)} dibi` });
    if (!y) return;
    out.push({ px: q.close, text: "dünkü kapanış" });
    const P = (q.hi + q.lo + q.close) / 3;
    out.push({ px: P, text: "pivot" }, { px: 2 * P - q.lo, text: "pivot R1" }, { px: 2 * P - q.hi, text: "pivot S1" }, { px: P + q.hi - q.lo, text: "pivot R2" }, { px: P - q.hi + q.lo, text: "pivot S2" });
  });
  if (preHi > 0) out.push({ px: preHi, text: "seans öncesi zirve" }, { px: preLo, text: "seans öncesi dip" });
  return out;
}

/** Bugünün 30 dakikadan eski zirve/dibi ve fiyata yakın yuvarlak seviyeler eklenir. today: bugünün seans içi mumları */
export function levelsNow(base: Level[], today: Bar[], px: number, now: number): Level[] {
  const old = today.filter((b) => b.time <= now - 1800), out = [...base];
  if (old.length) out.push({ px: Math.max(...old.map((b) => b.high)), text: "bugünün zirvesi" }, { px: Math.min(...old.map((b) => b.low)), text: "bugünün dibi" });
  const r = Math.round(px / 5) * 5;
  for (const v of [r - 5, r, r + 5]) out.push({ px: v, text: `${v} yuvarlak` });
  return out;
}

/** İşlem yönünde, fiyatın hemen önündeki bölge: [px − back, px + ahead] içindeki seviyeler (d: +1 yukarı, −1 aşağı) */
export function zoneAhead(levels: Level[], px: number, d: 1 | -1, ahead: number, back: number): Zone | null {
  const inside = levels.filter((l) => { const x = (l.px - px) * d; return x >= -back && x <= ahead; }).sort((a, b) => (a.px - b.px) * d);
  if (!inside.length) return null;
  const v = inside.map((l) => l.px);
  return { lo: Math.min(...v), hi: Math.max(...v), n: inside.length, levels: inside };
}
