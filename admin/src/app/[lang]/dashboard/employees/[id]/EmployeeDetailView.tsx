"use client";

import React from "react";
import Link from "next/link";
import { useI18n } from "@/context/I18nContext";
import type { UserRow } from "@/lib/api/types";
import { readTitleWorkTypes } from "@/lib/job-title-work-types";
import { findWorkTypeDef } from "@/lib/company-work-types";
import { Avatar, Card, Pill, type Tone } from "../../components/ui";

/** Account status → pill tone for the profile header. */
const STATUS_TONE: Record<string, Tone> = {
  active: "green",
  deactivated: "coral",
  pending_approval: "mustard",
  pending_verification: "mustard",
  invited: "sky",
};

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-loop-navy/55">{label}</dt>
      <dd className="text-[15px] font-bold text-loop-navy break-words mt-1">{value ?? "—"}</dd>
    </div>
  );
}

/**
 * A clean, DB-backed profile of the employee's registered record (GET /users/:id —
 * the same row the mobile app signs up with): avatar, contact data, account
 * status, job title (+ its mapped work-type badge) and the work targets.
 * Info only — no timesheet section.
 */
export function EmployeeDetailView({ user }: { user: UserRow }) {
  const { locale, dict } = useI18n();
  const t = dict.dashboard.employees;
  const name = `${user.first_name} ${user.last_name}`;
  const listHref = `/${locale}/dashboard/employees`;
  const jobTitle = user.job_title_name ?? null;
  const wt = user.job_title_id ? readTitleWorkTypes()[user.job_title_id] : undefined;
  const wtDef = wt ? findWorkTypeDef(wt) : undefined;

  return (
    <div className="space-y-6 animate-fade-in">
      <nav aria-label={dict.dashboard.ui.breadcrumb}>
        <Link
          href={listHref}
          className="admin-focus inline-flex min-h-11 items-center gap-1.5 rounded-full bg-white/10 px-4 text-sm font-extrabold text-loop-cream/85 hover:bg-loop-orange hover:text-loop-navy focus-visible:bg-loop-orange focus-visible:text-loop-navy transition"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
          {t.back}
        </Link>
      </nav>

      {/* Profile header: the person first, the timesheet follows next. */}
      <Card className="relative overflow-hidden">
        <span aria-hidden="true" className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full border-[24px] border-loop-sky/40" />
        <span aria-hidden="true" className="pointer-events-none absolute -right-4 -bottom-28 h-48 w-48 rounded-full border-[18px] border-dashed border-loop-mustard/50" />
        <div className="relative flex flex-wrap items-center gap-5">
          <Avatar name={name} src={user.avatarUrl ?? undefined} size={88} />
          <div className="min-w-0">
            <h1 className="loop-display text-4xl sm:text-5xl truncate">{name}</h1>
            <p className="text-[15px] font-bold text-loop-ink-soft mt-2">
              {user.personnel_number ? `#${user.personnel_number}` : null}
              {jobTitle ? ` · ${jobTitle}` : ""}
            </p>
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              <Pill dot tone={STATUS_TONE[user.status] ?? "navy"}>{t.accountStatuses[user.status]}</Pill>
              {wtDef && (
                <span
                  className="text-[11px] font-black uppercase tracking-[0.06em] px-3 py-1.5 rounded-full"
                  style={{ color: wtDef.color, backgroundColor: `color-mix(in srgb, ${wtDef.color} 12%, white)` }}
                >
                  {wtDef.name}
                </span>
              )}
            </div>
          </div>
        </div>

        <dl className="relative grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 mt-7 pt-6 border-t-2 border-loop-cream-dim/70 [&>div]:rounded-3xl [&>div]:bg-white/70 [&>div]:ring-1 [&>div]:ring-loop-cream-dim [&>div]:px-4 [&>div]:py-3.5">
          <Info label={t.fields.email} value={user.email || "—"} />
          <Info label={t.fields.phone} value={user.phone || "—"} />
          <Info label={t.fields.address} value={user.address || "—"} />
          <Info label={t.fields.role} value={t.roles?.[user.role] ?? user.role} />
          <Info
            label={t.fields.dailyTarget}
            value={user.daily_target_minutes ? `${user.daily_target_minutes} min` : "—"}
          />
          <Info
            label={t.fields.weeklyTarget}
            value={user.weekly_target_minutes ? `${user.weekly_target_minutes} min` : "—"}
          />
        </dl>
      </Card>

      {/* Profile only: timesheet lives out of the profile view. */}

    </div>
  );
}
