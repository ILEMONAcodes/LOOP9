"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/context/I18nContext";
import type { ProjectRow } from "@/lib/api/types";
import { updateProjectAction } from "@/lib/actions/projects";
import { ProjectForm, valuesFromProject } from "./ProjectForm";
import { Modal, useToast } from "./ui";

/**
 * Edit-project dialog shared by the overview card and the project page:
 * the same screenshot-218 form, opened as a cancelable modal instead of an
 * edit mode. Submitting closes the dialog and refreshes the current screen.
 * Employees (current + former) live only in the overview modal.
 */
export function EditProjectModal({
  open,
  onClose,
  project,
}: {
  open: boolean;
  onClose: () => void;
  project: ProjectRow;
}) {
  const { dict } = useI18n();
  const router = useRouter();
  const t = dict.dashboard.projectForm;
  const ui = dict.dashboard.ui;
  const { showSuccess } = useToast();

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeLabel={ui.close}
      title={`${ui.edit} · ${project.name}`}
      maxWidth="max-w-2xl"
    >
      <div className="max-h-[calc(90dvh-8rem)] overflow-y-auto no-scrollbar -mx-1 px-1">
        {/* Remounting on open/version change discards unsaved edits and picks up saved values. */}
        <ProjectForm
          key={`${open}-${project.version}`}
          initial={valuesFromProject(project)}
          submitLabel={t.save}
          onSubmit={async (input) => {
            const res = await updateProjectAction(project.id, input);
            if (!res.ok) return res;
            onClose();
            showSuccess(t.saved);
            router.refresh();
            return { ok: true };
          }}
        />
      </div>
    </Modal>
  );
}
