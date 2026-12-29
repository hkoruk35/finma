"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { isEngineAdminPath } from "@/lib/staffOnly";

const NAV = [
  { href: "/admin", label: "🏠 Genel Bakış" },
  { href: "/admin/merkez/endeks", label: "⚡ Endeks Merkezi" },
  { href: "/admin/merkez/kaldiracli", label: "🚀 Kaldıraçlı ETF" },
  { href: "/admin/merkez/hisse-swing", label: "📈 Hisse Swing" },
  { href: "/admin/merkez/hisse-opsiyon", label: "🎯 Hisse Opsiyon" },
  { href: "/admin/spyengine/v1", label: "⚡ SPYEngine" },
  { href: "/admin/spyopsiyon", label: "🎟️ SPY Opsiyon" },
  { href: "/admin/opsiyonsefi", label: "🎯 Opsiyon Şefi" },
  { href: "/admin/qqqengine/v1", label: "🔷 QQQEngine" },
  { href: "/admin/iwmengine/v1", label: "🟣 IWMEngine" },
  { href: "/admin/ibitengine/v1", label: "🟠 IBITEngine" },
  { href: "/admin/gldengine/v1", label: "🟡 GLDEngine" },
  { href: "/admin/dramengine/v1", label: "🧩 DRAMEngine" },
  { href: "/admin/spxengine/v1", label: "🟪 SPXEngine" },
  { href: "/admin/nvdaengine/v1", label: "🟢 NVDAEngine" },
  { href: "/admin/aaplengine/v1", label: "🍎 AAPLEngine" },
  { href: "/admin/tslaengine/v1", label: "🔴 TSLAEngine" },
  { href: "/admin/amznengine/v1", label: "🟠 AMZNEngine" },
  { href: "/admin/piyasalar", label: "📑 Piyasalar (Site)" },
  { href: "/admin/supertrade/v4", label: "🦅 SuperTrade V4" },
  { href: "/admin/trading/swing", label: "📈 Trading" },
  { href: "/admin/analytics/performance", label: "📊 Analytics" },
  { href: "/admin/analytics/visitors", label: "👥 Ziyaretçiler" },
  { href: "/admin/portfolio/tracker", label: "💼 Portfolio" },
  { href: "/admin/education/academy", label: "🎓 Education" },
  { href: "/admin/ai", label: "🤖 AI" },
  { href: "/admin/x-studio", label: "🐦 X Studio" },
  { href: "/admin/analiz-yonetimi", label: "📉 Analiz Yönetimi" },
  { href: "/admin/menu-yonetimi", label: "🧭 Menü Yönetimi" },
  { href: "/admin/brokers", label: "🏦 Broker Yönetimi" },
  { href: "/admin/account/login", label: "👤 Account" },
  { href: "/admin/archive", label: "📦 Archive" },
  { href: "/admin/pro", label: "⭐ Pro" },
  { href: "/admin/settings/theme", label: "🎨 Themes" },
  { href: "/admin/members", label: "👥 Üyeler" },
  { href: "/admin/messages", label: "💬 Mesajlar" },
  { href: "/admin/feedback", label: "📝 Geri Bildirim" },
  { href: "/admin/plans", label: "📋 Paketler" },
  { href: "/admin/campaigns", label: "📣 Kampanyalar" },
  { href: "/admin/landing", label: "🌐 Landing Pages" },
  { href: "/admin/about", label: "📄 Hakkımızda" },
  { href: "/admin/sss", label: "❓ SSS Yönetimi" },
  { href: "/admin/sitemap", label: "🗺️ Site Haritası" },
  { href: "/admin/top100", label: "🏆 Top100" },
  { href: "/admin/admins", label: "👨‍💼 Adminler" },
];

export default function AdminSidebar({ role }: { role?: string }) {
  const pathname = usePathname();
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  const [isHovered, setIsHovered] = useState(false);

  const navList = (onNavigate?: () => void) => (
    <nav style={{ padding: 8, display: "flex", flexDirection: "column", gap: 2 }}>
      {(role === "engine" ? NAV.filter((n) => isEngineAdminPath(n.href)) : NAV).map((item) => {
        const active = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            title={item.label}
            style={{
              padding: "8px 10px",
              borderRadius: 4,
              fontSize: 12,
              fontFamily: "monospace",
              fontWeight: 700,
              color: active ? "#58a6ff" : "#8b949e",
              background: active ? "#58a6ff15" : "transparent",
              textDecoration: "none",
              whiteSpace: "nowrap",
              display: "flex",
              alignItems: "center",
              overflow: "hidden",
            }}
          >
            <span style={{ minWidth: "24px" }}>
              {item.label.split(" ")[0]} 
            </span>
            <span style={{ opacity: isHovered || isMobileOpen ? 1 : 0, transition: "opacity 0.2s" }}>
              {item.label.substring(item.label.indexOf(" ") + 1)}
            </span>
          </Link>
        );
      })}
    </nav>
  );

  return (
    <>
      {/* Mobil Üst Bar */}
      <div
        style={{ background: "#0d1117", borderBottom: "1px solid #30363d" }}
        className="flex md:hidden items-center justify-between px-4 py-3 sticky top-0 z-40"
      >
        <div>
          <div style={{ color: "#58a6ff", fontWeight: 900, fontSize: 14, fontFamily: "monospace" }}>BOGA AI</div>
          <div style={{ color: "#8b949e", fontSize: 10, fontFamily: "monospace", marginTop: 2 }}>Yönetim Merkezi</div>
        </div>
        <button
          type="button"
          onClick={() => setIsMobileOpen(true)}
          aria-label="Menüyü Aç"
          style={{ color: "#8b949e", background: "transparent", border: "1px solid #30363d", borderRadius: 6, padding: "8px 10px" }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
      </div>

      {isMobileOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-black/60" onClick={() => setIsMobileOpen(false)} />
          <div
            style={{ background: "#0d1117", borderRight: "1px solid #30363d", width: 240 }}
            className="relative flex flex-col h-full overflow-y-auto"
          >
            <div style={{ padding: "16px 16px 12px", borderBottom: "1px solid #30363d" }} className="flex items-center justify-between">
              <div>
                <div style={{ color: "#58a6ff", fontWeight: 900, fontSize: 14, fontFamily: "monospace" }}>BOGA AI</div>
                <div style={{ color: "#8b949e", fontSize: 10, fontFamily: "monospace", marginTop: 2 }}>Yönetim Merkezi</div>
              </div>
              <button
                type="button"
                onClick={() => setIsMobileOpen(false)}
                aria-label="Menüyü Kapat"
                style={{ color: "#8b949e", background: "transparent", border: "none" }}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            {navList(() => setIsMobileOpen(false))}
            {role === "readonly" && (
              <div style={{ marginTop: "auto", padding: 12, fontSize: 10, color: "#e3b341", fontFamily: "monospace" }}>
                Salt okunur erişim
              </div>
            )}
          </div>
        </div>
      )}

      {/* Masaüstü Kenar Çubuğu */}
      <aside
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        style={{ 
          background: "#0d1117", 
          borderRight: "1px solid #30363d", 
          width: isHovered ? 200 : 54, 
          minHeight: "100vh",
          transition: "width 0.2s ease",
          overflow: "hidden",
          position: "sticky",
          top: 0
        }}
        className="hidden md:flex flex-col flex-shrink-0 z-50 h-screen"
      >
        <div style={{ padding: "16px 16px 12px", borderBottom: "1px solid #30363d", display: "flex", flexDirection: "column" }}>
          {isHovered ? (
            <>
              <div style={{ color: "#58a6ff", fontWeight: 900, fontSize: 14, fontFamily: "monospace" }}>BOGA AI</div>
              <div style={{ color: "#8b949e", fontSize: 10, fontFamily: "monospace", marginTop: 2 }}>Yönetim Merkezi</div>
            </>
          ) : (
            <div style={{ color: "#58a6ff", fontWeight: 900, fontSize: 14, fontFamily: "monospace", textAlign: "center" }}>B</div>
          )}
        </div>
        <div className="flex-1 overflow-y-auto overflow-x-hidden no-scrollbar">
          {navList()}
        </div>
        {role === "readonly" && isHovered && (
          <div style={{ marginTop: "auto", padding: 12, fontSize: 10, color: "#e3b341", fontFamily: "monospace" }}>
            Salt okunur erişim
          </div>
        )}
      </aside>
    </>
  );
}
