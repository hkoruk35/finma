/**
 * Takip Sistemi motorları — v3.19 "4H · HAFTALIK" teknik analiz sekmesinin verisi (tüm motorlar, SPY dahil).
 * /api/admin/engine/{SEMBOL}/htfta → h1 (RTH, ~2 yıl; istemcide seans hizalı 4h'ye toplanır) · d1 (~3 yıl) · w1 (~10 yıl).
 * Son mumlar oluşan (canlı) mumdur. 5 dk önbellekli. Yön / tetik vermez — hesaplar lib/spyengine/htfTa.ts.
 *
 * v3.50 (2026-12-18, tutarlılık denetimi) — üç veri hatası düzeltildi:
 *  · 60m mumlar saat başına yuvarlanıyordu: 09:30 mumu 09:00 olup "seans dışı" diye atılıyordu → 4h mumlarda açılış saati
 *    (09:30–10:30) yoktu, kalan saatler 30 dk kaymıştı. Artık :30 hizalı (17 Ara 4h açılışı 711,90 yerine gerçek 704,91).
 *  · günlük mum damgası 00:00 UTC (New York'ta önceki gün 19:00) → geçen hafta/ay pivotları kaymış günlerle kuruluyordu.
 *    Damga o günün 09:30'u yapılır.
 *  · Yahoo haftalık serinin sonuna bugünün mumunu ayrı bir "hafta" olarak ekliyor → aynı haftaya düşen son mum o haftaya katılır.
 */

import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed } from "@/lib/apiAuth";
import { isEngineSymbol } from "@/lib/spyengine/engines";
import { fetchChart } from "@/lib/spyengine/market";
import { isRthBar, toCompact } from "@/lib/spyengine/core";
import { dayBars, weekBars } from "@/lib/spyengine/htfBars";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 30;

const TTL = 5 * 60 * 1000;


export async function GET(req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  if (!isEngineAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const sym = (await params).symbol.toUpperCase();
  if (!isEngineSymbol(sym)) return NextResponse.json({ ok: false, error: "Geçersiz sembol" }, { status: 400 });
  try {
    const [h, d, w] = await Promise.all([
      fetchChart(sym, "60m", "730d", false, TTL, 1800),
      fetchChart(sym, "1d", "3y", false, TTL),
      fetchChart(sym, "1wk", "10y", false, TTL),
    ]);
    const h1 = h.bars.filter(isRthBar);
    const ok = h1.length > 0 || w.bars.length > 0;
    return NextResponse.json(
      {
        ok,
        h1: toCompact(h1),
        d1: toCompact(dayBars(d.bars)),
        w1: toCompact(weekBars(w.bars)),
        price: h.marketPrice ?? d.marketPrice ?? w.marketPrice ?? null,
        error: ok ? undefined : h.error ?? w.error ?? "veri yok",
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
