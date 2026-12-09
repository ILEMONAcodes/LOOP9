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

const TYPE_TONE: Record<LeaveType, Tone> = { vacation: "orange", sick: "purple", overtime_compensation: "blue" };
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
      <PageHeader title={t.title} subtitle={t.subtitle} />

      <div role="group" aria-label={t.title} className="grid grid-cols-3 gap-2.5 sm:gap-3">
        {(["pending", "approved", "rejected"] as const).map((key) => (
          <StatTile key={key} label={t.tabs[key]} value={countFor(key)} active={tab === key} onClick={() => setTab(key)} />
        ))}
      </div>
      <div className="flex justify-end">
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as LeaveType | "all")}
          aria-label={t.allTypes}
          className={`${inputClass} border-transparent w-full sm:w-56`}
        >
          <option value="all">{t.allTypes}</option>
          {(["vacation", "sick", "overtime_compensation"] as const).map((type) => (
            <option key={type} value={type}>
              {t.types[type]}
            </option>
          ))}
        </select>
      </div>

      {hasMore && <p className="text-xs text-white/50">{t.truncated}</p>}

      {visible.length === 0 ? (
        <p className="py-16 text-center text-white/60 bg-white/5 rounded-2xl border border-white/10">{t.empty}</p>
      ) : (
        <ul className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {visible.map((r) => {
            const name = r.user ? `${r.user.firstName} ${r.user.lastName}` : r.user_id;
            const days = Number(r.days_requested);
            const overlapCount = requests.filter(
              (o) => o.id !== r.id && o.user_id !== r.user_id && (o.status === "approved" || o.status === "pending") && overlaps(o, r),
            ).length;

            return (
              <li key={r.id} className="bg-white text-gray-900 rounded-2xl border border-gray-200/80 p-5 shadow-[0_6px_18px_rgba(11,18,28,0.10)] flex flex-col gap-4">
                <div className="flex items-start gap-3">
                  <Avatar name={name} src={r.user?.avatarUrl ?? undefined} size={48} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        href={`/${locale}/dashboard/employees/${r.user_id}`}
                        className="font-bold truncate hover:text-[#3c6ee6] transition"
                      >
                        {name}
                      </Link>
                      <Pill tone={TYPE_TONE[r.type]}>{t.types[r.type]}</Pill>
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5">{interpolate(t.submitted, { date: fmt(r.created_at) })}</p>
                  </div>
                </div>

                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                  <dt className="text-gray-500">{t.period}</dt>
                  <dd className="font-semibold">
                    {fmt(r.start_date)}
                    {day(r.end_date) !== day(r.start_date) && <> – {fmt(r.end_date)}</>}{" "}
                    <span className="text-gray-500 font-normal">({days === 1 ? t.dayOne : interpolate(t.days, { count: days })})</span>
                  </dd>
                  {r.reason && (
                    <>
                      <dt className="text-gray-500">{t.note}</dt>
                      <dd>{r.reason}</dd>
                    </>
                  )}
                  {r.decision_note && (
                    <>
                      <dt className="text-gray-500">{t.decisionNote}</dt>
                      <dd>{r.decision_note}</dd>
                    </>
                  )}
                  {r.status === "cancelled" && (
                    <>
                      <dt className="text-gray-500" />
                      <dd className="text-gray-500">{t.cancelledByEmployee}</dd>
                    </>
                  )}
                </dl>

                {r.status === "pending" && overlapCount > 0 && (
                  <p className="text-xs font-medium text-[#b46c1f] bg-[#d68936]/10 rounded-lg px-3 py-2">
                    ⚠ {interpolate(t.overlap, { count: overlapCount })}
                  </p>
                )}

                {r.status === "pending" && (
                  <div className="grid grid-cols-2 gap-3 mt-auto">
                    <button type="button" disabled={busyId === r.id} onClick={() => setRejecting(r)} className={buttonClass.secondary}>
                      {t.reject}
                    </button>
                    <button type="button" disabled={busyId === r.id} onClick={() => decide(r, "approve")} className={buttonClass.primary}>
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
            <button type="button" onClick={() => setRejecting(null)} className={buttonClass.secondary}>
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
