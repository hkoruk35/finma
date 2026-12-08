/**
 * v3.24 Kendi kendine öğrenme (gözlem modu):
 *  GET → dersler (kaldırılanlar dahil), son 5 günün saat sonu raporları, derse yaklaşan kalıplar, pencere özeti.
 *        Depo bayatsa (≥ 70 dk) önce analiz çalışır. Depo: lib/spyengine/learnStore.ts (shared_store `{sembol}engine_learn`).
 */
import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed } from "@/lib/apiAuth";
import { isEngineSymbol } from "@/lib/spyengine/engines";
import { readLearn } from "@/lib/spyengine/learnStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

export async function GET(req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  if (!isEngineAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const sym = (await params).symbol.toUpperCase();
  if (!isEngineSymbol(sym)) return NextResponse.json({ ok: false, error: "Geçersiz sembol" }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, learn: await readLearn(sym) }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
