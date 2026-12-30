/** SPY canlı fiyat akışı (SSE, yalnız grafik): her olay {p,h,l,t} — bkz. lib/spyengine/spyStream.ts */
import { NextRequest, NextResponse } from "next/server";
import { isEngineAuthed } from "@/lib/apiAuth";
import { watchSpy } from "@/lib/spyengine/spyStream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: NextRequest) {
  if (!isEngineAuthed(req)) return NextResponse.json({ ok: false, error: "Yetkisiz" }, { status: 401 });
  const enc = new TextEncoder();
  let stop = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      let done = false;
      const send = (s: string) => { if (done) return; try { c.enqueue(enc.encode(s)); } catch { stop(); } };
      const off = watchSpy((x) => send(`data: ${JSON.stringify({ ...x, s: Date.now() })}\n\n`));
      const beat = setInterval(() => send(`event: saat\ndata: ${Date.now()}\n\n`), 15_000);
      stop = () => { if (done) return; done = true; off(); clearInterval(beat); try { c.close(); } catch { /* kapalı */ } };
      req.signal.addEventListener("abort", stop);
      send(`retry: 3000\nevent: saat\ndata: ${Date.now()}\n\n`);
    },
    cancel() { stop(); },
  });
  // no-transform: sıkıştırma arabelleğe almasın · X-Accel-Buffering: nginx bekletmesin
  return new Response(body, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } });
}
