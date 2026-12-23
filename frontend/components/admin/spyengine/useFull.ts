"use client";

import { useCallback, useEffect, useState, type RefObject } from "react";

/** tam ekran: katman hemen açılır (tarayıcı izin vermese de çalışır), izin verirse ayrıca gerçek tam ekran; Esc ile çıkılır */
export function useFull(ref: RefObject<HTMLElement | null>): [boolean, () => void] {
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return;
    const onFs = () => { if (!document.fullscreenElement) setFull(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.fullscreenElement) setFull(false); };
    document.addEventListener("fullscreenchange", onFs);
    window.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("fullscreenchange", onFs); window.removeEventListener("keydown", onKey); };
  }, [full]);
  const toggle = useCallback(() => {
    if (full) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => { /* zaten çıkılmış */ });
      setFull(false);
      return;
    }
    setFull(true);
    ref.current?.requestFullscreen?.().catch(() => { /* gömülü pencere / izin yok — katman yeterli */ });
  }, [full, ref]);
  return [full, toggle];
}

export const BTN = "rounded border border-[#2a3648] bg-[#111827] px-1.5 py-0.5 font-sans text-[11.5px] font-semibold text-slate-300 hover:bg-[#1c2635]";
export const OVERLAY = "fixed inset-0 z-[60] overflow-hidden rounded-none border-0 bg-[#070b12] p-2";
