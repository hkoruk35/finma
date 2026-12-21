/**
 * v3.54 (2026-12-21, kullanıcı talebi) — SANDBOX EMRİNİN CANLI KARŞILIĞI (saf, izomorfik; yalnız gösterim, emir göndermez).
 * Sandbox emirleri 15 dakika önceki fiyattan doldurur. Burada aynı emir (limit, bekleme, 3. dakika teyidi, kâr al, stop) kontratın
 * canlı 1m işlem fiyatlarıyla yeniden oynatılır. Dolum kuralı kontrat takibiyle aynı (optionTrack): dakikanın dibi limite değdiyse
 * limitten, süre dolduysa son 1m kapanıştan; alışın olduğu dakikada satış sayılmaz. İşlem fiyatıdır, alış/satış farkı içermez.
 */
import { nyDateTimeToEpoch, nyParts, rthCloseMinOf } from "./core";
import { autoEodMin, tpPrice, type LiveSim, type Ticket } from "./orderDesk";
import { entryCheck, usesCheck, type PremBar, type U1 } from "./optionTrack";

/** bir ana en yakın mum: ilk 30 saniyede o dakika, sonrasında sonraki dakika */
const minOf = (t: number) => Math.floor((t + 30) / 60) * 60;
const c2 = (v: number) => Math.round(v * 100) / 100;

export function liveSim(t: Ticket, bars: PremBar[], u1: U1, now: number): LiveSim | null {
  if (t.man === "alış" || !bars.length) return null;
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
      if (t.auto!.t0 != null && usesCheck(t.sym, date, t.expiry === date ? 0 : 1)) {
        const c = entryCheck(t.side, u1, t.auto!.t0, until - 60);
        if (!c) return now - until < 90 ? none("bekliyor") : null;
        if (!c.ok) return none("alınmadı", `limit dolmadı, kontrol geçmedi (${c.why})`);
      }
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
