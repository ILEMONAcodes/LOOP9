import type { PresenceRow, RadarCategory, UserRow } from "@/lib/api/types";

/**
 * Overview tile classification (docs/New-Admin-backend-integrations.md §2):
 *
 * "Active" is a *live* clock-in state, not the account status — a technician
 * whose account is `active` but who is not on the clock shows as Inactive, so
 * the two tiles always answer "who is working right now". An open shift with
 * radar categories working / driving / on_site_verified / break counts as on
 * the clock (a break is still a running shift); off_duty and missing presence
 * rows do not.
 *
 * Accounts that cannot work (deactivated, invited, pending_verification,
 * pending_approval) belong to neither tile — they surface only in the total
 * Employees modal and in the account-status filters on the Employees page.
 *
 * People with a vacation/absence row today are excluded from both tiles
 * (callers pass them via `excludedIds`): they surface under the Vacation /
 * Absent tiles and the matching per-project card badges instead, so every
 * surface agrees on one person's state.
 */

/** Radar categories that mean "currently clocked in" (break included). */
export const ON_CLOCK_RADAR: readonly RadarCategory[] = [
  "working",
  "driving",
  "on_site_verified",
  "break",
];

export function clockedIn(presence: PresenceRow[]): Set<string> {
  return new Set(
    presence.filter((p) => ON_CLOCK_RADAR.includes(p.radar_category)).map((p) => p.user_id),
  );
}

export type TileClassificationOptions = {
  /** User IDs away on leave today (vacation/absence) — carved out of both tiles. */
  excludedIds?: Iterable<string>;
};

/** Technicians with an open shift right now (presence radar, live), minus on-leave people. */
export function activeEmployees(
  employees: UserRow[],
  presence: PresenceRow[],
  opts: TileClassificationOptions = {},
): UserRow[] {
  const on = clockedIn(presence);
  const away = new Set(opts.excludedIds ?? []);
  return employees.filter((u) => u.status === "active" && on.has(u.id) && !away.has(u.id));
}

/** Active-account technicians who are not on the clock right now, minus on-leave people. */
export function inactiveEmployees(
  employees: UserRow[],
  presence: PresenceRow[],
  opts: TileClassificationOptions = {},
): UserRow[] {
  const on = clockedIn(presence);
  const away = new Set(opts.excludedIds ?? []);
  return employees.filter((u) => u.status === "active" && !on.has(u.id) && !away.has(u.id));
}
