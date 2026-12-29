"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import type { TimesheetPayload, UserRow } from "@/lib/api/types";
import { getEmployeeAction, updateEmployeeAction } from "@/lib/actions/users";
import { errorMessage } from "@/lib/api/errors";
import { fetchJson } from "@/lib/usePolling";
import { Avatar, Modal, Toggle, icons, useToast } from "./ui";
import { EmployeeTimesheetPanel } from "./EmployeeTimesheetPanel";
import { EmployeeEditModal, type EmployeeProfileEditInput } from "./EmployeeEditModal";

export interface EmployeeProfileRef {
  userId: string;
  /** Known ahead of the fetch; keeps the header visible while loading. */
  name: string;
  avatarUrl?: string;
  /** Live-state ring color from the overview roster (absent elsewhere). */
  stateColor?: string;
}

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/** Screenshot label style: small underlined caption, plain value line. */
function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-loop-navy/55">{label}</dt>
      <dd className="text-[15px] font-bold text-loop-navy break-words mt-1">{value || "—"}</dd>
    </div>
  );
}

function ProjectPickerPopover({
  title,
  empty,
  projects,
  onPick,
}: {
  title: string;
  empty: string;
  projects: { id: string; name: string }[];
  onPick: (projectId: string) => void;
}) {
  return (
    <div className="absolute top-full left-0 z-20 mt-2 w-64 max-w-[80vw] rounded-3xl bg-white ring-1 ring-loop-cream-dim shadow-[0_20px_44px_rgba(8,26,42,0.28)] p-2 animate-fade-in">
      <p className="text-[11px] font-black uppercase tracking-[0.1em] text-loop-navy/60 px-3 pt-1.5 pb-1">{title}</p>
      {projects.length === 0 ? (
        <p className="text-xs text-loop-ink-soft/70 px-2 py-2">{empty}</p>
      ) : (
        <ul className="max-h-44 overflow-y-auto no-scrollbar">
          {projects.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onPick(p.id)}
                className="admin-focus w-full min-h-11 text-left px-3.5 rounded-full text-sm font-bold text-loop-ink-soft hover:bg-loop-sky hover:text-loop-navy transition truncate cursor-pointer"
              >
                {p.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function IdentitySkeleton() {
  return (
    <div className="mt-4 space-y-4" aria-busy="true">
      {[30, 24, 24, 24, 38].map((h, i) => (
        <div key={i} className="rounded-3xl bg-loop-cream-dim/70 animate-pulse" style={{ height: h }} />
      ))}
    </div>
  );
}

/**
 * The registered employee profile (GET /users/:id) in the screenshot-
 * employee-profile layout: left identity card (edit/move/remove-project actions,
 * screenshot-225 toggles, live-state ringed avatar, contact fields) and the
 * timesheet card to the right (legend carries the vacation balance). The
 * identity fetch stays independent of the month payload so the roster info
 * survives a timesheet failure.
 */
export function EmployeeProfileModal({
  open,
  onClose,
  profile,
  projects,
  assignedProjectIds,
  onMoveEmployee,
  onRemoveFromProject,
}: {
  open: boolean;
  onClose: () => void;
  profile: EmployeeProfileRef | null;
  /** Project list enabling the move/remove popovers (dashboard roster context). */
  projects?: { id: string; name: string }[];
  /** Project ids the open employee is assigned to, per the caller's map. */
  assignedProjectIds?: string[];
  onMoveEmployee?: (userId: string, projectId: string) => void;
  onRemoveFromProject?: (userId: string, projectId: string) => void;
}) {
  const { dict } = useI18n();
  const ts = dict.dashboard.employeeTimesheet;
  const pm = dict.dashboard.profileMenu;
  const ui = dict.dashboard.ui;
  const { toast, showSuccess, showError } = useToast();
  type LoadState = { userId: string; user: UserRow | null };
  const [state, setState] = useState<LoadState | null>(null);
  const [failed, setFailed] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  /** Bumped after edits/corrections so the timesheet payload re-fetches. */
  const [sheetReloadKey, setSheetReloadKey] = useState(0);

  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${pad(now.getMonth() + 1)}`);
  /** Keyed by profile so a stale month payload never leaks into another employee. */
  const [sheet, setSheet] = useState<{ userId: string; payload: TimesheetPayload | null } | null>(null);

  /** Async-only state changes: no synchronous setStates inside the effect. */
  const load = useCallback(() => {
    if (!profile) return;
    getEmployeeAction(profile.userId).then((res) => {
      setState(res.ok ? { userId: profile.userId, user: res.data } : { userId: profile.userId, user: null });
      if (!res.ok) setFailed(true);
    });
  }, [profile]);

  useEffect(() => {
    if (!open || !profile) return;
    if (state?.userId === profile.userId) return;
    load();
  }, [open, profile, state?.userId, load]);

  useEffect(() => {
    if (!open || !profile) return;
    const userId = profile.userId;
    let cancelled = false;
    fetchJson<TimesheetPayload>(`/api/employees/${userId}/timesheet?month=${month}`)
      .then((payload) => {
        if (!cancelled) setSheet({ userId, payload });
      })
      .catch(() => {
        if (!cancelled) setSheet({ userId, payload: null });
      });
    return () => {
      cancelled = true;
    };
  }, [open, profile, month, sheetReloadKey]);
  const reloadSheet = useCallback(() => setSheetReloadKey((k) => k + 1), []);

  const retry = () => {
    setFailed(false);
    setState(null);
    load();
  };

  const user = state && profile && state.userId === profile.userId ? state.user : null;
  const sheetPayload = profile && sheet?.userId === profile.userId ? sheet.payload : null;

  /** Popover state: which picker is open (move / remove); an invisible fixed
   *  layer closes them on any outside tap. */
  const [menu, setMenu] = useState<"move" | "remove" | null>(null);
  const moveTargets = (projects ?? []).filter((p) => !assignedProjectIds?.includes(p.id));
  const removeTargets = (projects ?? []).filter((p) => assignedProjectIds?.includes(p.id));

  if (!profile) return null;

  const name = profile.name;
  const ringColor = profile.stateColor ?? "#4b5563";
  const [firstWord, ...restWords] = name.split(" ");
  const firstName = user?.first_name ?? firstWord ?? "";
  const lastName = user?.last_name ?? restWords.join(" ");

  const pickMove = (projectId: string) => {
    setMenu(null);
    onMoveEmployee?.(profile.userId, projectId);
  };
  const pickRemove = (projectId: string) => {
    setMenu(null);
    onRemoveFromProject?.(profile.userId, projectId);
  };

  const saveProfile = async (input: EmployeeProfileEditInput) => {
    const res = await updateEmployeeAction(profile.userId, input);
    if (res.ok) {
      showSuccess(ts.editProfile.saved);
      // Both the identity card and the sheet (name/targets) must re-fetch.
      setState(null);
      reloadSheet();
    } else {
      showError(errorMessage(dict.errors, res.code));
    }
  };

  return (
    <Modal open={open} onClose={onClose} closeLabel={ui.close} title={name} maxWidth="max-w-6xl">
      {failed ? (
        <p className="py-12 px-6 text-center text-sm font-bold text-loop-coral bg-loop-coral/10 rounded-3xl">
          {dict.errors.UNKNOWN}
          <button type="button" onClick={retry} className="admin-focus mx-auto mt-4 flex min-h-11 items-center rounded-full bg-loop-orange px-5 font-extrabold text-loop-navy hover:bg-loop-mustard transition cursor-pointer">
            {dict.dashboard.members.retryFetch}
          </button>
        </p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4 sm:gap-5">
          {/* ===== Identity card (screenshot left) ===== */}
          <aside className="relative min-w-0 bg-white/70 rounded-[28px] ring-1 ring-loop-cream-dim shadow-[0_14px_36px_rgba(8,26,42,0.14)] p-4 sm:p-5 text-loop-navy self-start">
            {/* Action row per employee_controls.png: move (dark) + trash (red)
                rounded squares grouped left, edit (blue pencil) right. */}
            <div className="relative flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                {menu && (
                  <button type="button" aria-hidden tabIndex={-1} className="fixed inset-0 z-10 cursor-default" onClick={() => setMenu(null)} />
                )}
                {onMoveEmployee && (
                  <button
                    type="button"
                    title={pm.move}
                    aria-label={pm.move}
                    onClick={() => setMenu((m) => (m === "move" ? null : "move"))}
                    className="admin-focus relative z-20 w-11 h-11 rounded-full bg-loop-navy hover:bg-loop-sky hover:text-loop-navy text-loop-cream flex items-center justify-center shadow transition active:scale-95 cursor-pointer"
                  >
                    <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3 8h13m0 0-3-3m3 3-3 3" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M21 16H8m0 0 3-3m-3 3 3 3" />
                    </svg>
                  </button>
                )}
                {onRemoveFromProject && (
                  <button
                    type="button"
                    title={pm.remove}
                    aria-label={pm.remove}
                    onClick={() => setMenu((m) => (m === "remove" ? null : "remove"))}
                    className="admin-focus relative z-20 w-11 h-11 rounded-full bg-loop-coral hover:bg-[#a92f2f] text-white flex items-center justify-center shadow transition active:scale-95 cursor-pointer"
                  >
                    {icons.trash}
                  </button>
                )}
                {onMoveEmployee && menu === "move" && (
                  <ProjectPickerPopover title={pm.move} empty={pm.moveEmpty} projects={moveTargets} onPick={pickMove} />
                )}
                {onRemoveFromProject && menu === "remove" && (
                  <ProjectPickerPopover title={pm.remove} empty={pm.removeEmpty} projects={removeTargets} onPick={pickRemove} />
                )}
              </div>
              <button
                type="button"
                title={ts.actions.edit}
                aria-label={ts.actions.edit}
                disabled={!user}
                onClick={() => setEditOpen(true)}
                className="admin-focus relative z-20 w-11 h-11 rounded-full bg-loop-orange hover:bg-loop-mustard text-loop-navy flex items-center justify-center shadow transition active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                </svg>
              </button>
            </div>

            {/* Live-state ringed avatar, centered like the screenshot. */}
            <div className="flex justify-center mt-4">
              <span
                className="rounded-full p-1.5 flex items-center justify-center"
                style={{ border: `4px solid ${ringColor}`, boxShadow: `0 0 14px ${ringColor}55` }}
              >
                <Avatar name={name} src={user?.avatarUrl ?? profile.avatarUrl} size={76} />
              </span>
            </div>

            {/* Screenshot-225 toggles below the avatar: thin outline icon + blue
                switch, no text (mock, localStorage-backed). */}
            <div className="mt-5 flex flex-col gap-3.5">
              <span className="flex items-center gap-3.5">
                <svg className="w-[18px] h-[18px] text-loop-navy shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
                  <path strokeLinecap="round" d="M10.5 18.5h3" />
                </svg>
                <Toggle
                  checked={user?.mobile_enabled ?? user?.mobileEnabled ?? true}
                  onChange={async (checked) => {
                    if (!profile) return;
                    setState((prev) => (prev && prev.user ? { ...prev, user: { ...prev.user, mobile_enabled: checked, mobileEnabled: checked } } : prev));
                    const res = await updateEmployeeAction(profile.userId, { mobileEnabled: checked });
                    if (!res.ok) {
                      showError(errorMessage(dict.errors, res.code));
                      load();
                    }
                  }}
                  ariaLabel={pm.mobileToggle}
                />
              </span>
              <span className="flex items-center gap-3.5">
                <svg className="w-[18px] h-[18px] text-loop-navy shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 21s-7-5.5-7-11a7 7 0 0114 0c0 5.5-7 11-7 11z" />
                  <circle cx="12" cy="10" r="2.5" />
                </svg>
                <Toggle
                  checked={user?.location_verification_required ?? user?.locationVerification ?? true}
                  onChange={async (checked) => {
                    if (!profile) return;
                    setState((prev) => (prev && prev.user ? { ...prev, user: { ...prev.user, location_verification_required: checked, locationVerification: checked } } : prev));
                    const res = await updateEmployeeAction(profile.userId, { locationVerification: checked });
                    if (!res.ok) {
                      showError(errorMessage(dict.errors, res.code));
                      load();
                    }
                  }}
                  ariaLabel={pm.locationToggle}
                />
              </span>
            </div>

            {/* Contact fields, stacked per the screenshot. Vacation stays in the
                legend on the timesheet card. */}
            {user ? (
              <dl className="mt-5 space-y-2.5 [&>div]:rounded-3xl [&>div]:bg-loop-cream [&>div]:ring-1 [&>div]:ring-loop-cream-dim [&>div]:px-4 [&>div]:py-3">
                <Info label={ts.fields.firstName} value={firstName} />
                <Info label={ts.fields.lastName} value={lastName} />
                <Info label={ts.fields.phone} value={user.phone || ""} />
                <Info label={ts.fields.personalNumber} value={user.personnel_number || ""} />
                <Info label={dict.dashboard.employees.fields.address} value={user.address || ""} />
                <Info
                  label={pm.driverLicense}
                  value={
                    (user.driver_license ?? user.driverLicense)
                      ? pm.yes
                      : pm.no
                  }
                />
              </dl>
            ) : (
              <IdentitySkeleton />
            )}
          </aside>

          {/* ===== Timesheet card (screenshot right) ===== */}
          <div className="min-w-0">
            <EmployeeTimesheetPanel
              userId={profile.userId}
              payload={sheetPayload}
              loading={!sheetPayload}
              month={month}
              onMonthChange={setMonth}
              onReloadSheet={reloadSheet}
            />
          </div>
        </div>
      )}

      {user && (
        <EmployeeEditModal
          key={`${profile?.userId}-${user.version}-${editOpen}`}
          open={editOpen}
          onClose={() => setEditOpen(false)}
          user={user}
          onSave={saveProfile}
        />
      )}
      {toast}
    </Modal>
  );
}
