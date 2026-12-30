/**
 * SPY canlı işlem akışı (sunucu, yalnız okuma; 2026-12-30, kullanıcı: "1m ve 5m SPY grafiklerini canlı hale getir").
 * Tradier WebSocket (ölçüm: saniyede ~5–6 işlem, gecikme < 0,5 sn; Yahoo akışı saniyede ~1). Dakikalık istek kotasını harcamaz.
 * YALNIZ GRAFİK: motorun, Şef'in ve Hunter'ın mumlarına yazılmaz; koparsa grafikler eski yoklamayla çalışmaya devam eder.
 * Tek üst bağlantı; ilk izleyicide açılır, son izleyici gidince 60 sn sonra kapanır.
 */
import WebSocket from "ws";

const SESSION = "https://api.tradier.com/v1/markets/events/session", STREAM = "wss://ws.tradier.com/v1/markets/events";
/** izleyicilere en sık gönderim · bu kadar sessizlikte bağlantı yenilenir */
const PUSH_MS = 250, SILENT_MS = 45_000, IDLE_MS = 60_000;
/** [en yüksek, en düşük, son] fiyat ve son işlemin anı (ms) — son gönderimden bu yana */
export interface SpyTick { p: number; h: number; l: number; t: number }
type Sub = (x: SpyTick) => void;
interface State { subs: Set<Sub>; ws: WebSocket | null; opening: boolean; retry: number; next: number; lastMsg: number; emptyAt: number; cur: SpyTick | null; last: number | null; timer: NodeJS.Timeout | null }
const G = globalThis as typeof globalThis & { __spyStream?: State };
const S = (G.__spyStream ??= { subs: new Set(), ws: null, opening: false, retry: 0, next: 0, lastMsg: 0, emptyAt: 0, cur: null, last: null, timer: null });

function onLine(line: string): void {
  const m = JSON.parse(line) as { type?: string; symbol?: string; price?: string; date?: string };
  const p = Number(m.price), t = Number(m.date);
  if (m.type !== "trade" || m.symbol !== "SPY" || !(p > 0) || !(t > 0)) return;
  // tek başına uçuk fiyat grafiği bozmasın
  if (S.last != null && Math.abs(p / S.last - 1) > 0.004) { S.last = p; return; }
  S.last = p;
  // dakika değiştiyse biten dakikanın son hâli hemen gönderilir; tepe/dip yeni dakikaya karışmaz
  if (S.cur && Math.floor(S.cur.t / 60_000) !== Math.floor(t / 60_000)) flush();
  const c = S.cur;
  S.cur = c ? { p, h: Math.max(c.h, p), l: Math.min(c.l, p), t: Math.max(c.t, t) } : { p, h: p, l: p, t };
}
function flush(): void {
  const c = S.cur;
  if (!c) return;
  S.cur = null;
  for (const f of S.subs) { try { f(c); } catch { S.subs.delete(f); } }
}
function drop(ws: WebSocket | null): void {
  if (S.ws !== ws) return;
  S.ws = null; S.last = null;
  S.next = Date.now() + Math.min(60_000, 2000 * 2 ** S.retry++);
}
async function open(): Promise<void> {
  const token = process.env.TRADIER_TOKEN?.trim();
  if (!token) { S.next = Date.now() + 300_000; return; }
  S.opening = true;
  try {
    const r = await fetch(SESSION, { method: "POST", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(6000) });
    const id = r.ok ? ((await r.json()) as { stream?: { sessionid?: string } }).stream?.sessionid : null;
    if (!id) throw new Error(`oturum HTTP ${r.status}`);
    const ws = new WebSocket(STREAM);
    S.ws = ws; S.lastMsg = Date.now();
    ws.on("open", () => ws.send(JSON.stringify({ symbols: ["SPY"], sessionid: id, filter: ["trade"], linebreak: true, validOnly: true })));
    ws.on("message", (d) => {
      S.lastMsg = Date.now(); S.retry = 0;
      for (const l of d.toString().split("\n")) if (l.trim()) { try { onLine(l); } catch { /* bozuk satır */ } }
    });
    ws.on("close", () => drop(ws));
    ws.on("error", () => { try { ws.terminate(); } catch { /* kapalı */ } drop(ws); });
  } catch (e) {
    console.warn(`[spy akışı] ${e instanceof Error ? e.message : String(e)}`);
    S.next = Date.now() + Math.min(60_000, 2000 * 2 ** S.retry++);
  } finally { S.opening = false; }
}
function tick(): void {
  const now = Date.now();
  flush();
  if (S.subs.size) S.emptyAt = 0;
  else if (!S.emptyAt) S.emptyAt = now;
  else if (now - S.emptyAt > IDLE_MS && !S.opening) {
    const ws = S.ws;
    S.ws = null; S.last = null; S.cur = null; S.retry = 0; S.next = 0;
    try { ws?.close(); } catch { /* kapalı */ }
    if (S.timer) clearInterval(S.timer);
    S.timer = null;
    return;
  }
  if (S.ws && now - S.lastMsg > SILENT_MS) { const ws = S.ws; drop(ws); try { ws.terminate(); } catch { /* kapalı */ } }
  if (!S.ws && !S.opening && now >= S.next && S.subs.size) void open();
}

/** izleyici ekler; dönen işlev çıkarır */
export function watchSpy(f: Sub): () => void {
  S.subs.add(f);
  if (!S.timer) { S.timer = setInterval(tick, PUSH_MS); S.timer.unref(); }
  return () => { S.subs.delete(f); };
}
