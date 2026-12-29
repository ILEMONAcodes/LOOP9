"use client";

import React, { useEffect, useRef } from "react";

/**
 * Scroll-reveal wrapper for the landing page. Adds `.js-reveal` to <html>
 * (enabling the hidden pre-state in globals.css only when JS runs, so
 * no-JS visitors still see everything) and `.is-in` to each `.reveal`
 * element as it enters the viewport. Respects prefers-reduced-motion
 * via CSS.
 */
export function Reveal({
  children,
  className = "",
  delay = 0,
  as: Tag = "div",
}: {
  children: React.ReactNode;
  className?: string;
  /** Stagger delay in ms. */
  delay?: number;
  as?: "div" | "section" | "li" | "span";
}) {
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    document.documentElement.classList.add("js-reveal");

    let done = false;
    let raf = 0;
    const cleanup = () => {
      io.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
    const reveal = (passed: boolean) => {
      if (done) return;
      done = true;
      // Already scrolled past: show instantly, no stagger delay.
      if (passed) el.style.setProperty("--reveal-delay", "0ms");
      el.classList.add("is-in");
      cleanup();
    };
    const check = () => {
      raf = 0;
      const rect = el.getBoundingClientRect();
      if (rect.top < window.innerHeight * 0.92) reveal(rect.bottom < 0);
    };
    // IntersectionObserver alone misses elements jumped clean over in one
    // fast fling (not-intersecting -> not-intersecting fires no callback),
    // leaving them hidden above the viewport. The scroll fallback catches
    // those; it removes itself once revealed.
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting || entry.boundingClientRect.top < 0) {
            reveal(!entry.isIntersecting);
          }
        }
      },
      { threshold: 0.05, rootMargin: "0px 0px -8% 0px" },
    );
    io.observe(el);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    check();
    return cleanup;
  }, []);

  return (
    <Tag
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ref={ref as any}
      className={`reveal ${className}`}
      style={{ "--reveal-delay": `${delay}ms` } as React.CSSProperties}
    >
      {children}
    </Tag>
  );
}
