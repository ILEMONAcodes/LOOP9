import React from "react";
import Link from "next/link";
import type { Locale } from "@/i18n.config";
import { LoopMark, LoopWordmark } from "@/components/LoopMark";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { Reveal } from "@/components/Reveal";
import { StackScroll } from "@/components/StackScroll";
import { landingCopy } from "./landing-copy";

/**
 * LOOP9 landing page: full-bleed saturated colour sections that stack on
 * scroll, heavy geometric headlines, chunky rounded cards, pill buttons.
 * The identity motif is the geometric loop/9 mark plus time-rings,
 * shift-state cards, a day timeline and geofence circles — no mascot.
 * All product visuals are CSS/SVG; no photography, no invented pricing.
 */

const STATE_CARD_STYLES = [
  "bg-loop-green text-white rotate-[-2deg]",
  "bg-loop-sky text-loop-navy rotate-[1.5deg]",
  "bg-loop-mustard text-loop-navy rotate-[-1deg]",
  "bg-loop-navy text-loop-cream rotate-[2deg]",
];

const STATE_ROW_STYLES = [
  "bg-loop-green text-white",
  "bg-loop-mustard text-loop-navy",
  "bg-loop-sky text-loop-navy",
  "bg-loop-coral text-white",
];

function PillLink({
  href,
  children,
  variant = "navy",
}: {
  href: string;
  children: React.ReactNode;
  variant?: "navy" | "cream" | "outline-navy" | "orange";
}) {
  const styles = {
    navy: "bg-loop-navy text-loop-cream hover:bg-loop-navy-deep",
    cream: "bg-loop-cream text-loop-navy hover:bg-white",
    orange: "bg-loop-orange text-loop-navy hover:bg-loop-mustard",
    "outline-navy":
      "bg-transparent text-loop-navy ring-2 ring-inset ring-loop-navy/70 hover:bg-loop-navy hover:text-loop-cream",
  }[variant];
  return (
    <Link
      href={href}
      className={`admin-focus inline-flex min-h-12 items-center justify-center rounded-full px-7 py-3 text-base font-extrabold transition hover:-translate-y-0.5 active:scale-[0.98] ${styles}`}
    >
      {children}
    </Link>
  );
}

/** Decorative time-ring: tick marks around a ring, slowly turning. */
function TimeRing({ className = "" }: { className?: string }) {
  const ticks = Array.from({ length: 12 }, (_, i) => i * 30);
  return (
    <svg viewBox="0 0 200 200" fill="none" aria-hidden="true" className={className}>
      <g className="animate-ring-turn" style={{ transformOrigin: "100px 100px" }}>
        {ticks.map((deg) => (
          <line
            key={deg}
            x1="100"
            y1="14"
            x2="100"
            y2={deg % 90 === 0 ? "24" : "20"}
            stroke="currentColor"
            strokeWidth={deg % 90 === 0 ? 5 : 2.5}
            strokeLinecap="round"
            transform={`rotate(${deg} 100 100)`}
          />
        ))}
      </g>
      <circle cx="100" cy="100" r="62" stroke="currentColor" strokeWidth="3" strokeDasharray="4 10" strokeLinecap="round" />
    </svg>
  );
}

/** Geofence visual: concentric radius rings around a site pin. */
function GeofenceVisual() {
  return (
    <svg viewBox="0 0 220 160" fill="none" aria-hidden="true" className="h-full w-full">
      <circle cx="110" cy="80" r="66" stroke="currentColor" strokeWidth="2.5" strokeDasharray="5 8" className="text-loop-sky-deep" />
      <circle cx="110" cy="80" r="42" stroke="currentColor" strokeWidth="2.5" className="text-loop-orange" />
      <circle cx="110" cy="80" r="7" className="fill-loop-navy" />
      <circle cx="152" cy="52" r="6" className="fill-loop-green" />
      <circle cx="76" cy="112" r="6" className="fill-loop-mustard" />
      <circle cx="186" cy="118" r="6" className="fill-loop-coral" />
    </svg>
  );
}

export function LandingPage({ lang }: { lang: Locale }) {
  const t = landingCopy[lang];
  const loginHref = `/${lang}/auth/login`;

  return (
    <div className="bg-loop-navy-deep text-loop-navy">
      <StackScroll />
      {/* ---------- Hero: burnt orange, stacked shift cards ---------- */}
      <section className="stack-section z-10 overflow-hidden bg-loop-orange">
        <div className="mx-auto flex min-h-svh w-full max-w-7xl flex-col px-5 pb-16 pt-6 sm:px-8 lg:px-12">
          <header className="flex items-center justify-between gap-4">
            <LoopWordmark size={38} tone="navy" />
            <nav className="hidden items-center gap-7 text-[15px] font-bold text-loop-navy lg:flex" aria-label="LOOP9">
              <a className="hover:underline underline-offset-4" href="#how">{t.nav.how}</a>
              <a className="hover:underline underline-offset-4" href="#states">{t.nav.states}</a>
              <a className="hover:underline underline-offset-4" href="#visibility">{t.nav.visibility}</a>
              <a className="hover:underline underline-offset-4" href="#pricing">{t.nav.pricing}</a>
            </nav>
            <div className="flex items-center gap-2.5">
              <LanguageSwitcher tone="light" compact />
              <Link
                href={loginHref}
                className="admin-focus inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-4 py-2.5 text-[15px] font-extrabold text-loop-navy ring-2 sm:px-5 ring-inset ring-loop-navy/70 transition hover:bg-loop-navy hover:text-loop-cream"
              >
                {t.login}
              </Link>
              <Link
                href={loginHref}
                className="admin-focus hidden min-h-11 items-center rounded-full bg-loop-navy px-5 py-2.5 text-[15px] font-extrabold text-loop-cream transition hover:-translate-y-0.5 hover:bg-loop-navy-deep sm:inline-flex"
              >
                {t.getStarted}
              </Link>
            </div>
          </header>

          <div className="relative grid flex-1 items-center gap-12 py-14 lg:grid-cols-[1.15fr_0.85fr] lg:py-10">
            <TimeRing className="pointer-events-none absolute -right-24 -top-16 h-72 w-72 text-loop-navy/15 lg:right-auto lg:left-[52%] lg:top-0" />
            <div className="relative">
              <Reveal>
                <p className="loop-eyebrow text-loop-navy/80">{t.hero.eyebrow}</p>
                <h1 className="loop-display mt-5 text-[17vw] text-loop-navy sm:text-7xl lg:text-[6.5rem]">
                  {t.hero.titleA}
                  <br />
                  {t.hero.titleB}
                </h1>
                <p className="mt-6 max-w-xl text-lg font-semibold leading-relaxed text-loop-navy/85 sm:text-xl">
                  {t.hero.sub}
                </p>
                <div className="mt-9 flex flex-wrap gap-3.5">
                  <PillLink href={loginHref}>{t.getStarted}</PillLink>
                  <PillLink href="#how" variant="outline-navy">{t.hero.secondary}</PillLink>
                </div>
              </Reveal>
            </div>

            {/* Stacked shift-state cards — the product, illustrated. */}
            <div className="relative mx-auto w-full max-w-md lg:max-w-none" aria-hidden="true">
              {t.hero.cards.map((card, i) => (
                <Reveal key={card.state} delay={i * 110} className={i > 0 ? "-mt-2.5" : ""}>
                  <div
                    className={`relative flex items-center justify-between gap-4 rounded-[28px] px-6 py-5 shadow-[0_18px_40px_rgba(8,26,42,0.28)] ${STATE_CARD_STYLES[i]}`}
                    style={{ marginLeft: `${i * 7}%`, zIndex: i }}
                  >
                    <div className="flex items-center gap-4">
                      <span className="relative flex h-3.5 w-3.5 shrink-0">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-50 motion-reduce:animate-none" />
                        <span className="relative inline-flex h-3.5 w-3.5 rounded-full bg-current" />
                      </span>
                      <div>
                        <p className="loop-display text-2xl">{card.state}</p>
                        <p className="text-sm font-bold opacity-80">{card.detail}</p>
                      </div>
                    </div>
                    <p className="loop-display text-3xl tabular-nums">{card.time}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>

          <ul className="flex flex-wrap gap-x-8 gap-y-2 border-t-2 border-loop-navy/25 pt-6 text-[15px] font-extrabold text-loop-navy">
            {t.hero.strip.map((item) => (
              <li key={item} className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-loop-navy" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ---------- How it works: cream ---------- */}
      <section id="how" className="stack-section z-20 rounded-t-[2.5rem] bg-loop-cream shadow-[0_-24px_60px_rgba(8,26,42,0.35)]">
        <div className="mx-auto flex min-h-svh w-full max-w-7xl flex-col justify-center px-5 py-20 sm:px-8 lg:px-12">
          <Reveal>
            <p className="loop-eyebrow text-loop-orange-deep">{t.how.eyebrow}</p>
            <h2 className="loop-display mt-4 max-w-3xl text-5xl text-loop-navy sm:text-6xl lg:text-7xl">{t.how.title}</h2>
          </Reveal>
          <ol className="mt-14 grid gap-5 md:grid-cols-3">
            {t.how.steps.map((step, i) => (
              <Reveal as="li" key={step.title} delay={i * 120}>
                <article className="flex h-full flex-col rounded-[32px] bg-white p-7 shadow-[0_14px_36px_rgba(8,26,42,0.12)] ring-1 ring-loop-cream-dim">
                  <div className="mb-6 flex h-36 items-center justify-center rounded-[24px] bg-loop-cream">
                    {i === 0 && (
                      <div className="h-full w-full p-3">
                        <GeofenceVisual />
                      </div>
                    )}
                    {i === 1 && (
                      <div className="flex flex-wrap justify-center gap-2 px-4" aria-hidden="true">
                        {t.states.rows.map((row, j) => (
                          <span key={row.name} className={`rounded-full px-4 py-2 text-sm font-extrabold ${STATE_ROW_STYLES[j]}`}>
                            {row.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {i === 2 && (
                      <div className="w-full space-y-2.5 px-6" aria-hidden="true">
                        {[82, 58, 70].map((w, j) => (
                          <div key={j} className="flex items-center gap-3">
                            <span className={`h-4 w-4 shrink-0 rounded-full ${["bg-loop-green", "bg-loop-mustard", "bg-loop-sky"][j]}`} />
                            <span className="h-3.5 rounded-full bg-loop-navy/80" style={{ width: `${w}%` }} />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <p className="loop-display text-lg text-loop-orange-deep">0{i + 1}</p>
                  <h3 className="loop-display mt-2 text-3xl text-loop-navy">{step.title}</h3>
                  <p className="mt-3 text-base font-medium leading-relaxed text-loop-ink-soft">{step.body}</p>
                </article>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>

      {/* ---------- States: colour rows on cream ---------- */}
      <section id="states" className="stack-section z-30 rounded-t-[2.5rem] bg-loop-cream-dim shadow-[0_-24px_60px_rgba(8,26,42,0.35)]">
        <div className="mx-auto flex min-h-svh w-full max-w-7xl flex-col justify-center px-5 py-20 sm:px-8 lg:px-12">
          <Reveal>
            <p className="loop-eyebrow text-loop-orange-deep">{t.states.eyebrow}</p>
            <h2 className="loop-display mt-4 max-w-4xl text-5xl text-loop-navy sm:text-6xl lg:text-7xl">{t.states.title}</h2>
          </Reveal>
          <div className="mt-12 space-y-4">
            {t.states.rows.map((row, i) => (
              <Reveal key={row.name} delay={i * 90}>
                <article
                  className={`flex flex-col gap-2 rounded-[28px] px-7 py-6 shadow-[0_14px_36px_rgba(8,26,42,0.18)] sm:flex-row sm:items-center sm:gap-8 ${STATE_ROW_STYLES[i]}`}
                >
                  <h3 className="loop-display w-44 shrink-0 text-4xl">{row.name}</h3>
                  <p className="flex-1 text-base font-semibold leading-relaxed opacity-90">{row.body}</p>
                  <p className="loop-display shrink-0 text-2xl tabular-nums">{row.meta}</p>
                </article>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- Live visibility: deep navy ---------- */}
      <section id="visibility" className="stack-section z-40 overflow-hidden rounded-t-[2.5rem] bg-loop-navy shadow-[0_-24px_60px_rgba(8,26,42,0.45)]">
        <div className="relative mx-auto flex min-h-svh w-full max-w-7xl flex-col justify-center px-5 py-20 sm:px-8 lg:px-12">
          <TimeRing className="pointer-events-none absolute -right-20 top-10 h-80 w-80 text-loop-sky/20" />
          <Reveal className="relative max-w-3xl">
            <p className="loop-eyebrow text-loop-mustard">{t.visibility.eyebrow}</p>
            <h2 className="loop-display mt-4 text-5xl text-loop-cream sm:text-6xl lg:text-7xl">{t.visibility.title}</h2>
            <p className="mt-6 text-lg font-medium leading-relaxed text-loop-cream/80">{t.visibility.body}</p>
          </Reveal>

          <Reveal delay={150} className="relative mt-14">
            <div className="rounded-[32px] bg-loop-navy-raised p-6 shadow-[0_18px_44px_rgba(0,0,0,0.35)] ring-1 ring-white/10 sm:p-8">
              {/* Day timeline: state segments across working hours. */}
              <div className="flex h-16 overflow-hidden rounded-[20px]" aria-hidden="true">
                <div className="bg-loop-green" style={{ width: "34%" }} />
                <div className="bg-loop-sky" style={{ width: "14%" }} />
                <div className="bg-loop-green" style={{ width: "16%" }} />
                <div className="bg-loop-mustard" style={{ width: "9%" }} />
                <div className="bg-loop-green" style={{ width: "19%" }} />
                <div className="bg-loop-coral" style={{ width: "8%" }} />
              </div>
              <div className="mt-3 flex justify-between text-sm font-bold tabular-nums text-loop-cream/60" aria-hidden="true">
                {t.visibility.timeline.map((label) => (
                  <span key={label}>{label}</span>
                ))}
              </div>
              <div className="mt-7 flex flex-col gap-4 rounded-[24px] bg-loop-coral px-6 py-5 text-white sm:flex-row sm:items-center">
                <span className="loop-display text-3xl" aria-hidden="true">!</span>
                <div>
                  <p className="loop-display text-2xl">{t.visibility.alertTitle}</p>
                  <p className="font-semibold text-white/90">{t.visibility.alertBody}</p>
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ---------- Operations: mustard ---------- */}
      <section className="stack-section z-50 rounded-t-[2.5rem] bg-loop-mustard shadow-[0_-24px_60px_rgba(8,26,42,0.35)]">
        <div className="mx-auto flex min-h-svh w-full max-w-7xl flex-col justify-center px-5 py-20 sm:px-8 lg:px-12">
          <Reveal>
            <p className="loop-eyebrow text-loop-navy/70">{t.ops.eyebrow}</p>
            <h2 className="loop-display mt-4 max-w-4xl text-5xl text-loop-navy sm:text-6xl lg:text-7xl">{t.ops.title}</h2>
          </Reveal>
          <div className="mt-14 grid gap-5 md:grid-cols-3">
            {t.ops.cards.map((card, i) => (
              <Reveal key={card.title} delay={i * 120}>
                <article className="h-full rounded-[32px] bg-loop-navy p-8 text-loop-cream shadow-[0_18px_44px_rgba(8,26,42,0.3)]">
                  <LoopMark size={44} className={["text-loop-sky", "text-loop-orange", "text-loop-mustard"][i]} />
                  <h3 className="loop-display mt-6 text-3xl">{card.title}</h3>
                  <p className="mt-3 font-medium leading-relaxed text-loop-cream/80">{card.body}</p>
                </article>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- Pricing / CTA: sky ---------- */}
      <section id="pricing" className="stack-section z-[60] rounded-t-[2.5rem] bg-loop-sky shadow-[0_-24px_60px_rgba(8,26,42,0.35)]">
        <div className="mx-auto grid min-h-svh w-full max-w-7xl items-center gap-12 px-5 py-20 sm:px-8 lg:grid-cols-2 lg:px-12">
          <Reveal>
            <p className="loop-eyebrow text-loop-navy/70">{t.pricing.eyebrow}</p>
            <h2 className="loop-display mt-4 text-5xl text-loop-navy sm:text-6xl lg:text-7xl">{t.pricing.title}</h2>
            <p className="mt-6 max-w-lg text-lg font-semibold leading-relaxed text-loop-navy/85">{t.pricing.body}</p>
            <p className="mt-4 max-w-lg font-medium text-loop-navy/70">{t.pricing.note}</p>
          </Reveal>
          <Reveal delay={140}>
            <div className="rounded-[36px] bg-loop-cream p-8 shadow-[0_24px_56px_rgba(8,26,42,0.3)] sm:p-10">
              <LoopWordmark size={40} tone="color" />
              <ul className="mt-8 space-y-4">
                {t.pricing.features.map((feature) => (
                  <li key={feature} className="flex items-center gap-3.5 text-lg font-bold text-loop-navy">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-loop-green text-white" aria-hidden="true">
                      <svg className="h-4.5 w-4.5" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                    </span>
                    {feature}
                  </li>
                ))}
              </ul>
              <div className="mt-10 flex flex-wrap gap-3.5">
                <PillLink href={loginHref} variant="orange">{t.getStarted}</PillLink>
                <PillLink href={loginHref} variant="outline-navy">{t.login}</PillLink>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ---------- Footer: oversized wordmark ---------- */}
      <footer className="relative z-[70] overflow-hidden rounded-t-[2.5rem] bg-loop-navy-deep shadow-[0_-24px_60px_rgba(8,26,42,0.5)]">
        <div className="mx-auto w-full max-w-7xl px-5 pb-10 pt-16 sm:px-8 lg:px-12">
          <div className="flex flex-wrap items-start justify-between gap-8">
            <div>
              <LoopWordmark size={42} tone="cream" />
              <p className="mt-4 max-w-sm text-lg font-semibold text-loop-cream/75">{t.footer.tagline}</p>
            </div>
            <nav className="flex flex-col text-base font-bold text-loop-cream/85" aria-label="LOOP9">
              <a className="admin-focus inline-flex min-h-11 items-center rounded-full pr-3 hover:text-loop-mustard" href="#how">{t.nav.how}</a>
              <a className="admin-focus inline-flex min-h-11 items-center rounded-full pr-3 hover:text-loop-mustard" href="#states">{t.nav.states}</a>
              <a className="admin-focus inline-flex min-h-11 items-center rounded-full pr-3 hover:text-loop-mustard" href="#visibility">{t.nav.visibility}</a>
              <a className="admin-focus inline-flex min-h-11 items-center rounded-full pr-3 hover:text-loop-mustard" href="#pricing">{t.nav.pricing}</a>
              <Link className="admin-focus inline-flex min-h-11 items-center rounded-full pr-3 hover:text-loop-mustard" href={loginHref}>{t.login}</Link>
            </nav>
            <LanguageSwitcher />
          </div>
          <p
            className="loop-display mt-16 select-none whitespace-nowrap text-center text-[19vw] leading-[0.8] text-loop-cream lg:text-[15rem]"
            aria-hidden="true"
          >
            LOOP<span className="text-loop-orange">9</span>
          </p>
          <p className="mt-8 border-t border-white/10 pt-6 text-sm font-semibold text-loop-cream/55">{t.footer.rights}</p>
        </div>
      </footer>
    </div>
  );
}
