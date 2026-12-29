"use client";

import React, { useMemo, useState } from "react";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import { startExportAction } from "@/lib/actions/time";
import { Modal, Avatar, Pill, buttonClass, useToast, type Tone } from "./ui";
import { EmployeeProfileModal, type EmployeeProfileRef } from "./EmployeeProfileModal";

/** One row of the member modal: who + an optional status pill. */
export interface ModalMember {
  id: string;
  name: string;
  tone?: Tone;
  statusLabel?: string;
  /** Public profile picture URL when the source provides one. */
  avatarUrl?: string;
  /** Saved address (§7); the inline field edits it via PATCH /users/:id. */
  address?: string | null;
  /** Raw user ID (for profile link); may differ from id when id has a suffix. */
  userId?: string;
}

const MONTHS = Array.from({ length: 12 }, (_, i) => i);

export const EMPLOYEE_PROJECTS_KEY = "timetracking_employee_projects";

export function getSavedEmployeeProjects(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(EMPLOYEE_PROJECTS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveEmployeeProject(memberKey: string, projectId: string) {
  if (typeof window === "undefined") return;
  try {
    const current = getSavedEmployeeProjects();
    const next = { ...current, [memberKey]: projectId };
    window.localStorage.setItem(EMPLOYEE_PROJECTS_KEY, JSON.stringify(next));
  } catch {}
}

/** Drops the employee→project assignment row entirely (profile remove action). */
export function removeEmployeeProject(memberKey: string) {
  if (typeof window === "undefined") return;
  try {
    const next = { ...getSavedEmployeeProjects() };
    delete next[memberKey];
    window.localStorage.setItem(EMPLOYEE_PROJECTS_KEY, JSON.stringify(next));
  } catch {}
}

/**
 * Lists the people behind one of the overview stat tiles (all / active /
 * inactive / vacation today / absent today) per screenshot 220: a Month/Year
 * toolbar with PDF and CSV export shortcuts plus card rows with an address
 * field (editing needs a backend endpoint — see the integration file).
 */
export function EmployeeStateModal({
  open,
  onClose,
  title,
  members,
  projects = [],
  showToolbar = false,
  onAssignProject,
  assignedProjects,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  members: ModalMember[];
  /** All projects for the assignment dropdown. */
  projects?: { id: string; name: string }[];
  showToolbar?: boolean;
  onAssignProject?: (memberId: string, projectId: string) => void;
  assignedProjects?: Record<string, string>;
}) {
  const { locale, dict } = useI18n();
  const t = dict.dashboard.members;
  const ui = dict.dashboard.ui;

  const now = new Date();
  const [month, setMonth] = useState(now.getMonth());
  const [year, setYear] = useState(now.getFullYear());
  const [queueing, setQueueing] = useState(false);
  /** Per-member selected project id; keyed by member key. Temporarily saved in frontend. */
  const [projectSelections, setProjectSelections] = useState<Record<string, string>>(() => {
    const saved = assignedProjects ?? {};
    const map: Record<string, string> = {};
    for (const m of members) {
      const key = m.userId ?? m.id;
      map[m.id] = saved[m.id] ?? saved[key] ?? "";
    }
    return map;
  });

  const handleSelectProject = (member: ModalMember, projectId: string) => {
    const key = member.userId ?? member.id;
    setProjectSelections((prev) => ({
      ...prev,
      [member.id]: projectId,
      [key]: projectId,
    }));
    onAssignProject?.(key, projectId);
  };
  const [savingProject] = useState<string | null>(null);
  const { toast, showSuccess, showError } = useToast();
  /** Click "View Profile" → the registered profile in its own modal (no navigation). */
  const [profileModal, setProfileModal] = useState<EmployeeProfileRef | null>(null);

  const period = useMemo(() => {
    const mm = String(month + 1).padStart(2, "0");
    return {
      periodStart: `${year}-${mm}-01`,
      periodEnd: `${year}-${mm}-${String(new Date(year, month + 1, 0).getDate()).padStart(2, "0")}`,
    };
  }, [month, year]);

  const queueExport = async (type: "timesheet_pdf" | "jobcost_csv") => {
    setQueueing(true);
    const res = await startExportAction({ type, ...period });
    setQueueing(false);
    if (!res.ok) return showError(errorMessage(dict.errors, res.code));
    showSuccess(t.exportQueued);
  };

  const yearOptions = Array.from({ length: 5 }, (_, i) => now.getFullYear() + 1 - i);

  return (
    <Modal open={open} onClose={onClose} title={title} closeLabel={ui.close} maxWidth="max-w-xl">
      {/* Toolbar (screenshot 220): month/year + report exports only for Employee div */}
      {showToolbar && (
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <select
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            aria-label={t.month}
            className="min-h-11 min-w-0 flex-[1_1_9.5rem] px-4 rounded-full bg-white border-2 border-loop-cream-dim text-sm font-bold text-loop-navy focus:outline-none focus:border-loop-orange focus:ring-4 focus:ring-loop-orange/20 cursor-pointer"
          >
            {MONTHS.map((m) => (
              <option key={m} value={m}>
                {new Intl.DateTimeFormat(locale, { month: "long" }).format(new Date(year, m, 1))}
              </option>
            ))}
          </select>
          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            aria-label={t.year}
            className="min-h-11 min-w-0 flex-[1_1_6rem] px-4 rounded-full bg-white border-2 border-loop-cream-dim text-sm font-bold text-loop-navy focus:outline-none focus:border-loop-orange focus:ring-4 focus:ring-loop-orange/20 cursor-pointer"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={queueing}
            onClick={() => void queueExport("timesheet_pdf")}
            className="admin-focus ml-auto min-h-11 inline-flex items-center gap-1.5 px-5 rounded-full bg-loop-coral hover:bg-[#a92f2f] text-white text-sm font-extrabold shadow transition active:scale-95 cursor-pointer disabled:opacity-50"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v12m0 0l-4-4m4 4l4-4M5 18v2h14v-2" />
            </svg>
            PDF
          </button>
          <button
            type="button"
            disabled={queueing}
            onClick={() => void queueExport("jobcost_csv")}
            className="admin-focus min-h-11 inline-flex items-center gap-1.5 px-5 rounded-full bg-loop-green hover:bg-[#0a6339] text-white text-sm font-extrabold shadow transition active:scale-95 cursor-pointer disabled:opacity-50"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v12m0 0l-4-4m4 4l4-4M5 18v2h14v-2" />
            </svg>
            CSV
          </button>
        </div>
      )}

      <p aria-live="polite" className="text-sm font-extrabold text-loop-ink-soft mb-4 tabular-nums">
        {members.length}
      </p>

      {members.length === 0 ? (
        <div className="py-14 px-6 text-center rounded-[28px] bg-white/50 border-2 border-dashed border-loop-cream-dim">
          <p className="text-sm font-bold text-loop-ink-soft">{dict.dashboard.members.empty}</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {members.map((member) => {
            // Every producer now carries the raw user id; no URL ever contains a suffix.
            const profileId = member.userId ?? member.id;
            return (
              <li key={member.id} className="bg-white/70 rounded-3xl ring-1 ring-loop-cream-dim p-3.5">
                <div className="flex items-center gap-3">
                  <Avatar name={member.name} src={member.avatarUrl} size={48} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-extrabold text-loop-navy truncate">{member.name}</p>
                    <button
                      type="button"
                      onClick={() =>
                        setProfileModal({
                          userId: profileId,
                          name: member.name,
                          avatarUrl: member.avatarUrl,
                        })
                      }
                      className="admin-focus inline-flex min-h-11 items-center rounded-full bg-loop-cream-dim px-3.5 text-[13px] font-extrabold text-loop-navy hover:bg-loop-sky transition cursor-pointer"
                    >
                      {t.viewProfile}
                    </button>
                  </div>
                  {member.tone && member.statusLabel && <Pill tone={member.tone}>{member.statusLabel}</Pill>}
                </div>
                {/* Project assignment dropdown — replaces the address text field. */}
                <div className="mt-2 flex items-center gap-2 sm:pl-[calc(48px+12px)]">
                  <select
                    value={projectSelections[member.id] ?? projectSelections[member.userId ?? ""] ?? ""}
                    onChange={(e) => handleSelectProject(member, e.target.value)}
                    disabled={savingProject !== null}
                    aria-label={t.assignProject}
                    className="min-w-0 flex-1 min-h-11 px-4 rounded-full bg-white border-2 border-loop-cream-dim text-sm font-bold text-loop-navy focus:outline-none focus:border-loop-orange cursor-pointer"
                  >
                    <option value="">
                      {t.projectsPlaceholder}
                    </option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <button type="button" onClick={onClose} className={`${buttonClass.quiet} w-full mt-5`}>
        {ui.cancel}
      </button>
      {toast}

      {/* Stacks on top of the member modal: the registered profile, info only. */}
      <EmployeeProfileModal open={!!profileModal} onClose={() => setProfileModal(null)} profile={profileModal} />
    </Modal>
  );
}
