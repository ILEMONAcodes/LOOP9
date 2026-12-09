/**
 * Timestamp handling for the offline batch sync (ARCHITECTURE.md §7 rule 6):
 * `clock_offset_ms = server_received_at − sent_at`; `effective_ts = client_ts +
 * clock_offset_ms` with no adjustment when `|offset| < 5 s`; a client timestamp
 * more than 2 minutes in the future or older than `max_offline_age` (14 days)
 * is rejected `SYNC_TIMESTAMP_INVALID`.
 */

export const SYNC_MAX_FUTURE_SKEW_MS = 120_000;
/** Offsets under this threshold are ignored (device and server clocks drift). */
export const SYNC_CLOCK_OFFSET_IGNORE_MS = 5_000;
/** Default `max_offline_age_days` (PRD A1/company settings; configurable). */
export const SYNC_DEFAULT_MAX_OFFLINE_AGE_DAYS = 14;

export type ClientTimestampVerdict = 'ok' | 'too_far_in_future' | 'too_old';

/**
 * Pure timestamp math so clock-skew behaviour is unit-testable without
 * touching a database.
 */
export function computeClockOffsetMs(
  serverReceivedAtMs: number,
  batchSentAt: string,
): number {
  const sentAtMs = Date.parse(batchSentAt);
  if (Number.isNaN(sentAtMs)) return 0;
  return serverReceivedAtMs - sentAtMs;
}

/**
 * Effective server-side instant for a client timestamp under the observed
 * clock offset. Small offsets (< 5 s) are ignored entirely.
 */
export function computeEffectiveTs(
  clientTs: Date,
  clockOffsetMs: number,
): Date {
  if (Math.abs(clockOffsetMs) < SYNC_CLOCK_OFFSET_IGNORE_MS) {
    return new Date(clientTs.getTime());
  }
  return new Date(clientTs.getTime() + clockOffsetMs);
}

export function classifyClientTimestamp(
  clientTs: Date,
  nowMs: number,
  maxOfflineAgeDays: number = SYNC_DEFAULT_MAX_OFFLINE_AGE_DAYS,
): ClientTimestampVerdict {
  if (clientTs.getTime() > nowMs + SYNC_MAX_FUTURE_SKEW_MS) {
    return 'too_far_in_future';
  }
  const minMs =
    nowMs - maxOfflineAgeDays * 24 * 60 * 60 * 1_000;
  if (clientTs.getTime() < minMs) {
    return 'too_old';
  }
  return 'ok';
}
