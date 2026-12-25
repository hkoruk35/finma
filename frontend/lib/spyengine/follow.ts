/**
 * BOGA CANLI TAKİP — karar kuralları (saf). KULLANICI TALEBİ (2026-12-24): "sanki ben takip ediyormuşum gibi" — uyarıdan kapanışa kadar
 * tek işlemi izler ve her an TEK sıradaki adımı söyler:
 *   HAZIRLAN → BEKLE (tetikten sonra ters fitil) → AL (dipten dönüş) → TUT → +%20: SAT ya da TAŞI (kâr +%10'da korunur) → BİTTİ
 * Okuma: 1m, 5m, 15m mumlarında aynı anda mum yönü, EMA8/20, VWAP, RSI; ayrıca VIX. Fiyat: gerçek Tradier alış/satışı.
 * ÖLÇÜM (2026-12-24; 22 Eki–24 Ara 142 SPY işlemi, 1 kontrat, model prim, yalnız 19'u gerçek primli): sistem (5 sn gecikmeyle tetikte alış,
 *   +%20) +$2075 · bu kurallar +$3169 (%90 aralık fark −128…+2357); ama Aralık −$390, gerçek primli 19 işlem −$28 → üstünlük KANITLI DEĞİL.
 *   Alıştan sonra +%20 öncesi erken çıkışların hepsi zarar yazdı → ters okumada yalnız DİKKAT yazar, satmaz.
 * Motorun tetiğini, sistem kaydını, arşivi ve emirleri DEĞİŞTİRMEZ; kendi kaydını tutar.
 */
import { bucketAggregate, ema, lastNum, rsi, sessionVwap, isRthBar, type Bar } from "./core";
import type { OptSide } from "./optionPick";

export const FOLLOW_CFG = {
  /** karar aralığı (sn) — kullanıcı kuralı */
  checkSec: 30,
  /** tetikten sonra dönüşü en çok bu kadar bekler, sonra alır (kaçırılan işlem ölçümde en pahalı seçenek) */
  waitSec: 180,
  /** ters fitil sayılması için primin tetik priminden gerilemesi */
  dipPct: 0.05,
  /** fitil gelmeden prim tetiğin bu kadar üstüne çıktıysa beklemez, alır */
  runPct: 0.03,
  /** kaçış da 30 sn'lik kontrolde aranır: anında alış ölçümde sıçramanın tepesinden aldırdı */
  tpPct: 0.2,
  /** hedefe bu sürede ulaşan hareket hızlıdır */
  fastSec: 180,
  /** taşınan işlemde korunan kâr ve son hedef */
  floorPct: 0.1,
  maxPct: 1,
  /** taşımak için onaylayan okuma payı */
  strong: 0.7,
} as const;

export interface TfRead { tf: "1m" | "5m" | "15m"; candle: number; ema: number; vwap: number; rsi: number; rsiVal: number | null }
export interface FollowRead { tfs: TfRead[]; vix: number; /** işlem yönünü onaylayan okuma sayısı ve toplam */ yes: number; no: number; total: number; score: number }

const sign = (v: number, eps = 0) => (v > eps ? 1 : v < -eps ? -1 : 0);

function readTf(tf: TfRead["tf"], bars: Bar[], vwap: number | null): TfRead {
  const c = bars.map((b) => b.close), l = bars.at(-1), px = l?.close ?? 0;
  const e8 = lastNum(ema(c, 8)), e20 = lastNum(ema(c, 20)), r = rsi(c, 14), r0 = r.at(-1) ?? null, r1 = r.at(-2) ?? null;
  return {
    tf, candle: l ? sign(l.close - l.open) : 0, vwap: vwap == null ? 0 : sign(px - vwap),
    ema: e8 == null || e20 == null ? 0 : px > e8 && e8 > e20 ? 1 : px < e8 && e8 < e20 ? -1 : 0,
    rsi: r0 == null || r1 == null ? 0 : r0 > 50 && r0 >= r1 ? 1 : r0 < 50 && r0 <= r1 ? -1 : 0, rsiVal: r0 == null ? null : Math.round(r0),
  };
}

/** m1: son mumu oluşan mum olan 1m seri (birkaç gün); vixMove: VIX'in son ~15 dakikadaki değişimi % (yoksa null) */
export function readFollow(m1: Bar[], side: OptSide, vixMove: number | null): FollowRead {
  const d = side === "CALL" ? 1 : -1, rth = m1.slice(-2400).filter(isRthBar).slice(-900), vw = lastNum(sessionVwap(rth));
  const tfs = [readTf("1m", rth.slice(-120), vw), readTf("5m", bucketAggregate(rth, 5), vw), readTf("15m", bucketAggregate(rth, 15), vw)];
  const vix = vixMove == null ? 0 : sign(vixMove, 0.3);
  // VWAP her dilimde aynıdır, bir kez sayılır; VIX ters yönlüdür (düşerse yükselişi onaylar)
  const all = [...tfs.flatMap((t) => [t.candle, t.ema, t.rsi]), tfs[0].vwap, -vix].map((v) => v * d);
  const yes = all.filter((v) => v > 0).length, no = all.filter((v) => v < 0).length, total = all.length - (vixMove == null ? 1 : 0);
  return { tfs, vix, yes, no, total, score: yes / total };
}

export type FollowPhase = "HAZIRLAN" | "BEKLE" | "TUT" | "TAŞI" | "BİTTİ";
export type FollowStep = "HAZIRLAN" | "BEKLE" | "AL" | "TUT" | "TAŞI" | "SAT";
export interface FollowEvent { t: number; step: FollowStep; prem: number | null; under: number | null; text: string }
export interface Follow {
  id: string; date: string; side: OptSide; strike: number; expiry: string; occ: string; qty: number;
  /** tetik anı (5m mum kapanışı) */ trigAt: number; /** tetik anındaki satıcı fiyatı */ trig: number | null;
  phase: FollowPhase; low: number | null; lowAt: number | null; dip: boolean; prev: number | null;
  buy: { t: number; prem: number; under: number | null; why: string } | null;
  hi: number; lo: number; floor: number | null;
  out: { t: number; prem: number; pct: number; under: number | null; why: string } | null;
  /** son karar anı (30 sn aralık) */ checkAt: number;
  say: string; events: FollowEvent[];
}

const usd = (v: number) => `$${v.toFixed(2).replace(".", ",")}`;
export const fmtPct = (v: number) => `${v >= 0 ? "+" : "−"}%${Math.abs(Math.round(v * 100))}`;

export const newFollow = (x: Pick<Follow, "id" | "date" | "side" | "strike" | "expiry" | "occ" | "qty" | "trigAt">): Follow =>
  ({ ...x, trig: null, phase: "BEKLE", low: null, lowAt: null, dip: false, prev: null, buy: null, hi: 0, lo: 0, floor: null, out: null, checkAt: 0, say: "", events: [] });

export interface FollowTick { t: number; bid: number; ask: number; under: number | null; read: FollowRead | null; /** gün sonu */ endAt: number }

/** Her fiyatta çağrılır. Hedef ve kâr koruma anında, diğer kararlar 30 sn'de bir verilir. f'yi günceller, yeni adım varsa döndürür. */
export function stepFollow(f: Follow, k: FollowTick): FollowEvent | null {
  const C = FOLLOW_CFG;
  const ev = (step: FollowStep, prem: number, text: string) => { const e = { t: k.t, step, prem, under: k.under, text }; f.events.push(e); f.say = text; return e; };
  if (f.phase === "BİTTİ" || f.phase === "HAZIRLAN") return null;
  const due = k.t - f.checkAt >= C.checkSec;

  if (f.phase === "BEKLE") {
    if (f.trig == null) { f.trig = k.ask; f.low = k.ask; f.lowAt = k.t; f.prev = k.ask; f.checkAt = f.trigAt; return ev("BEKLE", k.ask, `Tetik geldi. Hemen alma: ters fitil bekleniyor (en çok ${C.waitSec / 60} dk)`); }
    if (k.ask < (f.low ?? Infinity)) { f.low = k.ask; f.lowAt = k.t; }
    const age = k.t - f.trigAt;
    const run = !f.dip && k.ask >= f.trig * (1 + C.runPct);
    if (!due) return null;
    f.checkAt += Math.floor((k.t - f.checkAt) / C.checkSec) * C.checkSec;
    const was = f.dip, turned = was && f.prev != null && k.ask > f.prev;
    if (k.ask <= f.trig * (1 - C.dipPct)) f.dip = true;
    f.prev = k.ask;
    if (turned || run || age >= C.waitSec) {
      const why = turned ? "dipten döndü" : run ? "fitil gelmedi, fiyat gidiyor" : `${C.waitSec / 60} dk doldu`;
      f.buy = { t: k.t, prem: k.ask, under: k.under, why }; f.phase = "TUT"; f.hi = f.lo = k.bid / k.ask - 1;
      const diff = k.ask / f.trig - 1;
      return ev("AL", k.ask, `${usd(k.ask)} · ${why} · tetik ${usd(f.trig)} (${fmtPct(diff)}), dip ${usd(f.low as number)}`);
    }
    f.say = f.dip ? `Prim ${usd(k.ask)}, tetiğin ${fmtPct(k.ask / f.trig - 1)} altında. Dönüş bekleniyor` : `Prim ${usd(k.ask)}. Ters fitil henüz gelmedi`;
    return null;
  }

  const buy = f.buy as NonNullable<Follow["buy"]>, g = k.bid / buy.prem - 1;
  f.hi = Math.max(f.hi, g); f.lo = Math.min(f.lo, g);
  const sell = (prem: number, why: string) => { const pct = prem / buy.prem - 1; f.out = { t: k.t, prem, pct, under: k.under, why }; f.phase = "BİTTİ"; return ev("SAT", prem, `${usd(prem)} (${fmtPct(pct)}) · ${why}`); };

  if (f.phase === "TAŞI") {
    if (g >= C.maxPct) return sell(k.bid, `+%${C.maxPct * 100} hedefine ulaştı`);
    if (g <= (f.floor as number)) return sell(k.bid, "momentum söndü, kâr korundu");
    if (k.t >= k.endAt) return sell(k.bid, "gün sonu");
    if (due) { f.checkAt = k.t; f.say = `Taşınıyor ${fmtPct(g)} · kâr ${fmtPct(f.floor as number)} altına inerse sat`; }
    return null;
  }

  if (g >= C.tpPct) {
    const fast = k.t - buy.t <= C.fastSec, ok = !!k.read && k.read.score >= C.strong;
    if (fast && ok) { f.phase = "TAŞI"; f.floor = C.floorPct; f.checkAt = k.t; return ev("TAŞI", k.bid, `${fmtPct(g)} hızlı geldi, ${k.read?.yes}/${k.read?.total} okuma onaylıyor: satma, taşı. Kâr +%${C.floorPct * 100}'da korunuyor`); }
    return sell(k.bid, fast ? "+%20 hedef; momentum taşımaya yetmiyor" : "+%20 hedef");
  }
  if (k.t >= k.endAt) return sell(k.bid, "gün sonu, hedefe ulaşmadı");
  if (due) {
    f.checkAt = k.t;
    const r = k.read;
    f.say = !r ? `Tut ${fmtPct(g)}` : r.score >= C.strong ? `Tut ${fmtPct(g)} · trend onaylıyor (${r.yes}/${r.total})` : r.no > r.yes ? `Tut ${fmtPct(g)} · DİKKAT, okumaların çoğu ters (${r.no}/${r.total})` : `Tut ${fmtPct(g)} · yön kararsız (${r.yes}/${r.total})`;
  }
  return null;
}
