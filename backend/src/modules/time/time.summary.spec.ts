import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TimeService } from './time.service.js';

describe('TimeService - Summary and Entries', () => {
  let timeService: TimeService;
  let mockPool: any;
  let mockClock: any;

  beforeEach(() => {
    mockPool = {
      query: vi.fn(),
    };
    mockClock = {
      getTime: vi.fn(() => new Date('2026-10-17T12:00:00Z').getTime()),
      now: vi.fn(() => new Date('2026-10-17T12:00:00Z')),
    };

    timeService = new TimeService(
      mockPool,
      {} as any, // transactions
      {} as any, // contextStorage
      mockClock, // clock
      {} as any, // projects
      {} as any, // geofence
    );
  });

  describe('getSummary', () => {
    it('accurately computes completed and open segment hours for target month', async () => {
      // 1. User daily target
      mockPool.query
        .mockResolvedValueOnce({
          rows: [{ daily_target_minutes: 480 }],
        })
        // 2. Entries in month
        .mockResolvedValueOnce({
          rows: [
            {
              id: 'e1',
              type: 'work',
              started_at: new Date('2026-10-01T08:00:00Z'),
              ended_at: new Date('2026-10-01T16:00:00Z'),
              duration_seconds: 28800, // 8 hours
            },
            {
              id: 'e2',
              type: 'travel',
              started_at: new Date('2026-10-02T08:00:00Z'),
              ended_at: new Date('2026-10-02T09:30:00Z'),
              duration_seconds: 5400, // 1.5 hours
            },
            {
              id: 'e3',
              type: 'work',
              started_at: new Date('2026-10-17T10:00:00Z'),
              ended_at: null, // open segment: 2 hours elapsed to 12:00
              duration_seconds: null,
            },
          ],
        });

      const summary = await timeService.getSummary('user-1', '2026-10');

      // Total seconds: 28800 + 5400 + 7200 = 41400 (11.5 hours = 11:30)
      expect(summary.workedSeconds).toBe(41400);
      expect(summary.workedFormatted).toBe('11:30');
      expect(summary.month).toBe('2026-10');
      expect(summary.workingDays).toBe(22); // October 2026 has 22 weekdays
      expect(summary.targetSeconds).toBe(22 * 480 * 60);
    });
  });

  describe('getEntries', () => {
    it('returns formatted time entries for the user', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [
          {
            id: 'e1',
            shift_id: 's1',
            user_id: 'user-1',
            type: 'work',
            project_id: 'p1',
            started_at: new Date('2026-10-01T08:00:00Z'),
            ended_at: new Date('2026-10-01T16:00:00Z'),
            duration_seconds: 28800,
            status: 'active',
            is_verified_onsite: true,
            claimed_started_at: null,
            project_name: 'Main Station',
            project_code: 'PRJ-01',
            project_address: 'Central Square 1',
          },
        ],
      });

      const entries = await timeService.getEntries('user-1', undefined, undefined, 10);
      expect(entries).toHaveLength(1);
      expect(entries[0].projectName).toBe('Main Station');
      expect(entries[0].durationSeconds).toBe(28800);
      expect(entries[0].isVerifiedOnsite).toBe(true);
    });

    it('clamps limit between 1 and 1000', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      await timeService.getEntries('user-1', undefined, undefined, 2000);
      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining('LIMIT $2'),
        ['user-1', 1000],
      );
    });
  });
});
