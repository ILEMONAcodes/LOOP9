"use client";

import React from "react";
import Image from "next/image";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";

interface AuthLayoutProps {
  children: React.ReactNode;
  title?: string;
  cardMaxWidth?: string;
}

export function AuthCardLayout({
  children,
  title,
  cardMaxWidth = "max-w-[460px]",
}: AuthLayoutProps) {
  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center bg-[#212529] p-4 sm:p-6 md:p-8 relative">
      {/* Top right language switcher */}
      <div className="absolute top-5 right-5 sm:top-6 sm:right-8 z-30">
        <LanguageSwitcher />
      </div>

      <div
        className={`w-full ${cardMaxWidth} bg-[#f4f4f4] rounded-[28px] sm:rounded-[36px] shadow-[0_20px_50px_rgba(0,0,0,0.4)] px-6 sm:px-10 pt-10 pb-10 flex flex-col items-center transition-all`}
      >
        {/* Optional Title above logo (e.g. Registrierung) */}
        {title && (
          <h1 className="text-xl sm:text-2xl font-bold text-[#1f2429] mb-4 text-center tracking-tight">
            {title}
          </h1>
        )}

        {/* Counted Logo */}
        <div className="flex justify-center items-center mb-7 w-full">
          <Image
            src="/logo.png"
            alt="Counted Technology"
            width={260}
            height={116}
            className="h-auto max-w-[210px] sm:max-w-[240px] select-none pointer-events-none object-contain"
            priority
          />
        </div>

        {/* Content */}
        <div className="w-full flex flex-col">{children}</div>
      </div>
    </div>
  );
}
