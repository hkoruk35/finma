/**
 * Emir masası (v3.82: ?acc=live gerçek hesap, yoksa sandbox; yalnız SPY, yalnız "admin" rolü — readonly/engine göremez):
 *  GET  → açık ve bugünkü emirler + hesabın fiyatları
 *  POST → DeskAction (alış, iptal, hedef/stop değiştir, sat, tümünü kapat)
 */
import { NextRequest, NextResponse } from "next/server";
import { isStaffWriteAuthed } from "@/lib/apiAuth";
import type { DeskAction } from "@/lib/spyengine/orderDesk";
import { DESK_SYMBOLS, desks } from "@/lib/spyengine/orderDeskStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store, max-age=0" };
const ACTIONS = new Set(["open", "cancelBuy", "reprice", "sell", "be", "stop", "target", "retry", "close", "closeAll", "auto", "arm", "disarm", "power", "buy", "add", "half"]);
const deskOf = (req: NextRequest) => desks[req.nextUrl.searchParams.get("acc") === "live" ? "live" : "sandbox"];

async function guard(req: NextRequest, params: Promise<{ symbol: string }>): Promise<string | NextResponse> {
  if (!isStaffWriteAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const sym = (await params).symbol.toUpperCase();
  return DESK_SYMBOLS.has(sym) ? sym : NextResponse.json({ ok: false, error: "Emir masası şimdilik yalnız SPY" }, { status: 400 });
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  const sym = await guard(req, params);
  if (typeof sym !== "string") return sym;
  try {
    return NextResponse.json({ ok: true, desk: await deskOf(req).deskState() }, { headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ symbol: string }> }) {
  const sym = await guard(req, params);
  if (typeof sym !== "string") return sym;
  // başka siteden form gönderimi JSON olamaz (ön kontrol ister)
  if (!req.headers.get("content-type")?.startsWith("application/json")) return NextResponse.json({ ok: false, error: "Geçersiz istek" }, { status: 415 });
  const x = (await req.json().catch(() => null)) as DeskAction | null;
  if (!x || !ACTIONS.has(x.a)) return NextResponse.json({ ok: false, error: "Geçersiz işlem" }, { status: 400 });
  let error: string | null = null;
  const d = deskOf(req);
  try { await d.deskAct(sym, x); } catch (e) { error = e instanceof Error ? e.message : String(e); }
  const desk = await d.deskState().catch(() => null);
  return NextResponse.json({ ok: !error, error, desk }, { status: error ? 400 : 200, headers: NO_STORE });
}
