"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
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
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = stripRef.current;
    const active = strip?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!strip || !active || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollTo({ left: active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2, behavior: "smooth" });
  }, [filter]);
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
      <div className="relative mb-5">
      <div ref={stripRef} role="tablist" aria-label={t.title} className="flex gap-1.5 p-1.5 rounded-full bg-loop-cream-dim overflow-x-auto no-scrollbar">
        {(["toFinalize", "waiting", "finalized", "all"] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={filter === key}
            onClick={() => setFilter(key)}
            className={`admin-focus shrink-0 min-h-11 px-4 rounded-full text-sm font-extrabold transition cursor-pointer ${filter === key ? "bg-loop-navy shadow text-loop-cream" : "text-loop-navy/60 hover:text-loop-navy"}`}
          >
            {t.filters[key]}{" "}
            <span className={`ml-1 rounded-full px-2 py-0.5 text-[11px] font-black tabular-nums ${filter === key ? "bg-loop-orange text-loop-navy" : "bg-loop-cream-dim text-loop-navy/60"}`}>
              {count(key)}
            </span>
          </button>
        ))}
      </div>
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-10 rounded-r-full bg-gradient-to-l from-loop-cream-dim to-transparent" />
      </div>
      {rows === null ? (
        <p className="py-10 text-center text-sm font-bold text-loop-ink-soft">{dict.common.loading}</p>
      ) : list.length === 0 ? (
        <p className="rounded-3xl border-2 border-dashed border-loop-cream-dim bg-white/50 px-6 py-10 text-center text-sm font-bold text-loop-ink-soft">{t.empty}</p>
      ) : (
        <ul className="space-y-2.5">
          {list.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-3xl bg-white/70 ring-1 ring-loop-cream-dim px-4 py-3.5">
              <div className="min-w-0 flex-1">
                <p className="font-extrabold text-[15px]">
                  {r.first_name} {r.last_name} · {monthFmt.format(new Date(`${String(r.period_month).slice(0, 7)}-01T00:00:00Z`))}
                  {r.revision > 1 && <span className="text-xs text-loop-ink-soft/70"> · {t.revision} {r.revision}</span>}
                </p>
                <p className="text-[13px] font-semibold text-loop-ink-soft mt-0.5">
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
                <button type="button" disabled={busy !== null} onClick={() => finalize(r)} className={buttonClass.success}>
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
