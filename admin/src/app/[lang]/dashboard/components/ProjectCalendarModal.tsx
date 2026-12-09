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
              className="w-8 h-8 rounded-lg border border-gray-200 hover:bg-gray-100 flex items-center justify-center text-gray-600 transition cursor-pointer"
            >
              ‹
            </button>
            <span className="text-sm font-bold text-gray-900">
              {new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(viewDate)}
            </span>
            <button
              type="button"
              onClick={nextMonth}
              aria-label={t.nextMonth}
              className="w-8 h-8 rounded-lg border border-gray-200 hover:bg-gray-100 flex items-center justify-center text-gray-600 transition cursor-pointer"
            >
              ›
            </button>
          </div>

          {/* Calendar Grid */}
          <div className="rounded-2xl border border-gray-200 p-3 bg-white">
            <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-gray-400 mb-2">
              {weekdayHeaders(locale).map((w) => (
                <span key={w} className="py-1">
                  {w}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {calendarCells.map((cell, idx) => {
                let styling = "bg-white text-gray-400 hover:bg-gray-50 border border-gray-100";
                let label: string | null = null;

                if (cell.type === "start") {
                  styling = "bg-emerald-500 text-white font-bold shadow-sm";
                  label = t.startDay;
                } else if (cell.type === "today") {
                  styling = "bg-white text-gray-900 font-bold border border-[#3c6ee6]";
                } else if (cell.type === "before") {
                  styling = "text-gray-300";
                }

                const selected = cell.ymd === selectedYMD;

                return (
                  <button
                    key={`${cell.ymd}-${idx}`}
                    type="button"
                    onClick={() => setSelectedYMD(cell.ymd)}
                    title={cell.ymd}
                    className={`h-11 rounded-lg flex flex-col items-center justify-center transition text-xs relative cursor-pointer ${styling} ${
                      !cell.isCurrentMonth ? "opacity-30" : ""
                    } ${selected ? "ring-2 ring-[#3c6ee6] ring-offset-1" : ""}`}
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
          <div className="flex items-center justify-center gap-5 text-xs text-gray-600 pt-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-emerald-500" />
              {t.legendStart}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded border border-gray-300 bg-white" />
              {t.legendUnused}
            </span>
          </div>
        </div>

        {/* Right column: all requests, date shown on each card. */}
        <div className="w-full lg:w-72 shrink-0 flex flex-col gap-3">
          {/* Semi header: Requests */}
          <div>
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
              {t.requests}
            </p>
          </div>

          <div className="min-h-16 flex flex-col gap-1.5 max-h-72 overflow-y-auto no-scrollbar">
            {projectRequests.length === 0 ? (
              <p className="text-xs text-gray-400 border border-dashed border-gray-200 rounded-xl p-3">
                {t.empty}
              </p>
            ) : (
              projectRequests.map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl bg-gray-50 border border-gray-200 px-3 py-2"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[10px] font-bold uppercase tracking-wide rounded-md px-1.5 py-0.5 ${
                        r.type === "vacation"
                          ? "bg-orange-100 text-orange-700"
                          : r.type === "absence"
                            ? "bg-purple-100 text-purple-700"
                            : r.type === "materials"
                              ? "bg-blue-100 text-blue-700"
                              : "bg-gray-200 text-gray-700"
                      }`}
                    >
                      {t.types[r.type]}
                    </span>
                    <span className="text-[10px] font-semibold text-gray-500 tabular-nums whitespace-nowrap">
                      {formatDateDisplay(r.ymd, locale)}
                    </span>
                  </div>
                  {r.note && <p className="text-xs text-gray-700 mt-1 break-words">{r.note}</p>}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <button type="button" onClick={onClose} className={`${buttonClass.secondary} w-full mt-5`}>
        {ui.close}
      </button>
    </Modal>
  );
}
