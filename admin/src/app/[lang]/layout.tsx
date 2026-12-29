import type { Metadata } from "next";
import { Urbanist } from "next/font/google";
import "../globals.css";
import { locales, Locale, defaultLocale } from "@/i18n.config";
import { getDictionary, hasLocale } from "@/dictionaries";
import { I18nProvider } from "@/context/I18nContext";
import { notFound } from "next/navigation";

/**
 * Urbanist was named in CSS but never actually loaded, so the admin fell
 * back to system sans. Load it properly (self-hosted by next/font) across
 * the full weight range — the redesign leans on the heavy 800/900 end for
 * display type.
 */
const urbanist = Urbanist({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800", "900"],
  variable: "--font-urbanist",
  display: "swap",
});

export const metadata: Metadata = {
  title: "LOOP9 — Field-team time tracking",
  description:
    "Clock in, break, drive, done. LOOP9 keeps field teams, projects and hours in one live view.",
  openGraph: {
    title: "LOOP9 — Field-team time tracking",
    description:
      "Clock in, break, drive, done. LOOP9 keeps field teams, projects and hours in one live view.",
    siteName: "LOOP9",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "LOOP9 — Field-team time tracking",
    description:
      "Clock in, break, drive, done. LOOP9 keeps field teams, projects and hours in one live view.",
  },
};

export async function generateStaticParams() {
  return locales.map((lang) => ({ lang }));
}

export default async function RootLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ lang: string }>;
}) {
  const resolvedParams = await params;
  const lang = resolvedParams?.lang || defaultLocale;

  if (!hasLocale(lang)) {
    notFound();
  }

  const dict = await getDictionary(lang as Locale);

  return (
    <html lang={lang} className={`h-full antialiased ${urbanist.variable}`}>
      <body className="min-h-full flex flex-col bg-loop-navy-deep text-loop-cream font-sans antialiased">
        <I18nProvider locale={lang as Locale} dict={dict}>
          {children}
        </I18nProvider>
      </body>
    </html>
  );
}
