import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { LeaveService } from './leave.service.js';
import type { TransactionService } from '../../database/transaction.service.js';
import { ClockService } from '../../common/services/clock.service.js';

/**
 * plan.md §3 T4 — server-side `?type=` filter (decision 10), regression incl. cursor.
 */

describe('LeaveService.listRequests — type filter (T4)', () => {
  let service: LeaveService;
  let mockPool: Partial<Pool>;
  let captured: { sql: string; values: unknown[] | undefined } | null;
  let allCalls: { sql: string; values: unknown[] | undefined }[] = [];
  let mockClient: Partial<PoolClient>;

  const TECH_CTX = { userId: 'tech-uuid-a', role: 'technician' };

  const leaveRow = (id: string, createdAt = '2026-05-01T08:00:00Z') => ({
    id,
    user_id: TECH_CTX.userId,
    type: 'vacation',
    start_date: '2026-05-01',
    end_date: '2026-05-05',
    first_day_part: 'full',
    last_day_part: 'full',
    days_requested: '3.0',
    status: 'pending',
    reason: null,
    decided_by: null,
    decided_at: null,
    decision_note: null,
    client_request_id: null,
    version: 1,
    created_at: createdAt,
    updated_at: createdAt,
    first_name: 'Ada',
    last_name: 'Tech',
    email: 'ada@example.test',
  });

  beforeEach(() => {
    captured = null;
    allCalls = [];
    mockClient = { query: vi.fn() };
    mockPool = {
      query: vi.fn().mockImplementation(async (sql: string, values?: unknown[]) => {
        allCalls.push({ sql, values });
        if (sql.includes('FROM leave_requests lr')) {
          // main page query → one row → allocation query then runs
          return { rows: [leaveRow('l-1')] };
        }
        return { rows: [] };
      }),
    } as Partial<Pool>;
    const clock = new ClockService();
    vi.spyOn(clock, 'now').mockReturnValue(new Date('2026-06-01T00:00:00Z'));
    service = new LeaveService(
      mockPool as Pool,
      { executeTransaction: vi.fn(async (cb: any) => cb(mockClient)) } as any as TransactionService,
      clock,
      { getPublicUrl: (key: string) => `https://pub.test/${key}` } as any,
    );
  });

  const listQuery = () => allCalls.find((c) => (c.sql as string).includes('FROM leave_requests lr'))!;

  it('filters by ?type=sick server-side', async () => {
    await service.listRequests(TECH_CTX, { limit: 20, type: 'sick' as any });
    expect(listQuery()).not.toBeNull();
    expect(listQuery().sql as string).toContain('lr.type = $');
    const values = listQuery().values as unknown[];
    const typeParam = values[1];
    expect(typeParam).toBe('sick');
  });

  it('does not add a type condition when ?type is absent', async () => {
    await service.listRequests(TECH_CTX, { limit: 20 });
    expect(listQuery().sql).not.toContain('lr.type =');
  });

  it('combines type filter with status and cursor (regression incl. cursor)', async () => {
    const cursor = Buffer.from(
      JSON.stringify({ at: '2026-05-10T10:00:00.000Z', id: 'l-0' }),
    ).toString('base64url');
    await service.listRequests(TECH_CTX, {
      limit: 20,
      type: 'vacation' as any,
      status: 'approved',
      cursor,
    });
    const sql = listQuery().sql as string;
    expect(sql).toContain('lr.type = $');
    expect(sql).toContain('lr.status = $');
    expect(sql).toContain('(lr.created_at, lr.id) < ($');
    const values = listQuery().values!;
    // Service order: user_id, status, type, (cursor.created_at, cursor.id)
    expect(values[0]).toBe(TECH_CTX.userId);
    expect(values[1]).toBe('approved');
    expect(values[2]).toBe('vacation');
  });

  it('keeps cursor decoding consistent with type filter for hasMore=false here', async () => {
    const result = await service.listRequests(TECH_CTX, { limit: 20, type: 'sick' as any });
    expect(result.hasMore).toBe(false);
    expect(result.items[0].id).toBe('l-1');
  });
});
