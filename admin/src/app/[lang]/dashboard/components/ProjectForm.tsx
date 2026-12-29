"use client";

import React, { useMemo, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { ProjectRow, ProjectStatus, ProjectWorkType } from "@/lib/api/types";
import { type ProjectInput } from "@/lib/actions/projects";
import { useAllWorkTypes } from "@/lib/company-work-types";
import { validateDateRange, validateNonNegativeDecimal } from "@/lib/validation";
import { Card, Field, Toggle, buttonClass, icons, inputClass } from "./ui";

/** Weekday keys for the working-time schedule; individual days only (Monday … Sunday). */
export const DAY_KEYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export type ProjectDay = (typeof DAY_KEYS)[number];

/** One working-time window or break, attached to a single weekday. */
export interface ScheduleRow {
  id: string;
  day: ProjectDay;
  /** "HH:MM". */
  start: string;
  end: string;
}

/** Work types (§6A) — persisted on the backend since the admin integrations work. */
export const VALID_WORK_TYPES = new Set<string>(["wdvs", "painting", "renovation", "demolition", "other"]);

/** API weekday number (1 = Monday … 7 = Sunday) ↔ UI day key. */
const dayToKey = (day: number): ProjectDay => DAY_KEYS[Math.min(Math.max(day, 1), 7) - 1] ?? "monday";

export function scheduleRowsFrom(project: ProjectRow): { windows: ScheduleRow[]; breaks: ScheduleRow[] } {
  const rows = project.schedule?.schedule ?? [];
  return {
    windows: rows.filter((r) => r.kind === "window").map((r) => ({ id: `w${crypto.randomUUID()}`, day: dayToKey(r.day), start: r.start, end: r.end })),
    breaks: rows.filter((r) => r.kind === "break").map((r) => ({ id: `b${crypto.randomUUID()}`, day: dayToKey(r.day), start: r.start, end: r.end })),
  };
}

export interface ProjectFormValues {
  name: string;
  code: string;
  clientId: string;
  address: string;
  latitude: string;
  longitude: string;
  radius: string;
  status: ProjectStatus;
  accessInstructions: string;
  /**
   * Screenshot 218 additions (work type, pricing, dates, work-time schedule).
   * All of these are persisted on the backend since the admin integrations work
   * (docs/New-Admin-backend-integrations.md §6).
   */
  workType: ProjectWorkType | "";
  /** Numeric units count; persisted through the existing free-text `unit` column. */
  unitCount: string;
  pricePer: string;
  eurPerHour: string;
  startDate: string;
  endDate: string;
  reminderDate: string;
  timecalculation: boolean;
  windows: ScheduleRow[];
  breaks: ScheduleRow[];
  /** Marks the initial null values as loaded so the empty schedule binds correctly on first render. */
  _scheduleLoaded?: boolean;
}

export const emptyProjectValues = (): ProjectFormValues => ({
  name: "",
  code: "",
  clientId: "",
  address: "",
  latitude: "",
  longitude: "",
  radius: "100",
  status: "active",
  accessInstructions: "",
  workType: "",
  unitCount: "",
  pricePer: "",
  eurPerHour: "",
  startDate: "",
  endDate: "",
  reminderDate: "",
  timecalculation: false,
  windows: [{ id: "w0", day: "monday", start: "", end: "" }],
  breaks: [],
});

export function valuesFromProject(p: ProjectRow): ProjectFormValues {
  const { windows, breaks } = scheduleRowsFrom(p);
  return {
    name: p.name,
    code: p.code,
    clientId: p.client_id ?? "",
    address: p.address ?? "",
    latitude: p.latitude === null ? "" : String(p.latitude),
    longitude: p.longitude === null ? "" : String(p.longitude),
    radius: String(p.geofence_radius_m),
    status: p.status,
    accessInstructions: p.access_instructions ?? "",
    workType: p.work_type ?? "",
    unitCount: p.unit ?? "",
    pricePer: p.price_per === null || p.price_per === undefined ? "" : String(p.price_per),
    eurPerHour: p.eur_per_hour === null || p.eur_per_hour === undefined ? "" : String(p.eur_per_hour),
    startDate: p.start_date ?? "",
    endDate: p.end_date ?? "",
    reminderDate: p.reminder_date ?? "",
    timecalculation: p.schedule?.timecalculation ?? false,
    windows: windows.length > 0 ? windows : [{ id: `w${crypto.randomUUID()}`, day: "monday", start: "", end: "" }],
    breaks,
  };
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";

/**
 * 6-character project code, two letters followed by four digits (e.g. MP2876).
 * Generated silently on create — the code has no input; it surfaces in the
 * project overview modal and the QR share screen.
 */
export function generateProjectCode(): string {
  const letter = () => LETTERS[(Math.random() * 26) | 0];
  const digit = () => DIGITS[(Math.random() * 10) | 0];
  return `${letter()}${letter()}${digit()}${digit()}${digit()}${digit()}`;
}

/** Currency formatting for the live price calculation: dot as decimal separator. */
const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type Errors = Partial<Record<"name" | "location" | "radius" | "unitCount" | "pricePer" | "eurPerHour" | "endDate" | "schedule" | "submit", string>>;

export interface ProjectMemberRef {
  id: string;
  /** Raw user id for profile links; may differ from id when id carries a suffix. */
  userId?: string;
  name: string;
  avatarUrl?: string;
}

interface ProjectFormProps {
  initial: ProjectFormValues;
  /** When true, all inputs are disabled (view mode of an existing project). */
  readOnly?: boolean;
  submitLabel: string;
  onSubmit: (input: ProjectInput) => Promise<{ ok: true } | { ok: false; code: string }>;
}

const MIN_RADIUS = 25;
const MAX_RADIUS = 2000;

const toMinutes = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : 0;
};

function TimeFields({
  row,
  onChange,
  onRemove,
  removable,
  min,
  max,
  error,
}: {
  row: ScheduleRow;
  onChange: (patch: Partial<ScheduleRow>) => void;
  onRemove: () => void;
  removable: boolean;
  min?: string;
  max?: string;
  error?: string;
}) {
  const { dict } = useI18n();
  const t = dict.dashboard.projectForm;
  const isInvalid = Boolean(error);
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
        <input
          type="time"
          value={row.start}
          min={min}
          max={row.end || max}
          onChange={(e) => onChange({ start: e.target.value })}
          aria-label={t.schedule.timeStart}
          aria-invalid={isInvalid}
          className={`${inputClass} ${isInvalid ? "!border-loop-coral !ring-2 !ring-loop-coral/30 bg-loop-coral/10 text-loop-coral" : ""}`}
        />
        <input
          type="time"
          value={row.end}
          min={row.start || min}
          max={max}
          onChange={(e) => onChange({ end: e.target.value })}
          aria-label={t.schedule.timeEnd}
          aria-invalid={isInvalid}
          className={`${inputClass} ${isInvalid ? "!border-loop-coral !ring-2 !ring-loop-coral/30 bg-loop-coral/10 text-loop-coral" : ""}`}
        />
        {removable ? (
          <button
            type="button"
            onClick={onRemove}
            aria-label={dict.dashboard.ui.remove}
            title={dict.dashboard.ui.remove}
            className="admin-focus w-11 h-11 shrink-0 rounded-full bg-loop-cream-dim text-loop-coral hover:bg-loop-coral hover:text-white flex items-center justify-center transition cursor-pointer [&_svg]:w-4 [&_svg]:h-4"
          >
            {icons.trash}
          </button>
        ) : (
          <span className="w-11" aria-hidden />
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs font-semibold text-loop-coral flex items-center gap-1.5 px-1">
          <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

export function ProjectForm({
  initial,
  readOnly = false,
  submitLabel,
  onSubmit,
}: ProjectFormProps) {
  const { dict } = useI18n();
  const t = dict.dashboard.projectForm;
  /** Company work types (localStorage store, editable in the Job Titles modal). */
  const workTypeOptions = useAllWorkTypes();

  // New projects (empty code) get an auto-generated code on first mount. The code is
  // never shown or editable in the UI — it is only submitted silently to the backend.
  const [form, setForm] = useState<ProjectFormValues>(() =>
    initial.code.trim() ? initial : { ...initial, code: generateProjectCode() },
  );
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const update = <K extends keyof ProjectFormValues>(key: K, value: ProjectFormValues[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined, location: undefined, submit: undefined }));
  };

  const patchWindow = (id: string, patch: Partial<ScheduleRow>) =>
    setForm((prev) => ({ ...prev, windows: prev.windows.map((w) => (w.id === id ? { ...w, ...patch } : w)) }));
  /** The day check-chip (screenshot 218): enabling adds an empty time window; disabling drops all windows+breaks. */
  const toggleDay = (day: ProjectDay) => {
    setErrors((prev) => ({ ...prev, schedule: undefined }));
    setForm((prev) => {
      if (prev.windows.some((w) => w.day === day)) {
        return {
          ...prev,
          windows: prev.windows.filter((w) => w.day !== day),
          breaks: prev.breaks.filter((b) => b.day !== day),
        };
      }
      return { ...prev, windows: [...prev.windows, { id: `w${crypto.randomUUID()}`, day, start: "", end: "" }] };
    });
  };
  const addWindow = (day: ProjectDay) => {
    setErrors((prev) => ({ ...prev, schedule: undefined }));
    setForm((prev) => ({
      ...prev,
      windows: [...prev.windows, { id: `w${crypto.randomUUID()}`, day, start: "", end: "" }],
    }));
  };
  const removeWindow = (id: string) => {
    setErrors((prev) => ({ ...prev, schedule: undefined }));
    setForm((prev) => ({ ...prev, windows: prev.windows.filter((w) => w.id !== id) }));
  };

  const patchBreak = (id: string, patch: Partial<ScheduleRow>) =>
    setForm((prev) => ({ ...prev, breaks: prev.breaks.map((b) => (b.id === id ? { ...b, ...patch } : b)) }));
  const addBreak = (day: ProjectDay) => {
    setErrors((prev) => ({ ...prev, schedule: undefined }));
    setForm((prev) => ({
      ...prev,
      breaks: [...prev.breaks, { id: `b${crypto.randomUUID()}`, day, start: "", end: "" }],
    }));
  };
  const removeBreak = (id: string) => {
    setErrors((prev) => ({ ...prev, schedule: undefined }));
    setForm((prev) => ({ ...prev, breaks: prev.breaks.filter((b) => b.id !== id) }));
  };

  /** Worked hours from the schedule while time calculation is on (client-side only, no backend). */
  const computedHours = useMemo(() => {
    if (!form.timecalculation) return null;
    const windowMin = form.windows.reduce((sum, w) => sum + Math.max(0, toMinutes(w.end) - toMinutes(w.start)), 0);
    const breakMin = form.breaks.reduce((sum, b) => sum + Math.max(0, toMinutes(b.end) - toMinutes(b.start)), 0);
    if (windowMin === 0) return null;
    return Math.round(((windowMin - breakMin) / 60) * 10) / 10;
  }, [form.timecalculation, form.windows, form.breaks]);

  /** Live pricing calculation: units × (price per unit ÷ € per hour) = hours worked. */
  const livePrice = useMemo(() => {
    if (form.unitCount === "" || form.pricePer === "" || form.eurPerHour === "") return null;
    const unitCount = Number(form.unitCount.replace(",", "."));
    const pricePer = Number(form.pricePer.replace(",", "."));
    const eurPerHour = Number(form.eurPerHour.replace(",", "."));
    if (
      !Number.isFinite(unitCount) ||
      !Number.isFinite(pricePer) ||
      !Number.isFinite(eurPerHour) ||
      unitCount < 0 ||
      pricePer < 0 ||
      eurPerHour < 0
    ) {
      return null;
    }
    return {
      unitCount,
      pricePer,
      eurPerHour,
      // units × price ÷ euros-per-hour = hours
      total: eurPerHour > 0 ? Math.round((unitCount * (pricePer / eurPerHour)) * 100) / 100 : 0,
    };
  }, [form.unitCount, form.pricePer, form.eurPerHour]);

  const useCurrentLocation = () => {
    if (!("geolocation" in navigator)) {
      setLocationError(t.locationUnsupported);
      return;
    }
    setLocating(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        // ~1 cm precision; keeps the number inputs tidy.
        update("latitude", position.coords.latitude.toFixed(7));
        update("longitude", position.coords.longitude.toFixed(7));
        setLocating(false);
      },
      (err) => {
        setLocating(false);
        setLocationError(
          err.code === err.PERMISSION_DENIED ? t.locationDenied : err.code === err.TIMEOUT ? t.locationTimeout : t.locationUnavailable,
        );
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };

  const validate = (): Errors => {
    const next: Errors = {};
    if (!form.name.trim()) next.name = t.errors.nameRequired;
    // Valid coordinates are required for the project geofence.
    const lat = Number(form.latitude);
    const lng = Number(form.longitude);
    if (
      !form.latitude.trim() ||
      !form.longitude.trim() ||
      Number.isNaN(lat) ||
      lat < -90 ||
      lat > 90 ||
      Number.isNaN(lng) ||
      lng < -180 ||
      lng > 180 ||
      (lat === 0 && lng === 0)
    ) {
      next.location = t.errors.locationRequired;
    }
    const radius = Number(form.radius);
    if (!Number.isInteger(radius) || radius < MIN_RADIUS || radius > MAX_RADIUS) next.radius = t.errors.radius;

    if (form.timecalculation) {
      if (form.unitCount !== "" && !validateNonNegativeDecimal(form.unitCount, 2)) {
        next.unitCount = t.errors.priceInvalid || "Enter a valid non-negative amount with at most 2 decimal places.";
      }
      if (form.pricePer !== "" && !validateNonNegativeDecimal(form.pricePer, 2)) {
        next.pricePer = t.errors.priceInvalid || "Enter a valid non-negative amount with at most 2 decimal places.";
      }
      if (form.eurPerHour !== "" && !validateNonNegativeDecimal(form.eurPerHour, 2)) {
        next.eurPerHour = t.errors.priceInvalid || "Enter a valid non-negative amount with at most 2 decimal places.";
      }
    }
    if (form.startDate && form.endDate && !validateDateRange(form.startDate, form.endDate)) {
      next.endDate = t.errors.dateRangeInvalid || "End date must be on or after start date.";
    }

    const invalidWindow = form.windows.some((w) => w.start && w.end && toMinutes(w.end) <= toMinutes(w.start));
    const invalidBreak = form.breaks.some((b) => b.start && b.end && toMinutes(b.end) <= toMinutes(b.start));
    if (invalidWindow || invalidBreak) {
      next.schedule = t.errors.scheduleInvalid || "End time must be after start time.";
    }

    // Work windows on the same day must not overlap each other.
    if (!next.schedule) {
      const overlap = DAY_KEYS.some((day) => {
        const rows = form.windows
          .filter((w) => w.day === day && w.start && w.end)
          .map((w) => [toMinutes(w.start), toMinutes(w.end)])
          .sort((a, b) => a[0] - b[0]);
        return rows.some((row, i) => i > 0 && row[0] < rows[i - 1][1]);
      });
      if (overlap) {
        next.schedule = t.errors.scheduleOverlap || "Work time windows on the same day must not overlap.";
      }
    }

    // Validate breaks: each break must fall entirely within a work window on the same day.
    if (!next.schedule) {
      const breakOutOfWindow = form.breaks.some((b) => {
        if (!b.start || !b.end) return false;
        const dayWindows = form.windows.filter((w) => w.day === b.day && w.start && w.end);
        if (dayWindows.length === 0) return true; // break with no work window is unreasonable
        const bStart = toMinutes(b.start);
        const bEnd = toMinutes(b.end);
        return !dayWindows.some(
          (w) => bStart >= toMinutes(w.start) && bEnd <= toMinutes(w.end),
        );
      });
      if (breakOutOfWindow) {
        next.schedule =
          t.errors.breakOutOfWindow ||
          "Break must start after work begins and end before work ends.";
      }
    }

    return next;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const next = validate();
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setSaving(true);
    // Only fully entered rows go to the backend (§6D); times are Europe/Berlin local.
    const complete = (rows: ScheduleRow[]) =>
      rows
        .filter((r) => r.start !== "" && r.end !== "" && r.start !== r.end)
        .map((r) => ({ kind: (r.id.startsWith("b") ? "break" : "window") as "window" | "break", day: DAY_KEYS.indexOf(r.day) + 1, start: r.start, end: r.end }));
    const lat = Number(form.latitude);
    const lng = Number(form.longitude);
    if (
      !form.latitude.trim() ||
      !form.longitude.trim() ||
      Number.isNaN(lat) ||
      Number.isNaN(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180 ||
      (lat === 0 && lng === 0)
    ) {
      setSaving(false);
      setErrors({ location: t.errors.locationRequired });
      return;
    }

    const resolvedWorkType = form.workType
      ? VALID_WORK_TYPES.has(form.workType)
        ? (form.workType as ProjectWorkType)
        : "other"
      : null;

    const res = await onSubmit({
      name: form.name.trim(),
      code: form.code.trim(),
      clientId: form.clientId ? form.clientId : null,
      address: form.address.trim(),
      latitude: lat,
      longitude: lng,
      geofenceRadiusM: Number(form.radius),
      status: form.status,
      accessInstructions: form.accessInstructions.trim(),
      workType: resolvedWorkType,
      unit: form.timecalculation ? (form.unitCount.trim() || null) : null,
      pricePer: form.timecalculation && form.pricePer !== "" ? Number(form.pricePer.replace(",", ".")) : null,
      eurPerHour: form.timecalculation && form.eurPerHour !== "" ? Number(form.eurPerHour.replace(",", ".")) : null,
      startDate: form.startDate || null,
      endDate: form.endDate || null,
      reminderDate: form.reminderDate || null,
      timecalculation: form.timecalculation,
      schedule: [...complete(form.windows), ...complete(form.breaks)],
    });
    setSaving(false);
    if (!res.ok) setErrors({ submit: errorMessage(dict.errors, res.code) });
  };

  const hasCoords = form.latitude !== "" && form.longitude !== "";

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-6">
      <fieldset disabled={readOnly} className="space-y-6 min-w-0">
        <Card title={t.sections.general}>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label={t.name} error={errors.name} className="md:col-span-3">
              {(id) => (
                <input id={id} type="text" value={form.name} onChange={(e) => update("name", e.target.value)} maxLength={200} aria-invalid={!!errors.name} className={inputClass} />
              )}
            </Field>

            {/* Access instructions: optional; only shown when the stored project already has one. */}
            {Boolean(initial.accessInstructions.trim()) && (
              <Field label={t.accessInstructions} className="md:col-span-3">
                {(id) => (
                  <textarea
                    id={id}
                    rows={2}
                    value={form.accessInstructions}
                    onChange={(e) => update("accessInstructions", e.target.value)}
                    maxLength={1000}
                    className={inputClass}
                  />
                )}
              </Field>
            )}
          </div>
        </Card>

        <Card title={t.sections.geofence} description={t.geofenceHint}>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
            <Field label={t.address} className="md:col-span-2">
              {(id) => (
                <input id={id} type="text" value={form.address} onChange={(e) => update("address", e.target.value)} placeholder={t.addressPlaceholder} maxLength={500} className={inputClass} />
              )}
            </Field>
            <Field label={t.radius} hint={t.radiusHint} error={errors.radius}>
              {(id) => (
                <input id={id} type="number" min={MIN_RADIUS} max={MAX_RADIUS} step={1} value={form.radius} onChange={(e) => update("radius", e.target.value)} aria-invalid={!!errors.radius} className={inputClass} />
              )}
            </Field>
            <Field label={t.workType}>
              {(id) => (
                <select id={id} value={form.workType} onChange={(e) => update("workType", e.target.value as ProjectWorkType | "")} className={inputClass}>
                  <option value="">—</option>
                  {workTypeOptions.map((w) => (
                    <option key={w.value} value={w.value}>
                      {w.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>

            {/* Map placeholder until Google address API lands */}
            <div className="sm:col-span-2 md:col-span-4 mt-1">
              <div className="rounded-[28px] border-2 border-dashed border-loop-cream-dim bg-white/50 px-4 py-10 text-center">
                <p className="text-sm font-bold text-loop-ink-soft">Google API Address Wait</p>
              </div>
            </div>

            {!readOnly && (
              <div className="sm:col-span-2 md:col-span-4 flex flex-wrap items-center gap-3">
                <button type="button" onClick={useCurrentLocation} disabled={locating} className={buttonClass.secondary}>
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M12 21s-7-5.444-7-11a7 7 0 1114 0c0 5.556-7 11-7 11zm0-8.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z"
                    />
                  </svg>
                  {locating ? t.locating : t.useCurrentLocation}
                </button>
                {locationError && <p className="text-xs text-loop-coral">{locationError}</p>}
                {!locationError && errors.location && <p className="text-xs text-loop-coral">{errors.location}</p>}
                {hasCoords && (
                  <a
                    href={`https://www.openstreetmap.org/?mlat=${form.latitude}&mlon=${form.longitude}#map=17/${form.latitude}/${form.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block text-sm font-semibold text-loop-orange-deep hover:underline underline-offset-2"
                  >
                    {t.openMap} ↗
                  </a>
                )}
              </div>
            )}
          </div>
        </Card>

        <Card title={t.sections.dates}>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Field label={t.dates.startDate}>
              {(id) => (
                <input id={id} type="date" value={form.startDate} onChange={(e) => update("startDate", e.target.value)} className={inputClass} />
              )}
            </Field>
            <Field label={t.dates.endDate} error={errors.endDate}>
              {(id) => (
                <input id={id} type="date" value={form.endDate} onChange={(e) => update("endDate", e.target.value)} aria-invalid={!!errors.endDate} className={inputClass} />
              )}
            </Field>
            <Field label={t.dates.reminder} hint={t.dates.reminderHint}>
              {(id) => (
                <input id={id} type="date" value={form.reminderDate} onChange={(e) => update("reminderDate", e.target.value)} className={inputClass} />
              )}
            </Field>
          </div>
        </Card>

        <Card title={t.sections.schedule} description={t.schedule.hint}>
          {errors.schedule && (
            <p role="alert" className="text-xs font-semibold text-loop-coral mb-3 flex items-center gap-1.5">
              <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span>{errors.schedule}</span>
            </p>
          )}
          <div className="space-y-2.5">
            {DAY_KEYS.map((day) => {
              const dayWindows = form.windows.filter((w) => w.day === day);
              const dayBreaks = form.breaks.filter((b) => b.day === day);
              const enabled = dayWindows.length > 0;
              return (
                <div
                  key={day}
                  className={`rounded-3xl ring-1 p-4 ${enabled ? "ring-loop-orange bg-loop-orange/10" : "ring-loop-cream-dim bg-white/50"}`}
                >
                  <div className="flex items-center gap-3">
                    {/* Screenshot 218 check-button: blue square with a check when the day works. */}
                    {!readOnly && (
                      <button
                        type="button"
                        aria-pressed={enabled}
                        aria-label={t.schedule.days[day]}
                        title={t.schedule.days[day]}
                        onClick={() => toggleDay(day)}
                        className={`admin-focus w-11 h-11 shrink-0 rounded-2xl flex items-center justify-center transition cursor-pointer ${
                          enabled ? "bg-loop-green text-white shadow" : "bg-white border-2 border-loop-cream-dim text-transparent hover:border-loop-orange"
                        }`}
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                      </button>
                    )}
                    {readOnly && (
                      <span className={`w-11 h-11 shrink-0 rounded-2xl flex items-center justify-center ${enabled ? "bg-loop-green text-white" : "bg-loop-cream-dim/60 text-transparent"}`}>
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                      </span>
                    )}
                    <span className="loop-display text-lg">{t.schedule.days[day]}</span>
                  </div>

                  {enabled && (
                    <>
                      <div className="mt-3 space-y-2">
                        {dayWindows.map((w) => {
                          let windowError: string | undefined;
                          if (w.start && w.end && toMinutes(w.end) <= toMinutes(w.start)) {
                            windowError = t.errors.scheduleInvalid || "End time must be after start time.";
                          } else if (w.start && w.end) {
                            const wStart = toMinutes(w.start);
                            const wEnd = toMinutes(w.end);
                            const overlaps = dayWindows.some(
                              (ow) =>
                                ow.id !== w.id &&
                                ow.start &&
                                ow.end &&
                                toMinutes(ow.end) > toMinutes(ow.start) &&
                                Math.max(wStart, toMinutes(ow.start)) < Math.min(wEnd, toMinutes(ow.end)),
                            );
                            if (overlaps) {
                              windowError = t.errors.scheduleOverlap || "Work time windows on the same day must not overlap.";
                            }
                          }

                          return (
                            <TimeFields
                              key={w.id}
                              row={w}
                              onChange={(patch) => patchWindow(w.id, patch)}
                              onRemove={() => removeWindow(w.id)}
                              removable={dayWindows.length > 0}
                              error={windowError}
                            />
                          );
                        })}
                      </div>
                      {!readOnly && (
                        <button type="button" onClick={() => addWindow(day)} className={`${buttonClass.quiet} mt-2 !px-4`}>
                          {t.schedule.addTime}
                        </button>
                      )}

                      <p className="text-[11px] font-black uppercase tracking-[0.1em] text-loop-navy/60 mt-4 mb-2">{t.schedule.breaksTitle}</p>
                      {dayBreaks.length > 0 && (
                        <div className="space-y-2">
                          {dayBreaks.map((b) => {
                            const validWindows = dayWindows.filter(
                              (w) => w.start && w.end && toMinutes(w.end) > toMinutes(w.start),
                            );
                            const minBreak =
                              validWindows.length > 0
                                ? validWindows.reduce(
                                    (min, w) => (toMinutes(w.start) < toMinutes(min) ? w.start : min),
                                    validWindows[0].start,
                                  )
                                : undefined;
                            const maxBreak =
                              validWindows.length > 0
                                ? validWindows.reduce(
                                    (max, w) => (toMinutes(w.end) > toMinutes(max) ? w.end : max),
                                    validWindows[0].end,
                                  )
                                : undefined;

                            let breakError: string | undefined;
                            if (b.start && b.end && toMinutes(b.end) <= toMinutes(b.start)) {
                              breakError = t.errors.scheduleInvalid || "End time must be after start time.";
                            } else if (validWindows.length === 0 && (b.start || b.end)) {
                              breakError = t.errors.breakOutOfWindow || "Break must fall within a work time window.";
                            } else if (validWindows.length > 0) {
                              if (b.start && b.end) {
                                const bStart = toMinutes(b.start);
                                const bEnd = toMinutes(b.end);
                                const fits = validWindows.some(
                                  (w) => bStart >= toMinutes(w.start) && bEnd <= toMinutes(w.end),
                                );
                                if (!fits) {
                                  breakError = t.errors.breakOutOfWindow || "Break must fall within a work time window.";
                                }
                              } else if (b.start && !b.end) {
                                const bStart = toMinutes(b.start);
                                const startsIn = validWindows.some(
                                  (w) => bStart >= toMinutes(w.start) && bStart < toMinutes(w.end),
                                );
                                if (!startsIn) {
                                  breakError = t.errors.breakOutOfWindow || "Break must fall within a work time window.";
                                }
                              } else if (!b.start && b.end) {
                                const bEnd = toMinutes(b.end);
                                const endsIn = validWindows.some(
                                  (w) => bEnd > toMinutes(w.start) && bEnd <= toMinutes(w.end),
                                );
                                if (!endsIn) {
                                  breakError = t.errors.breakOutOfWindow || "Break must fall within a work time window.";
                                }
                              }
                            }

                            return (
                              <TimeFields
                                key={b.id}
                                row={b}
                                onChange={(patch) => patchBreak(b.id, patch)}
                                onRemove={() => removeBreak(b.id)}
                                removable
                                min={minBreak}
                                max={maxBreak}
                                error={breakError}
                              />
                            );
                          })}
                        </div>
                      )}
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => addBreak(day)}
                          disabled={!dayWindows.some((w) => w.start && w.end && toMinutes(w.end) > toMinutes(w.start))}
                          className={`${buttonClass.quiet} mt-2 !px-4 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:active:scale-100`}
                        >
                          {t.schedule.addBreak}
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>

        </Card>

        {/* Time calculation toggle: on top of the pricing form, controls whether pricing inputs and calculations display */}
        <div className="p-4 sm:p-5 rounded-[28px] bg-loop-navy shadow-[0_14px_36px_rgba(8,26,42,0.3)] flex items-center justify-between gap-4">
          <div>
            <span className="loop-display text-xl text-loop-cream">{t.schedule.timecalculation}</span>
            <p className="text-[13px] font-semibold text-loop-cream/70 mt-1">{t.sections.pricing}</p>
          </div>
          <Toggle checked={form.timecalculation} onChange={(v) => update("timecalculation", v)} label="" />
        </div>

        {form.timecalculation && (
          <Card title={t.sections.pricing} description={computedHours !== null ? `${t.pricing.hours}: ${computedHours}` : undefined}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field label={t.pricing.units} error={errors.unitCount}>
                {(id) => (
                  <input id={id} type="number" step="0.01" min={0} value={form.unitCount} onChange={(e) => update("unitCount", e.target.value)} aria-invalid={!!errors.unitCount} className={inputClass} />
                )}
              </Field>
              <Field label={t.pricing.pricePer} error={errors.pricePer}>
                {(id) => (
                  <input id={id} type="number" step="0.01" min={0} value={form.pricePer} onChange={(e) => update("pricePer", e.target.value)} aria-invalid={!!errors.pricePer} className={inputClass} />
                )}
              </Field>
              <Field label={t.pricing.eurPerHour} error={errors.eurPerHour}>
                {(id) => (
                  <input id={id} type="number" step="0.01" min={0} value={form.eurPerHour} onChange={(e) => update("eurPerHour", e.target.value)} aria-invalid={!!errors.eurPerHour} className={inputClass} />
                )}
              </Field>
            </div>
            {livePrice && (
              <div className="mt-4 p-4 rounded-3xl bg-loop-mustard">
                <p className="text-[11px] font-black uppercase tracking-[0.1em] text-loop-navy/60">{t.pricing.liveCalculation}</p>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-bold text-loop-navy">
                  <span>{money(livePrice.unitCount)}</span>
                  <span>{t.pricing.units}</span>
                  <span className="text-loop-ink-soft/70" aria-hidden>
                    ×
                  </span>
                  <span className="text-loop-ink-soft">(</span>
                  <span>{money(livePrice.pricePer)} €</span>
                  <span className="text-loop-ink-soft/70" aria-hidden>
                    ÷
                  </span>
                  <span>{money(livePrice.eurPerHour)} €/h</span>
                  <span className="text-loop-ink-soft">)</span>
                  <span className="text-loop-ink-soft/70" aria-hidden>
                    =
                  </span>
                  <span className="rounded-full bg-loop-navy px-3 py-1 font-black text-loop-cream">{money(livePrice.total)} h</span>
                </p>
              </div>
            )}
          </Card>
        )}
      </fieldset>

      {errors.submit && (
        <p role="alert" className="text-sm font-medium text-loop-coral flex items-center gap-1.5">
          <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span>{errors.submit}</span>
        </p>
      )}

      {!readOnly && (
        <div className="flex justify-end gap-3">
          <button type="submit" disabled={saving} className={`${buttonClass.primary} w-full sm:w-auto sm:min-w-48 py-3 flex items-center justify-center gap-2`}>
            {saving && (
              <svg className="animate-spin h-4 w-4 text-white" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
            )}
            <span>{submitLabel}</span>
          </button>
        </div>
      )}
    </form>
  );
}
