"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useI18n } from "@/context/I18nContext";
import { PasswordInput } from "@/components/PasswordInput";
import { errorMessage } from "@/lib/api/errors";
import type { PresenceRow, RadarCategory, UserRow } from "@/lib/api/types";
import { approveEmployeeAction, createEmployeeAction } from "@/lib/actions/users";
import { validateEmail, validateE164Phone, normalizePhone } from "@/lib/validation";
import {
  Avatar,
  Field,
  StatTile,
  Modal,
  PageHeader,
  Pill,
  Tone,
  buttonClass,
  icons,
  inputClass,
  interpolate,
  useToast,
} from "../components/ui";
import { useBadges, useLiveRefresh } from "../components/Providers";

const RADAR_TONE: Record<RadarCategory, Tone> = {
  on_site_verified: "green",
  driving: "sky",
  on_leave: "mustard",
  working: "green",
  break: "mustard",
  off_duty: "navy",
};

/** "approval" = waiting for an admin; "unverified" = the employee hasn't confirmed their phone yet. */
export type Filter = "all" | "approval" | "unverified" | "active" | "deactivated";

/** Accent per filter tile; reuses the status palette from the pills. */
const FILTER_DOT: Record<Filter, string> = {
  all: "#8ecfe8",
  approval: "#e9b44c",
  active: "#0e7c4a",
  unverified: "#f3e8d5",
  deactivated: "#c93b3b",
};

/** Light tile fills (sky/mustard/cream) need navy text. */
const FILTER_DARK_TEXT: Record<Filter, boolean> = {
  all: true,
  approval: true,
  active: false,
  unverified: true,
  deactivated: false,
};

const EMPTY_FORM = { firstName: "", lastName: "", email: "", phone: "", personnelNumber: "", password: "" };
const MIN_PASSWORD = 12;

function groupOf(u: UserRow): Exclude<Filter, "all"> {
  if (u.status === "deactivated") return "deactivated";
  if (u.status === "active") return "active";
  if (u.status === "pending_approval") return "approval";
  return "unverified";
}

export function EmployeesView({
  users,
  presence,
  initialFilter = "all",
}: {
  users: UserRow[];
  presence: PresenceRow[];
  initialFilter?: Filter;
}) {
  const { locale, dict } = useI18n();
  const router = useRouter();
  const t = dict.dashboard.employees;
  const { toast, showSuccess, showError } = useToast();
  const { refreshBadges } = useBadges();
  useLiveRefresh({ presence: true, badges: ["pendingApprovals"] });

  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [query, setQuery] = useState("");
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof typeof EMPTY_FORM, string>>>({});
  const [saving, setSaving] = useState(false);

  const radarByUser = useMemo(() => new Map(presence.map((p) => [p.user_id, p.radar_category])), [presence]);

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: users.length, approval: 0, unverified: 0, active: 0, deactivated: 0 };
    users.forEach((u) => c[groupOf(u)]++);
    return c;
  }, [users]);

  const filtered = users.filter((u) => {
    const q = query.trim().toLowerCase();
    const matchesQuery =
      !q ||
      `${u.first_name} ${u.last_name}`.toLowerCase().includes(q) ||
      (u.email ?? "").toLowerCase().includes(q) ||
      (u.phone ?? "").toLowerCase().includes(q) ||
      (u.personnel_number ?? "").toLowerCase().includes(q);
    return (filter === "all" || groupOf(u) === filter) && matchesQuery;
  });

  const filters: { key: Filter; label: string; count: number }[] = [
    { key: "all", label: t.all, count: counts.all },
    { key: "approval", label: t.filters.approval, count: counts.approval },
    { key: "active", label: t.filters.active, count: counts.active },
    { key: "unverified", label: t.filters.unverified, count: counts.unverified },
    { key: "deactivated", label: t.filters.deactivated, count: counts.deactivated },
  ];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Partial<Record<keyof typeof EMPTY_FORM, string>> = {};
    if (!form.firstName.trim()) errs.firstName = dict.errors.VALIDATION || "First name is required.";
    if (!form.lastName.trim()) errs.lastName = dict.errors.VALIDATION || "Last name is required.";
    if (!form.email.trim()) {
      errs.email = dict.errors.VALIDATION || "Email is required.";
    } else if (!validateEmail(form.email)) {
      errs.email = dict.errors.AUTH_INVALID_CREDENTIALS || "Please enter a valid email address.";
    }
    const normalizedPhone = normalizePhone(form.phone);
    if (!form.phone.trim()) {
      errs.phone = dict.errors.VALIDATION || "Phone number is required.";
    } else if (!validateE164Phone(form.phone)) {
      errs.phone = "Phone must be in international format (e.g. +491701234567).";
    }
    if (form.password.length < MIN_PASSWORD) {
      errs.password = t.addModal.passwordHint;
    }
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSaving(true);
    const res = await createEmployeeAction({
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      email: form.email.trim(),
      phone: normalizedPhone,
      personnelNumber: form.personnelNumber.trim() || undefined,
      password: form.password,
    });
    setSaving(false);
    if (!res.ok) {
      showError(errorMessage(dict.errors, res.code));
      return;
    }
    setIsAddOpen(false);
    setForm(EMPTY_FORM);
    setFieldErrors({});
    showSuccess(interpolate(t.addModal.created, { name: `${form.firstName} ${form.lastName}` }));
    router.refresh();
  };

  const handleApprove = async (u: UserRow) => {
    const res = await approveEmployeeAction(u.id);
    if (!res.ok) {
      showError(errorMessage(dict.errors, res.code));
      return;
    }
    showSuccess(interpolate(t.approved, { name: `${u.first_name} ${u.last_name}` }));
    router.refresh();
    refreshBadges();
  };

  const fields = [
    { key: "firstName", label: t.addModal.firstName, type: "text", autoComplete: "given-name", required: true, placeholder: undefined },
    { key: "lastName", label: t.addModal.lastName, type: "text", autoComplete: "family-name", required: true, placeholder: undefined },
    { key: "email", label: t.addModal.email, type: "email", autoComplete: "off", required: true, placeholder: undefined },
    { key: "phone", label: t.addModal.phone, type: "tel", autoComplete: "tel", required: true, placeholder: t.addModal.phonePlaceholder },
    { key: "personnelNumber", label: t.addModal.personnelNumber, type: "text", autoComplete: "off", required: false, placeholder: undefined },
  ] as const;

  return (
    <div className="space-y-7 animate-fade-in">
      <PageHeader
        tone="sky"
        title={t.title}
        subtitle={t.subtitle}
        actions={
          <button type="button" onClick={() => setIsAddOpen(true)} className={buttonClass.primary}>
            {icons.plus}
            {t.add}
          </button>
        }
      />

      <div role="group" aria-label={t.title} className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2.5 sm:gap-3">
        {filters.map((item, i) => (
          <div key={item.key} className={i === 0 ? "col-span-2 sm:col-span-1" : ""}>
            <StatTile
              label={item.label}
              value={item.count}
              dot={FILTER_DOT[item.key]}
              filled
              darkText={FILTER_DARK_TEXT[item.key]}
              attention={item.key === "approval" && item.count > 0}
              active={filter === item.key}
              onClick={() => setFilter(item.key)}
            />
          </div>
        ))}
      </div>

      <div className="flex items-center gap-3">
        <div className="relative flex-1 sm:max-w-md">
          <svg className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-loop-ink-soft/70" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
          </svg>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.search}
            aria-label={t.search}
            className={`${inputClass} !pl-11 !rounded-full border-transparent shadow-[0_10px_26px_rgba(8,26,42,0.25)]`}
          />
        </div>
        <p className="shrink-0 text-sm font-extrabold text-loop-cream/70 tabular-nums" aria-live="polite">
          {filtered.length} / {users.length}
        </p>
      </div>

      {filtered.length === 0 ? (
        <p className="py-16 px-6 text-center font-bold text-loop-cream/70 bg-white/5 rounded-[28px] border-2 border-dashed border-white/15">{t.empty}</p>
      ) : (
        <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((u) => {
            const name = `${u.first_name} ${u.last_name}`;
            const radar = radarByUser.get(u.id);
            return (
              <li key={u.id}>
                <div className="h-full bg-loop-cream text-loop-navy rounded-[28px] ring-1 ring-loop-cream-dim p-5 sm:p-6 shadow-[0_14px_36px_rgba(8,26,42,0.18)] hover:-translate-y-1 hover:shadow-[0_22px_48px_rgba(8,26,42,0.3)] transition flex flex-col">
                  <Link href={`/${locale}/dashboard/employees/${u.id}`} className="group flex-1">
                    <div className="flex items-start gap-4">
                      <Avatar name={name} src={u.avatarUrl ?? undefined} size={56} />
                      <div className="flex-1 min-w-0">
                        <p className="loop-display text-xl truncate">{name}</p>
                        <p className="text-sm font-semibold text-loop-ink-soft truncate mt-1">{u.email ?? "—"}</p>
                        {u.phone && <p className="text-[13px] font-medium text-loop-ink-soft truncate mt-0.5">{u.phone}</p>}
                        {u.personnel_number && (
                          <span className="mt-2.5 inline-flex rounded-full bg-loop-navy px-2.5 py-1 text-[11px] font-black tracking-wide text-loop-cream">
                            #{u.personnel_number}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-5 pt-4 border-t-2 border-loop-cream-dim/70 flex items-center justify-between gap-3 text-sm">
                      {/* Only active accounts show a pill; every other account status renders blank. */}
                      {u.status === "active" ? (
                        radar ? (
                          <Pill dot tone={RADAR_TONE[radar === "break" ? "working" : radar]}>{t.radar[radar === "break" ? "working" : radar]}</Pill>
                        ) : (
                          <Pill dot tone={RADAR_TONE.off_duty}>{t.radar.off_duty}</Pill>
                        )
                      ) : null}
                      <span className="shrink-0 inline-flex min-h-11 items-center gap-1.5 rounded-full bg-loop-navy px-4 text-sm font-extrabold text-loop-cream transition group-hover:bg-loop-orange group-hover:text-loop-navy">
                        {t.viewTimesheet} →
                      </span>
                    </div>
                  </Link>
                  {u.status === "pending_approval" && (
                    <button type="button" onClick={() => handleApprove(u)} className={`${buttonClass.success} mt-4 w-full`}>
                      {t.approve}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Modal open={isAddOpen} onClose={() => setIsAddOpen(false)} closeLabel={dict.dashboard.ui.close} title={t.addModal.title}>
        <p className="text-sm font-semibold text-loop-ink-soft -mt-3 mb-5">{t.addModal.subtitle}</p>
        <form onSubmit={handleCreate} noValidate className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {fields.map((f) => (
              <Field key={f.key} label={f.label} error={fieldErrors[f.key]}>
                {(id) => (
                  <input
                    id={id}
                    type={f.type}
                    required={f.required}
                    autoComplete={f.autoComplete}
                    placeholder={f.placeholder}
                    value={form[f.key]}
                    aria-invalid={Boolean(fieldErrors[f.key])}
                    onChange={(e) => {
                      setForm((v) => ({ ...v, [f.key]: e.target.value }));
                      if (fieldErrors[f.key]) setFieldErrors((prev) => ({ ...prev, [f.key]: undefined }));
                    }}
                    className={inputClass}
                  />
                )}
              </Field>
            ))}
          </div>
          <Field label={t.addModal.password} hint={t.addModal.passwordHint} error={fieldErrors.password}>
            {(id) => (
              <PasswordInput
                id={id}
                required
                minLength={MIN_PASSWORD}
                autoComplete="new-password"
                value={form.password}
                aria-invalid={Boolean(fieldErrors.password)}
                onChange={(e) => {
                  setForm((v) => ({ ...v, password: e.target.value }));
                  if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }));
                }}
                className={inputClass}
              />
            )}
          </Field>
          <button type="submit" disabled={saving} className={`${buttonClass.primary} w-full py-3 flex items-center justify-center gap-2`}>
            {saving && (
              <svg className="animate-spin h-4 w-4 text-white" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
            )}
            <span>{t.addModal.submit}</span>
          </button>
        </form>
      </Modal>
      {toast}
    </div>
  );
}
