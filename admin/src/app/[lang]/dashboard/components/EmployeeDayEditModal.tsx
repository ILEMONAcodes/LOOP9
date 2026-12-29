"use client";

import { useState } from "react";
import { useI18n } from "@/context/I18nContext";
import type { TimeEntry } from "@/lib/api/types";
import { adjustTimeEntryAction, insertTimeSegmentAction, voidTimeEntryAction } from "@/lib/actions/time";
import { dateKey, timeOfDay, zonedToUtcIso } from "@/lib/time";
import { Field, Modal, Spinner, buttonClass, inputClass, interpolate } from "./ui";

/** One calendar-day row in a timesheet table; shared by the panel and the inspector. */
export interface DayRow {
  day: number;
  key: string;
  weekend: boolean;
  isToday: boolean;
  absence: "U" | "K" | "Ü" | "";
  absenceLabel: string;
  location: string;
  start: string;
  end: string;
  /** True while the last work entry is still running. */
  running: boolean;
  active: string;
  activeSeconds: number;
  inactiveSeconds?: number;
  inactive?: string;
  overtime: string;
  entries: TimeEntry[];
}

/** Reason-gated corrections for one day: adjust segment times, void a segment,
 *  or insert a work/travel segment into that day's shift. Render only while a
 *  row is open — mounting with the row re-seeds the form every time. */
export function EmployeeDayEditModal({
  row,
  tz,
  onClose,
  onChanged,
  onError,
}: {
  row: DayRow;
  tz: string;
  onClose: () => void;
  onChanged: (message: string) => void;
  onError: (code: string) => void;
}) {
  const { dict } = useI18n();
  const t = dict.dashboard.employeeTimesheet;
  const ui = dict.dashboard.ui;
  // Seeded once at mount — callers must render this modal conditionally per day.
  const [times, setTimes] = useState<Record<string, { start: string; end: string }>>(() =>
    Object.fromEntries(
      row.entries.map((e) => [
        e.id,
        { start: timeOfDay(e.startedAt, tz), end: e.endedAt ? timeOfDay(e.endedAt, tz) : "" },
      ]),
    ),
  );
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [segment, setSegment] = useState({ type: "work" as "work" | "travel", projectId: "", start: "", end: "" });

  const reasonOk = reason.trim().length >= 3;
  // Explains why the action buttons are disabled until a reason is typed.
  const lockedHint = reasonOk ? undefined : t.editDay.reasonHint;
  // Segments can only be added to a shift that exists that day (the backend needs its id).
  const shiftId = row.entries[0]?.shiftId;
  const projects = [...new Map(row.entries.filter((e) => e.projectId).map((e) => [e.projectId!, e.projectName ?? e.projectCode ?? "—"])).entries()];
  const segmentOk =
    !!shiftId && segment.start !== "" && segment.end !== "" && (segment.type !== "travel" || segment.projectId !== "");

  const insert = async () => {
    if (!shiftId) return;
    setBusy("insert");
    const startIso = zonedToUtcIso(row.key, segment.start, tz);
    let endIso = zonedToUtcIso(row.key, segment.end, tz);
    // An end before the start means the segment crossed midnight.
    if (endIso <= startIso) endIso = new Date(new Date(endIso).getTime() + 86_400_000).toISOString();
    const res = await insertTimeSegmentAction({
      shiftId,
      type: segment.type,
      projectId: segment.projectId || null,
      startedAt: startIso,
      endedAt: endIso,
      reason,
    });
    setBusy(null);
    if (res.ok) onChanged(t.editDay.inserted);
    else onError(res.code);
  };

  const save = async (e: TimeEntry) => {
    const v = times[e.id];
    setBusy(e.id);
    // An end earlier than the start means the shift crossed midnight.
    const startIso = zonedToUtcIso(dateKey(e.startedAt, tz), v.start, tz);
    let endIso: string | null = null;
    if (e.endedAt && v.end) {
      endIso = zonedToUtcIso(dateKey(e.endedAt, tz), v.end, tz);
    }
    const res = await adjustTimeEntryAction({ entryId: e.id, startedAt: startIso, endedAt: endIso, reason });
    setBusy(null);
    if (res.ok) onChanged(t.editDay.saved);
    else onError(res.code);
  };

  const voidEntry = async (e: TimeEntry) => {
    setBusy(e.id);
    const res = await voidTimeEntryAction(e.id, reason);
    setBusy(null);
    if (res.ok) onChanged(t.editDay.voided);
    else onError(res.code);
  };

  return (
    <Modal
      open
      onClose={onClose}
      closeLabel={ui.close}
      title={interpolate(t.editDay.title, { date: row.key })}
      maxWidth="max-w-2xl"
    >
      <div className="space-y-5">
        {/* Step 1: the reason unlocks every action below */}
        <Field
          label={t.editDay.reason}
          hint={t.editDay.reasonHint}
          error={reason.length > 0 && !reasonOk ? "Reason must be at least 3 characters." : undefined}
        >
          {(id) => (
            <input
              id={id}
              autoFocus
              value={reason}
              aria-invalid={reason.length > 0 && !reasonOk}
              onChange={(e) => setReason(e.target.value)}
              maxLength={1000}
              className={inputClass}
            />
          )}
        </Field>

        <ul className="space-y-3">
          {row.entries.map((e) => {
            const isBusy = busy === e.id;
            return (
              <li key={e.id} className="rounded-3xl bg-white/70 ring-1 ring-loop-cream-dim p-4 flex flex-wrap items-end gap-3">
                <div className="min-w-[120px] flex-1">
                  <p className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-loop-navy/55">{t.editDay.types[e.type]}</p>
                  <p className="text-[15px] font-extrabold truncate mt-0.5">{e.projectName ?? "—"}</p>
                </div>
                <label className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-loop-navy/60">
                  {t.table.start}
                  <input
                    type="time"
                    value={times[e.id]?.start ?? ""}
                    onChange={(ev) => setTimes({ ...times, [e.id]: { ...times[e.id], start: ev.target.value } })}
                    className={`${inputClass} mt-1 w-28`}
                  />
                </label>
                <label className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-loop-navy/60">
                  {t.table.end}
                  <input
                    type="time"
                    disabled={!e.endedAt}
                    value={times[e.id]?.end ?? ""}
                    onChange={(ev) => setTimes({ ...times, [e.id]: { ...times[e.id], end: ev.target.value } })}
                    className={`${inputClass} mt-1 w-28`}
                  />
                </label>
                <button
                  type="button"
                  title={lockedHint}
                  disabled={!reasonOk || busy !== null}
                  onClick={() => save(e)}
                  className={`${buttonClass.primary} inline-flex items-center gap-2`}
                >
                  {isBusy && <Spinner />}
                  {ui.save}
                </button>
                <button
                  type="button"
                  title={lockedHint}
                  disabled={!reasonOk || busy !== null}
                  onClick={() => voidEntry(e)}
                  className={buttonClass.danger}
                >
                  {t.editDay.void}
                </button>
              </li>
            );
          })}
        </ul>

        {shiftId && (
          <div className="rounded-[28px] border-2 border-dashed border-loop-mustard bg-loop-mustard/15 p-4 space-y-3">
            <p className="loop-display text-lg">{t.editDay.addSegment}</p>
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-loop-navy/60">
                {t.editDay.type}
                <select
                  value={segment.type}
                  onChange={(ev) => setSegment({ ...segment, type: ev.target.value as "work" | "travel" })}
                  className={`${inputClass} mt-1 w-32`}
                >
                  {(["work", "travel"] as const).map((type) => (
                    <option key={type} value={type}>
                      {t.editDay.types[type]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-semibold text-loop-ink-soft min-w-[140px] flex-1">
                {t.editDay.project}
                <select
                  value={segment.projectId}
                  onChange={(ev) => setSegment({ ...segment, projectId: ev.target.value })}
                  className={`${inputClass} mt-1`}
                >
                  <option value="">{segment.type === "travel" ? t.editDay.chooseProject : "—"}</option>
                  {projects.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-loop-navy/60">
                {t.table.start}
                <input type="time" value={segment.start} onChange={(ev) => setSegment({ ...segment, start: ev.target.value })} className={`${inputClass} mt-1 w-28`} />
              </label>
              <label className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-loop-navy/60">
                {t.table.end}
                <input type="time" value={segment.end} onChange={(ev) => setSegment({ ...segment, end: ev.target.value })} className={`${inputClass} mt-1 w-28`} />
              </label>
              <button
                type="button"
                title={lockedHint}
                disabled={!reasonOk || !segmentOk || busy !== null}
                onClick={insert}
                className={`${buttonClass.primary} inline-flex items-center gap-2`}
              >
                {busy === "insert" && <Spinner />}
                {dict.dashboard.ui.add}
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
