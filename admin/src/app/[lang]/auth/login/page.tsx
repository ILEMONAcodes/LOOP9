"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthCardLayout } from "../components/AuthLayout";
import { useI18n } from "@/context/I18nContext";
import { PasswordInput } from "@/components/PasswordInput";
import { loginAction } from "@/lib/actions/auth";
import { errorMessage } from "@/lib/api/errors";

import { validateEmail } from "@/lib/validation";

function LuluLoginError({ message }: { message: string }) {
  const params = useSearchParams();
  const error = params.get("error");
  if (!error) return null;
  const detail = error.length > 300 ? error.slice(0, 300) : error;
  return (
    <div role="alert" className="mb-4 w-full rounded-[20px] border border-loop-coral/30 bg-loop-coral/10 px-4 py-3 text-[13.5px] text-loop-coral">
      <p className="font-medium">{message}</p>
      <p className="mt-1 break-words">{detail}</p>
    </div>
  );
}

const fieldClass =
  "w-full min-h-13 px-5 py-3.5 bg-loop-cream text-loop-navy placeholder-loop-ink-soft/60 text-[15px] font-semibold rounded-full border-2 border-transparent focus:border-loop-orange focus:outline-none focus:ring-4 focus:ring-loop-orange/20 transition aria-[invalid=true]:border-loop-coral";

export default function LoginPage() {
  const { locale, dict } = useI18n();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  const handleEmailChange = (val: string) => {
    setEmail(val);
    if (error) setError(null);
  };

  const handlePasswordChange = (val: string) => {
    setPassword(val);
    if (error) setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError(dict.auth.login.emailPlaceholder);
      return;
    }
    if (!validateEmail(cleanEmail)) {
      setError(dict.errors.VALIDATION ?? "Invalid email format");
      return;
    }
    if (!password) {
      setError(dict.auth.login.passwordPlaceholder);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const res = await loginAction(cleanEmail, password);
      if (res.ok) {
        router.replace(`/${locale}/dashboard`);
        router.refresh();
        return;
      }
      setError(errorMessage(dict.errors, res.code));
    } catch {
      setError(errorMessage(dict.errors, "NETWORK_UNREACHABLE"));
    }
    setIsLoading(false);
  };

  return (
    <AuthCardLayout>
      <h1 className="loop-display text-4xl text-loop-navy">{dict.auth.login.heading}</h1>
      <p className="mb-7 mt-2 font-semibold text-loop-ink-soft">{dict.auth.login.subheading}</p>
      <Suspense fallback={null}>
        <LuluLoginError message={dict.auth.login.luluError} />
      </Suspense>
      <form onSubmit={handleSubmit} noValidate className="w-full flex flex-col space-y-4">
        <div>
          <label htmlFor="login-email" className="sr-only">
            {dict.auth.login.emailPlaceholder}
          </label>
          <input
            id="login-email"
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(e) => handleEmailChange(e.target.value)}
            placeholder={dict.auth.login.emailPlaceholder}
            aria-invalid={!!error && !validateEmail(email)}
            className={fieldClass}
          />
        </div>

        <div className="space-y-2">
          <label htmlFor="login-password" className="sr-only">
            {dict.auth.login.passwordPlaceholder}
          </label>
          <PasswordInput
            id="login-password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => handlePasswordChange(e.target.value)}
            placeholder={dict.auth.login.passwordPlaceholder}
            className={fieldClass}
          />
          <div className="flex justify-end">
            <Link
              href={`/${locale}/auth/forgot-password`}
              className="admin-focus -my-2 inline-flex min-h-11 items-center rounded-full px-2 text-[13px] font-extrabold text-loop-navy hover:text-loop-orange-deep hover:underline underline-offset-4 transition"
            >
              {dict.auth.login.forgotPassword}
            </Link>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-[13.5px] text-loop-coral font-bold animate-fade-in">
            {error}
          </p>
        )}

        <div className="pt-2">
          <button
            type="submit"
            disabled={isLoading}
            className="admin-focus w-full min-h-13 py-3.5 px-4 bg-loop-navy hover:bg-loop-orange hover:text-loop-navy active:scale-[0.99] text-loop-cream font-extrabold text-[16px] rounded-full shadow-[0_12px_28px_rgba(8,26,42,0.28)] transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-75"
          >
            {isLoading && (
              <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
              </svg>
            )}
            {isLoading ? dict.auth.login.loading : dict.auth.login.submitButton}
          </button>
        </div>
      </form>
    </AuthCardLayout>
  );
}
