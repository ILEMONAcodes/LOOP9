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
      <div className="relative w-full max-w-md overflow-hidden bg-loop-cream text-loop-navy rounded-[28px] shadow-[0_18px_44px_rgba(8,26,42,0.35)] p-6 sm:p-8 text-center">
        <span aria-hidden="true" className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-[24px] bg-loop-coral text-white shadow-[0_12px_28px_rgba(201,59,59,0.35)]">
          <svg className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
          </svg>
        </span>
        <h1 className="loop-display text-3xl">{dict.errors.UNKNOWN}</h1>
        <p className="text-[15px] font-semibold text-loop-ink-soft mt-2.5 leading-relaxed">{dict.errors.NETWORK_UNREACHABLE}</p>
        <div className="mt-6 flex flex-col gap-3">
          <button type="button" onClick={reset} className={buttonClass.primary}>
            {dict.common.retry}
          </button>
          <Link href={`/${locale}/auth/login`} className={buttonClass.quiet}>
            {dict.dashboard.sidebar.logout}
          </Link>
        </div>
      </div>
    </div>
  );
}
