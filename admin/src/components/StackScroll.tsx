"use client";

import { useEffect } from "react";

/**
 * Landing section stacking on every screen size.
 *
 * Each `.stack-section` sticks while the next colour block slides over it.
 * Sections taller than the viewport (the norm on phones) must not stick at
 * top:0 — that would pin them before their bottom content is seen. So each
 * section gets `--stack-top: min(0, viewportHeight - sectionHeight)`: it
 * scrolls normally until its bottom edge reaches the viewport bottom, then
 * sticks there while the next section covers it. Shorter sections (and
 * desktop generally) compute 0px, the classic sticky stack.
 *
 * Recompute triggers are chosen to avoid iOS Safari URL-bar jumpiness:
 * viewport-height-only resizes are ignored (width must change), and section
 * resizes (font load, rotation, content change) are debounced. The svh-based
 * section heights are stable while the URL bar collapses.
 */
export function StackScroll() {
  useEffect(() => {
    const sections = Array.from(document.querySelectorAll<HTMLElement>(".stack-section"));
    if (sections.length === 0) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let lastWidth = window.innerWidth;
    let timer: number | undefined;

    const measure = () => {
      if (reduced.matches) {
        document.documentElement.classList.remove("js-stack");
        return;
      }
      for (const section of sections) {
        const top = Math.min(0, window.innerHeight - section.offsetHeight);
        section.style.setProperty("--stack-top", `${top}px`);
      }
      document.documentElement.classList.add("js-stack");
    };

    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 120);
    };

    const onResize = () => {
      // Ignore height-only resizes (mobile URL bar show/hide): recomputing
      // --stack-top then would make stuck sections jump mid-scroll.
      if (window.innerWidth === lastWidth) return;
      lastWidth = window.innerWidth;
      schedule();
    };

    measure();
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", schedule);
    reduced.addEventListener("change", measure);

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    if (ro) for (const section of sections) ro.observe(section);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", schedule);
      reduced.removeEventListener("change", measure);
      ro?.disconnect();
      document.documentElement.classList.remove("js-stack");
    };
  }, []);

  return null;
}
