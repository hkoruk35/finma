/**
 * v3.54 (2026-12-21, kullanıcı talebi) — SANDBOX EMRİNİN CANLI KARŞILIĞI (saf, izomorfik; yalnız gösterim, emir göndermez).
 * Sandbox emirleri 15 dakika önceki fiyattan doldurur. Burada aynı emir (limit, bekleme, kâr al, stop) kontratın
 * canlı 1m işlem fiyatlarıyla yeniden oynatılır. Dolum kuralı kontrat takibiyle aynı (optionTrack): dakikanın dibi limite değdiyse
 * limitten, süre dolduysa son 1m kapanıştan; alışın olduğu dakikada satış sayılmaz. İşlem fiyatıdır, alış/satış farkı içermez.
 */
import { nyDateTimeToEpoch, nyParts, rthCloseMinOf } from "./core";
import { autoEodMin, growLegs, tpPrice, type LiveSim, type Ticket } from "./orderDesk";
import type { PremBar } from "./optionTrack";

/** bir ana en yakın mum: ilk 30 saniyede o dakika, sonrasında sonraki dakika */
const minOf = (t: number) => Math.floor((t + 30) / 60) * 60;
const c2 = (v: number) => Math.round(v * 100) / 100;

/** v3.55 kademeli alış: her kademe kendi limitinden; ilk satışta bekleyenler düşer, süre dolunca kalanlar piyasadan ya da iptal */
function ladderSim(t: Ticket, bars: PremBar[], now: number): LiveSim | null {
  const date = nyParts(t.buy.at).ymd, start = minOf(t.buy.at), wait = t.auto ? t.auto.wait0 ?? t.auto.wait : null;
  if (t.auto && wait == null) return null;
  const waitEnd = wait != null ? start + wait * 60 : Infinity, cancelAt = t.buy.cancelAt != null ? minOf(t.buy.cancelAt) : Infinity;
  const day = nyDateTimeToEpoch(date, rthCloseMinOf(date)), close = t.expiry === date ? day : Infinity;
  const outs = t.legs.flatMap((l) => l.fills.filter((f) => f.why === "piyasa").map((f) => minOf(f.t)));
  const out = Math.min(t.auto && (t.auto.eod0 ?? t.auto.eod) ? nyDateTimeToEpoch(date, autoEodMin(date)) : Infinity, ...outs);
  const plan = t.plan ?? [{ qty: t.qty, tp: { k: "none" as const } }];
  let pend = (t.rungs ?? []).map((r) => ({ qty: r.qty, limit: r.limit0 })), why: string | null = null, sold = false;
  const buys: NonNullable<LiveSim["buys"]> = [], sells: LiveSim["sells"] = [];
  const legs: { id: number; qty: number; left: number; be: boolean }[] = [];
  const got = () => buys.reduce((a, x) => a + x.qty, 0), avg = () => buys.reduce((a, x) => a + x.qty * x.px, 0) / got();
  let touch = false;
  const add = (s: number, px: number, qty: number, how: "limit" | "piyasa") => {
    buys.push({ t: s, px, qty, how });
    growLegs(plan, legs, got(), (i) => ({ id: i + 1, qty: 0, left: 0, be: false }));
    let more = qty; // yeni kontratlar: adedi büyüyen parçalar
    for (const l of legs) { const k = Math.min(more, l.qty - l.left - sells.filter((x) => x.leg === l.id).reduce((a, x) => a + x.qty, 0)); l.left += k; more -= k; }
  };
  const live = bars.filter((b) => b[0] >= start && b[0] < close);
  /** süre doldu: kalanlar piyasadan ya da iptal */
  const settle = (px: number | null) => {
    const n = pend.reduce((a, r) => a + r.qty, 0);
    if (n && t.auto?.after !== "market") why = `${n} kontrat ${wait} dakikada dolmadı`;
    else if (n && px != null) add(waitEnd, px, n, "piyasa");
    pend = [];
  };
  let last: number | null = null, decided = now < waitEnd;
  for (const b of live) {
    if (!decided && b[0] >= waitEnd) { settle(last); decided = true; }
    if (b[0] >= cancelAt && pend.length) { why = "bekleyen kademeler iptal edildi"; pend = []; }
    if (got()) {
      const a = avg(), held = legs.filter((l) => l.left > 0), base = t.sl ? Math.max(0.01, c2(a * (1 - t.sl))) : null;
      let hit = false;
      for (const l of held) {
        const stop = l.be ? c2(a) : base, tp = tpPrice(plan[l.id - 1].tp, a);
        const sell = (px: number, w: string) => { sells.push({ t: b[0], px, qty: l.left, why: w, leg: l.id }); l.left = 0; sold = true; };
        if (b[0] >= out) sell(b[1], "piyasa");
        else if (stop != null && b[3] <= stop) sell(Math.min(stop, b[1]), "stop");
        else if (tp != null && b[2] >= tp) { sell(tp, "kâr al"); hit = true; }
      }
      if (hit && t.autoBe) for (const l of legs) if (l.left) l.be = true;
      if (sold && pend.length) { why = `satış başlayınca ${pend.reduce((x, r) => x + r.qty, 0)} kontratlık alış iptal`; pend = []; }
    }
    // alışın olduğu dakikada satış sayılmaz: alışlar satıştan sonra işlenir
    if (b[0] < waitEnd) pend = pend.filter((r) => {
      if (r.limit == null) { add(b[0], b[1], r.qty, "piyasa"); return false; }
      if (b[3] > r.limit + 1e-9) return true;
      if (b[3] > r.limit - 0.005) touch = true;
      add(b[0], b[0] === live[0][0] ? Math.min(r.limit, b[1]) : r.limit, r.qty, "limit");
      return false;
    });
    last = b[4];
  }
  if (!decided && last != null && live.at(-1)![0] < waitEnd) settle(last);
  if (last == null) return null;
  if (!buys.length) return { st: pend.length && now < day && now < waitEnd ? "bekliyor" : "alınmadı", why: why ?? "hiçbir kademe dolmadı", buy: null, sells: [], left: 0, put: 0, pnl: null };
  const px = avg(), n = got(), put = px * n * 100, buy = { t: buys[0].t, px, how: buys[0].how, touch };
  if (t.man === "çıkış") return { st: "yalnız alış", why: "satışlar elle değiştirildi", buy, buys, sells: [], left: n, put, pnl: null };
  const left = legs.reduce((a, l) => a + l.left, 0);
  // kâr, satış anındaki değil son ortalamaya göre toplanır (nakit akışı aynıdır)
  const pnl = sells.reduce((a, s) => a + s.px * s.qty * 100, 0) + last * left * 100 - put;
  return { st: (left || pend.length) && now < close ? "açık" : "kapandı", why: left && now >= close ? "vadeye kaldı" : why, buy, buys, sells: sells.map(({ leg: _l, ...x }) => (void _l, x)), left, put, pnl };
}

export function liveSim(t: Ticket, bars: PremBar[], now: number): LiveSim | null {
  if (t.man === "alış" || !bars.length) return null;
  if (t.rungs) return ladderSim(t, bars, now);
  const date = nyParts(t.buy.at).ymd, start = minOf(t.buy.at);
  const at = (s: number) => bars.find((b) => b[0] >= s) ?? null;
  const none = (st: LiveSim["st"], why: string | null = null): LiveSim => ({ st, why, buy: null, sells: [], left: 0, put: 0, pnl: null });

  // ── alış ──
  let buy: LiveSim["buy"] = null;
  if (t.type === "market" && t.limit == null) {
    const b = at(start);
    if (!b) return none("bekliyor");
    buy = { t: b[0], px: b[1], how: "piyasa", touch: false };
  } else {
    const limit = t.limit as number;
    const wait = t.auto ? t.auto.wait0 ?? t.auto.wait : null;
    if (t.auto && wait == null) return null;
    const waitEnd = wait != null ? start + wait * 60 : Infinity;
    // elle iptal edilen alış o andan sonra dolmaz (sandbox'ta otomatik iptal zaten bekleme sonundadır)
    const cancelAt = t.buy.cancel && t.buy.cancelAt != null ? minOf(t.buy.cancelAt) : Infinity;
    const until = Math.min(waitEnd, cancelAt);
    const win = bars.filter((b) => b[0] >= start && b[0] < until);
    const hit = win.find((b) => b[3] <= limit + 1e-9);
    if (hit) buy = { t: hit[0], px: hit === win[0] ? Math.min(limit, hit[1]) : limit, how: "limit", touch: hit[3] > limit - 0.005 };
    else if (now < until) return none(nyParts(now).ymd === date && nyParts(now).minutes < rthCloseMinOf(date) ? "bekliyor" : "alınmadı", "limit dolmadı");
    else if (cancelAt < waitEnd) return none("alınmadı", "limit dolmadan iptal edildi");
    else if (t.auto!.after === "cancel") return none("alınmadı", `limit ${wait} dakikada dolmadı`);
    else {
      const last = win.at(-1);
      if (!last) return null;
      buy = { t: until, px: last[4], how: "piyasa", touch: false };
    }
  }

  // ── satışlar ──
  const px = buy.px, put = px * t.qty * 100;
  if (t.man === "çıkış" || !t.legs.length) return { st: "yalnız alış", why: t.man ? "satışlar elle değiştirildi" : null, buy, sells: [], left: t.qty, put, pnl: null };
  const eod = t.auto && (t.auto.eod0 ?? t.auto.eod) ? nyDateTimeToEpoch(date, autoEodMin(date)) : Infinity;
  const close = t.expiry === date ? nyDateTimeToEpoch(date, rthCloseMinOf(date)) : Infinity;
  const legs = t.legs.map((l) => {
    // sandbox'ta elle ya da gün sonunda piyasadan satılan parça canlıda da o anda satılır
    const f = l.fills.find((x) => x.why === "piyasa");
    return { left: l.qty, tp: tpPrice(l.tp, px), stop: t.sl ? Math.max(0.01, c2(px * (1 - t.sl))) : null, out: Math.min(eod, f ? minOf(f.t) : Infinity) };
  });
  const sells: LiveSim["sells"] = [];
  const from = buy.how === "limit" ? buy.t + 60 : buy.t;
  for (const b of bars) {
    if (b[0] < from || b[0] >= close) continue;
    let tpHit = false;
    for (const l of legs) {
      if (!l.left) continue;
      const sell = (p: number, why: string) => { sells.push({ t: b[0], px: p, qty: l.left, why }); l.left = 0; };
      if (b[0] >= l.out) sell(b[1], "piyasa");
      // aynı dakikada ikisi de değdiyse kötü olan (stop) sayılır
      else if (l.stop != null && b[3] <= l.stop) sell(Math.min(l.stop, b[1]), "stop");
      else if (l.tp != null && b[2] >= l.tp) { sell(l.tp, "kâr al"); tpHit = true; }
    }
    if (tpHit && t.autoBe) for (const l of legs) if (l.left && (l.stop ?? 0) < px) l.stop = c2(px);
  }
  const lastPx = bars.at(-1)![4], left = legs.reduce((a, l) => a + l.left, 0);
  const pnl = sells.reduce((a, s) => a + (s.px - px) * s.qty * 100, 0) + (lastPx - px) * left * 100;
  return { st: left && now < close ? "açık" : "kapandı", why: left && now >= close ? "vadeye kaldı" : null, buy, sells, left, put, pnl };
}
