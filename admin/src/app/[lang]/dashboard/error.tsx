"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useI18n } from "@/context/I18nContext";
import { buttonClass } from "./components/ui";

/** Shown when loading the dashboard fails, e.g. the backend is down right after signing in. */
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { locale, dict } = useI18n();

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div role="alert" className="min-h-[60vh] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white text-gray-900 rounded-2xl shadow-xl p-6 sm:p-8 text-center">
        <h1 className="text-lg font-bold">{dict.errors.UNKNOWN}</h1>
        <p className="text-sm text-gray-600 mt-2">{dict.errors.NETWORK_UNREACHABLE}</p>
        <div className="mt-6 flex flex-col gap-3">
          <button type="button" onClick={reset} className={buttonClass.primary}>
            {dict.common.retry}
          </button>
          <Link href={`/${locale}/auth/login`} className={buttonClass.secondary}>
            {dict.dashboard.sidebar.logout}
          </Link>
        </div>
      </div>
    </div>
  );
}
