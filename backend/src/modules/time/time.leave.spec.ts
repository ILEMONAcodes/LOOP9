import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TimeService } from './time.service.js';
import { TimeTransitionSyncHandler } from '../sync/handlers/time.transition.handler.js';

describe('approved leave restrictions on time transitions', () => {
  let service: TimeService;
  let timezone: string;
  let allocations: { id: string; end_date: string; part: string }[];
  let query: ReturnType<typeof vi.fn>;
  const ctx = { userId: 'employee', role: 'technician' };

  beforeEach(() => {
    timezone = 'Europe/Berlin';
    allocations = [{ id: 'leave-1', end_date: '2026-11-11', part: 'full' }];
    query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id FROM users')) return { rows: [{ id: ctx.userId }] };
      if (sql.includes('SELECT timezone')) return { rows: [{ timezone }] };
      if (sql.includes('FROM leave_day_allocations a')) return { rows: allocations };
      // An existing working shift makes a permitted request a harmless no-op conflict.
      if (sql.includes('FROM work_shifts')) return { rows: [{ id: 'shift-1', current_state: 'working' }] };
      throw new Error(`Unexpected query: ${sql}`);
    });
    const client = { query };
    service = new TimeService(
      {} as any,
      { executeTransaction: (work: any) => work(client) } as any,
      {} as any,
      { now: () => new Date('2026-11-11T09:00:00Z') } as any,
      {} as any,
      {} as any,
    );
  });

  it.each(['working', 'driving'] as const)('blocks %s before any shift or entry is written', async (toState) => {
    await expect(service.applyTransition(ctx, { toState })).rejects.toMatchObject({
      response: {
        code: 'EMPLOYEE_ON_LEAVE',
        details: { leaveRequestId: 'leave-1', endDate: '2026-11-11', day: '2026-11-11', timezone },
      },
    });
    expect(query.mock.calls.some(([sql]) => /INSERT|UPDATE (?!users)/.test(sql))).toBe(false);
    expect(query.mock.calls.some(([sql]) => sql.includes('FROM work_shifts'))).toBe(false);
  });

  it.each([
    ['am', '2026-11-11T10:59:59Z', true],
    ['am', '2026-11-11T11:00:00Z', false],
    ['pm', '2026-11-11T10:59:59Z', false],
    ['pm', '2026-11-11T11:00:00Z', true],
    ['am', '2026-06-08T09:59:59Z', true],
    ['am', '2026-06-08T10:00:00Z', false],
  ])('checks %s at %s against company-local noon', async (part, timestamp, blocked) => {
    allocations[0].part = part;
    await expect(service.applyTransition(ctx, {
      toState: 'working', occurredAt: new Date(timestamp),
    })).rejects.toMatchObject({ response: {
      code: blocked ? 'EMPLOYEE_ON_LEAVE' : 'TIME_ALREADY_IN_STATE',
    } });
  });

  it('uses the company-local date across UTC midnight', async () => {
    timezone = 'America/New_York';
    await expect(service.applyTransition(ctx, {
      toState: 'working', occurredAt: new Date('2026-11-11T02:00:00Z'),
    })).rejects.toMatchObject({ response: { details: { day: '2026-11-10' } } });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("lr.status = 'approved'"), ['employee', '2026-11-10']);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('a.released_at IS NULL'), expect.any(Array));
  });

  it('allows the normal transition checks when no approved allocation applies', async () => {
    allocations = [];
    await expect(service.applyTransition(ctx, { toState: 'working' })).rejects.toMatchObject({
      response: { code: 'TIME_ALREADY_IN_STATE' },
    });
  });

  it.each(['break', 'stopped'] as const)('does not block a transition to %s during leave', async (toState) => {
    // Subsequent shift processing may fail in this minimal fixture, but leave must not block it.
    await service.applyTransition(ctx, { toState }).catch((error) => {
      expect(error.response?.code).not.toBe('EMPLOYEE_ON_LEAVE');
    });
    expect(query.mock.calls.some(([sql]) => sql.includes('FROM leave_day_allocations'))).toBe(false);
  });

  it('checks offline work at the effective operation time and returns a non-retryable error', async () => {
    const handler = new TimeTransitionSyncHandler(service);
    const error = await handler.apply({
      op: { op_id: 'op-1', payload: { to_state: 'working' } },
      handlerContext: ctx,
      effectiveTs: new Date('2026-11-10T08:00:00Z'),
      clientTs: new Date('2026-11-10T08:00:00Z'),
    } as any).catch((error) => error);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('FROM leave_day_allocations'), ['employee', '2026-11-10']);
    expect(handler.classifyError(error)).toMatchObject({ code: 'EMPLOYEE_ON_LEAVE', retryable: false });
  });
});
