"use client";

import React, { useState, useRef, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useI18n } from "@/context/I18nContext";
import { locales, Locale } from "@/i18n.config";

// Kept outside the component: assigning to document from render scope trips react-hooks/immutability.
function persistLocale(locale: Locale) {
  document.cookie = `NEXT_LOCALE=${locale}; path=/; max-age=31536000; SameSite=Lax`;
}

export function LanguageSwitcher({
  placement = "down",
  compact = false,
  tone = "dark",
}: {
  /** Direction the menu opens; use "up" near the bottom of the viewport. */
  placement?: "up" | "down";
  /** Show only the locale code on the trigger (for tight headers). */
  compact?: boolean;
  /** "dark" for navy grounds, "light" for bright colour-blocked grounds. */
  tone?: "dark" | "light";
} = {}) {
  const { locale, dict } = useI18n();
  const pathname = usePathname();
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const switchLocale = (newLocale: Locale) => {
    if (newLocale === locale) {
      setIsOpen(false);
      return;
    }

    // Set cookie for persistence (1 year)
    persistLocale(newLocale);

    // Compute redirect path replacing the locale prefix
    let newPath = pathname;
    for (const l of locales) {
      if (pathname.startsWith(`/${l}/`)) {
        newPath = pathname.replace(`/${l}/`, `/${newLocale}/`);
        break;
      } else if (pathname === `/${l}`) {
        newPath = `/${newLocale}`;
        break;
      }
    }

    setIsOpen(false);
    router.push(newPath);
    router.refresh();
  };

  const languageLabels: Record<Locale, string> = {
    en: dict.common.languages.en,
    de: dict.common.languages.de,
    zh: dict.common.languages.zh,
  };

  return (
    <div className="relative inline-block text-left" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`inline-flex min-h-11 items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-extrabold backdrop-blur-md transition cursor-pointer ${
          tone === "light"
            ? "bg-loop-navy/10 hover:bg-loop-navy/20 text-loop-navy border border-loop-navy/25"
            : "bg-white/10 hover:bg-white/15 text-loop-cream border border-white/15"
        }`}
        aria-haspopup="menu"
        aria-label={dict.common.language}
        aria-expanded={isOpen}
      >
        <svg
          className="w-3.5 h-3.5 opacity-80"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
          />
        </svg>
        <span>{compact ? locale.toUpperCase() : languageLabels[locale] || locale.toUpperCase()}</span>
        <svg
          className={`w-3 h-3 opacity-70 transition-transform ${isOpen ? "rotate-180" : ""}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {isOpen && (
        <div
          role="menu"
          className={`absolute right-0 ${placement === "up" ? "bottom-full mb-2" : "top-full mt-2"} w-36 rounded-2xl bg-loop-navy-raised border border-white/15 shadow-xl py-1.5 z-50 text-xs font-medium text-white/90 animate-fade-in backdrop-blur-lg`}
        >
          {locales.map((l) => (
            <button
              key={l}
              role="menuitemradio"
              aria-checked={l === locale}
              onClick={() => switchLocale(l)}
              className={`w-full min-h-11 text-left px-3.5 py-2 flex items-center justify-between hover:bg-white/10 transition cursor-pointer ${
                l === locale ? "text-loop-mustard font-bold bg-white/5" : "text-loop-cream/85"
              }`}
            >
              <span>{languageLabels[l]}</span>
              {l === locale && (
                <svg className="w-3.5 h-3.5 text-loop-mustard" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                </svg>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
