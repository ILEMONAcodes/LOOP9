import { describe, expect, it } from "vitest";
import type { PresenceRow, RadarCategory, UserRow } from "./api/types";
import { activeEmployees, clockedIn, inactiveEmployees, ON_CLOCK_RADAR } from "./people";

const user = (id: string, status: UserRow["status"]): UserRow => ({
  id,
  email: null,
  phone: null,
  role: "technician",
  first_name: "A",
  last_name: id,
  personnel_number: null,
  status,
  daily_target_minutes: 480,
  weekly_target_minutes: null,
  locale: "de",
  last_login_at: null,
  version: 1,
  created_at: "",
  updated_at: "",
});

const presence = (id: string, radar: RadarCategory): PresenceRow => ({
  user_id: id,
  first_name: "A",
  last_name: id,
  state: radar === "working" || radar === "on_site_verified" ? "working" : "idle",
  verified: radar === "on_site_verified",
  radar_category: radar,
  project_id: null,
  state_changed_at: null,
});

const ALL_STATUSES = ["active", "deactivated", "invited", "pending_verification", "pending_approval"] as const;

describe("overview tile classification (§2, live presence)", () => {
  // Two active-account technicians (one clocked in per scenario) plus one
  // representative of every non-working account status.
  const users: UserRow[] = [
    ...ALL_STATUSES.map((s, i) => user(`u-${i}`, s)),
    user("v-1", "active"),
  ];

  it("counts radar working/driving/verified/break as on the clock", () => {
    for (const radar of ON_CLOCK_RADAR) {
      expect([...clockedIn([presence("x", radar)])]).toEqual(["x"]);
    }
    for (const radar of ["off_duty", "on_leave"] as RadarCategory[]) {
      expect([...clockedIn([presence("x", radar)])]).toEqual([]);
    }
    // Missing presence row = not on the clock.
    expect([...clockedIn([])]).toEqual([]);
  });

  it("counts only clocked-in active accounts as Active", () => {
    const rows = [
      presence("u-0", "working"),
      presence("u-1", "break"), // u-1 is deactivated: on the radar but not an Active employee
    ];
    const active = activeEmployees(users, rows);
    expect(active.map((u) => u.id)).toEqual(["u-0"]);
  });

  it("classifies clocked-out active accounts as Inactive, account-only statuses as neither", () => {
    const rows = [presence("u-0", "working"), presence("v-1", "off_duty")];
    const inactive = inactiveEmployees(users, rows);
    // v-1: active account, off duty. u-2/u-3/u-4 (invited/pending) and u-1
    // (deactivated) surface only under the total Employees modal.
    expect(inactive.map((u) => u.id)).toEqual(["v-1"]);
    const active = activeEmployees(users, rows);
    expect(active.map((u) => u.id)).toEqual(["u-0"]);
  });

  it("Active + Inactive partitions the active-account technicians", () => {
    const rows = [presence("u-0", "driving"), presence("u-1", "break")];
    const both = [...activeEmployees(users, rows), ...inactiveEmployees(users, rows)];
    expect(both.map((u) => u.id).sort()).toEqual(["u-0", "v-1"]);
  });

  it("on-leave people are carved out of both tiles (surface parity with project badges)", () => {
    // u-0 clocked in, v-1 off duty — both excluded through onVacation/absentIds.
    const rows = [presence("u-0", "working"), presence("v-1", "off_duty")];
    const away = new Set(["u-0", "v-1"]);
    const active = activeEmployees(users, rows, { excludedIds: away }).map((u) => u.id);
    const inactive = inactiveEmployees(users, rows, { excludedIds: away }).map((u) => u.id);
    expect(active).toEqual([]);
    expect(inactive).toEqual([]);
    // A non-excluded clocked-in person still surfaces as Active (not double-
    // counted as Inactive either).
    expect([
      ...activeEmployees(users, rows, { excludedIds: new Set(["v-1"]) }),
    ].map((u) => u.id)).toEqual(["u-0"]);
    expect([
      ...inactiveEmployees(users, rows, { excludedIds: new Set(["v-1"]) }),
    ].map((u) => u.id)).toEqual([]);
  });
});
