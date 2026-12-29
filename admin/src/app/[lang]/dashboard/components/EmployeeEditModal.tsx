"use client";

import React, { useState } from "react";
import { useI18n } from "@/context/I18nContext";
import type { TimesheetPayload } from "@/lib/api/types";
import { normalizePhone, validateE164Phone } from "@/lib/validation";
import { Field, Modal, Spinner, buttonClass, inputClass } from "./ui";

type ProfileUser = TimesheetPayload["user"];

export interface EmployeeProfileEditInput {
  firstName: string;
  lastName: string;
  phone?: string | null;
  personnelNumber?: string;
  dailyTargetMinutes?: number;
  weeklyTargetMinutes?: number;
  address?: string | null;
  driverLicense?: boolean | null;
}

export function EmployeeEditModal({
  open,
  onClose,
  user,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  user: ProfileUser;
  onSave: (input: EmployeeProfileEditInput) => Promise<void>;
}) {
  const { dict } = useI18n();
  const t = dict.dashboard.employeeTimesheet;
  const pm = dict.dashboard.profileMenu;
  const ui = dict.dashboard.ui;
  const [form, setForm] = useState({
    firstName: user.first_name,
    lastName: user.last_name,
    phone: user.phone ?? "",
    personnelNumber: user.personnel_number ?? "",
    address: user.address ?? "",
    driverLicense: Boolean((user as { driver_license?: boolean | null; driverLicense?: boolean | null }).driver_license ?? (user as { driverLicense?: boolean | null }).driverLicense),
    dailyHours: user.daily_target_minutes ? String(user.daily_target_minutes / 60) : "",
    weeklyHours: user.weekly_target_minutes ? String(user.weekly_target_minutes / 60) : "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const update = (patch: Partial<typeof form>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    const keys = Object.keys(patch);
    setErrors((prev) => {
      const next = { ...prev };
      keys.forEach((k) => delete next[k]);
      return next;
    });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: Record<string, string> = {};
    if (!form.firstName.trim()) nextErrors.firstName = dict.errors.VALIDATION || "First name is required.";
    if (!form.lastName.trim()) nextErrors.lastName = dict.errors.VALIDATION || "Last name is required.";

    const normalizedPhone = form.phone.trim() ? normalizePhone(form.phone) : null;
    if (normalizedPhone && !validateE164Phone(normalizedPhone)) {
      nextErrors.phone = "Phone must be in international format (e.g. +491701234567).";
    }

    if (form.dailyHours) {
      const d = Number(form.dailyHours.replace(",", "."));
      if (Number.isNaN(d) || d < 0.5 || d > 24) {
        nextErrors.dailyHours = "Daily target must be between 0.5 and 24 hours.";
      }
    }

    if (form.weeklyHours) {
      const w = Number(form.weeklyHours.replace(",", "."));
      if (Number.isNaN(w) || w < 1 || w > 168) {
        nextErrors.weeklyHours = "Weekly target must be between 1 and 168 hours.";
      }
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSaving(true);
    await onSave({
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      phone: normalizedPhone,
      driverLicense: form.driverLicense,
      ...(form.personnelNumber.trim() ? { personnelNumber: form.personnelNumber.trim() } : {}),
      ...(form.address.trim() ? { address: form.address.trim() } : {}),
      ...(form.dailyHours ? { dailyTargetMinutes: Math.round(Number(form.dailyHours.replace(",", ".")) * 60) } : {}),
      ...(form.weeklyHours ? { weeklyTargetMinutes: Math.round(Number(form.weeklyHours.replace(",", ".")) * 60) } : {}),
    });
    setSaving(false);
  };

  return (
    <Modal open={open} onClose={onClose} closeLabel={ui.close} title={t.editProfile.title}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={t.fields.firstName} error={errors.firstName}>
            {(id) => (
              <input
                id={id}
                required
                autoFocus
                value={form.firstName}
                aria-invalid={Boolean(errors.firstName)}
                onChange={(e) => update({ firstName: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
          <Field label={t.fields.lastName} error={errors.lastName}>
            {(id) => (
              <input
                id={id}
                required
                value={form.lastName}
                aria-invalid={Boolean(errors.lastName)}
                onChange={(e) => update({ lastName: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
        </div>
        <Field label={t.fields.phone} error={errors.phone}>
          {(id) => (
            <input
              id={id}
              type="tel"
              placeholder="+49 170 1234567"
              value={form.phone}
              aria-invalid={Boolean(errors.phone)}
              onChange={(e) => update({ phone: e.target.value })}
              className={inputClass}
            />
          )}
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={t.fields.personalNumber}>
            {(id) => (
              <input
                id={id}
                value={form.personnelNumber}
                onChange={(e) => update({ personnelNumber: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
          <Field label={dict.dashboard.employees.fields.address}>
            {(id) => (
              <input
                id={id}
                value={form.address}
                onChange={(e) => update({ address: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={`${t.fields.dailyTarget} (${t.fields.hours})`} error={errors.dailyHours}>
            {(id) => (
              <input
                id={id}
                type="number"
                inputMode="decimal"
                min={0.5}
                max={24}
                step={0.25}
                value={form.dailyHours}
                aria-invalid={Boolean(errors.dailyHours)}
                onChange={(e) => update({ dailyHours: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
          <Field label={`${t.fields.weeklyTarget} (${t.fields.hours})`} error={errors.weeklyHours}>
            {(id) => (
              <input
                id={id}
                type="number"
                inputMode="decimal"
                min={1}
                max={168}
                step={0.25}
                value={form.weeklyHours}
                aria-invalid={Boolean(errors.weeklyHours)}
                onChange={(e) => update({ weeklyHours: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
        </div>
        <div className="pt-1">
          <label className="flex min-h-11 items-center gap-3 cursor-pointer rounded-3xl bg-white/70 ring-1 ring-loop-cream-dim px-4 py-3 text-sm font-bold text-loop-navy">
            <input
              type="checkbox"
              checked={form.driverLicense}
              onChange={(e) => update({ driverLicense: e.target.checked })}
              className="h-5 w-5 shrink-0 rounded-md accent-[#0e7c4a] focus:ring-loop-orange cursor-pointer"
            />
            <span>{pm.driverLicense}</span>
          </label>
        </div>
        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className={`${buttonClass.quiet} flex-1`}>
            {ui.cancel}
          </button>
          <button type="submit" disabled={saving} className={`${buttonClass.primary} flex-1 inline-flex items-center justify-center gap-2`}>
            {saving && <Spinner />}
            {ui.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}
