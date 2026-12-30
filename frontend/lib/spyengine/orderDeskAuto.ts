/**
 * v3.44 (2026-12-16, kullanıcı talebi) — EMİR OTOMASYONU (sunucu, yalnız SPY). v3.82: sandbox ve gerçek hesap için ayrı ayrı, birbirini beklemeden çalışır (desk parametresi).
 * v3.73 (2026-12-25, KULLANICI KARARI: "otomasyonu da şefin teyidine bağla"): otomasyon tetikte değil, BOGA Şef AL deyince alır
 *   (followStore.chiefNow: 1m teyidi, 15m yön, VIX, direnç kırılımı). Şef PAS geçerse alınmaz. Kontrat ve önerilen adet şefinki; alış
 *   kademeleri, stop ve bütçe panel ayarı.
 * v3.74 (2026-12-25, KULLANICI KARARI: "satışta şef'e göre olacak"): satış planı Şefinki (salePlan: 1 kontrat +%20, daha çoğu +%20…+%50 kâr al emirleri);
 *   Şefin koruması satınca (deskOut: 15m yön döndü, kâr koruma, 20 dk, takıldı, gün sonu) kalan piyasadan satılır (autoExit).
 *   v4.07 (2026-12-30, KULLANICI KARARI): trend gününde 2+ kontratlı işlemde kâr koruma satışı yok, son kontrat 15m yön dönene kadar (autoTrend). TETİKTE AL (elle kurulum) eskisi gibi doğrudan tetikte alır.
 * v4.09 (2026-12-30, KULLANICI KURALI: "sandbox engine ile paralel olmalı"): Sandbox, Engine kaydını birebir izler (autoMirror): aynı adet, hepsi piyasadan,
 *   Engine kaç kontrat sattıysa aynı anda o kadar satış. Kendi kâr al emri, bütçesi, kademesi yok: 15 dk gecikmeli fiyat kararı bozmasın. Gerçek hesap değişmedi.
 * Açıkken panelin kaydettiği kontratı (modelPick) baştan seçilen ayarla alır; kâr al ve stop
 * emirleri alış dolunca fişin kendi döngüsüyle konur (orderDesk.stepTicket). Sayfa kapalıyken de çalışır.
 *  · Tetik art arda iki okumada görülmeli (tek okumalık veri hatasıyla emir gitmesin), en geç LATE_SEC içinde.
 *  · Her 5m mumu bir kez denenir (seen): veri düzelince aynı mumun tetiği başka etiketle gelebiliyor (15 Ara 10:10 T5_PB/T5_TREND).
 *    Otomasyon açılmadan önceki tetikler alınmaz; aynı yönde otomatik pozisyon açıkken yenisi alınmaz (v3.75: yalnız taşınan son kontrat kaldıysa alınır).
 *  · v3.50 kaynak teyidi: tetik Yahoo 1m'den kurulur, kontrat Tradier'den alınır. Tetik mumunun kapanışı Tradier'in aynı
 *    dakikasından %0,25'ten fazla ayrıksa (bozuk baskı / takılan akış) emir gitmez, süre içinde yeniden bakılır. Ölçüm (16–17 Ara,
 *    812 dakika): iki kaynak ortalama 0,001 $, en çok 0,04 $ ayrı — normal günde hiç devreye girmez. Tradier mumu yoksa engellemez.
 */

import { isTradingDay, nyParts } from "./core";
import { ENGINES } from "./engines";
import { halfDayCfg } from "./tracker";
import { getLiveTick } from "./liveTicks";
import { liveTrackSpy } from "./liveTrack";
import { deskOut, heldOf } from "./follow";
import { chiefHold, chiefNow } from "./followStore";
import { desks, type OrderDeskSide } from "./orderDeskStore";
import { ARM_GRACE_SEC } from "./orderDesk";
import { tradierBars } from "./tradier";

const LATE_SEC = 120;
/** şefin AL kararı bundan eskiyse alınmaz: fiyat kaçmış olabilir */
const CHIEF_LATE_SEC = 60;
const SRC_MAX_GAP = 0.0025;
desks.live.setHold(chiefHold);
const firstSeen = new Map<string, number>();

/** tetik mumunun kapanışı (Yahoo) ile Tradier SPY'ın aynı dakikası arasındaki oran farkı; Tradier mumu yoksa null */
async function srcGap(date: string, t0: number, close: number): Promise<number | null> {
  const b = (await tradierBars("SPY", "SPY", date, 3000))?.find((x) => x[0] === t0 - 60);
  return b ? Math.abs(close - b[4]) / b[4] : null;
}

/** şefin AL dediği yeni işlemler → alış; PAS geçtikleri günlüğe yazılır. Her tetik bir kez denenir. */
async function chiefBuy({ autoBuy, autoExit, autoFeed, autoMirror, autoPass, autoTrend }: OrderDeskSide, date: string, now: number, a: NonNullable<Awaited<ReturnType<OrderDeskSide["autoPending"]>>>): Promise<void> {
  const c = chiefNow(date, now), np = nyParts(now);
  let feed = np.minutes >= 572 ? c.err : null;
  for (const f of c.items) {
    if (!a.open.includes(f.trigAt)) continue;
    if (f.buy) await autoMirror(f.trigAt, { n: f.buy.n, sold: f.buy.n - heldOf(f), why: f.sells?.at(-1)?.why ?? "", out: f.out?.why ?? null, one: deskOut(f, false)?.why ?? null });
    if (f.run?.trend) await autoTrend(f.trigAt);
    await autoExit(f.trigAt, deskOut(f, false)?.why ?? null, deskOut(f, true)?.why ?? null);
  }
  if (!a.on) { autoFeed(feed); return; } // kapatılmış otomasyon: yalnız açık pozisyon bitirilir
  for (const f of c.items) {
    if (!f.src || f.trigAt < a.onAt || a.seen.includes(f.id)) continue;
    // aynı tetik için elle kurulmuş "tetikte al" varsa önce o sonuçlanır
    if (a.arm && a.arm.bar + 300 === f.trigAt && a.arm.side === f.side) continue;
    if (f.pass) { await autoPass(f); continue; }
    if (!f.buy) continue; // şef teyit bekliyor
    const late = now - f.buy.t > CHIEF_LATE_SEC || !!f.out;
    try {
      if (!late && f.close != null) {
        const gap = await srcGap(date, f.trigAt, f.close);
        if (gap != null && gap > SRC_MAX_GAP) { feed = `Tetik fiyatı Tradier'den %${(gap * 100).toFixed(2)} ayrı — veri teyidi bekleniyor, emir gönderilmedi`; continue; }
      }
      // kademeler şefinki gibi tetik priminden sayılır; kırılım alışında tetik primi eskidiği için alış fiyatından
      const now0 = f.rungs?.[0]?.px ?? f.buy.prem, base = f.zone && f.buy.why === "kırılım" ? now0 : f.trig ?? now0;
      await autoBuy({ id: f.id, tradeId: f.src, side: f.side, at: f.trigAt, pick: late ? null : { strike: f.strike, expiry: f.expiry }, prem: base, ask: now0, contracts: f.qty, whole: !f.rungs?.length, trend: !!f.run?.trend });
    } catch (e) { feed = `Alış denenemedi: ${e instanceof Error ? e.message : String(e)}`; }
  }
  autoFeed(feed);
}

export async function autoTick(desk: OrderDeskSide, now = Math.floor(Date.now() / 1000)): Promise<void> {
  const np = nyParts(now);
  if (!isTradingDay(np.ymd) || np.minutes < 570 || np.minutes > halfDayCfg(ENGINES.SPY.cfg, np.ymd).trackEnd + 8) return;
  const { armBuy, armDrop, autoFeed, autoPending } = desk, a = await autoPending();
  if (!a) return;
  getLiveTick("SPY", now); // canlı akış açık kalsın
  if (a.on || desk.env === "live" || a.open.length) await chiefBuy(desk, np.ymd, now, a);
  if (!a.arm) return;
  const s = now % 300;
  if (a.arm && now > a.arm.bar + 300 + LATE_SEC + 60) { await armDrop(a.arm.bar); a.arm = null; }
  if (s > LATE_SEC + 15 && s < 270) return;
  try {
    const { read, date, lastM1 } = await liveTrackSpy(now);
    if (!a.on) autoFeed(np.minutes >= 572 && (lastM1 == null || now - lastM1 > 180) ? "Canlı SPY verisi gecikiyor, tetik aranamıyor" : null);
    for (const t of read?.trades ?? []) {
      const t0 = t.entryTime + 300, id = `${date}|${t0}`;
      // v3.57 tetikte al: kurulan mum aynı yönde tetik verdi
      if (a.arm?.bar !== t.entryTime || a.arm.side !== t.side) continue;
      if (date !== np.ymd || now - t0 > LATE_SEC + 60 || a.seen.includes(id)) continue;
      const seen = firstSeen.get(id);
      if (seen == null) { firstSeen.set(id, now); if (now - t0 <= LATE_SEC) continue; }
      else if (now - seen < 3) continue;
      const late = now - t0 > LATE_SEC;
      if (!late) {
        const gap = await srcGap(date, t0, t.entry);
        if (gap != null && gap > SRC_MAX_GAP) { autoFeed(`Tetik fiyatı Tradier'den %${(gap * 100).toFixed(2)} ayrı — veri teyidi bekleniyor, emir gönderilmedi`); continue; }
      }
      await armBuy({ id, tradeId: t.id, at: t0, late });
      a.arm = null;
      break;
    }
    // kurulan mum kapandı, iki okumada da tetik yok → düşer
    if (a.arm && date === np.ymd && now - (a.arm.bar + 300) > ARM_GRACE_SEC && !(read?.trades ?? []).some((t) => t.entryTime === a.arm!.bar && t.side === a.arm!.side)) await armDrop(a.arm.bar);
    if (firstSeen.size > 50) firstSeen.clear();
  } catch (e) { autoFeed(`Motor okunamadı: ${e instanceof Error ? e.message : String(e)}`); }
}
