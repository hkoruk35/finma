import type { Metadata, Viewport } from "next";
import "./globals.css";
import BottomNavWrapper from "@/components/BottomNavWrapper";
import PWAInstaller from "@/components/PWAInstaller";
import StructuredData from "@/components/StructuredData";
import VisitorTracker from "@/components/VisitorTracker";
import TrafficAuditTracker from "@/components/global/TrafficAuditTracker";
import { Inter, Montserrat, JetBrains_Mono, Manrope } from "next/font/google";
import { SmartTrackerProvider } from "@/components/SmartTrackerContext";
import { TrackerProvider } from "@/components/TrackerContext";
import CopilotShell from "@/components/global/CopilotShell";
import AnalyticsLoader from "@/components/global/AnalyticsLoader";
import FeedbackWidget from "@/components/global/FeedbackWidget";
const inter = Inter({
  subsets: ["latin", "latin-ext"],
  display: "swap",
  variable: "--font-inter",
  preload: true,
});

const manrope = Manrope({
  subsets: ["latin", "latin-ext"],
  display: "swap",
  variable: "--font-manrope",
  preload: true,
});

const montserrat = Montserrat({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-montserrat",
  preload: true,
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin", "latin-ext"],
  display: "swap",
  variable: "--font-mono",
  preload: true,
});

export const metadata: Metadata = {
  metadataBase: new URL("https://bogastock.com"),
  title: {
    default: "Blue Global | Advanced Interactive Chart Analysis",
    template: "%s | Blue Global"
  },
  description:
    "BLUE GLOBAL Terminal | Advanced Interactive Chart Analysis for Stocks, Gold, FX & Crypto.",
  keywords: ["US stock analysis", "interactive charts", "stock terminal", "market insights", "BLUE GLOBAL Terminal"],
  authors: [{ name: "BLUE GLOBAL Team" }],
  creator: "BLUE GLOBAL Terminal",
  publisher: "BLUE GLOBAL Terminal",
  openGraph: {
    title: "BLUE GLOBAL Terminal | Analyze U.S. stocks with interactive charts and market insights.",
    description: "BLUE GLOBAL Terminal | Analyze U.S. stocks with interactive charts and market insights.",
    url: "https://bogastock.com",
    siteName: "BLUE GLOBAL Terminal",
    images: [
      {
        url: "/logo/og_image.jpg",
        width: 1200,
        height: 630,
        alt: "Blue Global",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "BLUE GLOBAL Terminal | Analyze U.S. stocks with interactive charts and market insights.",
    description: "BLUE GLOBAL Terminal | Analyze U.S. stocks with interactive charts and market insights.",
    images: ["/logo/og_image.jpg"],
  },
  icons: {
    icon: [
      { url: "/logo/blueglobal_icon.png", type: "image/png" }
    ],
    apple: [
      { url: "/logo/blueglobal_icon.png", sizes: "180x180", type: "image/png" }
    ],
  },
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    title: "BLUE GLOBAL Terminal",
    statusBarStyle: "black-translucent",
  },
  formatDetection: {
    telephone: false,
  },
  other: {
    "google-adsense-account": "ca-pub-1081747094060539",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#3b82f6" },
    { media: "(prefers-color-scheme: dark)", color: "#151719" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${inter.variable} ${manrope.variable} ${montserrat.variable} ${jetbrainsMono.variable}`}>
      <head>
        <StructuredData />
      </head>
      <body className="antialiased min-h-[100dvh] bg-[#0a0e17] pb-20 lg:pb-0">
        <SmartTrackerProvider>
          <TrackerProvider>
            <AnalyticsLoader />
            <VisitorTracker />
            <TrafficAuditTracker />
            <PWAInstaller />
            <CopilotShell>
              {children}
            </CopilotShell>
            <FeedbackWidget />
            <BottomNavWrapper />
          </TrackerProvider>
        </SmartTrackerProvider>
      </body>
    </html>
  );
}


