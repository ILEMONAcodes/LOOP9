"use client";

import React, { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { AuthCardLayout } from "../components/AuthLayout";
import { useI18n } from "@/context/I18nContext";
import { PasswordInput } from "@/components/PasswordInput";
import { confirmPasswordResetAction } from "@/lib/actions/auth";
import { errorMessage } from "@/lib/api/errors";

const fieldClass =
  "w-full px-5 py-3.5 bg-white text-gray-800 placeholder-gray-400 text-[15px] rounded-full shadow-[0_2px_8px_rgba(0,0,0,0.06)] border border-transparent focus:border-[#e85d26] focus:outline-none focus:ring-2 focus:ring-[#e85d26]/20 transition";

const MIN_PASSWORD = 12;

function ResetPasswordForm() {
  const { locale, dict } = useI18n();
  const params = useSearchParams();
  const [token, setToken] = useState(params.get("token") ?? "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const t = dict.auth.resetPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedToken = token.trim();
    if (!trimmedToken) {
      setError(dict.errors.VALIDATION || "Reset token is required.");
      return;
    }
    if (password.length < MIN_PASSWORD) {
      setError(t.tooShort);
      return;
    }
    if (password !== confirmPassword) {
      setError(t.passwordMismatch);
      return;
    }

    setIsLoading(true);
    const res = await confirmPasswordResetAction(trimmedToken, password);
    setIsLoading(false);
    if (!res.ok) {
      setError(errorMessage(dict.errors, res.code));
      return;
    }
    router.push(`/${locale}/auth/login`);
  };

  return (
    <AuthCardLayout>
      <form onSubmit={handleSubmit} noValidate className="w-full flex flex-col space-y-4">
        {!params.get("token") && (
          <div>
            <label htmlFor="reset-token" className="block text-xs font-semibold text-gray-700 mb-1.5 uppercase tracking-wider">
              {t.tokenPlaceholder}
            </label>
            <input
              id="reset-token"
              type="text"
              required
              value={token}
              aria-invalid={Boolean(error)}
              onChange={(e) => {
                setToken(e.target.value);
                if (error) setError(null);
              }}
              placeholder={t.tokenPlaceholder}
              className={fieldClass}
            />
          </div>
        )}
        <div>
          <label htmlFor="reset-password" className="block text-xs font-semibold text-gray-700 mb-1.5 uppercase tracking-wider">
            {t.newPasswordPlaceholder}
          </label>
          <PasswordInput
            id="reset-password"
            required
            autoComplete="new-password"
            value={password}
            aria-invalid={Boolean(error)}
            onChange={(e) => {
              setPassword(e.target.value);
              if (error) setError(null);
            }}
            placeholder={t.newPasswordPlaceholder}
            className={fieldClass}
          />
        </div>
        <div>
          <label htmlFor="reset-confirm-password" className="block text-xs font-semibold text-gray-700 mb-1.5 uppercase tracking-wider">
            {t.confirmPasswordPlaceholder}
          </label>
          <PasswordInput
            id="reset-confirm-password"
            required
            autoComplete="new-password"
            value={confirmPassword}
            aria-invalid={Boolean(error)}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              if (error) setError(null);
            }}
            placeholder={t.confirmPasswordPlaceholder}
            className={fieldClass}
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

        <div className="pt-2">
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
            <span>{isLoading ? t.loading : t.submitButton}</span>
          </button>
        </div>

        <div className="pt-1 text-center text-[13.5px] text-[#0d2438]">
          <Link
            href={`/${locale}/auth/login`}
            className="text-[#4198ff] font-medium hover:underline underline-offset-2 transition"
          >
            {t.backToLogin}
          </Link>
        </div>
      </form>
    </AuthCardLayout>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPasswordForm />
    </Suspense>
  );
}
