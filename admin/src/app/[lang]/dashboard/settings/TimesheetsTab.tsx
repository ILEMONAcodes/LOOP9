"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { TimesheetRow } from "@/lib/api/types";
import { finalizeTimesheetAction } from "@/lib/actions/workflow";
import { fetchJson } from "@/lib/usePolling";
import { Card, Pill, buttonClass, type Tone } from "../components/ui";

type Filter = "toFinalize" | "waiting" | "finalized" | "all";

const STATUS_TONE: Record<string, Tone> = {
  generated: "blue",
  employee_confirmed: "orange",
  finalized: "green",
  superseded: "gray",
};

/** Timesheet sign-off: employee confirms on the phone, a manager finalizes here. */
export function TimesheetsTab({ onSuccess, onError }: { onSuccess: (msg: string) => void; onError: (msg: string) => void }) {
  const { locale, dict } = useI18n();
  const t = dict.dashboard.settings.timesheets;
  const [rows, setRows] = useState<TimesheetRow[] | null>(null);
  const [filter, setFilter] = useState<Filter>("toFinalize");
  const [busy, setBusy] = useState<string | null>(null);
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const monthFmt = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" });

  const load = useCallback(
    () =>
      fetchJson<TimesheetRow[]>("/api/timesheets")
        .then(setRows)
        .catch((e: { code?: string }) => onError(errorMessage(dict.errors, e.code ?? "UNKNOWN"))),
    [dict.errors, onError],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const finalize = async (row: TimesheetRow) => {
    setBusy(row.id);
    const res = await finalizeTimesheetAction(row.id);
    setBusy(null);
    if (!res.ok) return onError(errorMessage(dict.errors, res.code));
    onSuccess(t.finalized);
    void load();
  };

  const groups: Record<Filter, (r: TimesheetRow) => boolean> = {
    toFinalize: (r) => r.status === "employee_confirmed",
    waiting: (r) => r.status === "generated",
    finalized: (r) => r.status === "finalized",
    all: () => true,
  };
  const list = (rows ?? []).filter(groups[filter]);
  const count = (f: Filter) => (rows ?? []).filter(groups[f]).length;
  const statuses = t.statuses as Record<string, string>;

  return (
    <Card title={t.title} description={t.description}>
      <div role="tablist" aria-label={t.title} className="mb-4 flex gap-1 p-1 rounded-xl bg-gray-100 overflow-x-auto no-scrollbar">
        {(["toFinalize", "waiting", "finalized", "all"] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={filter === key}
            onClick={() => setFilter(key)}
            className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${filter === key ? "bg-white shadow text-gray-900" : "text-gray-500"}`}
          >
            {t.filters[key]} <span className="text-gray-400">{count(key)}</span>
          </button>
        ))}
      </div>
      {rows === null ? (
        <p className="text-sm text-gray-500">{dict.common.loading}</p>
      ) : list.length === 0 ? (
        <p className="text-sm text-gray-500">{t.empty}</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {list.map((r) => (
            <li key={r.id} className="py-3 flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-sm">
                  {r.first_name} {r.last_name} · {monthFmt.format(new Date(`${String(r.period_month).slice(0, 7)}-01T00:00:00Z`))}
                  {r.revision > 1 && <span className="text-xs text-gray-400"> · {t.revision} {r.revision}</span>}
                </p>
                <p className="text-xs text-gray-500">
                  {r.finalized_at
                    ? `${t.finalizedAt} ${dateTime.format(new Date(r.finalized_at))}`
                    : r.employee_confirmed_at
                      ? `${t.confirmedAt} ${dateTime.format(new Date(r.employee_confirmed_at))}`
                      : r.generated_at
                        ? `${t.generatedAt} ${dateTime.format(new Date(r.generated_at))}`
                        : ""}
                </p>
              </div>
              <Pill tone={STATUS_TONE[r.status] ?? "gray"}>{statuses[r.status] ?? r.status}</Pill>
              {r.status === "employee_confirmed" && (
                <button type="button" disabled={busy !== null} onClick={() => finalize(r)} className={buttonClass.primary}>
                  {t.finalize}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
