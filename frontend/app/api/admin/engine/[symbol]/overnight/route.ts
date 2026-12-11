/**
 * 2026-12-11 · 3DTE adayları — GET /api/admin/engine/{SPY|QQQ|IWM}/overnight
 * → { rows: bu sembolün adayları (açık + arşiv, yeni → eski), summary: { sym, pooled } } — özet yalnız biten kayıtlardan.
 * Kayıtları sunucu zamanlayıcısı yazar (overnightScheduler); bu uç yalnız okur.
 */
import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed } from "@/lib/apiAuth";
import { isOnSym, summarize } from "@/lib/spyengine/overnight";
import { dteView } from "@/lib/spyengine/overnightStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 30;

export async function GET(req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  if (!isEngineAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const sym = (await params).symbol.toUpperCase();
  if (!isOnSym(sym)) return NextResponse.json({ ok: false, error: "3DTE adayları yalnız SPY · QQQ · IWM" }, { status: 400 });
  try {
    const v = await dteView();
    const rows = [...v.open, ...v.done].filter((r) => r.cand.sym === sym).sort((a, b) => b.cand.sigT - a.cand.sigT).slice(0, 150);
    return NextResponse.json({
      ok: true, sym, now: Math.floor(Date.now() / 1000), rows,
      summary: { sym: summarize(v.done.filter((r) => r.cand.sym === sym)), pooled: summarize(v.done) },
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
