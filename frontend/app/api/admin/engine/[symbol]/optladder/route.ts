/**
 * Takip Sistemi motorları — v3.17 vade merdiveni zinciri (0 · 3 · 7 · 14 · 21 · 30 DTE, fiyata ±%6 strike: bid/ask/IV).
 * /api/admin/engine/{SEMBOL}/optladder — tüm motorlar (SPY dahil). Kontrat önerisi istemcide (lib/spyengine/optionPick.ts).
 * 60 sn önbellekli (lib/spyengine/optionFetch.ts). Yön vermez.
 */

import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed } from "@/lib/apiAuth";
import { fetchOptionLadder } from "@/lib/spyengine/optionFetch";
import { isEngineSymbol } from "@/lib/spyengine/engines";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 30;

export async function GET(req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  if (!isEngineAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const sym = (await params).symbol.toUpperCase();
  if (!isEngineSymbol(sym)) return NextResponse.json({ ok: false, error: "Geçersiz sembol" }, { status: 400 });
  try {
    const ladder = await fetchOptionLadder(sym);
    return NextResponse.json(
      { ok: !!ladder, ladder, error: ladder ? undefined : "Opsiyon zinciri alınamadı" },
      { headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
