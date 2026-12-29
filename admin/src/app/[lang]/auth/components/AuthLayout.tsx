"use client";

import React from "react";
import Link from "next/link";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { LoopWordmark } from "@/components/LoopMark";
import { useI18n } from "@/context/I18nContext";
import { landingCopy } from "../../landing-copy";

interface AuthLayoutProps {
  children: React.ReactNode;
  title?: string;
  cardMaxWidth?: string;
}

const STATE_STYLES = [
  "bg-loop-green text-white rotate-[-1.5deg]",
  "bg-loop-sky text-loop-navy rotate-[1deg]",
  "bg-loop-mustard text-loop-navy rotate-[-1deg]",
  "bg-loop-orange text-loop-navy rotate-[1.5deg]",
];

/**
 * Auth shell in the LOOP9 colour-block language: a deep-navy brand panel
 * with the giant headline and stacked shift-state cards beside a cream
 * form side. On phones the panel collapses to an orange top band.
 * Form logic lives in the pages; this only frames them.
 */
export function AuthCardLayout({
  children,
  title,
  cardMaxWidth = "max-w-[460px]",
}: AuthLayoutProps) {
  const { locale } = useI18n();
  const t = landingCopy[locale];

  return (
    <div className="flex min-h-svh w-full flex-col bg-loop-cream lg:grid lg:grid-cols-[1.05fr_0.95fr]">
      {/* Brand panel */}
      <aside className="relative z-20 overflow-visible lg:z-auto lg:overflow-hidden bg-loop-orange px-5 pb-8 pt-6 sm:px-8 lg:flex lg:flex-col lg:bg-loop-navy lg:px-12 lg:py-10">
        <div className="flex items-center justify-between gap-4">
          <Link href={`/${locale}`} aria-label="LOOP9" className="admin-focus rounded-full">
            <span className="lg:hidden">
              <LoopWordmark size={34} tone="navy" />
            </span>
            <span className="hidden lg:inline-flex">
              <LoopWordmark size={38} tone="cream" />
            </span>
          </Link>
          <div className="lg:hidden">
            <LanguageSwitcher tone="light" compact />
          </div>
        </div>

        <div className="mt-14 hidden lg:block">
          <p className="loop-eyebrow text-loop-mustard">{t.hero.eyebrow}</p>
          <p className="loop-display mt-4 text-6xl text-loop-cream xl:text-7xl">
            {t.hero.titleA}
            <br />
            {t.hero.titleB}
          </p>
          <div className="mt-12 max-w-md" aria-hidden="true">
            {t.hero.cards.map((card, i) => (
              <div
                key={card.state}
                className={`flex items-center justify-between gap-4 rounded-[24px] px-5 py-4 shadow-[0_16px_36px_rgba(0,0,0,0.35)] ${STATE_STYLES[i]} ${i > 0 ? "-mt-2" : ""}`}
                style={{ marginLeft: `${i * 6}%` }}
              >
                <div>
                  <p className="loop-display text-xl">{card.state}</p>
                  <p className="text-[13px] font-bold opacity-80">{card.detail}</p>
                </div>
                <p className="loop-display text-2xl tabular-nums">{card.time}</p>
              </div>
            ))}
          </div>
        </div>
      </aside>

      {/* Form side */}
      <main className="relative flex flex-1 flex-col items-center justify-center px-4 py-10 sm:px-6 lg:px-10">
        <div className="absolute right-5 top-5 hidden lg:block">
          <LanguageSwitcher tone="light" />
        </div>
        <div
          className={`w-full ${cardMaxWidth} rounded-[36px] bg-white px-6 pb-10 pt-9 shadow-[0_24px_56px_rgba(8,26,42,0.16)] ring-1 ring-loop-cream-dim sm:px-10`}
        >
          {title && (
            <h1 className="loop-display mb-6 text-center text-3xl text-loop-navy">{title}</h1>
          )}
          <div className="flex w-full flex-col">{children}</div>
        </div>
      </main>
    </div>
  );
}
