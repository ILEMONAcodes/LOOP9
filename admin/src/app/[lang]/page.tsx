import { Locale } from "@/i18n.config";
import { LandingPage } from "./LandingPage";

/**
 * Locale root is the public landing page. Signed-in visitors never see it:
 * the proxy sends anyone with a refresh-token cookie straight to the
 * dashboard, and preview mode does the same.
 */
export default async function LangRootPage({
  params,
}: {
  params: Promise<{ lang: Locale }>;
}) {
  const { lang } = await params;
  return <LandingPage lang={lang} />;
}
