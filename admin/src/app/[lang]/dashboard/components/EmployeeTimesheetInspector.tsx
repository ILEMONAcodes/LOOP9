"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/context/I18nContext";
import { fetchJson } from "@/lib/usePolling";
import { errorMessage } from "@/lib/api/errors";
import type { ExportJob, LeaveBalance, LeaveCalendarItem, TimeEntry, TimesheetPayload, UserStatus } from "@/lib/api/types";
import { adjustLeaveBalanceAction } from "@/lib/actions/leave";
import {
  approveEmployeeAction,
  setEmployeeActiveAction,
  updateEmployeeAction,
} from "@/lib/actions/users";
import { startTimesheetExportAction } from "@/lib/actions/time";
import {
  dateKey,
  daysInMonth,
  formatDuration,
  timeOfDay,
} from "@/lib/time";
import { Avatar, ConfirmDialog, Field, Modal, Pill, Tone, Spinner, buttonClass, inputClass, interpolate, useToast } from "./ui";
import { EmployeeDayEditModal, type DayRow } from "./EmployeeDayEditModal";
import { EmployeeEditModal } from "./EmployeeEditModal";
import { useBadges, useMe } from "./Providers";
import { CostRatesModal } from "./CostRatesModal";

const STATUS_TONE: Record<UserStatus, Tone> = {
  active: "green",
  deactivated: "red",
  pending_approval: "orange",
  pending_verification: "orange",
  invited: "blue",
};

// "absence" is the peer-sanitized form of sick leave (leave.service.ts), so it renders with the same code/label.
const ABSENCE_CODE = { vacation: "U", sick: "K", overtime_compensation: "Ü", absence: "K" } as const;
const leaveLabel = (type: LeaveCalendarItem["type"], labels: Record<string, string>): string =>
  type === "absence" ? labels.sick : labels[type];
const ABSENCE_COLOR = {
  U: "text-[#8a5f10] font-black",
  K: "text-loop-coral font-black",
  Ü: "text-loop-green font-black",
} as const;

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/* ----------------------------- small UI helpers ---------------------------- */

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d={dir === "left" ? "M15 19l-7-7 7-7" : "M9 5l7 7-7 7"} />
    </svg>
  );
}

const navButtonClass =
  "w-10 h-10 rounded-xl bg-loop-cream-dim/70 hover:bg-loop-cream-dim active:scale-95 text-loop-navy flex items-center justify-center transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100";

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-3xl bg-loop-navy px-4 py-3.5 min-w-0">
      <p className="text-[11px] font-black uppercase tracking-[0.08em] text-loop-cream/60 truncate">{label}</p>
      <p className="loop-display text-2xl sm:text-3xl text-loop-cream mt-1 truncate">{value}</p>
    </div>
  );
}

function Info({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <dt className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-loop-navy/55">{label}</dt>
      <dd className="text-[15px] font-bold mt-1 break-words">{value}</dd>
    </div>
  );
}

function LeaveFigure({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl bg-loop-cream-dim/40 px-2 py-2 text-center min-w-0">
      <p className="text-base font-bold text-loop-navy">{value}</p>
      <p className="text-[11px] font-medium text-loop-ink-soft truncate">{label}</p>
    </div>
  );
}

function InspectorSkeleton() {
  return (
    <div className="w-full grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6" aria-busy="true">
      <div className="xl:col-span-3 bg-white/5 rounded-[24px] h-[420px] animate-pulse" />
      <div className="xl:col-span-9 bg-white/5 rounded-[24px] h-[640px] animate-pulse" />
    </div>
  );
}

/* --------------------------------- main view -------------------------------- */

export function EmployeeTimesheetInspector({ userId }: { userId: string }) {
  const { locale, dict } = useI18n();
  const router = useRouter();
  const { refreshBadges } = useBadges();
  const me = useMe();
  const { toast, showSuccess, showError } = useToast();
  const t = dict.dashboard.employeeTimesheet;
  const ui = dict.dashboard.ui;
  const accountStatuses = dict.dashboard.employees.accountStatuses;

  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const [month, setMonth] = useState(currentMonth);
  const [payload, setPayload] = useState<TimesheetPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  // Captured once so open entries show a stable running duration while rendering.
  const [nowMs] = useState(() => Date.now());

  const [editOpen, setEditOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [ratesOpen, setRatesOpen] = useState(false);
  const [confirmActive, setConfirmActive] = useState<null | boolean>(null);
  const [dayEdit, setDayEdit] = useState<DayRow | null>(null);
  const [exporting, setExporting] = useState(false);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;
    // Keep the previous month on screen (dimmed) while the next one loads.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    fetchJson<TimesheetPayload>(`/api/employees/${userId}/timesheet?month=${month}`)
      .then((p) => {
        if (cancelled) return;
        setPayload(p);
        setLoadError(null);
      })
      .catch((e: { code?: string }) => !cancelled && setLoadError(errorMessage(dict.errors, e.code ?? "UNKNOWN")))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [userId, month, reloadKey, dict.errors]);

  const tz = payload?.timezone ?? "Europe/Berlin";
  const user = payload?.user;
  const fullName = user ? `${user.first_name} ${user.last_name}` : "";

  const rows: DayRow[] = useMemo(() => {
    if (!payload) return [];
    const byDay = new Map<string, TimeEntry[]>();
    for (const e of payload.entries) {
      const k = dateKey(e.startedAt, tz);
      byDay.set(k, [...(byDay.get(k) ?? []), e]);
    }
    const leaveByDay = new Map(payload.leave.map((l) => [l.day.slice(0, 10), l]));
    const dailyTarget = (user?.daily_target_minutes ?? 0) * 60;
    const todayKey = dateKey(new Date(nowMs).toISOString(), tz);

    return Array.from({ length: daysInMonth(payload.month) }, (_, i) => {
      const day = i + 1;
      const key = `${payload.month}-${pad(day)}`;
      const entries = (byDay.get(key) ?? []).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
      const worked = entries.filter((e) => e.type !== "break");
      const seconds = (e: TimeEntry) =>
        e.durationSeconds ?? Math.max(0, Math.round((nowMs - new Date(e.startedAt).getTime()) / 1000));
      const active = worked.reduce((s, e) => s + seconds(e), 0);
      const leave = leaveByDay.get(key);
      const locations = [
        ...new Set(worked.map((e) => e.projectName || e.projectAddress || "").filter(Boolean)),
      ];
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
        running: !!last && !last.endedAt,
        active: formatDuration(active),
        activeSeconds: active,
        overtime: active > 0 && dailyTarget > 0 ? formatDuration(active - dailyTarget, true) : "00:00",
        entries,
      };
    });
  }, [payload, tz, nowMs, user?.daily_target_minutes, t.legendLabels]);

  const totals = useMemo(
    () => ({
      active: formatDuration(rows.reduce((s, r) => s + r.activeSeconds, 0)),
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

  const shiftMonth = (delta: number) => {
    const d = new Date(Number(selYear), Number(selMonth) - 1 + delta, 1);
    setMonth(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`);
  };
  const canGoPrev = !(selYear === years[0] && Number(selMonth) === 1);
  const canGoNext = !(selYear === years[years.length - 1] && Number(selMonth) === 12);

  const vacation = payload?.balances.find((b) => b.type === "vacation");
  const overtimeComp = payload?.balances.find((b) => b.type === "overtime_compensation");
  const vacationEntitled = Number(vacation?.entitledDays ?? 0);
  const vacationUsed = Number(vacation?.usedDays ?? 0);
  const vacationPct = vacationEntitled > 0 ? Math.min(100, Math.max(0, (vacationUsed / vacationEntitled) * 100)) : 0;

  const run = async (fn: () => Promise<{ ok: true } | { ok: false; code: string }>, successMsg: string) => {
    const res = await fn();
    if (!res.ok) {
      showError(errorMessage(dict.errors, res.code));
      return false;
    }
    showSuccess(successMsg);
    reload();
    router.refresh();
    refreshBadges();
    return true;
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const start = await startTimesheetExportAction(userId, month);
      if (!start.ok) {
        showError(errorMessage(dict.errors, start.code));
        return;
      }
      showSuccess(interpolate(t.export.started, { month: monthNames[Number(selMonth) - 1], year: selYear }));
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

  if (loadError && !payload) {
    return (
      <div className="bg-loop-cream rounded-[24px] p-8 text-center text-loop-ink-soft space-y-4" role="alert">
        <p>{loadError}</p>
        <button type="button" onClick={reload} className={buttonClass.primary}>
          {t.retry}
        </button>
      </div>
    );
  }
  if (!payload || !user) {
    return (
      <>
        <span className="sr-only" role="status">
          {dict.common.loading}
        </span>
        <InspectorSkeleton />
      </>
    );
  }

  const isDeactivated = user.status === "deactivated";
  const monthLabel = `${monthNames[Number(selMonth) - 1]} ${selYear}`;

  return (
    <div className="w-full grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6 animate-fade-in">
      {/* ===== Profile ===== */}
      <aside className="xl:col-span-3 bg-loop-cream rounded-[28px] ring-1 ring-loop-cream-dim shadow-[0_14px_36px_rgba(8,26,42,0.2)] p-6 sm:p-7 space-y-5 text-loop-navy self-start">
        <div className="flex items-center justify-between gap-2">
          <Pill tone={STATUS_TONE[user.status]}>{accountStatuses[user.status]}</Pill>
          <button
            type="button"
            onClick={() => setEditOpen(true)}
            title={t.actions.edit}
            aria-label={t.actions.edit}
            className="admin-focus w-11 h-11 rounded-full bg-loop-orange hover:bg-loop-mustard active:scale-95 text-loop-navy flex items-center justify-center shadow transition cursor-pointer"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
            </svg>
          </button>
        </div>

        <div className="flex items-center gap-4">
          <Avatar name={fullName} src={user.avatarUrl ?? undefined} size={72} />
          <div className="min-w-0">
            <p className="loop-display text-2xl leading-tight truncate">{fullName}</p>
            <p className="text-sm font-bold text-loop-ink-soft truncate mt-1">{dict.dashboard.employees.roles[user.role]}</p>
          </div>
        </div>

        {/* Contact */}
        <dl className="grid grid-cols-2 xl:grid-cols-1 gap-3 border-t-2 border-loop-cream-dim/70 pt-5 [&>div]:rounded-3xl [&>div]:bg-white/70 [&>div]:ring-1 [&>div]:ring-loop-cream-dim [&>div]:px-4 [&>div]:py-3">
          <Info className="col-span-2 xl:col-span-1" label={t.fields.email} value={user.email ?? "—"} />
          <Info label={t.fields.phone} value={user.phone ?? "—"} />
          <Info label={t.fields.personalNumber} value={user.personnel_number ?? "—"} />
        </dl>

        {/* Working time */}
        <dl className="grid grid-cols-2 xl:grid-cols-1 gap-3 border-t-2 border-loop-cream-dim/70 pt-5 [&>div]:rounded-3xl [&>div]:bg-white/70 [&>div]:ring-1 [&>div]:ring-loop-cream-dim [&>div]:px-4 [&>div]:py-3">
          <Info
            label={t.fields.dailyTarget}
            value={user.daily_target_minutes ? `${(user.daily_target_minutes / 60).toFixed(1)} ${t.fields.hours}` : "—"}
          />
          <Info
            label={t.fields.weeklyTarget}
            value={user.weekly_target_minutes ? `${(user.weekly_target_minutes / 60).toFixed(1)} ${t.fields.hours}` : "—"}
          />
          <Info
            className="col-span-2 xl:col-span-1"
            label={t.fields.lastLogin}
            value={
              user.last_login_at
                ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: tz }).format(new Date(user.last_login_at))
                : t.fields.never
            }
          />
        </dl>

        {/* Leave balances */}
        <div className="border-t-2 border-loop-cream-dim/70 pt-5 space-y-4">
          <div>
            <p className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-loop-navy/55">{t.fields.vacation}</p>
            <div
              className="mt-2.5 h-3.5 rounded-full bg-loop-cream-dim overflow-hidden"
              role="progressbar"
              aria-label={t.fields.vacation}
              aria-valuemin={0}
              aria-valuemax={vacationEntitled}
              aria-valuenow={vacationUsed}
            >
              <div className="h-full rounded-full bg-loop-orange transition-all" style={{ width: `${vacationPct}%` }} />
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-2">
              <LeaveFigure label={t.fields.entitled} value={vacation?.entitledDays ?? "—"} />
              <LeaveFigure label={t.fields.used} value={vacation?.usedDays ?? "—"} />
              <LeaveFigure label={t.fields.available} value={vacation?.availableDays ?? "—"} />
            </div>
          </div>
          {overtimeComp && (
            <div>
              <p className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-loop-navy/55">{t.fields.overtimeComp}</p>
              <div className="mt-2.5 grid grid-cols-3 gap-2">
                <LeaveFigure label={t.fields.available} value={overtimeComp.availableDays} />
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2.5 border-t-2 border-loop-cream-dim/70 pt-5">
          {me.role === "owner" && (
            <>
              <button type="button" className={buttonClass.secondary} onClick={() => setLeaveOpen(true)}>
                {t.leaveAdjust.button}
              </button>
              <button type="button" className={buttonClass.secondary} onClick={() => setRatesOpen(true)}>
                {t.costRates.button}
              </button>
            </>
          )}
          {user.status === "pending_approval" && (
            <button
              type="button"
              className={buttonClass.success}
              onClick={() => run(() => approveEmployeeAction(userId), t.actions.approved)}
            >
              {t.actions.approve}
            </button>
          )}
          {user.status === "active" && (
            <button type="button" className={buttonClass.danger} onClick={() => setConfirmActive(false)}>
              {t.actions.deactivate}
            </button>
          )}
          {isDeactivated && (
            <button type="button" className={buttonClass.success} onClick={() => setConfirmActive(true)}>
              {t.actions.reactivate}
            </button>
          )}
        </div>
      </aside>

      {/* ===== Timesheet ===== */}
      <section
        className={`xl:col-span-9 bg-loop-cream rounded-[28px] ring-1 ring-loop-cream-dim shadow-[0_14px_36px_rgba(8,26,42,0.2)] p-4 sm:p-8 md:overflow-x-auto no-scrollbar transition-opacity ${
          loading ? "opacity-60" : ""
        }`}
        aria-busy={loading}
      >
        <div className="md:min-w-[680px] space-y-5">
          {/* Month navigation + export */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className={navButtonClass}
                onClick={() => shiftMonth(-1)}
                disabled={!canGoPrev}
                aria-label={t.previousMonth}
                title={t.previousMonth}
              >
                <Chevron dir="left" />
              </button>
              <button
                type="button"
                className={navButtonClass}
                onClick={() => shiftMonth(1)}
                disabled={!canGoNext}
                aria-label={t.nextMonth}
                title={t.nextMonth}
              >
                <Chevron dir="right" />
              </button>
              <h2 className="ml-2 loop-display text-3xl sm:text-4xl text-loop-navy" aria-live="polite">
                {monthLabel}
              </h2>
              {loading && <Spinner className="w-4 h-4 ml-1 text-loop-ink-soft/70" />}
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
              {month !== currentMonth && (
                <button
                  type="button"
                  onClick={() => setMonth(currentMonth)}
                  className="admin-focus min-h-11 px-4 rounded-full text-sm font-extrabold text-loop-navy bg-loop-cream-dim hover:bg-loop-sky transition cursor-pointer"
                >
                  {t.thisMonth}
                </button>
              )}
              <select
                value={Number(selMonth)}
                onChange={(e) => setMonth(`${selYear}-${pad(Number(e.target.value))}`)}
                aria-label={t.selectMonth}
                className="bg-loop-cream-dim text-loop-navy font-extrabold text-sm rounded-full px-4 min-h-11 focus:outline-none focus-visible:ring-4 focus-visible:ring-loop-orange/40 cursor-pointer"
              >
                {monthNames.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                value={selYear}
                onChange={(e) => setMonth(`${e.target.value}-${selMonth}`)}
                aria-label={t.selectYear}
                className="bg-loop-cream-dim text-loop-navy font-extrabold text-sm rounded-full px-4 min-h-11 focus:outline-none focus-visible:ring-4 focus-visible:ring-loop-orange/40 cursor-pointer"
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
                disabled={exporting}
                onClick={handleExport}
                className="admin-focus inline-flex items-center gap-1.5 min-h-11 px-5 rounded-full bg-loop-coral hover:bg-[#a92f2f] active:scale-95 text-white text-sm font-extrabold shadow transition cursor-pointer disabled:opacity-60 disabled:cursor-wait"
              >
                {exporting ? (
                  <Spinner />
                ) : (
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M7 10l5 5 5-5m-5 5V3" />
                  </svg>
                )}
                {exporting ? t.export.preparing : "PDF"}
              </button>
            </div>
          </div>

          {/* Summary */}
          <div className="grid grid-cols-3 gap-3">
            <Stat label={t.summary.worked} value={payload.summary.workedFormatted} />
            <Stat label={t.summary.target} value={payload.summary.targetFormatted} />
            <Stat label={t.summary.workingDays} value={payload.summary.workingDays} />
          </div>

          {/* Legend (screenshot 226): S.U yellow-green · F green · U amber · K magenta */}
          <div className="flex flex-wrap gap-2 text-xs font-semibold">
            <span className="rounded-full bg-loop-green px-3.5 py-1.5 text-white">{t.legend.su}</span>
            <span className="rounded-full bg-loop-sky px-3.5 py-1.5 text-loop-navy">{t.legend.f}</span>
            <span className="rounded-full bg-loop-mustard px-3.5 py-1.5 text-loop-navy">{t.legend.u}</span>
            <span className="rounded-full bg-loop-coral px-3.5 py-1.5 text-white">{t.legend.k}</span>
          </div>

          {payload.truncated && (
            <p className="text-sm font-bold text-loop-navy bg-loop-mustard rounded-2xl px-4 py-3" role="status">
              {t.truncated}
            </p>
          )}

          {/* Phones: one card per day (the 9-column table needs a wide screen). */}
          <ul className="md:hidden space-y-2.5" aria-label={`${t.title} – ${monthLabel}`}>
            {rows.map((row) => {
              const editable = row.entries.length > 0;
              return (
                <li
                  key={row.key}
                  aria-current={row.isToday ? "date" : undefined}
                  className={`rounded-[28px] border p-3.5 ${
                    row.isToday
                      ? "border-loop-orange bg-loop-navy/[0.06]"
                      : row.weekend
                        ? "border-loop-cream-dim bg-loop-cream-dim/40 text-loop-ink-soft/70"
                        : "border-loop-cream-dim bg-loop-cream"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className="w-10 h-10 shrink-0 rounded-xl bg-loop-cream-dim/60 text-loop-navy font-bold flex items-center justify-center">
                      {pad(row.day)}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-loop-navy truncate">{row.location || "—"}</p>
                      <p className={`text-xs font-mono text-loop-ink-soft ${row.running ? "animate-pulse" : ""}`}>
                        {row.start || "–"} → {row.end || "–"}
                      </p>
                    </div>
                    {row.absence && (
                      <span
                        title={row.absenceLabel || undefined}
                        className={`px-2 py-1 rounded-lg bg-loop-cream-dim/40 text-xs font-bold ${ABSENCE_COLOR[row.absence]}`}
                      >
                        {row.absence}
                      </span>
                    )}
                    {editable && (
                      <button
                        type="button"
                        aria-label={`${t.table.edit} ${pad(row.day)}`}
                        onClick={() => setDayEdit(row)}
                        className="w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-xl text-loop-ink-soft hover:text-loop-orange-deep hover:bg-loop-cream-dim/60 transition cursor-pointer"
                      >
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                        </svg>
                      </button>
                    )}
                  </div>
                  {(editable || row.absence) && (
                    <dl className="mt-3 grid grid-cols-2 gap-2 text-center">
                      {[
                        [t.table.active, row.active, "text-loop-green"],
                        [t.table.overtime, row.overtime, "text-loop-navy"],
                      ].map(([label, value, tone]) => (
                        <div key={label} className="rounded-xl bg-loop-cream-dim/40 px-2 py-1.5 min-w-0">
                          <dt className="text-[11px] font-medium text-loop-ink-soft truncate">{label}</dt>
                          <dd className={`text-sm font-mono font-semibold ${tone}`}>{value || "–"}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </li>
              );
            })}
            <li className="rounded-3xl bg-loop-navy text-loop-cream p-4 flex items-center justify-between gap-3">
              <span className="text-sm font-semibold">{t.table.total}</span>
              <span className="flex gap-4 font-mono text-sm">
                <span className="font-black text-[#7be0ae]">{totals.active}</span>
              </span>
            </li>
          </ul>

          <table className="hidden md:table w-full text-left text-sm border-collapse">
            <caption className="sr-only">{`${t.title} – ${monthLabel}`}</caption>
            <thead>
              <tr className="bg-loop-navy text-loop-cream text-[11px] uppercase tracking-[0.08em]">
                <th scope="col" className="py-3 px-3 w-14 sticky left-0 bg-loop-navy font-black rounded-l-full">{t.table.day}</th>
                <th scope="col" className="py-3 px-3 w-16 font-black">{t.table.absence}</th>
                <th scope="col" className="py-3 px-4 font-black">{t.table.location}</th>
                <th scope="col" className="py-3 px-3 text-center w-20 font-black">{t.table.start}</th>
                <th scope="col" className="py-3 px-3 text-center w-20 font-black">{t.table.end}</th>
                <th scope="col" className="py-3 px-3 text-center w-20 font-black">{t.table.active}</th>
                <th scope="col" className="py-3 px-3 text-center w-20 font-black">{t.table.overtime}</th>
                <th scope="col" className="py-3 px-2 w-12 rounded-r-full">
                  <span className="sr-only">{t.table.edit}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y-2 divide-loop-cream-dim/60 text-loop-navy text-[13.5px]">
              {rows.map((row) => {
                const editable = row.entries.length > 0;
                return (
                  <tr
                    key={row.key}
                    aria-current={row.isToday ? "date" : undefined}
                    className={`group transition hover:bg-loop-cream-dim/40 ${
                      row.isToday ? "bg-loop-navy/[0.06]" : row.weekend ? "bg-loop-cream-dim/40 text-loop-ink-soft/70" : ""
                    }`}
                  >
                    <td
                      className={`py-2 px-3 font-semibold sticky left-0 ${
                        row.isToday ? "bg-loop-mustard/25 shadow-[inset_4px_0_0_#e85d26]" : row.weekend ? "bg-loop-cream-dim/40" : "bg-loop-cream"
                      }`}
                    >
                      {pad(row.day)}
                    </td>
                    <td
                      title={row.absenceLabel || undefined}
                      className={`py-2 px-3 text-center ${row.absence ? ABSENCE_COLOR[row.absence] : ""}`}
                    >
                      {row.absence || "-"}
                    </td>
                    <td
                      title={row.location || undefined}
                      className="py-2 px-4 font-medium truncate max-w-[200px]"
                    >
                      {row.location}
                    </td>
                    <td className="py-2 px-3 text-center font-mono">{row.start}</td>
                    <td className={`py-2 px-3 text-center font-mono ${row.running ? "animate-pulse" : ""}`}>
                      {row.end}
                    </td>
                    <td className="py-2 px-3 text-center font-mono font-medium text-loop-green">{row.active}</td>
                    <td className="py-2 px-3 text-center font-mono font-medium">{row.overtime}</td>
                    <td className="py-1 px-2 text-center">
                      {editable && (
                        <button
                          type="button"
                          aria-label={`${t.table.edit} ${pad(row.day)}`}
                          title={t.table.edit}
                          onClick={() => setDayEdit(row)}
                          className="admin-focus w-9 h-9 inline-flex items-center justify-center rounded-full bg-loop-cream-dim text-loop-navy hover:bg-loop-sky transition cursor-pointer"
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                          </svg>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-loop-navy/20 text-sm font-extrabold text-loop-navy">
                <td colSpan={5} className="py-2.5 px-4 text-right">
                  {t.table.total}
                </td>
                <td className="py-2.5 px-3 text-center font-mono text-loop-green">{totals.active}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <EmployeeEditModal
        key={`${user.id}-${user.version}-${editOpen}`}
        open={editOpen}
        onClose={() => setEditOpen(false)}
        user={user}
        onSave={async (input) => {
          const ok = await run(() => updateEmployeeAction(userId, input), t.editProfile.saved);
          if (ok) setEditOpen(false);
        }}
      />

      {me.role === "owner" && (
        <LeaveAdjustModal
          key={`leave-${leaveOpen}`}
          open={leaveOpen}
          defaultYear={Number(selYear)}
          onClose={() => setLeaveOpen(false)}
          onSave={async (input) => {
            const ok = await run(() => adjustLeaveBalanceAction(userId, input), t.leaveAdjust.saved);
            if (ok) setLeaveOpen(false);
          }}
        />
      )}

      {me.role === "owner" && ratesOpen && (
        <CostRatesModal
          userId={userId}
          name={fullName}
          onClose={() => setRatesOpen(false)}
          onSaved={showSuccess}
          onError={showError}
        />
      )}

      {dayEdit && (
        <EmployeeDayEditModal
          row={dayEdit}
          tz={tz}
          onClose={() => setDayEdit(null)}
          onChanged={(msg) => {
            setDayEdit(null);
            showSuccess(msg);
            reload();
          }}
          onError={(code) => showError(errorMessage(dict.errors, code))}
        />
      )}

      <ConfirmDialog
        open={confirmActive !== null}
        title={interpolate(confirmActive ? t.actions.confirmReactivate : t.actions.confirmDeactivate, { name: fullName })}
        body={confirmActive ? undefined : t.actions.deactivateHint}
        confirmLabel={confirmActive ? t.actions.reactivate : t.actions.deactivate}
        cancelLabel={ui.cancel}
        tone={confirmActive ? "primary" : "danger"}
        onCancel={() => setConfirmActive(null)}
        onConfirm={async () => {
          const active = confirmActive === true;
          setConfirmActive(null);
          await run(() => setEmployeeActiveAction(userId, active), active ? t.actions.reactivated : t.actions.deactivated);
        }}
      />
      {toast}
    </div>
  );
}

/* --------------------------------- modals ---------------------------------- */
function LeaveAdjustModal({
  open,
  defaultYear,
  onClose,
  onSave,
}: {
  open: boolean;
  defaultYear: number;
  onClose: () => void;
  onSave: (input: { type: LeaveBalance["type"]; year: number; days: number; note: string }) => Promise<void>;
}) {
  const { dict } = useI18n();
  const t = dict.dashboard.employeeTimesheet.leaveAdjust;
  const ui = dict.dashboard.ui;
  const [form, setForm] = useState({
    type: "vacation" as LeaveBalance["type"],
    year: String(defaultYear),
    days: "",
    note: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Balances are stored with one decimal (half days).
  const parsedDays = Math.round(Number(form.days.replace(",", ".")) * 10) / 10;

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
    if (!Number.isFinite(parsedDays) || parsedDays === 0) {
      nextErrors.days = "Please enter non-zero days (e.g. +5 or -2).";
    }
    if (!form.note.trim()) {
      nextErrors.note = "Please provide an adjustment note.";
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setSaving(true);
    await onSave({ type: form.type, year: Number(form.year), days: parsedDays, note: form.note.trim() });
    setSaving(false);
  };

  return (
    <Modal open={open} onClose={onClose} closeLabel={ui.close} title={t.title}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label={t.type}>
            {(id) => (
              <select
                id={id}
                value={form.type}
                onChange={(e) => update({ type: e.target.value as LeaveBalance["type"] })}
                className={inputClass}
              >
                <option value="vacation">{t.types.vacation}</option>
                <option value="overtime_compensation">{t.types.overtime_compensation}</option>
              </select>
            )}
          </Field>
          <Field label={t.year}>
            {(id) => (
              <input id={id} type="number" required min={2020} max={2100} value={form.year} onChange={(e) => update({ year: e.target.value })} className={inputClass} />
            )}
          </Field>
        </div>
        <Field label={t.days} hint={t.daysHint} error={errors.days}>
          {(id) => (
            <input
              id={id}
              required
              autoFocus
              inputMode="decimal"
              placeholder="+5"
              value={form.days}
              aria-invalid={Boolean(errors.days)}
              onChange={(e) => update({ days: e.target.value })}
              className={inputClass}
            />
          )}
        </Field>
        <Field label={t.note} error={errors.note}>
          {(id) => (
            <input
              id={id}
              required
              maxLength={500}
              placeholder={t.notePlaceholder}
              value={form.note}
              aria-invalid={Boolean(errors.note)}
              onChange={(e) => update({ note: e.target.value })}
              className={inputClass}
            />
          )}
        </Field>
        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className={`${buttonClass.quiet} flex-1`}>
            {ui.cancel}
          </button>
          <button type="submit" disabled={saving} className={`${buttonClass.primary} flex-1 inline-flex items-center justify-center gap-2`}>
            {saving && <Spinner />}
            {t.submit}
          </button>
        </div>
      </form>
    </Modal>
  );
}

