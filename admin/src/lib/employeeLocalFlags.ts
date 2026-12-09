/** Per-employee client-side flags without a backend column yet (screenshot-225
 *  toggles + the driver-license line): persisted to localStorage, default ON. */
export interface EmployeeLocalFlags {
  mobileEnabled: boolean;
  locationVerification: boolean;
  driverLicense: boolean;
}

const FLAGS_KEY = "timetracking_employee_flags";

const DEFAULTS: EmployeeLocalFlags = {
  mobileEnabled: true,
  locationVerification: true,
  driverLicense: true,
};

export function getEmployeeFlags(userId: string): EmployeeLocalFlags {
  if (typeof window === "undefined") return DEFAULTS;
  try {
    const map = JSON.parse(window.localStorage.getItem(FLAGS_KEY) ?? "{}") as Record<string, Partial<EmployeeLocalFlags>>;
    return { ...DEFAULTS, ...map[userId] };
  } catch {
    return DEFAULTS;
  }
}

export function setEmployeeFlags(userId: string, patch: Partial<EmployeeLocalFlags>): EmployeeLocalFlags {
  const next = { ...getEmployeeFlags(userId), ...patch };
  try {
    const map = JSON.parse(window.localStorage.getItem(FLAGS_KEY) ?? "{}") as Record<string, Partial<EmployeeLocalFlags>>;
    window.localStorage.setItem(FLAGS_KEY, JSON.stringify({ ...map, [userId]: next }));
  } catch {}
  return next;
}
