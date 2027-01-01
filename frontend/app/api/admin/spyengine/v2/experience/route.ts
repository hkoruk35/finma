/** Şeflerin deneyimi (yalnız okuma): formasyon başarıları, şu anki okuma ve şeflerin karnesi */
import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed } from "@/lib/apiAuth";
import { isPcReader } from "@/lib/pcReader";
import { experienceView } from "@/lib/spyengine/experienceStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: NextRequest) {
  if (!isEngineAuthed(req) && !isPcReader(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  try { return NextResponse.json({ ok: true, ...(await experienceView()) }, { headers: { "Cache-Control": "no-store, max-age=0" } }); }
  catch (e) { return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 }); }
}
