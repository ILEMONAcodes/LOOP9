"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { LeaveRequestItem, LeaveStatus, LeaveType } from "@/lib/api/types";
import { decideLeaveAction } from "@/lib/actions/leave";
import {
  Avatar,
  Field,
  StatTile,
  Modal,
  PageHeader,
  Pill,
  Tone,
  buttonClass,
  inputClass,
  interpolate,
  useToast,
} from "../components/ui";
import { useBadges, useLiveRefresh } from "../components/Providers";

const TYPE_TONE: Record<LeaveType, Tone> = { vacation: "mustard", sick: "coral", overtime_compensation: "sky" };

/** Tab tiles: pending waits in mustard, approved is green, rejected coral. */
const TAB_FILL: Record<Tab, { dot: string; darkText: boolean }> = {
  pending: { dot: "#e9b44c", darkText: true },
  approved: { dot: "#0e7c4a", darkText: false },
  rejected: { dot: "#c93b3b", darkText: false },
};
type Tab = "pending" | "approved" | "rejected";

const day = (iso: string) => iso.slice(0, 10);
const overlaps = (a: LeaveRequestItem, b: LeaveRequestItem) =>
  day(a.start_date) <= day(b.end_date) && day(b.start_date) <= day(a.end_date);

export function AbsencesView({ requests, hasMore }: { requests: LeaveRequestItem[]; hasMore: boolean }) {
  const { locale, dict } = useI18n();
  const router = useRouter();
  const t = dict.dashboard.absences;
  const ui = dict.dashboard.ui;
  const { toast, showSuccess, showError } = useToast();
  const { refreshBadges } = useBadges();
  useLiveRefresh({ badges: ["pendingAbsences"] });

  const [tab, setTab] = useState<Tab>("pending");
  const [typeFilter, setTypeFilter] = useState<LeaveType | "all">("all");
  const [rejecting, setRejecting] = useState<LeaveRequestItem | null>(null);
  const [reason, setReason] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const dateFormat = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "short", year: "numeric" });
  const fmt = (iso: string) => dateFormat.format(new Date(`${day(iso)}T00:00`));

  // "cancelled" requests are shown together with rejected ones: neither consumes leave.
  const inTab = (status: LeaveStatus, which: Tab) =>
    which === "rejected" ? status === "rejected" || status === "cancelled" : status === which;

  const visible = requests.filter((r) => inTab(r.status, tab) && (typeFilter === "all" || r.type === typeFilter));
  const countFor = (which: Tab) => requests.filter((r) => inTab(r.status, which)).length;

  const decide = async (r: LeaveRequestItem, decision: "approve" | "reject", note?: string) => {
    setBusyId(r.id);
    const res = await decideLeaveAction(r.id, decision, note);
    setBusyId(null);
    if (!res.ok) {
      showError(errorMessage(dict.errors, res.code));
      return false;
    }
    showSuccess(decision === "approve" ? t.approvedMsg : t.rejectedMsg);
    router.refresh();
    refreshBadges();
    return true;
  };

  const confirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejecting) return;
    if (await decide(rejecting, "reject", reason)) {
      setRejecting(null);
      setReason("");
    }
  };

  return (
    <div className="space-y-7 animate-fade-in">
      <PageHeader tone="mustard" title={t.title} subtitle={t.subtitle} />

      <div role="group" aria-label={t.title} className="grid grid-cols-3 gap-2.5 sm:gap-3">
        {(["pending", "approved", "rejected"] as const).map((key) => (
          <StatTile
            key={key}
            label={t.tabs[key]}
            value={countFor(key)}
            dot={TAB_FILL[key].dot}
            filled
            darkText={TAB_FILL[key].darkText}
            attention={key === "pending" && countFor(key) > 0}
            active={tab === key}
            onClick={() => setTab(key)}
          />
        ))}
      </div>
      <div className="flex justify-end">
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as LeaveType | "all")}
          aria-label={t.allTypes}
          className={`${inputClass} !rounded-full border-transparent shadow-[0_10px_26px_rgba(8,26,42,0.25)] w-full sm:w-64`}
        >
          <option value="all">{t.allTypes}</option>
          {(["vacation", "sick", "overtime_compensation"] as const).map((type) => (
            <option key={type} value={type}>
              {t.types[type]}
            </option>
          ))}
        </select>
      </div>

      {hasMore && <p className="text-xs font-bold text-loop-cream/60">{t.truncated}</p>}

      {visible.length === 0 ? (
        <p className="py-16 px-6 text-center font-bold text-loop-cream/70 bg-white/5 rounded-[28px] border-2 border-dashed border-white/15">{t.empty}</p>
      ) : (
        <ul className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {visible.map((r) => {
            const name = r.user ? `${r.user.firstName} ${r.user.lastName}` : r.user_id;
            const days = Number(r.days_requested);
            const overlapCount = requests.filter(
              (o) => o.id !== r.id && o.user_id !== r.user_id && (o.status === "approved" || o.status === "pending") && overlaps(o, r),
            ).length;

            return (
              <li key={r.id} className="bg-loop-cream text-loop-navy rounded-[28px] ring-1 ring-loop-cream-dim p-5 sm:p-6 shadow-[0_14px_36px_rgba(8,26,42,0.18)] flex flex-col gap-4">
                <div className="flex items-start gap-3">
                  <Avatar name={name} src={r.user?.avatarUrl ?? undefined} size={48} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        href={`/${locale}/dashboard/employees/${r.user_id}`}
                        className="admin-focus loop-display -my-2 inline-flex min-h-11 min-w-0 items-center truncate rounded-full pr-2 text-xl hover:text-loop-orange-deep transition"
                      >
                        {name}
                      </Link>
                      <Pill tone={TYPE_TONE[r.type]}>{t.types[r.type]}</Pill>
                    </div>
                    <p className="text-[13px] font-semibold text-loop-ink-soft mt-1">{interpolate(t.submitted, { date: fmt(r.created_at) })}</p>
                  </div>
                </div>

                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-sm rounded-3xl bg-white/70 ring-1 ring-loop-cream-dim px-4 py-3.5 [&>dt]:text-xs [&>dt]:font-extrabold [&>dt]:uppercase [&>dt]:tracking-[0.08em] [&>dt]:text-loop-navy/60 [&>dt]:pt-0.5 [&>dd]:font-semibold">
                  <dt className="text-xs font-extrabold uppercase tracking-[0.08em] text-loop-navy/60 pt-1">{t.period}</dt>
                  <dd className="font-extrabold text-[15px] flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span>
                      {fmt(r.start_date)}
                      {day(r.end_date) !== day(r.start_date) && <> – {fmt(r.end_date)}</>}
                    </span>
                    <span className="rounded-full bg-loop-navy px-2.5 py-0.5 text-[11px] font-black text-loop-cream">
                      {days === 1 ? t.dayOne : interpolate(t.days, { count: days })}
                    </span>
                  </dd>
                  {r.reason && (
                    <>
                      <dt className="text-loop-ink-soft">{t.note}</dt>
                      <dd>{r.reason}</dd>
                    </>
                  )}
                  {r.decision_note && (
                    <>
                      <dt className="text-loop-ink-soft">{t.decisionNote}</dt>
                      <dd>{r.decision_note}</dd>
                    </>
                  )}
                  {r.status === "cancelled" && (
                    <>
                      <dt className="text-loop-ink-soft" />
                      <dd className="text-loop-ink-soft">{t.cancelledByEmployee}</dd>
                    </>
                  )}
                </dl>

                {r.status === "pending" && overlapCount > 0 && (
                  <p className="text-sm font-bold text-loop-navy bg-loop-mustard rounded-2xl px-4 py-3">
                    ⚠ {interpolate(t.overlap, { count: overlapCount })}
                  </p>
                )}

                {r.status === "pending" && (
                  <div className="grid grid-cols-2 gap-3 mt-auto">
                    <button type="button" disabled={busyId === r.id} onClick={() => setRejecting(r)} className={`${buttonClass.quiet} !text-loop-coral`}>
                      {t.reject}
                    </button>
                    <button type="button" disabled={busyId === r.id} onClick={() => decide(r, "approve")} className={buttonClass.success}>
                      {t.approve}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <Modal open={!!rejecting} onClose={() => setRejecting(null)} closeLabel={ui.close} title={t.rejectTitle}>
        <form onSubmit={confirmReject} className="space-y-4">
          <Field label={t.rejectReason}>
            {(id) => (
              <textarea id={id} rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} />
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setRejecting(null)} className={buttonClass.quiet}>
              {ui.cancel}
            </button>
            <button type="submit" disabled={busyId !== null} className={buttonClass.danger}>
              {t.reject}
            </button>
          </div>
        </form>
      </Modal>
      {toast}
    </div>
  );
}
