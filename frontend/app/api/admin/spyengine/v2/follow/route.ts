/** BOGA canlı takip (yalnız okuma): GET → bugün · GET ?date=YYYY-AA-GG → geçmiş gün */
import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed } from "@/lib/apiAuth";
import { isPcReader } from "@/lib/pcReader";
import { followView } from "@/lib/spyengine/followStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: NextRequest) {
  if (!isEngineAuthed(req) && !isPcReader(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const d = req.nextUrl.searchParams.get("date");
  if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) return NextResponse.json({ ok: false, error: "Geçersiz tarih" }, { status: 400 });
  try { return NextResponse.json({ ok: true, ...(await followView(d ?? undefined)) }, { headers: { "Cache-Control": "no-store, max-age=0" } }); }
  catch (e) { return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 }); }
}
