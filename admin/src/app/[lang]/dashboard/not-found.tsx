"use client";

import Link from "next/link";
import { useI18n } from "@/context/I18nContext";
import { buttonClass } from "./components/ui";

export default function DashboardNotFound() {
  const { locale, dict } = useI18n();
  return (
    <div className="min-h-[60vh] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white text-gray-900 rounded-2xl shadow-xl p-6 sm:p-8 text-center">
        <p className="text-4xl font-black text-[#3c6ee6]">404</p>
        <h1 className="text-lg font-bold mt-2">{dict.errors.NOT_FOUND}</h1>
        <Link href={`/${locale}/dashboard`} className={`${buttonClass.primary} mt-6 w-full`}>
          {dict.dashboard.sidebar.overview}
        </Link>
      </div>
    </div>
  );
}
