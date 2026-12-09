import {
  classifyClientTimestamp,
  computeClockOffsetMs,
  computeEffectiveTs,
  SYNC_DEFAULT_MAX_OFFLINE_AGE_DAYS,
  SYNC_MAX_FUTURE_SKEW_MS,
} from './sync.timestamps.js';

const NOW = Date.parse('2026-03-02T07:15:30.000Z');

describe('sync timestamp math (ARCHITECTURE.md §7 rule 6)', () => {
  it('computes clock_offset_ms = server_received_at − sent_at', () => {
    expect(computeClockOffsetMs(NOW, '2026-03-02T07:15:30.120Z')).toBe(-120);
    expect(computeClockOffsetMs(NOW, '2026-03-02T07:15:29.880Z')).toBe(120);
    expect(computeClockOffsetMs(NOW, 'not-a-date')).toBe(0);
  });

  it('ignores offsets below the 5 s threshold entirely', () => {
    const clientTs = new Date('2026-03-02T07:15:30.100Z');

    expect(computeEffectiveTs(clientTs, 4_999)).toEqual(clientTs);
    expect(computeEffectiveTs(clientTs, -4_999)).toEqual(clientTs);
  });

  it('applies offsets of 5 s and beyond to the client timestamp', () => {
    const clientTs = new Date('2026-03-02T07:15:30.000Z');

    expect(computeEffectiveTs(clientTs, 7_200_000).toISOString()).toBe(
      '2026-03-02T09:15:30.000Z',
    );
    expect(computeEffectiveTs(clientTs, -7_200_000).toISOString()).toBe(
      '2026-03-02T05:15:30.000Z',
    );
  });

  it('accepts timestamps fully inside the offline window', () => {
    const verdict = classifyClientTimestamp(
      new Date(NOW - 13.9 * 24 * 60 * 60 * 1_000),
      NOW,
    );
    expect(verdict).toBe('ok');
    expect(classifyClientTimestamp(new Date(NOW), NOW)).toBe('ok');
  });

  it('rejects instants beyond max_offline_age (never sync ancient ops)', () => {
    // Default window: 14 days. Beyond it → SYNC_TIMESTAMP_INVALID.
    expect(SYNC_DEFAULT_MAX_OFFLINE_AGE_DAYS).toBe(14);

    const tooOld = new Date(NOW - 15 * 24 * 60 * 60 * 1_000);
    expect(classifyClientTimestamp(tooOld, NOW)).toBe('too_old');
  });

  it('rejects instants more than 2 minutes in the future', () => {
    const slightlyFuture = new Date(NOW + SYNC_MAX_FUTURE_SKEW_MS);
    expect(classifyClientTimestamp(slightlyFuture, NOW)).toBe('ok');

    const farFuture = new Date(NOW + SYNC_MAX_FUTURE_SKEW_MS + 1);
    expect(classifyClientTimestamp(farFuture, NOW)).toBe('too_far_in_future');
  });

  it('honours a configurable max_offline_age_days from company settings', () => {
    const sevenDays = new Date(NOW - 8 * 24 * 60 * 60 * 1_000);

    expect(classifyClientTimestamp(sevenDays, NOW, 7)).toBe('too_old');
    expect(classifyClientTimestamp(sevenDays, NOW, 30)).toBe('ok');
  });
});
