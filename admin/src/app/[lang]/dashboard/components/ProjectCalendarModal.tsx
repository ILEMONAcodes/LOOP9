"use client";

import React, { useMemo, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import type { ProjectRow } from "@/lib/api/types";
import type { ProjectRequest } from "@/lib/projectRequests";
import { Modal, buttonClass } from "./ui";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function toYMD(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseYMD(str: string): { year: number; month: number; day: number } | null {
  if (!str) return null;
  const parts = str.slice(0, 10).split("-").map(Number);
  if (parts.length === 3 && parts.every(Number.isFinite)) {
    return { year: parts[0], month: parts[1] - 1, day: parts[2] };
  }
  return null;
}

function formatDateDisplay(ymd: string, locale: string): string {
  const parsed = parseYMD(ymd);
  if (!parsed) return ymd;
  const d = new Date(parsed.year, parsed.month, parsed.day);
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(d);
}

function weekdayHeaders(locale: string): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  // 2024-01-01 is a Monday — matches the Monday-first grid order.
  return WEEKDAYS.map((_, i) => fmt.format(new Date(Date.UTC(2024, 0, 1 + i))));
}

export function ProjectCalendarModal({
  open,
  onClose,
  project,
  requests = [],
}: {
  open: boolean;
  onClose: () => void;
  project: ProjectRow;
  requests?: ProjectRequest[];
}) {
  const { locale, dict } = useI18n();
  const ui = dict.dashboard.ui;
  const t = dict.dashboard.calendarModal;

  const now = useMemo(() => new Date(), []);
  const todayYMD = useMemo(() => toYMD(now), [now]);

  // Project starting date: start_date if set, else created_at date
  const startYMD = useMemo(() => {
    if (project.start_date) return project.start_date;
    if (project.created_at) return project.created_at.slice(0, 10);
    return todayYMD;
  }, [project.start_date, project.created_at, todayYMD]);

  // Current view month/year
  const [viewDate, setViewDate] = useState<Date>(() => new Date(now.getFullYear(), now.getMonth(), 1));
  /** Selected day: highlights the clicked calendar cell (no longer drives the panel). */
  const [selectedYMD, setSelectedYMD] = useState(todayYMD);

  // Filter requests for this project
  const projectRequests = useMemo(
    () =>
      requests
        .filter((r) => r.projectId === project.id)
        .sort((a, b) => (a.ymd === b.ymd ? a.createdAt.localeCompare(b.createdAt) : a.ymd.localeCompare(b.ymd))),
    [requests, project.id],
  );

  const viewYear = viewDate.getFullYear();
  const viewMonth = viewDate.getMonth();

  const prevMonth = () => {
    setViewDate((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1));
  };
  const nextMonth = () => {
    setViewDate((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1));
  };

  // Calendar cells calculation
  const calendarCells = useMemo(() => {
    const firstDayOfMonth = new Date(viewYear, viewMonth, 1);
    const lastDayOfMonth = new Date(viewYear, viewMonth + 1, 0);

    const firstDayIndex = (firstDayOfMonth.getDay() + 6) % 7; // Monday = 0
    const totalDays = lastDayOfMonth.getDate();

    const cells: {
      day: number;
      ymd: string;
      isCurrentMonth: boolean;
      type: "start" | "future" | "before" | "today";
    }[] = [];

    // Prev month padding
    const prevMonthLastDate = new Date(viewYear, viewMonth, 0).getDate();
    for (let i = firstDayIndex - 1; i >= 0; i--) {
      const pDay = prevMonthLastDate - i;
      const d = new Date(viewYear, viewMonth - 1, pDay);
      const ymd = toYMD(d);
      cells.push({
        day: pDay,
        ymd,
        isCurrentMonth: false,
        type: ymd === startYMD ? "start" : ymd < startYMD ? "before" : ymd === todayYMD ? "today" : "future",
      });
    }

    // Current month
    for (let d = 1; d <= totalDays; d++) {
      const curDate = new Date(viewYear, viewMonth, d);
      const ymd = toYMD(curDate);
      let type: "start" | "future" | "before" | "today" = "future";
      if (ymd === startYMD) type = "start";
      else if (ymd < startYMD) type = "before";
      else if (ymd === todayYMD) type = "today";
      cells.push({ day: d, ymd, isCurrentMonth: true, type });
    }

    // Next month padding
    const remaining = (7 - (cells.length % 7)) % 7;
    for (let i = 1; i <= remaining; i++) {
      const nextDate = new Date(viewYear, viewMonth + 1, i);
      const ymd = toYMD(nextDate);
      cells.push({
        day: i,
        ymd,
        isCurrentMonth: false,
        type: ymd === startYMD ? "start" : ymd < startYMD ? "before" : ymd === todayYMD ? "today" : "future",
      });
    }

    return cells;
  }, [viewYear, viewMonth, startYMD, todayYMD]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeLabel={ui.close}
      title={project.name}
      maxWidth="max-w-4xl"
    >
      <div className="flex flex-col lg:flex-row gap-6">
        {/* Left column: month calendar — click a day to pick the request date. */}
        <div className="flex-1 min-w-0 space-y-4">
          {/* Month Navigation */}
          <div className="flex items-center justify-between px-1">
            <button
              type="button"
              onClick={prevMonth}
              aria-label={t.prevMonth}
              className="admin-focus w-11 h-11 rounded-full bg-loop-navy hover:bg-loop-orange hover:text-loop-navy text-loop-cream flex items-center justify-center transition cursor-pointer shadow"
            >
              ‹
            </button>
            <span className="loop-display text-2xl text-loop-navy">
              {new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(viewDate)}
            </span>
            <button
              type="button"
              onClick={nextMonth}
              aria-label={t.nextMonth}
              className="admin-focus w-11 h-11 rounded-full bg-loop-navy hover:bg-loop-orange hover:text-loop-navy text-loop-cream flex items-center justify-center transition cursor-pointer shadow"
            >
              ›
            </button>
          </div>

          {/* Calendar Grid */}
          <div className="rounded-[28px] ring-1 ring-loop-cream-dim p-4 bg-white/70">
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-black uppercase tracking-[0.1em] text-loop-navy/50 mb-2">
              {weekdayHeaders(locale).map((w) => (
                <span key={w} className="py-1">
                  {w}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {calendarCells.map((cell, idx) => {
                let styling = "bg-loop-cream text-loop-ink-soft hover:bg-loop-sky hover:text-loop-navy ring-1 ring-loop-cream-dim";
                let label: string | null = null;

                if (cell.type === "start") {
                  styling = "bg-loop-green text-white font-black shadow";
                  label = t.startDay;
                } else if (cell.type === "today") {
                  styling = "bg-loop-mustard text-loop-navy font-black ring-2 ring-loop-orange";
                } else if (cell.type === "before") {
                  styling = "text-loop-ink-soft/50";
                }

                const selected = cell.ymd === selectedYMD;

                return (
                  <button
                    key={`${cell.ymd}-${idx}`}
                    type="button"
                    onClick={() => setSelectedYMD(cell.ymd)}
                    title={cell.ymd}
                    className={`admin-focus h-11 rounded-2xl flex flex-col items-center justify-center transition text-[13px] font-bold relative cursor-pointer ${styling} ${
                      !cell.isCurrentMonth ? "opacity-30" : ""
                    } ${selected ? "ring-4 ring-loop-navy ring-offset-2 ring-offset-loop-cream" : ""}`}
                  >
                    <span className="leading-none">{cell.day}</span>
                    {label && (
                      <span className="text-[9px] font-bold uppercase tracking-tight mt-0.5 leading-none">
                        {label}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[13px] font-bold text-loop-ink-soft pt-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded-full bg-loop-green" />
              {t.legendStart}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded-full ring-1 ring-loop-cream-dim bg-loop-cream" />
              {t.legendUnused}
            </span>
          </div>
        </div>

        {/* Right column: all requests, date shown on each card. */}
        <div className="w-full lg:w-72 shrink-0 flex flex-col gap-3">
          {/* Semi header: Requests */}
          <div>
            <p className="loop-display text-xl text-loop-navy">{t.requests}</p>
          </div>

          <div className="min-h-16 flex flex-col gap-1.5 max-h-72 overflow-y-auto no-scrollbar">
            {projectRequests.length === 0 ? (
              <p className="text-sm font-bold text-loop-ink-soft border-2 border-dashed border-loop-cream-dim bg-white/50 rounded-3xl p-4 text-center">
                {t.empty}
              </p>
            ) : (
              projectRequests.map((r) => (
                <div
                  key={r.id}
                  className="rounded-3xl bg-white/70 ring-1 ring-loop-cream-dim px-4 py-3"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[11px] font-black uppercase tracking-[0.06em] rounded-full px-2.5 py-1 ${
                        r.type === "vacation"
                          ? "bg-loop-mustard text-loop-navy"
                          : r.type === "absence"
                            ? "bg-loop-coral text-white"
                            : r.type === "materials"
                              ? "bg-loop-sky text-loop-navy"
                              : "bg-loop-navy text-loop-cream"
                      }`}
                    >
                      {t.types[r.type]}
                    </span>
                    <span className="text-xs font-bold text-loop-ink-soft tabular-nums whitespace-nowrap">
                      {formatDateDisplay(r.ymd, locale)}
                    </span>
                  </div>
                  {r.note && <p className="text-sm font-medium text-loop-ink-soft mt-1.5 break-words">{r.note}</p>}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <button type="button" onClick={onClose} className={`${buttonClass.quiet} w-full mt-5`}>
        {ui.close}
      </button>
    </Modal>
  );
}
