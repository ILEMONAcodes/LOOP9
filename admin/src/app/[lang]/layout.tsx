import type { Metadata } from "next";
import "../globals.css";
import { locales, Locale, defaultLocale } from "@/i18n.config";
import { getDictionary, hasLocale } from "@/dictionaries";
import { I18nProvider } from "@/context/I18nContext";
import { notFound } from "next/navigation";

export const metadata: Metadata = {
  title: "Time Tracking Admin",
  description: "Time Tracking Admin Portal",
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
  <html lang={lang} className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-[#212529] text-white font-sans antialiased">
        <I18nProvider locale={lang as Locale} dict={dict}>
          {children}
        </I18nProvider>
      </body>
    </html>
  );
}
