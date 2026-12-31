/**
 * Robinhood ajan sunucusuna (MCP, JSON-RPC) çağrı — YALNIZ OKUMA. Yalnız READ listesindeki araçlar çağrılabilir;
 * emir gönderen, iptal eden ya da ayar değiştiren hiçbir araç bu listede yoktur ve burada çağrılamaz.
 */
import { accessToken, RH_MCP } from "./auth";

const READ = ["get_accounts", "get_portfolio", "get_option_positions", "get_equity_positions", "get_option_orders", "get_equity_orders", "get_realized_pnl", "get_trade_approval_setting", "get_option_instruments", "get_option_quotes", "get_equity_quotes", "get_option_historicals"] as const;
export type RhRead = (typeof READ)[number];

const VERSION = "2025-06-18";
const G = globalThis as typeof globalThis & { __rhMcp?: { sid: string | null; ready: Promise<void> | null; token: string; id: number; pausedUntil: number } };
const M = (G.__rhMcp ??= { sid: null, ready: null, token: "", id: 0, pausedUntil: 0 });
interface Reply { result?: { content?: { type: string; text?: string }[]; structuredContent?: unknown; isError?: boolean }; error?: { message?: string }; id?: number }

/** yanıt düz JSON ya da olay akışı olabilir */
async function parse(r: Response, id: number): Promise<Reply> {
  const t = await r.text();
  if (!r.headers.get("content-type")?.includes("text/event-stream")) return JSON.parse(t) as Reply;
  for (const e of t.split(/\r?\n\r?\n/)) {
    const d = e.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
    if (!d) continue;
    const j = JSON.parse(d) as Reply;
    if (j.id === id) return j;
  }
  throw new Error("Robinhood boş yanıt verdi");
}
const send = (token: string, body: unknown) => fetch(RH_MCP, {
  method: "POST", cache: "no-store", signal: AbortSignal.timeout(15_000), body: JSON.stringify(body),
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}`, "MCP-Protocol-Version": VERSION, ...(M.sid ? { "Mcp-Session-Id": M.sid } : {}) },
});
class Http extends Error { constructor(readonly status: number) { super(`Robinhood HTTP ${status}`); } }
function check(r: Response): void {
  if (r.ok) return;
  if (r.status === 429) M.pausedUntil = Date.now() + 30_000;
  throw new Http(r.status);
}
async function init(token: string): Promise<void> {
  M.sid = null;
  const id = ++M.id, r = await send(token, { jsonrpc: "2.0", id, method: "initialize", params: { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: "BogaStock", version: "1.0" } } });
  check(r);
  const sid = r.headers.get("mcp-session-id");
  const j = await parse(r, id);
  if (j.error) throw new Error(j.error.message ?? "Robinhood oturumu açılamadı");
  M.sid = sid; M.token = token;
  await send(token, { jsonrpc: "2.0", method: "notifications/initialized" }).then((x) => x.text());
}

export async function rhRead<T>(tool: RhRead, args: Record<string, unknown> = {}): Promise<T> {
  if (!READ.includes(tool)) throw new Error("Bu işlem kapalı"); // yalnız okuma
  if (Date.now() < M.pausedUntil) throw new Error("Robinhood istek sınırı doldu, kısa süre bekleniyor");
  let stale: string | undefined;
  for (let i = 0; ; i++) {
    const token = await accessToken(stale);
    try {
      if (M.token !== token || !M.ready) M.ready = init(token).catch((e) => { M.ready = null; throw e; });
      M.token = token;
      await M.ready;
      const id = ++M.id, r = await send(token, { jsonrpc: "2.0", id, method: "tools/call", params: { name: tool, arguments: args } });
      check(r);
      const j = await parse(r, id), text = j.result?.content?.find((c) => c.type === "text")?.text;
      if (j.error || j.result?.isError) throw new Error((j.error?.message ?? text ?? "Robinhood hatası").slice(0, 200));
      const v = (j.result?.structuredContent ?? JSON.parse(text ?? "null")) as { data?: T } | null;
      if (!v?.data) throw new Error("Robinhood yanıtı okunamadı");
      return v.data;
    } catch (e) {
      if (!(e instanceof Http) || i > 0 || (e.status !== 401 && e.status !== 404)) throw e;
      if (e.status === 401) stale = token; // anahtar reddedildi: bir kez yenile
      M.ready = null; // 404: oturum düşmüş, yeniden aç
    }
  }
}
/** bağlantı değişince eski oturum kullanılmaz */
export function rhReset(): void { M.sid = null; M.ready = null; M.token = ""; }
