/**
 * v3.82 (2026-12-26, kullanıcı talebi) — HESAP DEFTERİ (saf): Boga simülasyonu, Sandbox ve Gerçek hesap aynı biçimde raporlanır.
 *  · Boga simülasyonu = BOGA Şef'in tetik ve kurallarıyla yürüyen ayrı kayıt (followStore.ts `sim`, follow.ts): alış canlı Tradier SATIŞ fiyatından (ask), satış ALIŞ fiyatından (bid), kademeler dahil.
 *    Ayrı fiyat hesabı YAPILMAZ; burada yalnız kontrat adedi ve sermaye ile toplanır.
 *  · Sandbox / Gerçek hesap = Tradier'ın bildirdiği dolumlar (Ticket).
 * Net = brüt − ücret varsayımı (FEE, kontrat ve yön başına).
 */
import { heldOf as followHeld, type Follow } from "./follow";
import type { OptSide } from "./optionPick";
import { heldOf as deskHeld, type Ticket } from "./orderDesk";

/** varsayım: borsa/takas ücretleri, kontrat ve yön başına $ (Hunter ile aynı) */
export const FEE = 0.05;
export type Account = "boga" | "sandbox" | "live";
export interface Fill { t: number; n: number; px: number; why?: string }
export interface LTrade {
  id: string; date: string; /** tetik (yoksa emir) anı */ at: number; side: OptSide; strike: number; expiry: string; occ: string;
  /** planlanan adet */ want: number; buys: Fill[]; sells: Fill[]; done: boolean; /** alınmadıysa neden */ pass?: string | null; /** bitiş nedeni */ why?: string | null; /** Şef'in kararı değil, elle alış */ manual?: boolean;
}

export function followTrade(f: Follow): LTrade {
  const rungs = (f.rungs ?? []).filter((r) => r.at != null && r.px != null);
  return {
    id: f.id, date: f.date, at: f.trigAt, side: f.side, strike: f.strike, expiry: f.expiry, occ: f.occ, want: f.qty,
    buys: !f.buy ? [] : rungs.length ? rungs.map((r) => ({ t: r.at as number, n: r.n, px: r.px as number })) : [{ t: f.buy.t, n: f.buy.n, px: f.buy.prem }],
    sells: (f.sells ?? []).map((s) => ({ t: s.t, n: s.n, px: s.prem, why: s.why })), done: f.phase === "BİTTİ" && followHeld(f) <= 0, pass: f.pass?.why ?? null, why: f.out?.why ?? null, manual: !!f.manual,
  };
}
export function ticketTrade(t: Ticket, date: string): LTrade {
  const rungs = (t.rungs ?? []).filter((r) => r.filled > 0), last = t.legs.flatMap((l) => l.fills).sort((a, b) => a.t - b.t).at(-1);
  return {
    id: t.id, date, at: t.auto?.t0 ?? t.createdAt, side: t.side, strike: t.strike, expiry: t.expiry, occ: t.occ, want: t.qty, manual: !t.auto || !!t.add,
    buys: rungs.length ? rungs.map((r) => ({ t: r.at, n: r.filled, px: r.avg ?? t.buy.avg ?? 0 })) : t.buy.filled ? [{ t: t.buy.at, n: t.buy.filled, px: t.buy.avg ?? 0 }] : [],
    sells: t.legs.flatMap((l) => l.fills.map((f) => ({ t: f.t, n: f.qty, px: f.px, why: f.why }))).sort((a, b) => a.t - b.t), done: t.done && (!t.buy.filled || deskHeld(t) <= 0), pass: t.done && !t.buy.filled ? t.buy.err ?? "alış dolmadı" : null, why: last?.why ?? null,
  };
}

const sum = (fs: Fill[], f: (x: Fill) => number) => fs.reduce((a, x) => a + f(x), 0);
export const boughtN = (t: LTrade) => sum(t.buys, (x) => x.n);
export const soldN = (t: LTrade) => sum(t.sells, (x) => x.n);
export const leftN = (t: LTrade) => boughtN(t) - soldN(t);
export const costOf = (t: LTrade) => sum(t.buys, (x) => x.n * x.px * 100);
export const avgBuy = (t: LTrade) => (boughtN(t) ? costOf(t) / boughtN(t) / 100 : 0);
export const avgSell = (t: LTrade) => (soldN(t) ? sum(t.sells, (x) => x.n * x.px) / soldN(t) : 0);
export const feeOf = (t: LTrade) => FEE * (boughtN(t) + soldN(t));
/** net sonuç $: satılanlar + eldekinin şu anki alış fiyatı (bid); elde kontrat var ama fiyat yoksa null */
export function netOf(t: LTrade, bid?: number | null): number | null {
  const left = leftN(t);
  if (left > 0 && !bid) return null;
  return sum(t.sells, (x) => x.n * x.px * 100) + left * (bid ?? 0) * 100 - costOf(t) - feeOf(t);
}
/** raporda sayılan işlem: alınmış ve tamamı satılmış */
export const closed = (t: LTrade) => t.buys.length > 0 && t.done && leftN(t) === 0;
/** alınmış ama sonucu bilinmeyen (vadeye kalmış, yarım) */
export const broken = (t: LTrade, today: string) => t.buys.length > 0 && !closed(t) && (t.done || t.date < today);

/** aynı anda pozisyonda duran en yüksek para ($) */
export function peakCapital(ts: LTrade[]): number {
  const ev = ts.flatMap((t) => { const a = avgBuy(t) * 100; return [...t.buys.map((x) => ({ t: x.t, d: x.n * x.px * 100 })), ...t.sells.map((x) => ({ t: x.t, d: -x.n * a }))]; }).sort((a, b) => a.t - b.t || a.d - b.d);
  let now = 0, top = 0;
  for (const e of ev) { now += e.d; top = Math.max(top, now); }
  return Math.round(top * 100) / 100;
}

export interface LStat { n: number; win: number; net: number; fee: number; cost: number; ret: number | null; avgWin: number | null; avgLoss: number | null; pf: number | null; best: number; worst: number; maxDd: number; ctr: number }
export function ledgerStat(all: LTrade[]): LStat {
  const ts = all.filter(closed).sort((a, b) => (a.sells.at(-1)?.t ?? 0) - (b.sells.at(-1)?.t ?? 0));
  let net = 0, plus = 0, minus = 0, win = 0, top = 0, dd = 0, best = 0, worst = 0;
  for (const t of ts) {
    const v = netOf(t) as number;
    net += v; if (v > 0) { win++; plus += v; } else minus -= v;
    best = Math.max(best, v); worst = Math.min(worst, v); top = Math.max(top, net); dd = Math.max(dd, top - net);
  }
  const cost = ts.reduce((a, t) => a + costOf(t), 0), lose = ts.length - win;
  return { n: ts.length, win, net, fee: ts.reduce((a, t) => a + feeOf(t), 0), cost, ret: cost ? net / cost : null, avgWin: win ? plus / win : null, avgLoss: lose ? -minus / lose : null, pf: minus > 0 ? plus / minus : null, best, worst, maxDd: dd, ctr: ts.reduce((a, t) => a + boughtN(t), 0) };
}

export interface Period { key: string; trades: LTrade[]; stat: LStat; peak: number; /** başlangıç sermayesi varsa dönem başı ve sonu */ from: number | null; to: number | null; /** kâr eden / toplam gün */ winDays: number; days: number }
/** eskiden yeniye gün (len 10) ya da ay (len 7) dökümü */
export function periods(ts: LTrade[], len: 10 | 7, capital: number | null): Period[] {
  const m = new Map<string, LTrade[]>();
  for (const t of ts) if (t.buys.length) { const k = t.date.slice(0, len); m.set(k, [...(m.get(k) ?? []), t]); }
  let cap = capital;
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([key, trades]) => {
    const stat = ledgerStat(trades), from = cap;
    if (cap != null) cap += stat.net;
    const days = [...new Set(trades.filter(closed).map((t) => t.date))];
    return { key, trades, stat, peak: Math.max(0, ...[...new Set(trades.map((t) => t.date))].map((d) => peakCapital(trades.filter((t) => t.date === d)))), from, to: cap, winDays: days.filter((d) => ledgerStat(trades.filter((t) => t.date === d)).net > 0).length, days: days.length };
  });
}
