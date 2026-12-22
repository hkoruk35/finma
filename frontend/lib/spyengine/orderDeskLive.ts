/**
 * v3.54 (2026-12-21) · v3.58 (2026-12-22, kullanıcı talebi: "canlı fiyatla aynı işlemleri birebir açtığın canlı takip ekranı")
 * — SANDBOX EMRİNİN CANLI KARŞILIĞI (saf, izomorfik; sanal hesap, hiçbir yere emir göndermez).
 * Sandbox emirleri 15 dakika önceki fiyattan doldurur. Burada aynı emir aynı ayarlarla (alış türü ve kademeleri, bekleme,
 * kâr al, stop, gün sonu satışı) ve elle yapılan aynı işlemlerle (Ticket.acts) kontratın canlı 1m işlem fiyatlarıyla oynatılır.
 * Dolum kuralı kontrat takibiyle aynı (optionTrack): dakikanın dibi limite değdiyse limitten, süre dolduysa son 1m kapanıştan;
 * alışın olduğu dakikada satış sayılmaz. İşlem fiyatıdır, alış/satış farkı içermez.
 */
import { nyDateTimeToEpoch, nyParts, rthCloseMinOf } from "./core";
import { autoEodMin, growLegs, tpPrice, type LiveSim, type ManAct, type Target, type Ticket } from "./orderDesk";
import { OPT_LOCK_ARM, OPT_LOCK_PCT, usesMom, weakMinutes, type PremBar } from "./optionTrack";

/** bir ana en yakın mum: ilk 30 saniyede o dakika, sonrasında sonraki dakika */
const minOf = (t: number) => Math.floor((t + 30) / 60) * 60;
const c2 = (v: number) => Math.round(v * 100) / 100;

export function liveSim(t: Ticket, bars: PremBar[], now: number, /** dayanağın 1m kapanışları [başlangıç, kapanış] */ u1: [number, number][] = []): LiveSim | null {
  if (!bars.length) return null;
  /** v3.58 ve sonrası fiş: alış anındaki limit ve plan kayıtlı; sandbox'ın dolumları canlı hesabı etkilemez */
  const fresh = !!t.plan0, acts = (t.acts ?? []).slice().sort((a, b) => a.t - b.t);
  // eski fişte elle neyin ne zaman değiştiği kayıtlı değil
  if (!acts.length && t.man === "alış") return null;
  const date = nyParts(t.buy.at).ymd, start = minOf(t.buy.at), wait = t.auto ? t.auto.wait0 ?? t.auto.wait : null;
  type Pend = { qty: number; limit: number | null; fresh: boolean };
  let pend: Pend[] = t.rungs
    ? t.rungs.map((r) => ({ qty: r.qty, limit: r.limit0, fresh: true }))
    : [{ qty: t.qty, limit: t.limit0 !== undefined ? t.limit0 : t.type === "market" && t.limit == null ? null : t.limit, fresh: true }];
  if (t.auto && wait == null && pend.some((r) => r.limit != null)) return null;
  let waitEnd = wait != null ? start + wait * 60 : Infinity;
  const cancelAt = !fresh && t.buy.cancelAt != null && (t.rungs || t.buy.cancel) ? minOf(t.buy.cancelAt) : Infinity;
  const day = nyDateTimeToEpoch(date, rthCloseMinOf(date)), close = t.expiry === date ? day : Infinity;
  // gün sonu satışı; eski fişte sandbox'ta piyasadan satılan anlar da
  const outs = fresh ? [] : t.legs.flatMap((l) => l.fills.filter((f) => f.why === "piyasa").map((f) => minOf(f.t)));
  const out = Math.min(t.auto && (t.auto.eod0 ?? t.auto.eod) ? nyDateTimeToEpoch(date, autoEodMin(date)) : Infinity, ...outs);
  const src: { qty: number; tp: Target }[] = t.plan0 ?? t.plan ?? t.legs;
  const plan = (src.length ? src : [{ qty: t.qty, tp: { k: "none" } as Target }]).map((p) => ({ qty: p.qty, tp: p.tp }));
  let why: string | null = null, sold = false, manStop: number | null | undefined;
  // v3.59 momentum çıkışı (yalnız motorun aldırdığı fişler): kâr kilidi ya da 1m'de art arda 2 kapanış EMA8'in tersinde
  const mom = !!(t.auto || t.mom) && usesMom("SPY", date, t.expiry === date ? 0 : 1);
  const weak = mom ? weakMinutes(t.side, u1.filter((r) => r[0] + 60 <= now)) : [];
  let armed = false, exit: LiveSim["exit"] = null, seen = 0; // seen: sinyali bakılmış son opsiyon mumu (boş dakikalar atlanmasın)
  const buys: NonNullable<LiveSim["buys"]> = [], sells: LiveSim["sells"] = [];
  const legs: { id: number; qty: number; left: number; be: boolean }[] = [];
  const got = () => buys.reduce((a, x) => a + x.qty, 0), avg = () => buys.reduce((a, x) => a + x.qty * x.px, 0) / got();
  let touch = false;
  const add = (s: number, px: number, qty: number, how: "limit" | "piyasa") => {
    buys.push({ t: s, px, qty, how });
    growLegs(plan, legs, got(), (i) => ({ id: i + 1, qty: 0, left: 0, be: false }));
    let more = qty; // yeni kontratlar: adedi büyüyen parçalar
    for (const l of legs) { const k = Math.max(0, Math.min(more, l.qty - l.left - sells.filter((x) => x.leg === l.id).reduce((a, x) => a + x.qty, 0))); l.left += k; more -= k; }
  };
  const stopOf = (l: { be: boolean }, a: number) => (l.be ? c2(a) : manStop !== undefined ? manStop : t.sl ? Math.max(0.01, c2(a * (1 - t.sl))) : null);
  const sell = (l: { id: number; left: number }, s: number, px: number, qty: number, w: string) => {
    const k = Math.min(qty, l.left);
    if (k <= 0) return 0;
    sells.push({ t: s, px, qty: k, why: w, leg: l.id }); l.left -= k; sold = true;
    return k;
  };
  const dropPend = (w: string) => { if (pend.length) why = w; pend = []; };
  /** elle yapılan işlem: o dakikanın açılışından (henüz mum yoksa son fiyattan) */
  const apply = (x: ManAct, s: number, px: number) => {
    if (x.a === "close") {
      dropPend("elle kapatıldı, bekleyen alış iptal");
      for (const l of legs) sell(l, s, px, l.left, "elle");
    } else if (x.a === "cancel") dropPend("bekleyen alış elle iptal edildi");
    else if (x.a === "reprice") {
      waitEnd = Infinity;
      if (x.price == null) { for (const r of pend) add(s, px, r.qty, "piyasa"); pend = []; }
      else pend = pend.map((r) => ({ qty: r.qty, limit: x.price, fresh: true }));
    } else if (x.a === "sell") {
      if (!got()) return;
      const a = avg(), px0 = (id: number) => tpPrice(plan[id - 1].tp, a) ?? Infinity;
      let need = x.qty;
      for (const l of legs.slice().sort((p, q) => px0(p.id) - px0(q.id))) need -= sell(l, s, px, need, "elle");
      dropPend("elle satış, bekleyen alış iptal");
      if (x.be) manStop = c2(a);
    } else if (x.a === "stop") {
      if (x.be) { if (got()) manStop = c2(avg()); } else manStop = x.price;
      for (const l of legs) l.be = false;
    } else if (plan[x.leg - 1]) plan[x.leg - 1].tp = x.tp;
  };
  const live = bars.filter((b) => b[0] >= start && b[0] < close);
  /** süre doldu: kalanlar piyasadan ya da iptal */
  const settle = (px: number | null) => {
    const n = pend.reduce((a, r) => a + r.qty, 0);
    if (n && t.auto?.after !== "market") why = t.auto ? `${n} kontrat ${wait} dakikada dolmadı` : "limit dolmadı";
    else if (n && px != null) add(waitEnd, px, n, "piyasa");
    pend = [];
  };
  let last: number | null = null, settled = now < waitEnd, next = 0;
  for (const b of live) {
    if (!settled && b[0] >= waitEnd) { settle(last); settled = true; }
    while (next < acts.length && minOf(acts[next].t) <= b[0]) apply(acts[next++], b[0], b[1]);
    if (b[0] >= cancelAt) dropPend("bekleyen alış iptal edildi");
    if (got()) {
      const a = avg();
      let hit = false;
      for (const l of legs) {
        if (l.left <= 0) continue;
        const stop = stopOf(l, a), tp = tpPrice(plan[l.id - 1].tp, a);
        if (b[0] >= out) sell(l, b[0], b[1], l.left, "piyasa");
        // aynı dakikada ikisi de değdiyse kötü olan (stop) sayılır
        else if (stop != null && b[3] <= stop) sell(l, b[0], Math.min(stop, b[1]), l.left, "stop");
        else if (tp != null && b[2] >= tp) { sell(l, b[0], tp, l.left, "kâr al"); hit = true; }
      }
      if (hit && t.autoBe) for (const l of legs) if (l.left) l.be = true;
      if (mom && !exit) {
        const lock = c2(a * (1 + OPT_LOCK_PCT)), te = b[0] + 60;
        const sig = armed && b[3] <= lock ? { why: "kâr kilidi" as const, px: Math.min(lock, b[1]) }
          : te <= now && weak.some((w) => w.t > seen && w.t <= b[0] && w.prev > Math.floor(buys[0].t / 60) * 60) ? { why: "momentum" as const, px: b[4] }
          : null;
        if (sig) {
          exit = { t: b[0], why: sig.why };
          for (const l of legs) sell(l, b[0], sig.px, l.left, sig.why);
          dropPend("momentum çıkışı, bekleyen alış iptal");
        }
        if (b[2] >= a * (1 + OPT_LOCK_ARM)) armed = true;
        seen = b[0];
      }
      if (sold && pend.length) dropPend(`satış başlayınca ${pend.reduce((x, r) => x + r.qty, 0)} kontratlık alış iptal`);
    }
    // alışın olduğu dakikada satış sayılmaz: alışlar satıştan sonra işlenir
    if (b[0] < waitEnd) pend = pend.filter((r) => {
      if (r.limit == null) { add(b[0], b[1], r.qty, "piyasa"); return false; }
      const first = r.fresh;
      r.fresh = false;
      if (b[3] > r.limit + 1e-9) return true;
      if (b[3] > r.limit - 0.005) touch = true;
      add(b[0], first ? Math.min(r.limit, b[1]) : r.limit, r.qty, "limit");
      return false;
    });
    last = b[4];
  }
  if (!settled && last != null && live.at(-1)![0] < waitEnd) { settle(last); settled = true; }
  // az önce yapılan işlemin mumu henüz yok: son fiyattan
  while (last != null && next < acts.length && acts[next].t <= now) apply(acts[next++], minOf(acts[next - 1].t), last);
  const pending = pend.map((r) => ({ qty: r.qty, limit: r.limit }));
  if (!buys.length) {
    const waiting = pend.length > 0 && now < day && now < waitEnd;
    return { st: waiting ? "bekliyor" : "alınmadı", why: waiting ? null : why ?? (t.rungs ? "hiçbir kademe dolmadı" : "limit dolmadı"), buy: null, sells: [], left: 0, put: 0, pnl: null, last, open: [], pend: waiting ? pending : [] };
  }
  const px = avg(), n = got(), put = px * n * 100, buy = { t: buys[0].t, px, how: buys[0].how, touch };
  if (!acts.length && t.man === "çıkış" && !fresh) return { st: "yalnız alış", why: "satışlar elle değiştirildi", buy, buys, sells: [], left: n, put, pnl: null, last, open: [], pend: [] };
  const left = legs.reduce((a, l) => a + l.left, 0);
  // kâr, satış anındaki değil son ortalamaya göre toplanır (nakit akışı aynıdır)
  const pnl = sells.reduce((a, s) => a + s.px * s.qty * 100, 0) + (last as number) * left * 100 - put;
  return {
    st: (left || pend.length) && now < close ? "açık" : "kapandı", why: left && now >= close ? "vadeye kaldı" : why, buy, buys, exit,
    sells: sells.map(({ leg: _l, ...x }) => (void _l, x)), left, put, pnl, last,
    open: legs.filter((l) => l.left > 0).map((l) => ({ qty: l.left, tp: tpPrice(plan[l.id - 1].tp, px), stop: stopOf(l, px) })),
    pend: pending,
  };
}
