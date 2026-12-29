"use client";

import React, { useCallback, useEffect, useId, useState } from "react";
import Image from "next/image";

/** Replaces {{key}} placeholders in a dictionary string. */
export function interpolate(template: string, vars: Record<string, string | number>) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => String(vars[key] ?? ""));
}

export const inputClass =
  "w-full min-h-11 px-4 py-2.5 bg-white text-loop-navy placeholder-loop-ink-soft/60 text-sm font-semibold rounded-2xl border-2 border-loop-cream-dim focus:border-loop-orange focus:outline-none focus:ring-4 focus:ring-loop-orange/20 transition disabled:bg-loop-cream disabled:text-loop-ink-soft disabled:cursor-not-allowed";

/** Shared inline busy spinner for buttons and rows. */
export function Spinner({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={`${className} animate-spin`} fill="none" viewBox="0 0 24 24" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
    </svg>
  );
}

export const buttonClass = {
  primary:
    "admin-focus inline-flex items-center justify-center gap-2 min-h-11 px-6 py-2.5 rounded-full bg-loop-orange hover:bg-loop-mustard text-loop-navy text-sm font-extrabold shadow-[0_10px_24px_rgba(232,93,38,0.35)] transition hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
  danger:
    "admin-focus inline-flex items-center justify-center gap-2 min-h-11 px-6 py-2.5 rounded-full bg-loop-coral hover:bg-[#a92f2f] text-white text-sm font-extrabold shadow-[0_10px_24px_rgba(201,59,59,0.3)] transition hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
  /** Navy pill — the default companion to the orange primary on cream surfaces. */
  secondary:
    "admin-focus inline-flex items-center justify-center gap-2 min-h-11 px-6 py-2.5 rounded-full bg-loop-navy hover:bg-loop-navy-raised text-loop-cream text-sm font-extrabold shadow-[0_10px_24px_rgba(13,36,56,0.28)] transition hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
  /** Positive confirm (approve, restore) — green means go, same as the working state. */
  success:
    "admin-focus inline-flex items-center justify-center gap-2 min-h-11 px-6 py-2.5 rounded-full bg-loop-green hover:bg-[#0a6339] text-white text-sm font-extrabold shadow-[0_10px_24px_rgba(14,124,74,0.3)] transition hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
  /** Quiet pill for cancel/dismiss on cream: cream-dim fill, navy text, no shadow. */
  quiet:
    "admin-focus inline-flex items-center justify-center gap-2 min-h-11 px-6 py-2.5 rounded-full bg-loop-cream-dim hover:bg-[#ecdcc0] text-loop-navy text-sm font-extrabold transition hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
  icon:
    "admin-focus w-11 h-11 shrink-0 rounded-full bg-loop-orange hover:bg-loop-mustard text-loop-navy flex items-center justify-center shadow-sm transition active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
};

/** Colour-block page hero, matching the overview's orange block. Light fills take navy text. */
const HERO_TONE = {
  orange: "bg-loop-orange text-loop-navy",
  sky: "bg-loop-sky text-loop-navy",
  mustard: "bg-loop-mustard text-loop-navy",
  cream: "bg-loop-cream text-loop-navy",
  navy: "bg-loop-navy-raised text-loop-cream",
} as const;

export function PageHeader({
  title,
  subtitle,
  actions,
  tone = "orange",
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  tone?: keyof typeof HERO_TONE;
}) {
  const dark = tone === "navy";
  return (
    <div
      className={`relative overflow-hidden rounded-[28px] sm:rounded-[32px] px-6 py-7 sm:px-9 sm:py-9 shadow-[0_18px_44px_rgba(8,26,42,0.35)] ${HERO_TONE[tone]}`}
    >
      {/* Decorative time-rings, cropped by the block edge (a clock face, not a character). */}
      <span aria-hidden="true" className={`pointer-events-none absolute -right-14 -top-20 h-56 w-56 rounded-full border-[22px] ${dark ? "border-white/10" : "border-loop-navy/10"}`} />
      <span aria-hidden="true" className={`pointer-events-none absolute -right-2 -bottom-24 h-44 w-44 rounded-full border-[16px] border-dashed ${dark ? "border-white/10" : "border-loop-navy/10"}`} />
      <div className="relative flex items-center justify-between flex-wrap gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="loop-display text-4xl sm:text-6xl">{title}</h1>
          {subtitle && (
            <p className={`text-[15px] font-bold mt-2.5 max-w-2xl leading-relaxed ${dark ? "text-loop-cream/75" : "text-loop-navy/75"}`}>
              {subtitle}
            </p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
      </div>
    </div>
  );
}

export function Card({
  title,
  description,
  actions,
  children,
  className = "",
}: {
  title?: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`bg-loop-cream rounded-[28px] ring-1 ring-loop-cream-dim shadow-[0_14px_36px_rgba(8,26,42,0.2)] p-5 sm:p-7 text-loop-navy ${className}`}
    >
      {(title || actions) && (
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            {title && <h2 className="loop-display text-2xl sm:text-[28px]">{title}</h2>}
            {description && <p className="text-sm font-semibold text-loop-ink-soft mt-1.5 leading-relaxed">{description}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** Label + control wrapper. Pass a render function to receive the generated input id. */
export function Field({
  label,
  hint,
  error,
  children,
  className = "",
}: {
  label: string;
  hint?: string;
  error?: string;
  children: (id: string) => React.ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-xs font-extrabold uppercase tracking-[0.08em] text-loop-navy/70 mb-2">
        {label}
      </label>
      {children(id)}
      {error ? (
        <p className="text-xs font-bold text-loop-coral mt-1.5">{error}</p>
      ) : (
        hint && <p className="text-xs font-medium text-loop-ink-soft mt-1.5">{hint}</p>
      )}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label = "",
  ariaLabel,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Visible text right of the switch; empty renders an icon-only switch. */
  label?: string;
  /** Accessible name for icon-only switches. */
  ariaLabel?: string;
  disabled?: boolean;
}) {
  return (
    <label className={`inline-flex items-center gap-3 ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}>
      <span className="relative inline-flex items-center">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-label={ariaLabel}
          onChange={(e) => onChange(e.target.checked)}
          className="sr-only peer"
        />
        <span className="w-14 h-8 bg-loop-navy/20 rounded-full peer-checked:bg-loop-green peer-focus-visible:ring-4 peer-focus-visible:ring-loop-orange/40 transition after:content-[''] after:absolute after:top-1 after:left-1 after:bg-white after:shadow after:rounded-full after:h-6 after:w-6 after:transition-all peer-checked:after:translate-x-6" />
      </span>
      {label ? <span className="text-sm font-bold text-loop-navy">{label}</span> : null}
    </label>
  );
}

export function Avatar({ src, name, size = 48 }: { src?: string; name: string; size?: number }) {
  const initials = name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center rounded-full overflow-hidden bg-loop-navy text-loop-cream font-black ring-2 ring-white/70"
      style={{ width: size, height: size, fontSize: size / 3 }}
    >
      {src ? <Image src={src} alt={name} fill sizes={`${size}px`} className="object-cover" /> : initials}
    </span>
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Open modals, topmost last: only the top one reacts to Escape and Tab, and the page scroll lock is shared. */
const modalStack: symbol[] = [];

export function Modal({
  open,
  onClose,
  title,
  closeLabel,
  children,
  maxWidth = "max-w-md",
  variant = "card",
  padding = true,
  passThrough = false,
  ghost = false,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  closeLabel: string;
  children: React.ReactNode;
  maxWidth?: string;
  /** "bare" drops the white card so a self-contained panel (e.g. the task inspector) can fill the dialog. */
  variant?: "card" | "bare";
  padding?: boolean;
  /** Backdrop lets mouse/drag events fall through to the page behind (e.g. dragging
   *  an employee photo out of the dialog onto a project card). Backdrop
   *  click-to-close is sacrificed; ✕, Esc and the close button still work. */
  passThrough?: boolean;
  /** Visually hides the dialog without unmounting it: sources of an active drag
   *  must stay in the DOM or the browser aborts the drag, but the dialog itself
   *  must stop blocking drop targets underneath it. */
  ghost?: boolean;
}) {
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const dirtyRef = React.useRef(false);
  const onCloseRef = React.useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const id = Symbol("modal");
    modalStack.push(id);
    dirtyRef.current = false;
    const opener = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const dialog = dialogRef.current;
    const focusables = () => Array.from(dialog?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    // Prefer an element marked data-autofocus (e.g. "Cancel" in a delete confirmation), otherwise skip the
    // close button so a form opens on its first field.
    const start =
      focusables().find((el) => el.dataset.autofocus !== undefined) ??
      focusables().find((el) => el.dataset.modalClose === undefined) ??
      dialog;
    start?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== id) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
      } else if (e.key === "Tab") {
        const items = focusables();
        if (items.length === 0) return e.preventDefault();
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || active === dialog)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);

    return () => {
      document.removeEventListener("keydown", onKey);
      modalStack.splice(modalStack.indexOf(id), 1);
      document.body.style.overflow = modalStack.length ? "hidden" : previousOverflow;
      opener?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const closeButton = (
    <button
      type="button"
      data-modal-close
      onClick={onClose}
      aria-label={closeLabel}
      className={
        variant === "bare"
          ? "admin-focus absolute top-3 right-3 z-30 w-11 h-11 rounded-full bg-black/60 hover:bg-black text-white flex items-center justify-center transition cursor-pointer shadow-lg"
          : "admin-focus absolute top-3 right-3 z-30 w-11 h-11 rounded-full bg-loop-navy hover:bg-loop-coral text-loop-cream flex items-center justify-center transition active:scale-95 cursor-pointer shadow"
      }
    >
      <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
      </svg>
    </button>
  );

  return (
    <div
      className={`fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in ${
        passThrough ? "bg-loop-navy-deep/50 pointer-events-none" : "bg-loop-navy-deep/75 backdrop-blur-sm"
      } ${ghost ? "invisible" : ""}`}
      // Typing into a form marks the dialog dirty: an accidental backdrop tap then no longer throws the input away.
      onClick={() => !dirtyRef.current && onClose()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onInput={() => (dirtyRef.current = true)}
        className={`relative w-full ${maxWidth} max-h-[calc(100dvh-1rem)] sm:max-h-[90dvh] overflow-y-auto no-scrollbar focus:outline-none ${
          passThrough && !ghost ? "pointer-events-auto " : ""
        }${ghost ? "pointer-events-none " : ""}${
          variant === "bare"
            ? "rounded-t-[28px] sm:rounded-[32px]"
            : `bg-loop-cream text-loop-navy rounded-t-[28px] sm:rounded-[32px] shadow-2xl ${
                padding ? "p-6 sm:p-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]" : ""
              }`
        }`}
      >
        {closeButton}
        {title && variant === "card" && (
          <h2 className="loop-display text-[28px] sm:text-4xl pr-12 mb-6">
            {title}
            <span aria-hidden="true" className="mt-3 block h-1.5 w-14 rounded-full bg-loop-orange" />
          </h2>
        )}
        {children}
      </div>
    </div>
  );
}

/** Fullscreen photo viewer. Escape, the close button or a tap outside the image closes it. */
export function ImageLightbox({
  src,
  alt,
  onClose,
  closeLabel,
}: {
  src: string | null;
  alt: string;
  onClose: () => void;
  closeLabel: string;
}) {
  return (
    <Modal open={!!src} onClose={onClose} closeLabel={closeLabel} maxWidth="max-w-5xl" variant="bare">
      {src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={alt} className="mx-auto max-w-full max-h-[calc(100dvh-2rem)] object-contain rounded-xl" />
      )}
    </Modal>
  );
}

/**
 * Chunky stat tile. Default: cream card with the accent colour on the
 * number. `filled` turns the whole tile into a colour block (overview),
 * with `darkText` for light fills (sky/mustard) that need navy text.
 */
export function StatTile({
  label,
  value,
  dot,
  attention,
  active,
  filled = false,
  darkText = false,
  onClick,
}: {
  label: string;
  value: number | string;
  /** Status accent colour — tints the number, or fills the tile when `filled`. */
  dot?: string;
  /** Pulses a small dot when there is something to act on (e.g. users waiting for approval). */
  attention?: boolean;
  active?: boolean;
  filled?: boolean;
  darkText?: boolean;
  onClick?: () => void;
}) {
  const color = active && !filled ? "#e85d26" : (dot ?? "#0d2438");
  const body = (
    <>
      <span className="flex w-full items-start justify-between gap-2">
        <span
          className="loop-display text-4xl sm:text-5xl tabular-nums leading-none"
          style={filled ? undefined : { color }}
        >
          {value}
        </span>
        {attention && (
          <span className="relative flex w-3 h-3 shrink-0 mt-1" aria-hidden="true">
            <span className="absolute inset-0 rounded-full motion-safe:animate-ping opacity-60 bg-current" />
            <span className="relative w-3 h-3 rounded-full bg-current" />
          </span>
        )}
      </span>
      <span
        className={`min-w-0 w-full text-[11px] sm:text-xs font-black uppercase tracking-[0.08em] truncate ${filled ? "opacity-90" : ""}`}
        style={filled ? undefined : { color }}
      >
        {label}
      </span>
    </>
  );
  const base = filled
    ? `min-w-0 w-full rounded-[24px] px-4 py-4 sm:px-5 sm:py-5 flex flex-col items-start gap-2.5 text-left shadow-[0_14px_32px_rgba(8,26,42,0.35)] transition ${darkText ? "text-loop-navy" : "text-white"}`
    : "min-w-0 w-full rounded-[24px] px-4 py-4 sm:px-5 sm:py-5 flex flex-col items-start gap-2.5 bg-loop-cream text-left ring-1 ring-loop-cream-dim shadow-[0_10px_26px_rgba(8,26,42,0.22)] transition";
  const style = filled ? { backgroundColor: color } : undefined;
  const activeRing = active ? "ring-4 ring-loop-cream ring-offset-2 ring-offset-loop-navy-deep" : "";

  if (!onClick)
    return (
      <div className={`${base} ${activeRing}`} style={style}>
        {body}
      </div>
    );
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      style={style}
      className={`${base} admin-focus cursor-pointer hover:-translate-y-0.5 hover:shadow-[0_18px_38px_rgba(8,26,42,0.4)] active:scale-[0.98] ${activeRing}`}
    >
      {body}
    </button>
  );
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel,
  tone = "danger",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body?: string;
  confirmLabel: string;
  cancelLabel: string;
  tone?: "danger" | "primary";
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal open={open} onClose={onCancel} closeLabel={cancelLabel} title={title}>
      {body && <p className="text-[15px] font-medium text-loop-ink-soft leading-relaxed -mt-2 mb-6">{body}</p>}
      <div className="flex flex-col gap-3">
        <button type="button" onClick={onConfirm} className={tone === "danger" ? buttonClass.danger : buttonClass.primary}>
          {confirmLabel}
        </button>
        <button type="button" data-autofocus onClick={onCancel} className={buttonClass.quiet}>
          {cancelLabel}
        </button>
      </div>
    </Modal>
  );
}

/** Small transient status message, e.g. after saving. */
export function useToast() {
  const [message, setMessage] = useState<{ text: string; tone: "success" | "error" } | null>(null);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 3500);
    return () => clearTimeout(timer);
  }, [message]);

  const toast = message && (
    <div
      role="status"
      className={`fixed bottom-24 lg:bottom-6 inset-x-4 sm:inset-x-auto sm:right-6 z-[70] sm:max-w-sm px-5 py-3.5 rounded-full shadow-[0_16px_36px_rgba(8,26,42,0.4)] text-sm font-extrabold text-white animate-fade-in ${
        message.tone === "success" ? "bg-loop-green" : "bg-loop-coral"
      }`}
    >
      {message.text}
    </div>
  );

  // Stable identities: tabs list these in effect dependencies.
  const showSuccess = useCallback((text: string) => setMessage({ text, tone: "success" }), []);
  const showError = useCallback((text: string) => setMessage({ text, tone: "error" }), []);

  return { toast, showSuccess, showError };
}

export const icons = {
  plus: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
      <path strokeLinecap="round" d="M12 5v14M5 12h14" />
    </svg>
  ),
  trash: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
      />
    </svg>
  ),
  pencil: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"
      />
    </svg>
  ),
  check: (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
    </svg>
  ),
  refresh: (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h5M20 20v-5h-5M5.1 15a7 7 0 0012.6 2M18.9 9A7 7 0 006.3 7" />
    </svg>
  ),
};

/**
 * Solid state colours, shared across the dashboard: working green, break/pending
 * mustard, driving sky, stopped navy, danger coral. Light fills take navy text.
 */
export const toneClass = {
  green: "bg-loop-green text-white",
  red: "bg-loop-coral text-white",
  orange: "bg-loop-mustard text-loop-navy",
  purple: "bg-loop-navy text-loop-cream",
  blue: "bg-loop-sky text-loop-navy",
  gray: "bg-loop-cream-dim text-loop-navy",
  mustard: "bg-loop-mustard text-loop-navy",
  sky: "bg-loop-sky text-loop-navy",
  navy: "bg-loop-navy text-loop-cream",
  coral: "bg-loop-coral text-white",
} as const;

export type Tone = keyof typeof toneClass;

export function Pill({ tone, dot = false, children }: { tone: Tone; dot?: boolean; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-black uppercase tracking-[0.06em] whitespace-nowrap ${toneClass[tone]}`}>
      {dot && <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-current opacity-80" />}
      {children}
    </span>
  );
}

/** Horizontally scrollable filter chips (no visible scrollbar on mobile). */
export function FilterChips<K extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { key: K; label: string; count?: number }[];
  value: K;
  onChange: (key: K) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0">
      {options.map((o) => {
        const active = o.key === value;
        return (
          <button
            key={o.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.key)}
            className={`admin-focus shrink-0 inline-flex items-center gap-2 min-h-11 px-5 py-2.5 rounded-full text-sm font-extrabold transition cursor-pointer ${
              active ? "bg-loop-orange text-loop-navy shadow" : "bg-white/10 text-loop-cream/80 hover:bg-white/15 hover:text-loop-cream"
            }`}
          >
            {o.label}
            {o.count !== undefined && (
              <span className={`min-w-5 h-5 px-1.5 rounded-full text-[11px] flex items-center justify-center ${active ? "bg-white/25" : "bg-white/10"}`}>
                {o.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
