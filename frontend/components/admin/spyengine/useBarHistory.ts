"use client";

/** Sunucudaki silinmeyen mum arşivinden geçmiş mumlar; `loadOlder` grafikte sola gidildikçe daha eskiyi getirir. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Bar } from "@/lib/spyengine/core";

interface State { key: string; bars: Bar[]; oldest: string | null; more: boolean }

export function useBarHistory(symbol: string | null, tf: "1m" | "5m") {
  const key = symbol ? `${symbol}|${tf}` : "";
  const [st, setSt] = useState<State>({ key: "", bars: [], oldest: null, more: false });
  const cur = useRef(st);
  const busy = useRef(false);
  useEffect(() => { cur.current = st; }, [st]);

  const load = useCallback(async (before: string | null) => {
    if (!symbol || busy.current) return;
    busy.current = true;
    try {
      const r = await fetch(`/api/admin/engine/${symbol}/bars?tf=${tf}${before ? `&before=${before}` : ""}`, { credentials: "include", cache: "no-store" });
      const j = await r.json();
      if (!j.ok) return;
      setSt((p) => ({ key, bars: before && p.key === key ? [...(j.bars as Bar[]), ...p.bars] : (j.bars as Bar[]), oldest: j.oldest, more: j.more }));
    } catch { /* arşiv okunamazsa grafik canlı veriyle çalışır */ } finally {
      busy.current = false;
    }
  }, [symbol, tf, key]);

  useEffect(() => { const id = setTimeout(() => void load(null), 0); return () => clearTimeout(id); }, [load]);
  const loadOlder = useCallback(() => {
    const p = cur.current;
    if (p.key === key && p.more && p.oldest) void load(p.oldest);
  }, [load, key]);
  const bars = useMemo(() => (st.key === key ? st.bars : []), [st, key]);
  return { bars, loadOlder };
}

/** arşiv + canlı mumlar tek seri (aynı zamanda canlı olan geçerli) */
export function mergeBars(hist: Bar[], live: Bar[]): Bar[] {
  if (!hist.length) return live;
  if (!live.length) return hist;
  const m = new Map(hist.map((b) => [b.time, b]));
  for (const b of live) m.set(b.time, b);
  return [...m.values()].sort((a, b) => a.time - b.time);
}
