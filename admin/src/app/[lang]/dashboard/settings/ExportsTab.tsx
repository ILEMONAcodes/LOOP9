"use client";

import React, { useState } from "react";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { ExportJob, ExportStatus, ExportType } from "@/lib/api/types";
import { startExportAction } from "@/lib/actions/time";
import { usePolling } from "@/lib/usePolling";
import { useMe } from "../components/Providers";
import { Card, Field, Pill, Tone, buttonClass, inputClass } from "../components/ui";

const STATUS_TONE: Record<ExportStatus, Tone> = {
  queued: "gray",
  running: "blue",
  succeeded: "green",
  failed: "red",
  cancelled: "gray",
};

function monthBounds() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { start: iso(new Date(y, m, 1)), end: iso(new Date(y, m + 1, 0)) };
}

export function ExportsTab({ onError }: { onError: (msg: string) => void }) {
  const { locale, dict } = useI18n();
  const me = useMe();
  const t = dict.dashboard.settings.exports;
  const bounds = monthBounds();

  const [type, setType] = useState<ExportType>("jobcost_csv");
  const [start, setStart] = useState(bounds.start);
  const [end, setEnd] = useState(bounds.end);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [starting, setStarting] = useState(false);

  const { data: jobs, refresh } = usePolling<ExportJob[]>("/api/exports", 4000);
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  // DATEV exports are owner-only and the backend's DATEV adapter is still pending the format spec.
  const types: { key: ExportType; label: string; disabled?: boolean }[] = [
    { key: "jobcost_csv", label: t.types.jobcost_csv },
    { key: "datev_lodas", label: `${t.types.datev_lodas} (${t.notAvailable})`, disabled: true },
    { key: "datev_lug", label: `${t.types.datev_lug} (${t.notAvailable})`, disabled: true },
  ];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (start && end && start > end) {
      setErrors({ end: "End date must be on or after start date." });
      return;
    }
    setErrors({});
    setStarting(true);
    const res = await startExportAction({ type, periodStart: start, periodEnd: end });
    setStarting(false);
    if (!res.ok) {
      onError(errorMessage(dict.errors, res.code));
      return;
    }
    void refresh();
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
      <Card title={t.title} description={t.description} className="lg:col-span-2">
        <form onSubmit={submit} noValidate className="space-y-4">
          <Field label={t.type}>
            {(id) => (
              <select id={id} value={type} onChange={(e) => setType(e.target.value as ExportType)} className={inputClass}>
                {types.map((o) => (
                  <option key={o.key} value={o.key} disabled={o.disabled || (o.key.startsWith("datev") && me.role !== "owner")}>
                    {o.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-3">
            <Field label={t.from}>
              {(id) => (
                <input
                  id={id}
                  type="date"
                  required
                  value={start}
                  max={end}
                  onChange={(e) => {
                    setStart(e.target.value);
                    if (errors.end) setErrors({});
                  }}
                  className={inputClass}
                />
              )}
            </Field>
            <Field label={t.to} error={errors.end}>
              {(id) => (
                <input
                  id={id}
                  type="date"
                  required
                  value={end}
                  min={start}
                  aria-invalid={Boolean(errors.end)}
                  onChange={(e) => {
                    setEnd(e.target.value);
                    if (errors.end) setErrors({});
                  }}
                  className={inputClass}
                />
              )}
            </Field>
          </div>
          <button type="submit" disabled={starting} className={`${buttonClass.primary} w-full py-3 flex items-center justify-center gap-2`}>
            {starting && (
              <svg className="animate-spin h-4 w-4 text-white" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
            )}
            <span>{t.start}</span>
          </button>
        </form>
      </Card>

      <Card title={t.history} className="lg:col-span-3">
        {jobs === null ? (
          <p className="py-10 text-center text-sm font-bold text-loop-ink-soft">{dict.common.loading}</p>
        ) : jobs.length === 0 ? (
          <p className="rounded-3xl border-2 border-dashed border-loop-cream-dim bg-white/50 px-6 py-10 text-center text-sm font-bold text-loop-ink-soft">{t.empty}</p>
        ) : (
          <ul className="space-y-2.5">
            {jobs.map((job) => (
              <li key={job.id} className="flex flex-wrap items-start gap-3 rounded-3xl bg-white/70 ring-1 ring-loop-cream-dim px-4 py-3.5">
                <div className="flex-1 min-w-0">
                  <p className="text-[15px] font-extrabold">
                    {t.types[job.type]} · {job.period.start} – {job.period.end}
                  </p>
                  <p className="text-[13px] font-semibold text-loop-ink-soft/80 mt-0.5">{dateTime.format(new Date(job.created_at))}</p>
                  {job.error_code && <p className="mt-2 rounded-2xl bg-loop-coral/10 px-3 py-2 text-[13px] font-bold text-loop-coral">{errorMessage(dict.errors, job.error_code, job.error_code)}</p>}
                  {job.warnings?.length > 0 && (
                    <p className="mt-2 rounded-2xl bg-loop-mustard/30 px-3 py-2 text-[13px] font-bold text-loop-navy">{job.warnings.map((w) => t.warnings[w as keyof typeof t.warnings] ?? w).join(" · ")}</p>
                  )}
                </div>
                <Pill tone={STATUS_TONE[job.status]}>{t.statuses[job.status]}</Pill>
                {job.status === "succeeded" && (
                  <a href={`/api/exports/${job.id}/download`} className={`${buttonClass.secondary} !px-4`}>
                    {t.download}
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
