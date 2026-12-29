"use client";

import React, { useState } from "react";
import { useI18n } from "@/context/I18nContext";
import { Modal, buttonClass } from "./ui";
import { EmployeeProfileModal, type EmployeeProfileRef } from "./EmployeeProfileModal";
import type { ModalMember } from "./EmployeeStateModal";

/** Screenshot 223 ("Dashboard card All"): the project's assigned employees as a
 *  photo grid, each circle bordered in its live state color (green active · red
 *  inactive · orange vacation · purple absent). Photos are draggable — drop them
 *  onto another project card to reassign; clicking one opens the profile. */
export function ProjectEmployeesModal({
  open,
  onClose,
  title,
  members,
  onDragStartEmployee,
  ghost = false,
  projects,
  assignments,
  onMoveEmployee,
  onRemoveFromProject,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  members: (ModalMember & { stateColor?: string })[];
  onDragStartEmployee?: (e: React.DragEvent, employeeId: string) => void;
  /** True while an employee photo is being dragged: the modal hides its pixels
   *  (the DOM stays) so the project cards behind it stay droppable. Owned by the
   *  OverviewView drag state, so no instance can get stuck holding it. */
  ghost?: boolean;
  /** Project wiring for the profile's move/remove popovers. */
  projects?: { id: string; name: string }[];
  assignments?: Record<string, string>;
  onMoveEmployee?: (userId: string, projectId: string) => void;
  onRemoveFromProject?: (userId: string, projectId: string) => void;
}) {
  const { dict } = useI18n();
  const tCard = dict.dashboard.projectCard;
  /** Stacks on top: clicking a photo opens the registered profile. */
  const [profileModal, setProfileModal] = useState<EmployeeProfileRef | null>(null);
  /** The assignment row for the open employee (single-entry list). */
  const assignedIds = profileModal
    ? [assignments?.[profileModal.userId]].filter((x): x is string => !!x)
    : undefined;

  return (
    <Modal open={open} onClose={onClose} closeLabel={dict.dashboard.ui.close} title={title} maxWidth="max-w-lg" passThrough ghost={ghost}>
      {members.length === 0 ? (
          <div className="py-14 px-6 text-center rounded-[28px] bg-white/50 border-2 border-dashed border-loop-cream-dim">
            <p className="text-sm font-bold text-loop-ink-soft">{tCard.noMembers}</p>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-x-8 gap-y-10">
            {members.map((member) => (
              <button
                key={member.id}
                type="button"
                draggable
                onDragStart={(e) => onDragStartEmployee?.(e, member.id)}
                onClick={() =>
                  setProfileModal({
                    userId: member.userId ?? member.id,
                    name: member.name,
                    avatarUrl: member.avatarUrl,
                    stateColor: member.stateColor,
                  })
                }
                className="flex flex-col items-center gap-2 group cursor-grab active:cursor-grabbing focus:outline-none"
              >
                <span
                  className="relative inline-flex shrink-0 items-center justify-center rounded-full overflow-hidden bg-loop-navy ring-4 ring-white/70 shadow-[0_12px_28px_rgba(8,26,42,0.25)] w-16 h-16 sm:w-20 sm:h-20 transition-transform group-hover:scale-105 group-focus-visible:ring-4 group-focus-visible:ring-loop-orange"
                  style={{ border: `3px solid ${member.stateColor ?? "#4b5563"}` }}
                >
                  {member.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={member.avatarUrl} alt={member.name} className="absolute inset-0 w-full h-full object-cover" />
                  ) : (
                    <span className="text-loop-cream text-lg font-black">
                      {member.name
                        .split(" ")
                        .map((p) => p[0])
                        .join("")
                        .slice(0, 2)
                        .toUpperCase()
                        || "?"}
                    </span>
                  )}
                </span>
                <span className="text-xs sm:text-[13px] font-extrabold text-loop-ink-soft text-center leading-tight max-w-24 truncate group-hover:text-loop-navy">
                  {member.name}
                </span>
              </button>
            ))}
          </div>
        )}

      <button type="button" onClick={onClose} className={`${buttonClass.quiet} w-full mt-8`}>
        {dict.dashboard.ui.close}
      </button>

      <EmployeeProfileModal
        open={!!profileModal}
        onClose={() => setProfileModal(null)}
        profile={profileModal}
        projects={projects}
        assignedProjectIds={assignedIds}
        onMoveEmployee={onMoveEmployee}
        onRemoveFromProject={onRemoveFromProject}
      />
    </Modal>
  );
}
