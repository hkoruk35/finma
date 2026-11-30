import CampaignBanner from "@/components/CampaignBanner";
import type { Metadata } from "next";

const LOCALES = ['en', 'tr', 'es', 'fr', 'pt', 'id'] as const;

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: {
      template: "%s | Blue Global | Yapay Zekâ Destekli Hisse, Borsa ve Piyasa Analizi",
      default: "Blue Global | Yapay Zekâ Destekli Hisse, Borsa ve Piyasa Analizi",
    },
    description: "ABD hisseleri ve küresel piyasaları Blue Global ile takip edin. Yapay zekâ destekli hisse analizleri, grafikler, sektörler, döviz, emtia ve kripto piyasalarını tek platformda inceleyin.",
    alternates: {
      languages: {
      en: `https://bogastock.com/global/en`,
      es: `https://bogastock.com/global/es`,
      fr: `https://bogastock.com/global/fr`,
      id: `https://bogastock.com/global/id`,
      pt: `https://bogastock.com/global/pt`,
      tr: `https://bogastock.com/global/tr`,
        "x-default": "https://bogastock.com/global/en",
      },
    },
  };
}

// Completely public layout — no authentication required
export default async function GlobalTrLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <CampaignBanner lang="tr" />
      {children}
    </>
  );
}
