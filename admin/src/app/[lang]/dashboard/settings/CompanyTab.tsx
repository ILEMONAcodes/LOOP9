"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { CompanySettings } from "@/lib/api/types";
import { updateCompanyAction } from "@/lib/actions/settings";
import { useMe } from "../components/Providers";
import { Card, Field, Toggle, buttonClass, inputClass } from "../components/ui";

export function CompanyTab({
  company,
  onSuccess,
  onError,
}: {
  company: CompanySettings;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const { dict } = useI18n();
  const router = useRouter();
  const me = useMe();
  const t = dict.dashboard.settings.company;
  const canEdit = me.role === "owner";

  const [form, setForm] = useState({
    name: company.name,
    timezone: company.timezone,
    holidayRegion: company.holiday_region ?? "",
    geofenceEnabled: company.settings?.geofenceEnabled === true,
    defaultVacationDays: String(Number(company.settings?.defaultVacationDays ?? 0) || 0),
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

  const timezones = useMemo(() => {
    try {
      return Intl.supportedValuesOf("timeZone");
    } catch {
      return [company.timezone];
    }
  }, [company.timezone]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: Record<string, string> = {};
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      nextErrors.name = dict.errors.VALIDATION || "Company name is required.";
    } else if (trimmedName.length > 200) {
      nextErrors.name = "Company name cannot exceed 200 characters.";
    }

    if (form.holidayRegion && form.holidayRegion.trim().length > 20) {
      nextErrors.holidayRegion = "Holiday region code cannot exceed 20 characters.";
    }

    const vacationDays = Number(form.defaultVacationDays);
    if (Number.isNaN(vacationDays) || vacationDays < 0 || vacationDays > 366) {
      nextErrors.defaultVacationDays = "Default vacation days must be between 0 and 366.";
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSaving(true);
    const res = await updateCompanyAction({
      ...form,
      name: trimmedName,
      holidayRegion: form.holidayRegion.trim(),
      defaultVacationDays: vacationDays || 0,
    });
    setSaving(false);
    if (!res.ok) {
      onError(errorMessage(dict.errors, res.code));
      return;
    }
    onSuccess(t.saved);
    router.refresh();
  };

  return (
    <Card title={t.title} description={canEdit ? t.description : t.readOnly}>
      <form onSubmit={submit} noValidate className="space-y-5 max-w-xl">
        <fieldset disabled={!canEdit} className="space-y-5 min-w-0">
          <Field label={t.name} error={errors.name}>
            {(id) => (
              <input
                id={id}
                required
                maxLength={200}
                value={form.name}
                aria-invalid={Boolean(errors.name)}
                onChange={(e) => update({ name: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
          <Field label={t.timezone} hint={t.timezoneHint}>
            {(id) => (
              <>
                <input
                  id={id}
                  required
                  list="timezones"
                  maxLength={100}
                  value={form.timezone}
                  onChange={(e) => update({ timezone: e.target.value })}
                  className={inputClass}
                />
                <datalist id="timezones">
                  {timezones.map((tz) => (
                    <option key={tz} value={tz} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <Field label={t.holidayRegion} hint={t.holidayRegionHint} error={errors.holidayRegion}>
            {(id) => (
              <input
                id={id}
                maxLength={20}
                value={form.holidayRegion}
                aria-invalid={Boolean(errors.holidayRegion)}
                onChange={(e) => update({ holidayRegion: e.target.value })}
                className={inputClass}
              />
            )}
          </Field>
          <Field label={t.defaultVacationDays} hint={t.defaultVacationDaysHint} error={errors.defaultVacationDays}>
            {(id) => (
              <input
                id={id}
                type="number"
                min={0}
                max={366}
                step={0.5}
                value={form.defaultVacationDays}
                aria-invalid={Boolean(errors.defaultVacationDays)}
                onChange={(e) => update({ defaultVacationDays: e.target.value })}
                className={`${inputClass} sm:max-w-40`}
              />
            )}
          </Field>
          <div className="rounded-3xl bg-white/70 ring-1 ring-loop-cream-dim px-4 py-3.5">
            <Toggle
              checked={form.geofenceEnabled}
              onChange={(checked) => update({ geofenceEnabled: checked })}
              label={t.geofence}
              disabled={!canEdit}
            />
          </div>
        </fieldset>
        {canEdit && (
          <button type="submit" disabled={saving} className={`${buttonClass.primary} w-full sm:w-auto sm:min-w-48 py-3 flex items-center justify-center gap-2`}>
            {saving && (
              <svg className="animate-spin h-4 w-4 text-white" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
            )}
            <span>{t.save}</span>
          </button>
        )}
      </form>
    </Card>
  );
}
