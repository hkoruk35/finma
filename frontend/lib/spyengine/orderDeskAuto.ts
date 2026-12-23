/**
 * v3.44 (2026-12-16, kullanıcı talebi) — EMİR OTOMASYONU (sunucu, panelde seçili Tradier hesabı, yalnız SPY).
 * Açıkken motorun her yeni TETİK'inde panelin kaydettiği kontratı (modelPick) baştan seçilen ayarla alır; kâr al ve stop
 * emirleri alış dolunca fişin kendi döngüsüyle konur (orderDesk.stepTicket). Sayfa kapalıyken de çalışır.
 *  · Tetik art arda iki okumada görülmeli (tek okumalık veri hatasıyla emir gitmesin), en geç LATE_SEC içinde.
 *  · Her 5m mumu bir kez denenir (seen): veri düzelince aynı mumun tetiği başka etiketle gelebiliyor (15 Ara 10:10 T5_PB/T5_TREND).
 *    Otomasyon açılmadan önceki tetikler alınmaz; aynı yönde otomatik pozisyon açıkken yenisi alınmaz.
 *  · v3.50 kaynak teyidi: tetik Yahoo 1m'den kurulur, kontrat Tradier'den alınır. Tetik mumunun kapanışı Tradier'in aynı
 *    dakikasından %0,25'ten fazla ayrıksa (bozuk baskı / takılan akış) emir gitmez, süre içinde yeniden bakılır. Ölçüm (16–17 Ara,
 *    812 dakika): iki kaynak ortalama 0,001 $, en çok 0,04 $ ayrı — normal günde hiç devreye girmez. Tradier mumu yoksa engellemez.
 */

import { nyParts } from "./core";
import { ENGINES } from "./engines";
import { halfDayCfg } from "./tracker";
import { getLiveTick } from "./liveTicks";
import { liveTrackSpy } from "./liveTrack";
import { dayIv } from "./optArchiveStore";
import { modelPick } from "./optionTrack";
import type { OptSide } from "./optionPick";
import { armBuy, armDrop, autoBuy, autoFeed, autoPending } from "./orderDeskStore";
import { ARM_GRACE_SEC } from "./orderDesk";
import { occSymbol, tradierBars, tradierOptionQuotes } from "./tradier";

const LATE_SEC = 120;
const SRC_MAX_GAP = 0.0025;
const firstSeen = new Map<string, number>();

/** tetik mumunun kapanışı (Yahoo) ile Tradier SPY'ın aynı dakikası arasındaki oran farkı; Tradier mumu yoksa null */
async function srcGap(date: string, t0: number, close: number): Promise<number | null> {
  const b = (await tradierBars("SPY", "SPY", date, 3000))?.find((x) => x[0] === t0 - 60);
  return b ? Math.abs(close - b[4]) / b[4] : null;
}

/** tetik anındaki prim (canlı veri): tetikten önceki son 1m kapanış, yoksa alış/satış ortası */
async function trigPrem(occ: string, date: string, t0: number): Promise<number | null> {
  const b = (await tradierBars("SPY", occ, date, 3000))?.filter((x) => x[0] < t0).at(-1);
  if (b && t0 - b[0] <= 120) return b[4];
  const q = (await tradierOptionQuotes([occ]))[occ];
  return q?.bid != null && q.ask != null && q.bid > 0 ? (q.bid + q.ask) / 2 : null;
}

export async function autoTick(now = Math.floor(Date.now() / 1000)): Promise<void> {
  const np = nyParts(now);
  if (np.weekday < 1 || np.weekday > 5 || np.minutes < 570 || np.minutes > halfDayCfg(ENGINES.SPY.cfg, np.ymd).trackEnd + 8) return;
  const a = await autoPending();
  if (!a) return;
  getLiveTick("SPY", now); // canlı akış açık kalsın
  const s = now % 300;
  if (a.arm && now > a.arm.bar + 300 + LATE_SEC + 60) { await armDrop(a.arm.bar); a.arm = null; }
  if (s > LATE_SEC + 15 && s < 270) return;
  try {
    const { read, date, lastM1 } = await liveTrackSpy(now);
    autoFeed(np.minutes >= 572 && (lastM1 == null || now - lastM1 > 180) ? "Canlı SPY verisi gecikiyor, tetik aranamıyor" : null);
    for (const t of read?.trades ?? []) {
      const t0 = t.entryTime + 300, id = `${date}|${t0}`;
      // v3.57 tetikte al: kurulan mum aynı yönde tetik verdi (otomasyon kapalı da olabilir)
      const armHit = !!a.arm && a.arm.bar === t.entryTime && a.arm.side === t.side;
      if (date !== np.ymd || now - t0 > LATE_SEC + 60 || a.seen.includes(id)) continue;
      if (!armHit && (!a.on || t0 < a.onAt)) continue;
      const seen = firstSeen.get(id);
      if (seen == null) { firstSeen.set(id, now); if (now - t0 <= LATE_SEC) continue; }
      else if (now - seen < 3) continue;
      const late = now - t0 > LATE_SEC;
      if (armHit) {
        if (!late) {
          const gap = await srcGap(date, t0, t.entry);
          if (gap != null && gap > SRC_MAX_GAP) { autoFeed(`Tetik fiyatı Tradier'den %${(gap * 100).toFixed(2)} ayrı — veri teyidi bekleniyor, emir gönderilmedi`); continue; }
        }
        await armBuy({ id, tradeId: t.id, at: t0, late });
        a.arm = null;
        continue;
      }
      const iv = late ? null : await dayIv("SPY", date);
      if (iv == null && !late) continue;
      if (!late) {
        const gap = await srcGap(date, t0, t.entry);
        if (gap != null && gap > SRC_MAX_GAP) { autoFeed(`Tetik fiyatı Tradier'den %${(gap * 100).toFixed(2)} ayrı — veri teyidi bekleniyor, emir gönderilmedi`); continue; }
      }
      const pick = iv != null ? modelPick(t, ENGINES.SPY.cfg, date, iv) : null;
      const prem = pick ? await trigPrem(occSymbol("SPY", pick.expiry, t.side as OptSide, pick.strike), date, t0) : null;
      if (pick && prem == null && a.needPrem) continue; // süre içinde yeniden denenir
      await autoBuy({ id, tradeId: t.id, side: t.side as OptSide, at: t0, pick: pick ? { strike: pick.strike, expiry: pick.expiry } : null, prem, contracts: t.contracts ?? null });
    }
    // kurulan mum kapandı, iki okumada da tetik yok → düşer
    if (a.arm && date === np.ymd && now - (a.arm.bar + 300) > ARM_GRACE_SEC && !(read?.trades ?? []).some((t) => t.entryTime === a.arm!.bar && t.side === a.arm!.side)) await armDrop(a.arm.bar);
    if (firstSeen.size > 50) firstSeen.clear();
  } catch (e) { autoFeed(`Motor okunamadı: ${e instanceof Error ? e.message : String(e)}`); }
}
