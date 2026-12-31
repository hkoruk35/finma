/**
 * v3.44 (2026-12-16, kullanıcı talebi) — EMİR OTOMASYONU (sunucu, yalnız SPY).
 * v3.73 (2026-12-25, KULLANICI KARARI: "otomasyonu da şefin teyidine bağla"): otomasyon tetikte değil, BOGA Şef AL deyince alır
 *   (followStore.chiefNow: 1m teyidi, 15m yön, VIX, direnç kırılımı). Şef PAS geçerse alınmaz. Kontrat ve önerilen adet şefinki; alış
 *   kademeleri, stop ve bütçe panel ayarı.
 * v3.74 (2026-12-25, KULLANICI KARARI: "satışta şef'e göre olacak"): satış planı Şefinki (salePlan: 1 kontrat +%20, daha çoğu +%20…+%50 kâr al emirleri);
 *   Şefin koruması satınca (deskOut: 15m yön döndü, kâr koruma, 20 dk, takıldı, gün sonu) kalan piyasadan satılır (autoExit).
 *   v4.07 (2026-12-30, KULLANICI KARARI): trend gününde 2+ kontratlı işlemde kâr koruma satışı yok, son kontrat momentum bitene kadar (v4.11, follow.momAtr; autoTrend).
 * v4.10 (2026-12-30, KULLANICI KARARI): Sandbox ve TETİKTE AL (elle kurulum) kaldırıldı; yalnız gerçek hesap kaldı.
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
import { deskOut } from "./follow";
import { chiefHold, chiefNow } from "./followStore";
import { desks, type OrderDeskSide } from "./orderDeskStore";
import { tradierBars } from "./tradier";

/** şefin AL kararı bundan eskiyse alınmaz: fiyat kaçmış olabilir */
const CHIEF_LATE_SEC = 60;
const SRC_MAX_GAP = 0.0025;
desks.live.setHold(chiefHold);

/** tetik mumunun kapanışı (Yahoo) ile Tradier SPY'ın aynı dakikası arasındaki oran farkı; Tradier mumu yoksa null */
async function srcGap(date: string, t0: number, close: number): Promise<number | null> {
  const b = (await tradierBars("SPY", "SPY", date, 3000))?.find((x) => x[0] === t0 - 60);
  return b ? Math.abs(close - b[4]) / b[4] : null;
}

/** şefin AL dediği yeni işlemler → alış; PAS geçtikleri günlüğe yazılır. Her tetik bir kez denenir. */
async function chiefBuy({ autoBuy, autoExit, autoFeed, autoPass, autoTrend }: OrderDeskSide, date: string, now: number, a: NonNullable<Awaited<ReturnType<OrderDeskSide["autoPending"]>>>): Promise<void> {
  const c = chiefNow(date, now), np = nyParts(now);
  let feed = np.minutes >= 572 ? c.err : null;
  for (const f of c.items) {
    if (!a.open.includes(f.trigAt)) continue;
    if (f.run?.trend) await autoTrend(f.trigAt);
    await autoExit(f.trigAt, deskOut(f, false)?.why ?? null, deskOut(f, true)?.why ?? null);
  }
  if (!a.on) { autoFeed(feed); return; } // kapatılmış otomasyon: yalnız açık pozisyon bitirilir
  for (const f of c.items) {
    if (!f.src || f.trigAt < a.onAt || a.seen.includes(f.id)) continue;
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
      await autoBuy({ id: f.id, tradeId: f.src, side: f.side, at: f.trigAt, pick: late ? null : { strike: f.strike, expiry: f.expiry }, prem: base, ask: now0, whole: !f.rungs?.length, trend: !!f.run?.trend });
    } catch (e) { feed = `Alış denenemedi: ${e instanceof Error ? e.message : String(e)}`; }
  }
  autoFeed(feed);
}

export async function autoTick(desk: OrderDeskSide, now = Math.floor(Date.now() / 1000)): Promise<void> {
  const np = nyParts(now);
  if (!isTradingDay(np.ymd) || np.minutes < 570 || np.minutes > halfDayCfg(ENGINES.SPY.cfg, np.ymd).trackEnd + 8) return;
  const a = await desk.autoPending();
  if (!a) return;
  getLiveTick("SPY", now); // canlı akış açık kalsın
  await chiefBuy(desk, np.ymd, now, a);
}
