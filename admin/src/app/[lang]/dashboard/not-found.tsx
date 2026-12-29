"use client";

import Link from "next/link";
import { useI18n } from "@/context/I18nContext";
import { buttonClass } from "./components/ui";

export default function DashboardNotFound() {
  const { locale, dict } = useI18n();
  return (
    <div className="min-h-[60vh] flex items-center justify-center p-4">
      <div className="relative w-full max-w-md overflow-hidden bg-loop-cream text-loop-navy rounded-[28px] shadow-[0_18px_44px_rgba(8,26,42,0.35)] p-6 sm:p-8 text-center">
        <span aria-hidden="true" className="pointer-events-none absolute -right-12 -top-16 h-44 w-44 rounded-full border-[18px] border-loop-sky/50" />
        <p className="relative loop-display text-7xl text-loop-orange">404</p>
        <h1 className="relative loop-display text-2xl mt-3">{dict.errors.NOT_FOUND}</h1>
        <Link href={`/${locale}/dashboard`} className={`${buttonClass.primary} mt-6 w-full`}>
          {dict.dashboard.sidebar.overview}
        </Link>
      </div>
    </div>
  );
}
