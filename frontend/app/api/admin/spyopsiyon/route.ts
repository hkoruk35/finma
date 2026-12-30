/** SPY Opsiyon sayfasının prim verisi (yalnız okuma): GET ?atm=737&since=<sn>&have=<occ,occ> · ?track=1 (bugün OTM2 olmuş kontratların değişimi) · ?engine=1 (SPY Engine'in bugünkü işlem ve uyarıları, grafik işaretleri için) · arşiv: ?days=1 (kayıtlı günler) · ?date=YYYY-MM-DD (o gün) */
import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed } from "@/lib/apiAuth";
import { listDays, readDay } from "@/lib/spyopt/archive";
import { liveTrackSpy } from "@/lib/spyengine/liveTrack";
import { board, track } from "@/lib/spyopt/feed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: NextRequest) {
  if (!isEngineAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const p = req.nextUrl.searchParams, atm = p.get("atm"), since = Number(p.get("since") ?? 0);
  if ((atm && !/^\d{2,4}$/.test(atm)) || !Number.isFinite(since)) return NextResponse.json({ ok: false, error: "Geçersiz istek" }, { status: 400 });
  const date = p.get("date"), H = { headers: { "Cache-Control": "no-store, max-age=0" } };
  try {
    if (p.get("days")) return NextResponse.json({ ok: true, days: await listDays() }, H);
    if (p.get("track")) return NextResponse.json({ ok: true, ...((await track()) ?? { now: 0, rows: [] }) }, H);
    if (p.get("engine")) {
      const { read, date: day } = await liveTrackSpy();
      return NextResponse.json({ ok: true, date: day,
        alerts: (read?.alerts ?? []).filter((a) => a.level === "HAZIRLAN").map(({ level, t, side, text }) => ({ level, t, side, text })),
        trades: (read?.trades ?? []).map(({ entryTime, exitTime, side, tag, entry, exit, exitReason }) => ({ entryTime, exitTime, side, tag, entry, exit, exitReason })) }, H);
    }
    if (date) {
      const doc = /^\d{4}-\d{2}-\d{2}$/.test(date) ? await readDay(date) : null;
      return doc ? NextResponse.json({ ok: true, doc }, H) : NextResponse.json({ ok: false, error: "Bu günün kaydı yok" }, { status: 404 });
    }
    return NextResponse.json({ ok: true, ...(await board(atm ? Number(atm) : null, new Set((p.get("have") ?? "").split(",").slice(0, 6)), since)) }, H);
  } catch (e) { return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 502 }); }
}
