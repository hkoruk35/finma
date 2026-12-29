"use client";

/** SPY Engine'in canlı akışı (/api/admin/spyengine/v2) — aynı uç nokta, aynı yoklama (1 sn, yalnız değişen mumlar) ve aynı temizleme. Yalnız okur. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bucketAggregate, clipIsolatedSpikes, feedStaleAge, fromCompact, isRthBar, nyClock, nyParts, type Bar, type CompactBar, type SessionInfo } from "@/lib/spyengine/core";
import { emaByTime, liveVwap } from "@/lib/spyengine/openingMap";
import { mtfPivotRead, pivotFrames } from "@/lib/spyengine/mtfPivots";
import { mergeBars } from "@/components/admin/spyengine/useBarHistory";

interface Stream {
  ok: boolean; error?: string; serverTime: number; full: boolean; session: SessionInfo;
  dataSource: { errors: string[] };
  spot: { price: number | null; change: number | null; changePct: number | null; regClose: number | null };
  bars: { m1: CompactBar[]; m5: CompactBar[]; m15: CompactBar[] };
  levels?: { prevClose: number | null };
}

const hiLo = (bs: Bar[]) => {
  if (!bs.length) return null;
  let hi = bs[0], lo = bs[0];
  for (const b of bs) { if (b.high > hi.high) hi = b; if (b.low < lo.low) lo = b; }
  return { hi: hi.high, lo: lo.low, hiClock: nyClock(hi.time), loClock: nyClock(lo.time) };
};

export function useSpyLive() {
  const [data, setData] = useState<Stream | null>(null), [raw, setRaw] = useState<Bar[]>([]), [h1, setH1] = useState<Bar[]>([]);
  const [err, setErr] = useState<string | null>(null), [okAt, setOkAt] = useState(0), [now, setNow] = useState(0);
  const since = useRef(0), busy = useRef(false);

  const poll = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const j: Stream = await (await fetch(`/api/admin/spyengine/v2${since.current ? `?since=${since.current}` : ""}`, { credentials: "include", cache: "no-store" })).json();
      if (!j.ok) { setErr(j.error ?? "Akış okunamadı"); return; }
      setData(j); setErr(null); setOkAt(Math.floor(Date.now() / 1000));
      setRaw((p) => (j.full ? fromCompact(j.bars.m1) : mergeBars(p, fromCompact(j.bars.m1))));
      const l = [j.bars.m1, j.bars.m5, j.bars.m15].flatMap((a) => (a.length ? [a[a.length - 1][0]] : []));
      if (l.length) since.current = Math.min(...l);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { busy.current = false; }
  }, []);
  useEffect(() => {
    const tick = () => { setNow(Math.floor(Date.now() / 1000)); if (document.visibilityState === "visible") void poll(); };
    const first = setTimeout(tick, 0), id = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, [poll]);
  useEffect(() => {
    let off = false;
    const load = () => void fetch("/api/admin/spyengine/v2/htf?symbol=SPY", { credentials: "include", cache: "no-store" }).then((r) => r.json()).then((j) => { if (!off && j.ok) setH1(fromCompact(j.h1)); }).catch(() => { /* pivot satırı boş kalır */ });
    load();
    const id = setInterval(load, 300_000);
    return () => { off = true; clearInterval(id); };
  }, []);

  const m1 = useMemo(() => clipIsolatedSpikes(raw).bars, [raw]);
  const m5 = useMemo(() => bucketAggregate(m1, 5), [m1]);
  const date = data?.session.date ?? "", price = data?.spot.price ?? null, lastT = m1.at(-1)?.time ?? 0, at = Math.min(now || lastT, lastT);
  const today5 = useMemo(() => m5.filter((b) => isRthBar(b) && nyParts(b.time).ymd === date), [m5, date]);
  const strip = useMemo(() => ({ hour: hiLo(m1.filter((b) => b.time > at - 3600 && b.time <= at)), day: hiLo(today5), vwap: date ? liveVwap(m5, date) : null, ema: today5.length ? emaByTime(m5).get(today5[today5.length - 1].time) ?? null : null }), [m1, m5, today5, date, at]);
  const slot = Math.floor(at / 300), prevClose = data?.levels?.prevClose, close = data?.spot.regClose;
  const frames = useMemo(() => pivotFrames(m5.filter((b) => isRthBar(b) && b.time + 300 <= (at || Infinity)), h1, date ? { date, prevClose, close } : null),
    // yalnız yeni 5m kapanışında
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slot, h1, date, prevClose, close]);
  const piv = price != null && at ? mtfPivotRead(frames, today5, price, at) : null;
  const stale = data ? feedStaleAge(lastT || null, now, data.session.phase, date) : null;
  return { data, m1, m5, date, price, now, err, okAt, stale, ...strip, piv };
}
