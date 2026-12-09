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
  deactivated: "red",
  pending_approval: "orange",
  pending_verification: "orange",
  invited: "blue",
};

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold text-gray-500">{label}</dt>
      <dd className="text-sm font-medium text-gray-900 break-words">{value ?? "—"}</dd>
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
          className="inline-flex items-center gap-1.5 text-sm font-medium text-white/60 hover:text-white focus-visible:text-white transition"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
          {t.back}
        </Link>
      </nav>

      {/* Profile header: the person first, the timesheet follows next. */}
      <Card>
        <div className="flex flex-wrap items-center gap-5">
          <Avatar name={name} src={user.avatarUrl ?? undefined} size={88} />
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight truncate">{name}</h1>
            <p className="text-sm text-gray-500 mt-1">
              {user.personnel_number ? `#${user.personnel_number}` : null}
              {jobTitle ? ` · ${jobTitle}` : ""}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Pill tone={STATUS_TONE[user.status] ?? "gray"}>{t.accountStatuses[user.status]}</Pill>
              {wtDef && (
                <span
                  className="text-[11px] font-bold px-2.5 py-1 rounded-full"
                  style={{ color: wtDef.color, backgroundColor: `color-mix(in srgb, ${wtDef.color} 12%, white)` }}
                >
                  {wtDef.name}
                </span>
              )}
            </div>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 mt-6 pt-6 border-t border-gray-100">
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
