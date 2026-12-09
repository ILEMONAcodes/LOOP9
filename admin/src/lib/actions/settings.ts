"use server";

import { apiFetch } from "@/lib/api/server";
import { actionError, type ActionResult } from "@/lib/api/errors";
import type { CompanySettings, Me, UserRow } from "@/lib/api/types";

export async function updateProfileAction(input: {
  firstName: string;
  lastName: string;
  phone: string | null;
  address: string | null;
}): Promise<ActionResult<Me>> {
  try {
    const me = await apiFetch<Me>("/auth/me", {
      method: "PATCH",
      body: {
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        phone: input.phone?.trim() || null,
        address: input.address?.trim() || null,
      },
    });
    return { ok: true, data: me };
  } catch (e) {
    return actionError(e);
  }
}

export async function updateCompanyAction(input: {
  name: string;
  timezone: string;
  holidayRegion: string;
  geofenceEnabled: boolean;
  defaultVacationDays: number;
}): Promise<ActionResult<CompanySettings>> {
  try {
    const company = await apiFetch<CompanySettings>("/company/settings", {
      method: "PATCH",
      body: {
        name: input.name.trim(),
        timezone: input.timezone.trim(),
        holidayRegion: input.holidayRegion.trim() || null,
        geofenceEnabled: input.geofenceEnabled,
        defaultVacationDays: input.defaultVacationDays,
      },
    });
    return { ok: true, data: company };
  } catch (e) {
    return actionError(e);
  }
}

/** Everything the (modal) settings screen needs up front: company data plus employee options. */
export async function getSettingsDataAction(): Promise<
  ActionResult<{ company: CompanySettings; users: { id: string; name: string; active: boolean }[] }>
> {
  try {
    const [company, users] = await Promise.all([
      apiFetch<CompanySettings>("/company/settings"),
      apiFetch<UserRow[]>("/users"),
    ]);
    return {
      ok: true,
      data: {
        company,
        users: users.map((u) => ({ id: u.id, name: `${u.first_name} ${u.last_name}`, active: u.status === "active" })),
      },
    };
  } catch (e) {
    return actionError(e);
  }
}
