"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { ClientRow, ProjectRow } from "@/lib/api/types";
import { deleteProjectAction } from "@/lib/actions/projects";
import { scheduleRowsFrom, DAY_KEYS, type ProjectMemberRef } from "./ProjectForm";
import { EditProjectModal } from "./EditProjectModal";
import { ProjectQR, projectDeepLink } from "./ProjectQR";
import { Avatar, Card, ConfirmDialog, Modal, Pill, buttonClass, icons, useToast } from "./ui";

/** One label/value row inside the read-only overview. */
function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-loop-navy/55">{label}</dt>
      <dd className="text-[15px] font-extrabold truncate mt-1">{value ?? "—"}</dd>
    </div>
  );
}

/**
 * ISO date or timestamp ("2026-03-15", "2026-03-15T00:00:00.000Z") → locale date string
 * without the time part, e.g. "Mar 15, 2026". Formatted as UTC so the calendar day
 * never shifts; unparseable values pass through unchanged.
 */
function prettyDate(value: string | null, locale: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

/** "13:45" (HH:MM stored) → locale 12h clock, e.g. "1:45 PM" / "13:45" for 24h locales. */
function prettyTime(hhmm: string, locale: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(d);
}

/**
 * Project overview in a cancelable modal (opened from an overview project card):
 * every screenshot-218 edit-tab field rendered read-only, plus the employees
 * (current + former) and the share QR code. Edit stacks the screenshot-218 form
 * modal on top, Delete confirms. Chat lives only on the project-card buttons and
 * tasks open as their own modal from the To-Dos button. No dedicated page.
 */
export function ProjectOverviewModal({
  open,
  onClose,
  project,
  clients,
  members,
  formerMembers,
  badgeCounts,
}: {
  open: boolean;
  onClose: () => void;
  project: ProjectRow;
  clients: ClientRow[];
  members: ProjectMemberRef[];
  /** Former employees (ended assignments, §6E). */
  formerMembers?: ProjectMemberRef[];
  badgeCounts?: [number, number, number, number];
}) {
  const { locale, dict } = useI18n();
  const router = useRouter();
  const t = dict.dashboard.projectForm;
  const tCard = dict.dashboard.projectCard;
  const tBadges = dict.dashboard.filterBadges;
  const ui = dict.dashboard.ui;
  const { showSuccess, showError } = useToast();

  const [isEditOpen, setIsEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const client = clients.find((c) => c.id === project.client_id);
  const { windows, breaks } = scheduleRowsFrom(project);

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        closeLabel={ui.close}
        title={project.name}
        maxWidth="max-w-3xl"
      >
        <div className="max-h-[calc(90dvh-8rem)] overflow-y-auto no-scrollbar -mx-1 px-1 space-y-5">
          {/* Header: status pill + address + edit entry (chat lives only on the project card) */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <Pill tone={project.status === "active" ? "green" : project.status === "planned" ? "orange" : project.status === "completed" ? "blue" : "red"}>
                {t.statuses[project.status]}
              </Pill>
              <span className="text-[15px] font-bold text-loop-ink-soft">{project.address || t.addressPlaceholder}</span>
            </div>
            <div className="flex items-center gap-3">
              {badgeCounts && (
                <div className="flex items-center gap-1.5">
                  <span title={tBadges?.active ?? "Active"} className="w-7 h-7 rounded-full text-white text-[11px] font-black flex items-center justify-center shadow bg-loop-green">
                    {badgeCounts[0]}
                  </span>
                  <span title={tBadges?.inactive ?? "Inactive"} className="w-7 h-7 rounded-full text-white text-[11px] font-black flex items-center justify-center shadow bg-loop-coral">
                    {badgeCounts[1]}
                  </span>
                  <span title={tBadges?.vacation ?? "Vacation"} className="w-7 h-7 rounded-full text-loop-navy text-[11px] font-black flex items-center justify-center shadow bg-loop-mustard">
                    {badgeCounts[2]}
                  </span>
                  <span title={tBadges?.absent ?? "Absent"} className="w-7 h-7 rounded-full text-loop-cream text-[11px] font-black flex items-center justify-center shadow bg-loop-navy">
                    {badgeCounts[3]}
                  </span>
                </div>
              )}
              <button type="button" onClick={() => setIsEditOpen(true)} className={buttonClass.primary}>
                {icons.pencil}
                {ui.edit}
              </button>
            </div>
          </div>

          {/* Screenshot-218 fields, read-only */}
          <Card title={t.sections.general}>
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 [&>div]:rounded-3xl [&>div]:bg-white/70 [&>div]:ring-1 [&>div]:ring-loop-cream-dim [&>div]:px-4 [&>div]:py-3.5">
              <Info
                label={t.code || "Project Code"}
                value={
                  <span className="inline-flex items-center gap-1.5 font-mono font-black text-loop-cream tracking-wider text-sm bg-loop-navy px-3 py-1 rounded-full">
                    {project.code}
                  </span>
                }
              />
              <Info label={t.client} value={client?.name ?? t.noClient} />
              <Info label={t.address} value={project.address || t.addressPlaceholder} />
            </dl>
          </Card>

          <Card title={t.sections.geofence} description={t.geofenceHint}>
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <Info label={t.address} value={project.address || t.addressPlaceholder} />
                <Info label={t.radius} value={`${project.geofence_radius_m} m`} />
                <Info
                  label={t.coordinates || "Coordinates"}
                  value={
                    project.latitude != null && project.longitude != null
                      ? `${Number(project.latitude).toFixed(6)}, ${Number(project.longitude).toFixed(6)}`
                      : "—"
                  }
                />
              </div>
              {project.latitude != null && project.longitude != null ? (
                /* Map disabled until the Google address API key lands. */
                <div className="rounded-[28px] border-2 border-dashed border-loop-cream-dim bg-white/50 px-4 py-10 text-center">
                  <p className="text-sm font-bold text-loop-ink-soft">{tCard.mapPending}</p>
                </div>
              ) : null}
            </div>
          </Card>

          <Card title={t.sections.pricing}>
            <dl className="grid grid-cols-3 gap-3 [&>div]:rounded-3xl [&>div]:bg-white/70 [&>div]:ring-1 [&>div]:ring-loop-cream-dim [&>div]:px-4 [&>div]:py-3.5">
              <Info label={t.pricing.units} value={project.unit || "—"} />
              <Info label={t.pricing.pricePer} value={project.price_per != null ? `€ ${project.price_per}` : "—"} />
              <Info label={t.pricing.eurPerHour} value={project.eur_per_hour != null ? `€ ${project.eur_per_hour}` : "—"} />
            </dl>
          </Card>

          <Card title={t.sections.dates}>
            <dl className="grid grid-cols-3 gap-3 [&>div]:rounded-3xl [&>div]:bg-white/70 [&>div]:ring-1 [&>div]:ring-loop-cream-dim [&>div]:px-4 [&>div]:py-3.5">
              <Info label={t.dates.startDate} value={project.start_date ? prettyDate(project.start_date, locale) : "—"} />
              <Info label={t.dates.endDate} value={project.end_date ? prettyDate(project.end_date, locale) : "—"} />
              <Info label={t.dates.reminder} value={project.reminder_date ? prettyDate(project.reminder_date, locale) : "—"} />
            </dl>
          </Card>

          <Card title={t.sections.schedule}>
            <div className="flex items-center justify-between gap-3 mb-3">
              <span className="loop-display text-lg">{t.schedule.timecalculation}</span>
              <Pill tone={project.schedule?.timecalculation ? "green" : "gray"}>
                {project.schedule?.timecalculation ? "✓" : "—"}
              </Pill>
            </div>
            {windows.length === 0 && breaks.length === 0 ? (
              <p className="text-sm text-loop-ink-soft/70">—</p>
            ) : (
              <div className="space-y-2">
                {DAY_KEYS.map((day) => {
                  const dayWindows = windows.filter((r) => r.day === day && r.start && r.end);
                  const dayBreaks = breaks.filter((r) => r.day === day && r.start && r.end);
                  if (dayWindows.length === 0 && dayBreaks.length === 0) return null;
                  return (
                    <div key={day} className="flex flex-wrap items-center justify-between gap-2 text-sm rounded-2xl bg-white/70 ring-1 ring-loop-cream-dim px-4 py-2.5">
                      <span className="font-extrabold">{t.schedule.days[day]}</span>
                      <span className="text-loop-ink-soft tabular-nums">
                        {dayWindows.map((r) => `${prettyTime(r.start, locale)}–${prettyTime(r.end, locale)}`).join(", ")}
                        {dayBreaks.length > 0 && (
                          <span className="text-loop-ink-soft/70"> · {t.schedule.breaksTitle}: {dayBreaks.map((r) => `${prettyTime(r.start, locale)}–${prettyTime(r.end, locale)}`).join(", ")}</span>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Members */}
          <Card title={t.people.title}>
            {members.length === 0 && (formerMembers?.length ?? 0) === 0 ? (
              <p className="text-sm text-loop-ink-soft/70">{tCard.noMembers}</p>
            ) : (
              <div className="space-y-5">
                {members.length > 0 && (
                  <div>
                    <p className="text-[11px] font-black uppercase tracking-[0.1em] text-loop-navy/60 mb-2.5">{t.people.current}</p>
                    <div className="flex flex-wrap gap-3">
                      {members.map((m) => (
                        <span key={m.id} className="inline-flex items-center gap-2 bg-loop-cream-dim/40 rounded-full pl-1 pr-3 py-1 border border-loop-cream-dim">
                          <Avatar src={m.avatarUrl} name={m.name} size={28} />
                          <span className="text-sm font-extrabold">{m.name}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {(formerMembers?.length ?? 0) > 0 && (
                  <div>
                    <p className="text-[11px] font-black uppercase tracking-[0.1em] text-loop-navy/60 mb-2.5">{t.people.past}</p>
                    <div className="flex flex-wrap gap-3 opacity-70">
                      {formerMembers!.map((m) => (
                        <span key={m.id} className="inline-flex items-center gap-2 bg-loop-cream-dim/40 rounded-full pl-1 pr-3 py-1 border border-loop-cream-dim">
                          <Avatar src={m.avatarUrl} name={m.name} size={28} />
                          <span className="text-sm font-extrabold">{m.name}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </Card>

          {/* Share QR */}
          <Card title={tCard.qrTitle}>
            <div className="flex flex-col items-center gap-3">
              <ProjectQR
                projectId={project.id}
                projectName={project.name}
                projectCode={project.code}
                shareLabel={tCard.shareQr}
                labels={{
                  share: tCard.shareQr,
                  copyLink: tCard.copyLink,
                  copied: tCard.copied,
                  copyCode: tCard.copyCode || "Copy Code",
                  download: tCard.downloadQr,
                  print: tCard.printQr,
                }}
              />
              <p className="text-sm font-semibold text-loop-ink-soft text-center max-w-sm leading-relaxed">{tCard.qrHint}</p>
              <p className="text-xs text-loop-ink-soft/70 break-all">{projectDeepLink(project.id)}</p>
            </div>
          </Card>

          <button type="button" onClick={() => setConfirmDelete(true)} className={`${buttonClass.danger} w-full justify-center`}>
            {icons.trash}
            {ui.delete}
          </button>
        </div>
      </Modal>

      {/* Stacks on top of the overview dialog; submitting refreshes the whole screen. */}
      {isEditOpen && (
        <EditProjectModal
          open
          onClose={() => setIsEditOpen(false)}
          project={project}

        />
      )}

      <ConfirmDialog
        open={confirmDelete}
        title={t.confirmDelete}
        body={project.name}
        confirmLabel={ui.delete}
        cancelLabel={ui.cancel}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          setConfirmDelete(false);
          const res = await deleteProjectAction(project.id);
          if (!res.ok) {
            showError(errorMessage(dict.errors, res.code));
            return;
          }
          onClose();
          showSuccess(dict.dashboard.ui.delete);
          router.replace(`/${locale}/dashboard`);
          router.refresh();
        }}
      />
    </>
  );
}
