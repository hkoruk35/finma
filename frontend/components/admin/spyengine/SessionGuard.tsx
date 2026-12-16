"use client";

import { useEffect, useState } from "react";

const CHECK_MS = 5 * 60 * 1000;

/** Sayfa açıkken yönetim oturumunu uzatır (en çok 7 gün); oturum kapanınca verilerin durduğunu açıkça söyler. */
export default function SessionGuard() {
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let expTimer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const res = await fetch("/api/auth/renew", { method: "POST", credentials: "include", cache: "no-store" });
        if (cancelled) return;
        if (res.status === 401) { setExpired(true); return; }
        if (!res.ok) return; // sunucu geçici hatası oturumun bittiği anlamına gelmez
        setExpired(false);
        const { exp } = (await res.json()) as { exp?: number };
        clearTimeout(expTimer);
        // süre iki denetim arasında dolacaksa tam o anda yeniden bak
        const left = exp ? exp * 1000 - Date.now() : Infinity;
        if (!cancelled && left < CHECK_MS) expTimer = setTimeout(() => void check(), Math.max(left, 0) + 1500);
      } catch { /* ağ kesintisi: sonraki denetimde yeniden denenir */ }
    };
    const onVisible = () => { if (document.visibilityState === "visible") void check(); };
    void check();
    const id = setInterval(() => void check(), CHECK_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => { cancelled = true; clearInterval(id); clearTimeout(expTimer); document.removeEventListener("visibilitychange", onVisible); };
  }, []);

  if (!expired) return null;
  return (
    <div role="alert" className="sticky top-0 z-50 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border-2 border-red-500 bg-[#3b0d12] px-3 py-2">
      <span className="text-[14px] font-bold text-red-200">Oturum süresi doldu, veriler güncellenmiyor. Ekrandaki fiyatlar eski olabilir.</span>
      <a href="/admin/account/login" target="_blank" rel="noopener" className="rounded-md bg-red-500 px-3 py-1 text-[14px] font-bold text-white hover:bg-red-400">Yeniden giriş yap</a>
    </div>
  );
}
