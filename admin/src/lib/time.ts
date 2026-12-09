/** Date/time helpers working in the company timezone (the backend stores UTC instants). */

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function dtf(tz: string, options: Intl.DateTimeFormatOptions) {
  const key = tz + JSON.stringify(options);
  let f = dtfCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, ...options });
    dtfCache.set(key, f);
  }
  return f;
}

/** `YYYY-MM-DD` of an instant in `tz`. */
export function dateKey(iso: string | Date, tz: string) {
  // Do not rely on locale formatting to serialize API dates: some browser/ICU
  // versions format `en-CA` as `MM/DD/YYYY`, which fails backend ISO validation.
  const parts = dtf(tz, { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso));
  const get = (type: "year" | "month" | "day") => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month").padStart(2, "0")}-${get("day").padStart(2, "0")}`;
}

/** `HH:mm` of an instant in `tz`. */
export function timeOfDay(iso: string | Date, tz: string) {
  return dtf(tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

function offsetMinutes(at: Date, tz: string) {
  const parts = dtf(tz, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return (asUtc - at.getTime()) / 60000;
}

/** Interprets `dateKey` + `HH:mm` as wall-clock time in `tz` and returns the UTC ISO instant. */
export function zonedToUtcIso(day: string, hhmm: string, tz: string) {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm));
  let utc = new Date(guess.getTime() - offsetMinutes(guess, tz) * 60000);
  // Re-check once in case the guess crossed a DST boundary.
  utc = new Date(guess.getTime() - offsetMinutes(utc, tz) * 60000);
  return utc.toISOString();
}

/** `HH:mm` from seconds. Negative values get a leading minus; pass `signed` for a leading plus too. */
export function formatDuration(seconds: number, signed = false) {
  const sign = seconds < 0 ? "-" : signed && seconds > 0 ? "+" : "";
  const abs = Math.round(Math.abs(seconds) / 60);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${sign}${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function daysInMonth(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function currentMonthKey(tz?: string) {
  return dateKey(new Date(), tz ?? "UTC").slice(0, 7);
}
