/** SPY Opsiyon sayfasının prim verisi (yalnız okuma): GET ?atm=737&since=<sn>&have=<occ,occ> */
import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed } from "@/lib/apiAuth";
import { board } from "@/lib/spyopt/feed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: NextRequest) {
  if (!isEngineAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const p = req.nextUrl.searchParams, atm = p.get("atm"), since = Number(p.get("since") ?? 0);
  if ((atm && !/^\d{2,4}$/.test(atm)) || !Number.isFinite(since)) return NextResponse.json({ ok: false, error: "Geçersiz istek" }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, ...(await board(atm ? Number(atm) : null, new Set((p.get("have") ?? "").split(",").slice(0, 6)), since)) }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (e) { return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 502 }); }
}
