/**
 * v3.44 (2026-12-16, kullanıcı talebi) — EMİR OTOMASYONU (sunucu, yalnız Tradier sandbox, yalnız SPY).
 * Açıkken motorun her yeni TETİK'inde panelin kaydettiği kontratı (modelPick) baştan seçilen ayarla alır; kâr al ve stop
 * emirleri alış dolunca fişin kendi döngüsüyle konur (orderDesk.stepTicket). Sayfa kapalıyken de çalışır.
 *  · Tetik art arda iki okumada görülmeli (tek okumalık veri hatasıyla emir gitmesin), en geç LATE_SEC içinde.
 *  · Her 5m mumu bir kez denenir (seen): veri düzelince aynı mumun tetiği başka etiketle gelebiliyor (15 Ara 10:10 T5_PB/T5_TREND).
 *    Otomasyon açılmadan önceki tetikler alınmaz; aynı yönde otomatik pozisyon açıkken yenisi alınmaz.
 */

import { nyParts } from "./core";
import { ENGINES } from "./engines";
import { getLiveTick } from "./liveTicks";
import { liveTrackSpy } from "./liveTrack";
import { dayIv } from "./optArchiveStore";
import { modelPick } from "./optionTrack";
import type { OptSide } from "./optionPick";
import { autoBuy, autoFeed, autoPending } from "./orderDeskStore";
import { occSymbol, tradierBars, tradierOptionQuotes } from "./tradier";

const LATE_SEC = 120;
const firstSeen = new Map<string, number>();

/** tetik anındaki prim (canlı veri): tetikten önceki son 1m kapanış, yoksa alış/satış ortası */
async function trigPrem(occ: string, date: string, t0: number): Promise<number | null> {
  const b = (await tradierBars("SPY", occ, date, 3000))?.filter((x) => x[0] < t0).at(-1);
  if (b && t0 - b[0] <= 120) return b[4];
  const q = (await tradierOptionQuotes([occ]))[occ];
  return q?.bid != null && q.ask != null && q.bid > 0 ? (q.bid + q.ask) / 2 : null;
}

export async function autoTick(now = Math.floor(Date.now() / 1000)): Promise<void> {
  const np = nyParts(now);
  if (np.weekday < 1 || np.weekday > 5 || np.minutes < 570 || np.minutes > ENGINES.SPY.cfg.trackEnd + 8) return;
  const a = await autoPending();
  if (!a) return;
  getLiveTick("SPY", now); // canlı akış açık kalsın
  const s = now % 300;
  if (s > LATE_SEC + 15 && s < 270) return;
  try {
    const { read, date, lastM1 } = await liveTrackSpy(now);
    autoFeed(np.minutes >= 572 && (lastM1 == null || now - lastM1 > 180) ? "Canlı SPY verisi gecikiyor, tetik aranamıyor" : null);
    for (const t of read?.trades ?? []) {
      const t0 = t.entryTime + 300, id = `${date}|${t0}`;
      if (date !== np.ymd || t0 < a.onAt || now - t0 > LATE_SEC + 60 || a.seen.includes(id)) continue;
      const seen = firstSeen.get(id);
      if (seen == null) { firstSeen.set(id, now); if (now - t0 <= LATE_SEC) continue; }
      else if (now - seen < 3) continue;
      const late = now - t0 > LATE_SEC;
      const iv = late ? null : await dayIv("SPY", date);
      if (iv == null && !late) continue;
      const pick = iv != null ? modelPick(t, ENGINES.SPY.cfg, date, iv) : null;
      const prem = pick ? await trigPrem(occSymbol("SPY", pick.expiry, t.side as OptSide, pick.strike), date, t0) : null;
      if (pick && prem == null && a.needPrem) continue; // süre içinde yeniden denenir
      await autoBuy({ id, tradeId: t.id, side: t.side as OptSide, at: t0, pick: pick ? { strike: pick.strike, expiry: pick.expiry } : null, prem, contracts: t.contracts ?? null });
    }
    if (firstSeen.size > 50) firstSeen.clear();
  } catch (e) { autoFeed(`Motor okunamadı: ${e instanceof Error ? e.message : String(e)}`); }
}
