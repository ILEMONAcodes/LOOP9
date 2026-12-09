/**
 * C4 / NFR-8: instants are UTC; day/month boundaries are company-local.
 * `date` columns are calendar dates in the company time zone (DDS §1).
 */

/** Day-of-period helpers used for CSV/PDF date bucketing. */
export const MS_PER_DAY = 86_400_000;

/**
 * Day-window seconds [0, 86400) local; day boundaries computed in the company
 * time zone via Intl, keeping all storage instants UTC.
 */
export function companyLocalDayWindow(
  periodStart: string,
  timezone: string,
  periodEnd?: string,
): { startUtc: Date; endUtc: Date; days: string[] } {
  const days = localDaysInclusive(periodStart, periodEnd ?? periodStart);
  return {
    startUtc: localDayStartUtc(days[0], timezone),
    endUtc: localDayStartUtc(nextDay(days.at(-1)!), timezone),
    days,
  };
}

export function localDaysInclusive(periodStart: string, periodEnd: string): string[] {
  validateIsoDate(periodStart);
  validateIsoDate(periodEnd);
  const days: string[] = [];
  const cursor = new Date(`${periodStart}T00:00:00Z`);
  const end = new Date(`${periodEnd}T00:00:00Z`);
  if (cursor > end) {
    throw endBeforeStart();
  }
  while (cursor <= end) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

export function nextDay(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/**
 * The UTC instant of local midnight starting `isoDate` in `timezone`
 * (e.g. Europe/Berlin). Uses Intl to find the offset at that local instant.
 */
export function localDayStartUtc(isoDate: string, timezone: string): Date {
  validateIsoDate(isoDate);
  // Naive reading of the local instant, then corrected by the zone offset.
  const naiveMs = Date.parse(`${isoDate}T00:00:00Z`);
  const offsetMs = timezoneOffsetMs(naiveMs, timezone);
  // The offset is determined near the naive instant; DST edges can shift it, so
  // verify by round-trip once.
  const firstGuess = new Date(naiveMs - offsetMs);
  const correctedOffset = timezoneOffsetMs(firstGuess.getTime(), timezone);
  return new Date(naiveMs - correctedOffset);
}

/** Offset (ms to add to UTC to get local) of `timezone` at the given instant. */
export function timezoneOffsetMs(instantMs: number, timezone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = formatter.formatToParts(new Date(instantMs));
  const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

/**
 * Company-local calendar date of an instant (C4). Used to bucket segments per
 * PDF day rows and to clip at local midnight.
 */
export function localDateOf(instant: Date, timezone: string): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(instant);
}

export function validateIsoDate(value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw invalidPeriod();
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw invalidPeriod();
  }
}

function invalidPeriod(): Error {
  return Object.assign(new Error('Invalid period: dates must be YYYY-MM-DD'), {
    response: { code: 'EXPORT_INVALID_PERIOD' },
    status: 422,
  });
}

function endBeforeStart(): Error {
  return Object.assign(new Error('Period end precedes period start'), {
    response: { code: 'EXPORT_INVALID_PERIOD' },
    status: 422,
  });
}
