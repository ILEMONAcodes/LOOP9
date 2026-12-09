"use client";

import React, { useCallback, useEffect, useId, useState } from "react";
import Image from "next/image";

/** Replaces {{key}} placeholders in a dictionary string. */
export function interpolate(template: string, vars: Record<string, string | number>) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => String(vars[key] ?? ""));
}

export const inputClass =
  "w-full min-h-11 px-4 py-2.5 bg-white text-gray-900 placeholder-gray-400 text-sm rounded-xl border border-gray-200 focus:border-[#3c6ee6] focus:outline-none focus:ring-4 focus:ring-[#3c6ee6]/15 transition disabled:bg-gray-50 disabled:text-gray-700 disabled:cursor-not-allowed";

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
    "admin-focus inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-xl bg-[#3c6ee6] hover:bg-[#4d7ef2] text-white text-sm font-bold shadow-[0_6px_14px_rgba(60,110,230,0.25)] transition hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
  danger:
    "admin-focus inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-xl bg-[#a30b0b] hover:bg-[#850909] text-white text-sm font-bold shadow-sm transition hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer disabled:opacity-50",
  secondary:
    "admin-focus inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 text-sm font-bold transition hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer",
  icon:
    "w-10 h-10 shrink-0 rounded-xl bg-[#3c6ee6] hover:bg-[#4d7ef2] text-white flex items-center justify-center shadow-sm transition active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
};

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between flex-wrap gap-4 pb-1">
      <div className="min-w-0">
        <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight leading-tight">{title}</h1>
        {subtitle && <p className="text-sm text-white/65 mt-1.5 max-w-2xl leading-relaxed">{subtitle}</p>}
      </div>
      {actions}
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
      className={`bg-white rounded-2xl border border-gray-200/80 shadow-[0_6px_18px_rgba(11,18,28,0.10)] p-5 sm:p-6 text-gray-900 ${className}`}
    >
      {(title || actions) && (
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            {title && <h2 className="text-base sm:text-lg font-bold tracking-tight">{title}</h2>}
            {description && <p className="text-sm text-gray-500 mt-1 leading-relaxed">{description}</p>}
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
      <label htmlFor={id} className="block text-xs font-semibold text-gray-600 mb-1.5">
        {label}
      </label>
      {children(id)}
      {error ? (
        <p className="text-xs text-[#a30b0b] mt-1.5">{error}</p>
      ) : (
        hint && <p className="text-xs text-gray-400 mt-1.5">{hint}</p>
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
        <span className="w-12 h-6 bg-gray-300 rounded-full peer-checked:bg-[#3c6ee6] peer-focus-visible:ring-2 peer-focus-visible:ring-[#3c6ee6]/40 transition after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-6" />
      </span>
      {label ? <span className="text-sm font-medium text-gray-800">{label}</span> : null}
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
      className="relative inline-flex shrink-0 items-center justify-center rounded-full overflow-hidden bg-[#aeb3b8] text-white font-semibold"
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
          ? "absolute top-3 right-3 z-30 w-10 h-10 rounded-full bg-black/60 hover:bg-black text-white flex items-center justify-center transition cursor-pointer shadow-lg"
          : "absolute top-3 right-3 z-30 w-10 h-10 rounded-full bg-white/80 hover:bg-gray-100 text-gray-500 hover:text-gray-900 flex items-center justify-center transition cursor-pointer"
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
        passThrough ? "bg-black/40 pointer-events-none" : "bg-black/70 backdrop-blur-sm"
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
            ? "rounded-t-[24px] sm:rounded-[28px]"
            : `bg-white text-gray-900 rounded-t-[24px] sm:rounded-[24px] shadow-2xl ${
                padding ? "p-6 sm:p-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]" : ""
              }`
        }`}
      >
        {closeButton}
        {title && variant === "card" && <h2 className="text-lg font-bold text-center px-8 mb-6">{title}</h2>}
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

/** White stat pill per screenshot 219: value + coloured label, cancel-block free of extra copy. */
export function StatTile({
  label,
  value,
  dot,
  attention,
  active,
  onClick,
}: {
  label: string;
  value: number | string;
  /** Status accent colour — tints the number and label. */
  dot?: string;
  /** Pulses a small dot when there is something to act on (e.g. users waiting for approval). */
  attention?: boolean;
  active?: boolean;
  onClick?: () => void;
}) {
  const color = active ? "#3c6ee6" : (dot ?? "#1f2937");
  const body = (
    <>
      <span className="text-lg sm:text-xl font-black tabular-nums leading-none" style={{ color }}>
        {value}
      </span>
      <span className="min-w-0 flex-1 text-[11px] sm:text-sm font-bold truncate" style={{ color }}>
        {label}
      </span>
      {attention && (
        <span className="relative flex w-2.5 h-2.5 shrink-0" aria-hidden="true" style={{ color }}>
          <span className="absolute inset-0 rounded-full motion-safe:animate-ping opacity-60 bg-current" />
          <span className="relative w-2.5 h-2.5 rounded-full bg-current" />
        </span>
      )}
    </>
  );
  const base =
    "min-w-0 w-full rounded-xl px-3 py-3 sm:py-3.5 flex items-center gap-2 bg-white text-left border shadow-[0_4px_16px_rgba(0,0,0,0.10)] transition";

  if (!onClick) return <div className={`${base} ${active ? "ring-4 ring-[#3c6ee6]/30 border-[#3c6ee6]/40" : "border-transparent"}`}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`${base} admin-focus cursor-pointer hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgba(0,0,0,0.16)] ${active ? "ring-4 ring-[#3c6ee6]/30 border-[#3c6ee6]/40" : "border-transparent"}`}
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
      {body && <p className="text-sm text-gray-600 text-center -mt-2 mb-6">{body}</p>}
      <div className="flex flex-col gap-3">
        <button type="button" onClick={onConfirm} className={tone === "danger" ? buttonClass.danger : buttonClass.primary}>
          {confirmLabel}
        </button>
        <button type="button" data-autofocus onClick={onCancel} className={buttonClass.secondary}>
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
      className={`fixed bottom-24 lg:bottom-6 inset-x-4 sm:inset-x-auto sm:right-6 z-[70] sm:max-w-sm px-4 py-3 rounded-xl shadow-xl text-sm font-semibold text-white animate-fade-in ${
        message.tone === "success" ? "bg-[#0ead69]" : "bg-[#a30b0b]"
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

/** Status colours shared with the overview filter badges. */
export const toneClass = {
  green: "bg-[#0ead69]/10 text-[#0b8f57]",
  red: "bg-[#a81c1c]/10 text-[#a81c1c]",
  orange: "bg-[#d68936]/12 text-[#b46c1f]",
  purple: "bg-[#c026d3]/10 text-[#a21caf]",
  blue: "bg-[#3c6ee6]/10 text-[#2f5bc4]",
  gray: "bg-gray-100 text-gray-600",
} as const;

export type Tone = keyof typeof toneClass;

export function Pill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap ${toneClass[tone]}`}>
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
            className={`shrink-0 inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold transition cursor-pointer ${
              active ? "bg-[#3c6ee6] text-white shadow" : "bg-white/10 text-white/75 hover:bg-white/15 hover:text-white"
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
