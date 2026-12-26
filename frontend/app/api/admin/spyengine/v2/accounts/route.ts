/** Hesaplar (yalnız "admin"): GET → bugün · GET ?past=1 → bütün geçmiş · POST {capital} → simülasyonun başlangıç sermayesi */
import { NextRequest, NextResponse } from "next/server";
import { isStaffWriteAuthed } from "@/lib/apiAuth";
import { accountsView, setSimCapital } from "@/lib/spyengine/accountsStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const H = { "Cache-Control": "no-store, max-age=0" };
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function GET(req: NextRequest) {
  if (!isStaffWriteAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  try { return NextResponse.json({ ok: true, ...(await accountsView(!!req.nextUrl.searchParams.get("past"))) }, { headers: H }); }
  catch (e) { return NextResponse.json({ ok: false, error: msg(e) }, { status: 500 }); }
}
export async function POST(req: NextRequest) {
  if (!isStaffWriteAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  if (!req.headers.get("content-type")?.startsWith("application/json")) return NextResponse.json({ ok: false, error: "Geçersiz istek" }, { status: 415 });
  const x = (await req.json().catch(() => null)) as { capital?: unknown } | null;
  try { await setSimCapital(x?.capital); return NextResponse.json({ ok: true }, { headers: H }); }
  catch (e) { return NextResponse.json({ ok: false, error: msg(e) }, { status: 400 }); }
}
