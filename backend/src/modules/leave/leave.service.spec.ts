import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { LeaveService } from './leave.service.js';
import type { TransactionService } from '../../database/transaction.service.js';
import { ClockService } from '../../common/services/clock.service.js';

describe('LeaveService', () => {
  let service: LeaveService;
  let mockPool: Partial<Pool>;
  let mockClient: Partial<PoolClient>;
  let mockTransactions: Partial<TransactionService>;
  let clock: ClockService;

  const OWNER_CTX = { userId: 'owner-uuid-1', role: 'owner' };
  const MANAGER_CTX = { userId: 'manager-uuid-1', role: 'manager' };
  const TECH_A_CTX = { userId: 'tech-uuid-a', role: 'technician' };
  const TECH_B_CTX = { userId: 'tech-uuid-b', role: 'technician' };
  const LEAVE_ID = 'leave-req-uuid-1';
  const BALANCE_ID = 'balance-uuid-1';

  beforeEach(() => {
    mockClient = {
      query: vi.fn(),
    };

    mockPool = {
      query: vi.fn().mockImplementation(async (sql: string) => {
        if (sql.includes('FROM company_settings')) {
          return { rows: [{ holiday_region: 'DE-BY', timezone: 'Europe/Berlin' }] };
        }
        if (sql.includes('FROM public_holidays')) {
          return { rows: [] };
        }
        return { rows: [] };
      }),
    };

    mockTransactions = {
      executeTransaction: vi.fn(async (cb) => cb(mockClient as PoolClient)),
    };

    clock = new ClockService();
    vi.spyOn(clock, 'now').mockReturnValue(new Date('2026-06-01T00:00:00Z'));

    service = new LeaveService(
      mockPool as Pool,
      mockTransactions as TransactionService,
      clock,
      { getPublicUrl: (key: string) => `https://pub.test/${key}` } as any,
    );
  });

  describe('createRequest', () => {
    it('creates vacation request and reserves balance', async () => {
      // Balance query in transaction: user has 20 entitled, 0 reserved, 0 used => 20 available
      const balanceRow = {
        id: BALANCE_ID,
        user_id: TECH_A_CTX.userId,
        type: 'vacation',
        year: 2026,
        entitled_days: '20.0',
        reserved_days: '0.0',
        used_days: '0.0',
      };

      const requestRow = {
        id: LEAVE_ID,
        user_id: TECH_A_CTX.userId,
        type: 'vacation',
        start_date: '2026-06-08',
        end_date: '2026-06-09',
        first_day_part: 'full',
        last_day_part: 'full',
        days_requested: '2.0',
        status: 'pending',
      };

      const allocRow1 = { id: 'alloc-1', leave_request_id: LEAVE_ID, day: '2026-06-08', part: 'full' };
      const allocRow2 = { id: 'alloc-2', leave_request_id: LEAVE_ID, day: '2026-06-09', part: 'full' };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [balanceRow] }) // lock balance
        .mockResolvedValueOnce({ rowCount: 1 }) // update reserved_days
        .mockResolvedValueOnce({ rows: [requestRow] }) // insert leave_requests
        .mockResolvedValueOnce({ rows: [allocRow1] }) // insert alloc 1
        .mockResolvedValueOnce({ rows: [allocRow2] }) // insert alloc 2
        .mockResolvedValueOnce({ rowCount: 1 }) // insert ledger
        .mockResolvedValueOnce({ rowCount: 1 }) // write audit
        .mockResolvedValueOnce({ rowCount: 1 }); // write outbox

      const result = await service.createRequest(TECH_A_CTX, {
        type: 'vacation',
        startDate: '2026-06-08',
        endDate: '2026-06-09',
        firstDayPart: 'full',
        lastDayPart: 'full',
        reason: 'Family holiday',
      });

      expect(result.id).toBe(LEAVE_ID);
      expect(result.status).toBe('pending');
      expect(result.allocations).toHaveLength(2);
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE leave_balances'),
        expect.arrayContaining([2.0, BALANCE_ID]),
      );
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO outbox_events'),
        expect.arrayContaining(['leave.requested']),
      );
    });

    it('rejects if endDate < startDate', async () => {
      await expect(
        service.createRequest(TECH_A_CTX, {
          type: 'vacation',
          startDate: '2026-06-10',
          endDate: '2026-06-05',
          firstDayPart: 'full',
          lastDayPart: 'full',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects single-day request with mismatching day parts', async () => {
      await expect(
        service.createRequest(TECH_A_CTX, {
          type: 'vacation',
          startDate: '2026-06-08',
          endDate: '2026-06-08',
          firstDayPart: 'am',
          lastDayPart: 'pm',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects multi-day request starting with am', async () => {
      await expect(
        service.createRequest(TECH_A_CTX, {
          type: 'vacation',
          startDate: '2026-06-08',
          endDate: '2026-06-09',
          firstDayPart: 'am',
          lastDayPart: 'full',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects vacation backdated > 30 days', async () => {
      await expect(
        service.createRequest(TECH_A_CTX, {
          type: 'vacation',
          startDate: '2020-01-01',
          endDate: '2020-01-02',
          firstDayPart: 'full',
          lastDayPart: 'full',
        }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('allows sick leave backdated > 30 days without balance check', async () => {
      const requestRow = {
        id: LEAVE_ID,
        user_id: TECH_A_CTX.userId,
        type: 'sick',
        start_date: '2025-01-07', // Tuesday
        end_date: '2025-01-07',
        first_day_part: 'full',
        last_day_part: 'full',
        days_requested: '1.0',
        status: 'pending',
      };
      const allocRow = { id: 'alloc-1', leave_request_id: LEAVE_ID, day: '2025-01-07', part: 'full' };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [requestRow] }) // insert leave_requests (no balance lock!)
        .mockResolvedValueOnce({ rows: [allocRow] }) // insert alloc
        .mockResolvedValueOnce({ rowCount: 1 }) // write audit
        .mockResolvedValueOnce({ rowCount: 1 }); // write outbox

      const res = await service.createRequest(TECH_A_CTX, {
        type: 'sick',
        startDate: '2025-01-07',
        endDate: '2025-01-07',
        firstDayPart: 'full',
        lastDayPart: 'full',
        reason: 'Flu',
      });

      expect(res.id).toBe(LEAVE_ID);
      expect(res.type).toBe('sick');
    });

    it('creates multi-day sick leave request without balance check', async () => {
      const requestRow = {
        id: LEAVE_ID,
        user_id: TECH_A_CTX.userId,
        type: 'sick',
        start_date: '2026-07-06', // Monday
        end_date: '2026-07-08', // Wednesday
        first_day_part: 'full',
        last_day_part: 'full',
        days_requested: '3.0',
        status: 'pending',
      };
      const allocRows = [
        { id: 'alloc-1', leave_request_id: LEAVE_ID, day: '2026-07-06', part: 'full' },
        { id: 'alloc-2', leave_request_id: LEAVE_ID, day: '2026-07-07', part: 'full' },
        { id: 'alloc-3', leave_request_id: LEAVE_ID, day: '2026-07-08', part: 'full' },
      ];

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [requestRow] }) // insert leave_requests
        .mockResolvedValueOnce({ rows: [allocRows[0]] }) // insert alloc day 1
        .mockResolvedValueOnce({ rows: [allocRows[1]] }) // insert alloc day 2
        .mockResolvedValueOnce({ rows: [allocRows[2]] }) // insert alloc day 3
        .mockResolvedValueOnce({ rowCount: 1 }) // write audit
        .mockResolvedValueOnce({ rowCount: 1 }); // write outbox

      const res = await service.createRequest(TECH_A_CTX, {
        type: 'sick',
        startDate: '2026-07-06',
        endDate: '2026-07-08',
        firstDayPart: 'full',
        lastDayPart: 'full',
        reason: 'Flu recovery',
      });

      expect(res.id).toBe(LEAVE_ID);
      expect(res.type).toBe('sick');
      expect(res.start_date).toBe('2026-07-06');
      expect(res.end_date).toBe('2026-07-08');
      expect(res.days_requested).toBe('3.0');
    });

    it('rejects if balance is insufficient (AC-L1)', async () => {
      const balanceRow = {
        id: BALANCE_ID,
        user_id: TECH_A_CTX.userId,
        type: 'vacation',
        year: 2026,
        entitled_days: '5.0',
        reserved_days: '4.0',
        used_days: '0.0', // available = 1.0 day
      };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [balanceRow] });

      // Requesting 2 days (June 8 to June 9, Mon-Tue) with only 1.0 day available
      await expect(
        service.createRequest(TECH_A_CTX, {
          type: 'vacation',
          startDate: '2026-06-08',
          endDate: '2026-06-09',
          firstDayPart: 'full',
          lastDayPart: 'full',
        }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('catches Postgres GiST exclusion error and throws LEAVE_OVERLAP (AC-L4)', async () => {
      const balanceRow = {
        id: BALANCE_ID,
        user_id: TECH_A_CTX.userId,
        type: 'vacation',
        year: 2026,
        entitled_days: '20.0',
        reserved_days: '0.0',
        used_days: '0.0',
      };
      const requestRow = { id: LEAVE_ID };

      const exclusionErr = new Error('conflicting key value violates exclusion constraint');
      (exclusionErr as any).code = '23P01';

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [balanceRow] }) // lock balance
        .mockResolvedValueOnce({ rowCount: 1 }) // update reserved_days
        .mockResolvedValueOnce({ rows: [requestRow] }) // insert leave_requests
        .mockRejectedValueOnce(exclusionErr); // insert allocation throws exclusion violation

      await expect(
        service.createRequest(TECH_A_CTX, {
          type: 'vacation',
          startDate: '2026-06-08',
          endDate: '2026-06-08',
          firstDayPart: 'full',
          lastDayPart: 'full',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('approveRequest', () => {
    it('approves pending request and converts reservation to consumption', async () => {
      const request = {
        id: LEAVE_ID,
        user_id: TECH_A_CTX.userId,
        type: 'vacation',
        days_requested: '1.0',
        status: 'pending',
      };
      const alloc = { day: '2026-06-08', part: 'full' };
      const balance = { id: BALANCE_ID, user_id: TECH_A_CTX.userId, type: 'vacation', year: 2026 };
      const updatedReq = { ...request, status: 'approved', decided_by: MANAGER_CTX.userId };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [request] }) // lock request
        .mockResolvedValueOnce({ rows: [{ id: TECH_A_CTX.userId }] }) // serialize with clock-in
        .mockResolvedValueOnce({ rows: [alloc] }) // query allocs
        .mockResolvedValueOnce({ rows: [balance] }) // lock balance
        .mockResolvedValueOnce({ rowCount: 1 }) // update balance (reserved - 1, used + 1)
        .mockResolvedValueOnce({ rowCount: 1 }) // insert ledger
        .mockResolvedValueOnce({ rows: [updatedReq] }) // update request
        .mockResolvedValueOnce({ rowCount: 1 }) // write audit
        .mockResolvedValueOnce({ rowCount: 1 }); // write outbox

      const res = await service.approveRequest(MANAGER_CTX, LEAVE_ID, { decisionNote: 'Approved' });

      expect(res.status).toBe('approved');
      expect(mockClient.query).toHaveBeenCalledWith(
        'SELECT id FROM users WHERE id = $1 FOR UPDATE', [TECH_A_CTX.userId],
      );
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE leave_balances'),
        expect.any(Array),
      );
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO outbox_events'),
        expect.arrayContaining(['leave.approved']),
      );
    });

    it('prevents self-approval by manager', async () => {
      const request = {
        id: LEAVE_ID,
        user_id: MANAGER_CTX.userId, // same user!
        type: 'vacation',
        status: 'pending',
      };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [request] });

      await expect(
        service.approveRequest(MANAGER_CTX, LEAVE_ID, {}),
      ).rejects.toThrow(ForbiddenException);
    });

    it('is idempotent if request already approved (AC-L2)', async () => {
      const request = {
        id: LEAVE_ID,
        user_id: TECH_A_CTX.userId,
        type: 'vacation',
        status: 'approved',
      };
      const allocs = [{ id: 'alloc-1', day: '2026-06-08', part: 'full' }];

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [request] }) // lock request
        .mockResolvedValueOnce({ rows: allocs }); // query allocs

      const res = await service.approveRequest(MANAGER_CTX, LEAVE_ID, {});
      expect(res.status).toBe('approved');
      // Balance consumption was NOT executed again
      expect(mockClient.query).not.toHaveBeenCalledWith(
        expect.stringContaining('UPDATE leave_balances'),
        expect.any(Array),
      );
    });
  });

  describe('rejectRequest', () => {
    it('rejects pending request and releases reservation and allocations', async () => {
      const request = {
        id: LEAVE_ID,
        user_id: TECH_A_CTX.userId,
        type: 'vacation',
        status: 'pending',
      };
      const alloc = { day: '2026-06-08', part: 'full' };
      const balance = { id: BALANCE_ID, user_id: TECH_A_CTX.userId, type: 'vacation', year: 2026 };
      const updatedReq = { ...request, status: 'rejected', decided_by: MANAGER_CTX.userId };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [request] }) // lock request
        .mockResolvedValueOnce({ rows: [alloc] }) // query allocs
        .mockResolvedValueOnce({ rows: [balance] }) // lock balance
        .mockResolvedValueOnce({ rowCount: 1 }) // update balance (reserved - 1)
        .mockResolvedValueOnce({ rowCount: 1 }) // insert ledger
        .mockResolvedValueOnce({ rowCount: 1 }) // update allocations released_at = now()
        .mockResolvedValueOnce({ rows: [updatedReq] }) // update request
        .mockResolvedValueOnce({ rowCount: 1 }) // write audit
        .mockResolvedValueOnce({ rowCount: 1 }); // write outbox

      const res = await service.rejectRequest(MANAGER_CTX, LEAVE_ID, { decisionNote: 'Staff shortage' });

      expect(res.status).toBe('rejected');
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE leave_day_allocations'),
        expect.any(Array),
      );
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO outbox_events'),
        expect.arrayContaining(['leave.rejected']),
      );
    });
  });

  describe('cancelRequest', () => {
    it('technician cancels own pending request', async () => {
      const request = {
        id: LEAVE_ID,
        user_id: TECH_A_CTX.userId,
        type: 'vacation',
        status: 'pending',
      };
      const alloc = { day: '2026-06-08', part: 'full' };
      const balance = { id: BALANCE_ID, user_id: TECH_A_CTX.userId, type: 'vacation', year: 2026 };
      const updatedReq = { ...request, status: 'cancelled' };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [request] }) // lock request
        .mockResolvedValueOnce({ rows: [alloc] }) // query allocs
        .mockResolvedValueOnce({ rows: [balance] }) // lock balance
        .mockResolvedValueOnce({ rowCount: 1 }) // update balance
        .mockResolvedValueOnce({ rowCount: 1 }) // insert ledger
        .mockResolvedValueOnce({ rowCount: 1 }) // release allocs
        .mockResolvedValueOnce({ rows: [updatedReq] }) // update request
        .mockResolvedValueOnce({ rowCount: 1 }) // write audit
        .mockResolvedValueOnce({ rowCount: 1 }); // write outbox

      const res = await service.cancelRequest(TECH_A_CTX, LEAVE_ID);
      expect(res.status).toBe('cancelled');
    });

    it('denies technician from cancelling colleague request (404)', async () => {
      const request = {
        id: LEAVE_ID,
        user_id: TECH_A_CTX.userId, // belongs to Tech A
        status: 'pending',
      };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [request] });

      // Tech B attempts to cancel Tech A's request
      await expect(
        service.cancelRequest(TECH_B_CTX, LEAVE_ID),
      ).rejects.toThrow(NotFoundException);
    });

    it('denies technician from cancelling approved request (must contact manager)', async () => {
      const request = {
        id: LEAVE_ID,
        user_id: TECH_A_CTX.userId,
        status: 'approved',
      };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [request] });

      await expect(
        service.cancelRequest(TECH_A_CTX, LEAVE_ID),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('adjustBalance', () => {
    it('owner adjusts employee balance and writes ledger entry', async () => {
      const bal = {
        id: BALANCE_ID,
        user_id: TECH_A_CTX.userId,
        type: 'vacation',
        year: 2026,
        entitled_days: '25.0',
        reserved_days: '0.0',
        used_days: '0.0',
      };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [bal] }) // lock balance
        .mockResolvedValueOnce({ rows: [{ ...bal, entitled_days: '30.0' }] }) // update balance
        .mockResolvedValueOnce({ rowCount: 1 }) // insert ledger
        .mockResolvedValueOnce({ rowCount: 1 }); // write audit

      const res = await service.adjustBalance(OWNER_CTX, TECH_A_CTX.userId, {
        type: 'vacation',
        year: 2026,
        days: 5.0,
        note: 'Special annual bonus days',
      });

      expect(res.entitledDays).toBe(30.0);
      expect(res.availableDays).toBe(30.0);
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO leave_ledger_entries'),
        expect.any(Array),
      );
    });

    it('denies non-owner from adjusting balance', async () => {
      await expect(
        service.adjustBalance(MANAGER_CTX, TECH_A_CTX.userId, {
          type: 'vacation',
          year: 2026,
          days: 5.0,
          note: 'Unauthorized',
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
