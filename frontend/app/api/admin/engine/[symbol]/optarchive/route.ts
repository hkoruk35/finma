/**
 * Opsiyon takip arşivi (v3.20 · v3.22 donmuş kayıtlar):
 *  GET ?days=N        → son N gün (önce tamamlanmış seanslar sunucuda kilitlenir: freezeOptArchive)
 *  GET ?date=YYYY-MM-DD → o günün kayıtları + GÜNÜN SABİT IV'Sİ (yoksa bir kez hesaplanır) + kilit durumu
 *  POST { recs: OptRec[] } → canlı sayfadan kayıt/güncelleme (kilitli gün / biten kayıt değişmez)
 * Depo: lib/spyengine/optArchiveStore.ts (shared_store `{sembol}engine_optarchive`).
 */
import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed } from "@/lib/apiAuth";
import { isEngineSymbol } from "@/lib/spyengine/engines";
import { cleanRec, dayIv, freezeOptArchive, readOptArchive, readOptDay, readOptDeleted, upsertOptRecs } from "@/lib/spyengine/optArchiveStore";
import type { OptRec } from "@/lib/spyengine/optionTrack";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store, max-age=0" };

export async function GET(req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  if (!isEngineAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const sym = (await params).symbol.toUpperCase();
  if (!isEngineSymbol(sym)) return NextResponse.json({ ok: false, error: "Geçersiz sembol" }, { status: 400 });
  try {
    try { await freezeOptArchive(sym, req.nextUrl.searchParams.get("force") === "1"); } catch { /* kilitleme sonraki çağrıda */ }
    const date = req.nextUrl.searchParams.get("date");
    if (date) {
      await dayIv(sym, date);
      return NextResponse.json({ ok: true, day: await readOptDay(sym, date) }, { headers: NO_STORE });
    }
    const n = Math.min(250, Math.max(1, Number(req.nextUrl.searchParams.get("days")) || 60));
    return NextResponse.json({ ok: true, days: await readOptArchive(sym, n), deleted: [...(await readOptDeleted(sym))] }, { headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  if (!isEngineAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const sym = (await params).symbol.toUpperCase();
  if (!isEngineSymbol(sym)) return NextResponse.json({ ok: false, error: "Geçersiz sembol" }, { status: 400 });
  try {
    const body = (await req.json()) as { recs?: unknown[] };
    const recs = (Array.isArray(body.recs) ? body.recs.slice(0, 40) : []).map((x) => cleanRec(x, sym)).filter((x): x is OptRec => !!x);
    const n = await upsertOptRecs(sym, recs);
    return NextResponse.json({ ok: true, saved: n });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
