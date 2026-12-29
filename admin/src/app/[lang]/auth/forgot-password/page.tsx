"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AuthCardLayout } from "../components/AuthLayout";
import { useI18n } from "@/context/I18nContext";
import { requestPasswordResetAction } from "@/lib/actions/auth";
import { errorMessage } from "@/lib/api/errors";
import { validateEmail } from "@/lib/validation";

export default function ForgotPasswordPage() {
  const { locale, dict } = useI18n();
  const [email, setEmail] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const router = useRouter();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError(dict.errors.VALIDATION || "Please enter your email address.");
      return;
    }
    if (!validateEmail(trimmedEmail)) {
      setError(dict.errors.AUTH_INVALID_CREDENTIALS || "Please enter a valid email address.");
      return;
    }

    setIsLoading(true);
    const res = await requestPasswordResetAction(trimmedEmail);
    setIsLoading(false);
    if (!res.ok) {
      setError(errorMessage(dict.errors, res.code));
      return;
    }
    // Local/dev without SMTP may still return resetToken for convenience.
    if (res.data.resetToken) {
      router.push(
        `/${locale}/auth/reset-password?token=${encodeURIComponent(res.data.resetToken)}`,
      );
      return;
    }
    setSent(true);
  };

  return (
    <AuthCardLayout>
      <form onSubmit={handleSubmit} noValidate className="w-full flex flex-col space-y-5">
        <div>
          <label htmlFor="forgot-email" className="block text-xs font-semibold text-gray-700 mb-1.5 uppercase tracking-wider">
            {dict.auth.forgotPassword.emailPlaceholder}
          </label>
          <input
            id="forgot-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            aria-invalid={Boolean(error)}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError(null);
            }}
            placeholder={dict.auth.forgotPassword.emailPlaceholder}
            className={`w-full px-5 py-3.5 bg-white text-gray-800 placeholder-gray-400 text-[15px] rounded-full shadow-[0_2px_8px_rgba(0,0,0,0.06)] border ${
              error ? "border-red-400 focus:border-red-500 focus:ring-red-400/20" : "border-transparent focus:border-[#e85d26] focus:ring-[#e85d26]/20"
            } focus:outline-none focus:ring-2 transition`}
          />
        </div>

        {error && (
          <p role="alert" className="text-[13.5px] text-red-600 font-medium flex items-center gap-1.5">
            <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>{error}</span>
          </p>
        )}
        {sent && (
          <p role="status" className="text-[13.5px] text-emerald-700 font-medium bg-emerald-50 border border-emerald-200 rounded-lg p-3 space-y-1">
            <span className="block">{dict.auth.forgotPassword.sent}</span>
            <span className="block text-emerald-800/80 font-normal">
              {dict.auth.forgotPassword.expiresHint}
            </span>
          </p>
        )}

        <div>
          <button
            type="submit"
            disabled={isLoading}
            className="w-full py-3.5 px-4 bg-[#0d2438] hover:bg-[#e85d26] active:scale-[0.99] text-white font-semibold text-[16px] rounded-full shadow-[0_4px_12px_rgba(0,0,0,0.2)] transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-75"
          >
            {isLoading && (
              <svg className="animate-spin h-5 w-5 text-white" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
            )}
            <span>{isLoading ? dict.auth.forgotPassword.loading : dict.auth.forgotPassword.submitButton}</span>
          </button>
        </div>

        <div className="pt-1 text-center text-[13.5px] text-[#0d2438]">
          <Link
            href={`/${locale}/auth/login`}
            className="text-[#4198ff] font-medium hover:underline underline-offset-2 transition"
          >
            {dict.auth.forgotPassword.backToLogin}
          </Link>
        </div>
      </form>
    </AuthCardLayout>
  );
}
