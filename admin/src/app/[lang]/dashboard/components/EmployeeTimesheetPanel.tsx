"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { ExportJob, LeaveCalendarItem, TimeEntry, TimesheetPayload } from "@/lib/api/types";
import { startTimesheetExportAction } from "@/lib/actions/time";
import { fetchJson } from "@/lib/usePolling";
import { dateKey, daysInMonth, formatDuration, timeOfDay } from "@/lib/time";
import { useToast } from "./ui";
import { EmployeeDayEditModal, type DayRow } from "./EmployeeDayEditModal";

/** Same code table as EmployeeTimesheetInspector (absence = peer-sanitized sick). */
const ABSENCE_CODE = { vacation: "U", sick: "K", overtime_compensation: "Ü", absence: "K" } as const;
const leaveLabel = (type: LeaveCalendarItem["type"], labels: Record<string, string>): string =>
  type === "absence" ? labels.sick : labels[type];
const ABSENCE_COLOR = {
  U: "text-[#8a5f10]",
  K: "text-loop-coral",
  Ü: "text-loop-green",
} as const;

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/** Big 00:00:00 clock: hours don't wrap at a day like formatDuration does. */
function hms(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

/**
 * The screenshot-employee-profile right card: elapsed time of the running shift,
 * legend with the vacation balance, month/year dropdowns with the PDF download
 * button, and the Tag/Abw./Arbeitsort/Start/Ende/Aktiv/Inaktiv/Überst. table.
 * Weekday rows with entries open the shared day-edit modal; weekends are
 * permanently locked. Payload/month live in the embedding modal; export and the
 * ticking timer here.
 */
export function EmployeeTimesheetPanel({
  userId,
  payload,
  loading,
  month,
  onMonthChange,
  onReloadSheet,
}: {
  userId: string;
  payload: TimesheetPayload | null;
  loading: boolean;
  month: string;
  onMonthChange: (month: string) => void;
  /** Re-fetches the sheet after a correction was saved in the day-edit modal. */
  onReloadSheet?: () => void;
}) {
  const { locale, dict } = useI18n();
  const t = dict.dashboard.employeeTimesheet;
  const { toast, showSuccess, showError } = useToast();
  const [exporting, setExporting] = useState(false);
  const [dayEdit, setDayEdit] = useState<DayRow | null>(null);
  // Seconds since epoch, seeded once per mount and advanced by the ticking
  // interval while a shift is open — keeps the render pure.
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  // Frozen render timestamp so per-row open durations stay stable until reload.
  const [capturedMs] = useState(() => Date.now());

  const running = useMemo(() => {
    if (!payload) return null;
    return payload.entries.find((e) => e.type !== "break" && !e.endedAt) ?? null;
  }, [payload]);

  // The big clock advances once per tick-second.
  const clock = useMemo(() => {
    if (!running) return "00:00:00";
    const startSec = Math.floor(new Date(running.startedAt).getTime() / 1000);
    return hms(Math.max(0, nowSec - startSec));
  }, [running, nowSec]);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, [running]);

  const rows: DayRow[] = useMemo(() => {
    if (!payload) return [];
    const tz = payload.timezone ?? "Europe/Berlin";
    const byDay = new Map<string, TimeEntry[]>();
    for (const e of payload.entries) {
      const k = dateKey(e.startedAt, tz);
      byDay.set(k, [...(byDay.get(k) ?? []), e]);
    }
    const leaveByDay = new Map(payload.leave.map((l) => [l.day.slice(0, 10), l]));
    const dailyTarget = (payload.user?.daily_target_minutes ?? 0) * 60;
    const seconds = (e: TimeEntry, atMs: number) =>
      e.durationSeconds ?? Math.max(0, Math.round((atMs - new Date(e.startedAt).getTime()) / 1000));
    const todayKey = dateKey(new Date(capturedMs).toISOString(), tz);

    return Array.from({ length: daysInMonth(payload.month) }, (_, i) => {
      const day = i + 1;
      const key = `${payload.month}-${pad(day)}`;
      const entries = (byDay.get(key) ?? []).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
      const worked = entries.filter((e) => e.type !== "break");
      const breaks = entries.filter((e) => e.type === "break");
      const activeSeconds = worked.reduce((s, e) => s + seconds(e, capturedMs), 0);
      const inactiveSeconds = breaks.reduce((s, e) => s + seconds(e, capturedMs), 0);
      const leave = leaveByDay.get(key);
      const locations = [...new Set(worked.map((e) => e.projectName || e.projectAddress || "").filter(Boolean))];
      const dow = new Date(`${key}T12:00:00Z`).getUTCDay();
      const last = worked.at(-1);

      return {
        day,
        key,
        weekend: dow === 0 || dow === 6,
        isToday: key === todayKey,
        absence: leave ? ABSENCE_CODE[leave.type] : "",
        absenceLabel: leave ? leaveLabel(leave.type, t.legendLabels) : "",
        location: locations.join(", ") || (leave ? leaveLabel(leave.type, t.legendLabels) : ""),
        start: worked[0] ? timeOfDay(worked[0].startedAt, tz) : "-",
        end: last ? (last.endedAt ? timeOfDay(last.endedAt, tz) : "…") : "-",
        running: Boolean(last && !last.endedAt && last.type !== "break"),
        activeSeconds,
        active: formatDuration(activeSeconds),
        inactiveSeconds,
        inactive: formatDuration(inactiveSeconds),
        overtime: activeSeconds > 0 && dailyTarget > 0 ? formatDuration(activeSeconds - dailyTarget, true) : "00:00",
        entries,
      };
    });
  }, [payload, capturedMs, t.legendLabels]);

  const totals = useMemo(
    () => ({
      active: formatDuration(rows.reduce((s, r) => s + r.activeSeconds, 0)),
      inactive: formatDuration(rows.reduce((s, r) => s + (r.inactiveSeconds ?? 0), 0)),
    }),
    [rows],
  );

  const years = useMemo(() => {
    const y = new Date().getFullYear();
    return [y - 3, y - 2, y - 1, y].map(String);
  }, []);
  const [selYear, selMonth] = month.split("-");
  const monthNames = useMemo(
    () => Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat(locale, { month: "long" }).format(new Date(2024, i, 1))),
    [locale],
  );
  const monthLabel = `${monthNames[Number(selMonth) - 1]} ${selYear}`;

  // Screenshot 226 legend: S.U yellow-green · F green · U amber · K magenta.
  // The U line carries the current vacation balance.
  const pm = dict.dashboard.profileMenu;
  const vacationBalance = payload?.balances.find((b) => b.type === "vacation");
  const fmtDays = (v: number | null | undefined) => (v === null || v === undefined ? "—" : String(Math.round(v * 10) / 10));
  const legend = [
    { text: t.legend.su, color: "#84ad0e" },
    { text: t.legend.f, color: "#4aad0e" },
    { text: t.legend.u, color: "#b58900", sub: vacationBalance ? `${pm.total}: ${fmtDays(vacationBalance.entitledDays)} · ${pm.remaining}: ${fmtDays(vacationBalance.availableDays)}` : undefined },
    { text: t.legend.k, color: "#c026d3" },
  ];

  const handleExport = async () => {
    setExporting(true);
    try {
      const start = await startTimesheetExportAction(userId, month);
      if (!start.ok) {
        showError(errorMessage(dict.errors, start.code));
        return;
      }
      showSuccess(monthLabel);
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const job = await fetchJson<ExportJob>(`/api/exports/${start.data.id}`);
        if (job.status === "succeeded") {
          // The download endpoint answers with a redirect to the signed file URL.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.href = `/api/exports/${start.data.id}/download`;
          return;
        }
        if (job.status === "failed" || job.status === "cancelled") {
          showError(errorMessage(dict.errors, job.error_code ?? "UNKNOWN"));
          return;
        }
      }
      showError(t.export.timeout);
    } catch (e) {
      showError(errorMessage(dict.errors, (e as { code?: string }).code ?? "UNKNOWN"));
    } finally {
      setExporting(false);
    }
  };

  return (
    <section
      className={`w-full min-w-0 bg-white/70 rounded-[28px] ring-1 ring-loop-cream-dim shadow-[0_14px_36px_rgba(8,26,42,0.14)] p-4 sm:p-6 text-loop-navy ${loading ? "opacity-60" : ""}`}
      aria-busy={loading}
    >
      {/* Shift clock · legend · month/year + download */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="loop-display text-5xl sm:text-6xl tabular-nums text-loop-navy" aria-live="off">
            {clock}
          </p>
        </div>

        <ul className="flex flex-col gap-1.5 text-[13px] font-bold rounded-3xl bg-loop-cream ring-1 ring-loop-cream-dim px-4 py-3">
          {legend.map((l) => (
            <li key={l.text} className="min-w-0">
              <span style={{ color: l.color }}>{l.text}</span>
              {l.sub && <span className="block text-loop-ink-soft font-medium">{l.sub}</span>}
            </li>
          ))}
        </ul>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={Number(selMonth)}
            onChange={(e) => onMonthChange(`${selYear}-${pad(Number(e.target.value))}`)}
            aria-label={t.selectMonth}
            className="min-h-11 rounded-full bg-loop-cream-dim text-loop-navy font-extrabold text-sm px-4 focus:outline-none focus-visible:ring-4 focus-visible:ring-loop-orange/40 cursor-pointer"
          >
            {monthNames.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
          <select
            value={selYear}
            onChange={(e) => onMonthChange(`${e.target.value}-${selMonth}`)}
            aria-label={t.selectYear}
            className="min-h-11 rounded-full bg-loop-cream-dim text-loop-navy font-extrabold text-sm px-4 focus:outline-none focus-visible:ring-4 focus-visible:ring-loop-orange/40 cursor-pointer"
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <button
            type="button"
            title={t.export.button}
            aria-label={t.export.button}
            disabled={exporting || !payload}
            onClick={handleExport}
            className="admin-focus inline-flex items-center justify-center w-11 h-11 rounded-full bg-loop-orange hover:bg-loop-mustard active:scale-95 text-loop-navy shadow transition cursor-pointer disabled:opacity-60 disabled:cursor-wait"
          >
            {exporting ? (
              <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
              </svg>
            ) : (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M7 10l5 5 5-5m-5 5V3" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {/* Screenshot: the selected month as an underlined line under the clock row. */}
      <p className="mt-3"><span className="inline-flex rounded-full bg-loop-navy px-4 py-1.5 text-sm font-extrabold text-loop-cream">{monthLabel}</span></p>

      {payload?.truncated && (
        <p className="mt-3 text-sm font-bold text-loop-navy bg-loop-mustard rounded-2xl px-4 py-3" role="status">
          {t.truncated}
        </p>
      )}

      {/* Phones: one card per day (the 8-column table needs a wide screen). */}
      <ul className="md:hidden mt-4 space-y-2" aria-label={`${t.title} – ${monthLabel}`}>
        {rows.map((row) => (
          <li
            key={row.key}
            aria-current={row.isToday ? "date" : undefined}
            className={`rounded-3xl ring-1 p-3.5 ${
              row.isToday
                ? "ring-2 ring-loop-orange bg-loop-mustard/20"
                : row.weekend
                  ? "ring-loop-cream-dim bg-loop-cream-dim/40 text-loop-ink-soft/70"
                  : "ring-loop-cream-dim bg-loop-cream"
            }`}
          >
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-loop-navy font-black text-loop-cream">{pad(row.day)}</span>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-loop-navy truncate">{row.location || "—"}</p>
                <p className="text-xs font-mono text-loop-ink-soft">
                  {row.start === "-" ? "–" : row.start} → {row.end === "-" ? "–" : row.end}
                </p>
              </div>
              {row.absence && (
                <span className={`font-bold text-xs ${ABSENCE_COLOR[row.absence]}`} title={row.absenceLabel || undefined}>
                  {row.absence}
                </span>
              )}
            </div>
            {(row.activeSeconds > 0 || (row.inactiveSeconds ?? 0) > 0) && (
              <p className="mt-1.5 pl-12 flex gap-3 text-xs font-mono">
                <span className="text-loop-green">{t.table.active}: {row.active}</span>
                <span className="text-loop-ink-soft">{row.inactive}</span>
                <span>{t.table.overtime}: {row.overtime}</span>
              </p>
            )}
          </li>
        ))}
      </ul>

      {/* Desktop: the pixel table from the screenshot with ruled columns.
          Fixed layout, no horizontal scroll — the location column flexes. */}
      <div className="hidden md:block mt-4">
        <table className="w-full table-fixed text-left text-sm border-collapse">
          <caption className="sr-only">{`${t.title} – ${monthLabel}`}</caption>
          <colgroup>
            <col className="w-12" />
            <col className="w-10" />
            <col />
            <col className="w-16" />
            <col className="w-16" />
            <col className="w-16" />
            <col className="w-16" />
            <col className="w-14" />
            <col className="w-7" />
          </colgroup>
          <thead>
            <tr className="bg-loop-navy text-loop-cream text-[11px] uppercase tracking-[0.08em]">
              <th scope="col" className="py-3 pl-3 pr-2 font-black rounded-l-full">{t.table.day}</th>
              <th scope="col" className="py-3 px-1 text-center font-black">{t.table.absence}</th>
              <th scope="col" className="py-3 px-2 font-black min-w-0">{t.table.location}</th>
              <th scope="col" className="py-3 px-1 text-center font-black">{t.table.start}</th>
              <th scope="col" className="py-3 px-1 text-center font-black">{t.table.end}</th>
              <th scope="col" className="py-3 px-1 text-center font-black">{t.table.active}</th>
              <th scope="col" className="py-3 px-1 text-center font-black">{t.table.inactive}</th>
              <th scope="col" className="py-3 px-1 text-center font-black">{t.table.overtime}</th>
              <th scope="col" className="border-r-0" aria-label={t.actions.edit} />
            </tr>
          </thead>
          <tbody className="divide-y-2 divide-loop-cream-dim/60 text-loop-navy text-[13px]">
            {rows.map((row) => (
              <tr
                key={row.key}
                aria-current={row.isToday ? "date" : undefined}
                className={row.isToday ? "bg-loop-mustard/25 font-semibold" : row.weekend ? "text-loop-ink-soft/70" : ""}
                style={
                  row.weekend
                    ? { backgroundImage: "repeating-linear-gradient(45deg, #faf3e7 0px, #faf3e7 7px, #f3e8d5 7px, #f3e8d5 14px)" }
                    : undefined
                }
              >
                <td className="py-2 pl-3 pr-2 font-extrabold">{pad(row.day)}</td>
                <td
                  title={row.absenceLabel || undefined}
                  className={`py-1.5 px-1 text-center ${row.absence ? `${ABSENCE_COLOR[row.absence]} font-bold` : ""}`}
                >
                  {row.absence || " "}
                </td>
                <td className="py-1.5 px-2 font-medium min-w-0">
                  <span className="block truncate" title={row.location || undefined}>
                    {row.location || ""}
                  </span>
                </td>
                <td className="py-1.5 px-1 text-center font-mono">{row.start === "-" ? "" : row.start}</td>
                <td className={`py-1.5 px-1 text-center font-mono ${row.end === "…" ? "animate-pulse" : ""}`}>
                  {row.end === "-" ? "" : row.end}
                </td>
                <td className="py-1.5 px-1 text-center font-mono text-loop-green">{row.activeSeconds > 0 ? row.active : ""}</td>
                <td className="py-1.5 px-1 text-center font-mono text-loop-ink-soft">{(row.inactiveSeconds ?? 0) > 0 ? row.inactive : ""}</td>
                <td className="py-1.5 px-1 text-center font-mono">{row.activeSeconds > 0 ? row.overtime : ""}</td>
                <td className="py-1.5 pr-1 text-center">
                  {!row.weekend && row.entries.length > 0 && (
                    <button
                      type="button"
                      title={t.actions.edit}
                      aria-label={t.actions.edit}
                      onClick={() => setDayEdit(row)}
                      className="admin-focus inline-flex h-9 w-9 items-center justify-center rounded-full bg-loop-cream-dim text-loop-navy hover:bg-loop-sky transition cursor-pointer"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                      </svg>
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-loop-navy/20 font-extrabold text-loop-navy text-sm">
              <td colSpan={3} className="py-2 px-2 text-right">
                {t.table.total}
              </td>
              <td />
              <td />
              <td className="py-2 px-1 text-center font-mono text-loop-green">{totals.active}</td>
              <td className="py-2 px-1 text-center font-mono text-loop-ink-soft">{totals.inactive}</td>
              <td />
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      {dayEdit && (
        <EmployeeDayEditModal
          row={dayEdit}
          tz={payload?.timezone ?? "Europe/Berlin"}
          onClose={() => setDayEdit(null)}
          onChanged={(msg) => {
            setDayEdit(null);
            showSuccess(msg);
            onReloadSheet?.();
          }}
          onError={(code) => showError(errorMessage(dict.errors, code))}
        />
      )}

      {toast}
    </section>
  );
}
