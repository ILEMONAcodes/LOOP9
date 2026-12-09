import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { organizationPredicate } from '../../database/tenant-scope.js';
import { TransactionService } from '../../database/transaction.service.js';
import { ClockService } from '../../common/services/clock.service.js';
import {
  LeaveBalanceRecord,
  LeaveBalanceSummary,
  LeaveCalendarItem,
  LeaveContext,
  LeaveDayAllocationRecord,
  LeaveRequestRecord,
  LeaveRequestWithDetails,
  LeaveType,
} from './leave.types.js';
import { CreateLeaveRequestDto } from './dto/create-leave-request.dto.js';
import { DecideLeaveDto } from './dto/decide-leave.dto.js';
import { AdjustBalanceDto } from './dto/adjust-balance.dto.js';
import { ListLeaveRequestsDto } from './dto/list-leave-requests.dto.js';
import { LeaveCalendarDto } from './dto/leave-calendar.dto.js';
import { WorkingDaysCalculator } from './working-days.calculator.js';
import { R2StorageService } from '../media/r2-storage.service.js';

@Injectable()
export class LeaveService {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly transactions: TransactionService,
    private readonly clock: ClockService,
    private readonly r2: R2StorageService,
  ) {}

  private isManager(role: string): boolean {
    return role === 'owner' || role === 'manager';
  }

  private avatarUrl(key?: string | null): string | null {
    return key ? this.r2.getPublicUrl(key) : null;
  }

  private isOwner(role: string): boolean {
    return role === 'owner';
  }

  private async audit(
    client: PoolClient,
    ctx: LeaveContext,
    action: string,
    entityType: string,
    entityId: string,
    before: unknown = null,
    after: unknown = null,
    reason?: string,
  ): Promise<void> {
    await client.query(
      `INSERT INTO audit_log (
         actor_id, actor_role, action, entity_type, entity_id, before, after, reason
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)`,
      [
        ctx.userId,
        ctx.role,
        action,
        entityType,
        entityId,
        before ? JSON.stringify(before) : null,
        after ? JSON.stringify(after) : null,
        reason ?? null,
      ],
    );
  }

  private async emitEvent(
    client: PoolClient,
    eventType: string,
    aggregateId: string,
    payload: Record<string, unknown>,
    ctx: LeaveContext,
  ): Promise<void> {
    // ARCHITECTURE.md §5/§7: events caused by a sync operation carry
    // source='sync' and causation_id=op_id; every other caller stays 'api'.
    const source = ctx.source ?? 'api';
    const causationId = ctx.source === 'sync' ? (ctx.causationId ?? null) : null;
    await client.query(
      `INSERT INTO outbox_events (
         event_type, aggregate_type, aggregate_id, actor_id, actor_role, payload, source, causation_id
       )
       VALUES ($1, 'leave_request', $2, $3, $4, $5::jsonb, $6, $7::uuid)`,
      [eventType, aggregateId, ctx.userId, ctx.role, JSON.stringify(payload), source, causationId],
    );
  }

  async createRequest(
    ctx: LeaveContext,
    dto: CreateLeaveRequestDto,
  ): Promise<LeaveRequestWithDetails> {
    if (dto.type === 'vacation' || dto.type === 'sick') {
      if (dto.firstDayPart !== 'full' || dto.lastDayPart !== 'full') {
        throw new BadRequestException({
          code: 'INVALID_DAY_PARTS',
          message: 'Vacation and sick leave must be full-day requests',
        });
      }
    }

    // 1. Validate date ordering
    if (dto.endDate < dto.startDate) {
      throw new BadRequestException({
        code: 'INVALID_DATE_RANGE',
        message: 'endDate must be greater than or equal to startDate',
      });
    }

    // 2. Validate single-day vs multi-day parts
    const isSingleDay = dto.startDate === dto.endDate;
    if (isSingleDay && dto.firstDayPart !== dto.lastDayPart) {
      throw new BadRequestException({
        code: 'INVALID_DAY_PARTS',
        message: 'Single day leave must have identical firstDayPart and lastDayPart',
      });
    }
    if (!isSingleDay) {
      if (dto.firstDayPart === 'am') {
        throw new BadRequestException({
          code: 'INVALID_DAY_PARTS',
          message: 'Multi-day leave firstDayPart must be "full" or "pm"',
        });
      }
      if (dto.lastDayPart === 'pm') {
        throw new BadRequestException({
          code: 'INVALID_DAY_PARTS',
          message: 'Multi-day leave lastDayPart must be "full" or "am"',
        });
      }
    }

    // 3. Validate backdating (> 30 days only allowed for sick leave)
    const now = this.clock.now();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    if (dto.type !== 'sick' && dto.startDate < thirtyDaysAgo) {
      throw new UnprocessableEntityException({
        code: 'LEAVE_BACKDATED_TOO_FAR',
        message: 'Non-sick leave cannot be backdated more than 30 days',
      });
    }

    // 4. Query company settings & public holidays for working day expansion
    const { rows: companyRows } = await this.pool.query<{
      holiday_region: string | null;
      timezone: string;
    }>(`SELECT holiday_region, timezone FROM company_settings WHERE ${organizationPredicate()}`);
    const region = companyRows[0]?.holiday_region ?? 'DE-BY';

    const { rows: dbHolidays } = await this.pool.query<{ date: string }>(
      `SELECT date::text FROM public_holidays WHERE region = $1`,
      [region],
    );
    const customHolidays = new Set(dbHolidays.map((h) => h.date));

    const expansion = WorkingDaysCalculator.expandLeaveRequest(
      dto.startDate,
      dto.endDate,
      dto.firstDayPart,
      dto.lastDayPart,
      region,
      customHolidays,
    );

    if (expansion.daysRequested === 0) {
      throw new UnprocessableEntityException({
        code: 'LEAVE_NO_WORKING_DAYS',
        message: 'Requested date range contains no working days',
      });
    }

    return this.transactions.executeTransaction(async (client) => {
      // Idempotency check for offline sync
      if (dto.clientRequestId) {
        const { rows: existing } = await client.query<LeaveRequestRecord>(
          `SELECT * FROM leave_requests WHERE client_request_id = $1`,
          [dto.clientRequestId],
        );
        if (existing[0]) {
          const { rows: allocs } = await client.query<LeaveDayAllocationRecord>(
            `SELECT * FROM leave_day_allocations WHERE leave_request_id = $1 ORDER BY day ASC`,
            [existing[0].id],
          );
          return { ...existing[0], allocations: allocs };
        }
      }

      // Check balance and reserve for vacation / overtime_compensation
      const balanceIds: string[] = [];
      if (dto.type !== 'sick') {
        for (const [year, neededDays] of expansion.daysByYear.entries()) {
          let { rows: balances } = await client.query<LeaveBalanceRecord>(
            `SELECT * FROM leave_balances
             WHERE user_id = $1 AND type = $2 AND year = $3
             FOR UPDATE`,
            [ctx.userId, dto.type, year],
          );

          if (!balances[0]) {
            const { rows: newBal } = await client.query<LeaveBalanceRecord>(
              `INSERT INTO leave_balances (user_id, type, year, entitled_days, reserved_days, used_days)
               VALUES ($1, $2, $3, 0, 0, 0)
               RETURNING *`,
              [ctx.userId, dto.type, year],
            );
            balances = newBal;
          }

          const bal = balances[0];
          const entitled = Number(bal.entitled_days);
          const reserved = Number(bal.reserved_days);
          const used = Number(bal.used_days);
          const available = entitled - (reserved + used);

          if (available < neededDays) {
            throw new UnprocessableEntityException({
              code: 'INSUFFICIENT_LEAVE_BALANCE',
              message: `Insufficient ${dto.type} balance for year ${year}. Available: ${available}, Requested: ${neededDays}`,
            });
          }

          await client.query(
            `UPDATE leave_balances
             SET reserved_days = reserved_days + $1, updated_at = now()
             WHERE id = $2`,
            [neededDays, bal.id],
          );

          balanceIds.push(bal.id);
        }
      }

      // Insert leave request
      const { rows: requestRows } = await client.query<LeaveRequestRecord>(
        `INSERT INTO leave_requests (
           user_id, type, start_date, end_date, first_day_part, last_day_part,
           days_requested, status, reason, client_request_id, version
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8, $9, 1)
         RETURNING *`,
        [
          ctx.userId,
          dto.type,
          dto.startDate,
          dto.endDate,
          dto.firstDayPart,
          dto.lastDayPart,
          expansion.daysRequested,
          dto.reason ?? null,
          dto.clientRequestId ?? null,
        ],
      );
      const request = requestRows[0];

      // Insert allocations and catch GiST exclusion violation
      const insertedAllocs: LeaveDayAllocationRecord[] = [];
      try {
        for (const alloc of expansion.allocations) {
          const { rows: allocRows } = await client.query<LeaveDayAllocationRecord>(
            `INSERT INTO leave_day_allocations (leave_request_id, user_id, day, part)
             VALUES ($1, $2, $3, $4)
             RETURNING *`,
            [request.id, ctx.userId, alloc.day, alloc.part],
          );
          insertedAllocs.push(allocRows[0]);
        }
      } catch (err: unknown) {
        const error = err as { code?: string; message?: string };
        if (error.code === '23P01' || error.message?.includes('leave_day_allocations')) {
          throw new ConflictException({
            code: 'LEAVE_OVERLAP',
            message: 'Leave overlaps with an existing leave allocation on the same date and time slot',
          });
        }
        throw err;
      }

      // Record ledger reservations
      if (dto.type !== 'sick') {
        for (let i = 0; i < balanceIds.length; i++) {
          const balId = balanceIds[i];
          const year = Array.from(expansion.daysByYear.keys())[i];
          const days = expansion.daysByYear.get(year) ?? 0;
          await client.query(
            `INSERT INTO leave_ledger_entries (balance_id, leave_request_id, kind, days, actor_id, note)
             VALUES ($1, $2, 'reservation', $3, $4, $5)`,
            [balId, request.id, days, ctx.userId, `Pending reservation for ${dto.type} leave`],
          );
        }
      }

      await this.audit(client, ctx, 'leave.requested', 'leave_request', request.id, null, request);
      await this.emitEvent(client, 'leave.requested', request.id, {
        leaveRequestId: request.id,
        userId: ctx.userId,
        type: request.type,
        startDate: dto.startDate,
        endDate: dto.endDate,
        daysRequested: request.days_requested,
      }, ctx);

      return {
        ...request,
        allocations: insertedAllocs,
      };
    });
  }

  async approveRequest(
    ctx: LeaveContext,
    requestId: string,
    dto: DecideLeaveDto,
  ): Promise<LeaveRequestWithDetails> {
    if (!this.isManager(ctx.role)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Only managers and owners can approve leave requests',
      });
    }

    return this.transactions.executeTransaction(async (client) => {
      const { rows: reqRows } = await client.query<LeaveRequestRecord>(
        `SELECT * FROM leave_requests WHERE id = $1 FOR UPDATE`,
        [requestId],
      );
      if (!reqRows[0]) {
        throw new NotFoundException({
          code: 'LEAVE_REQUEST_NOT_FOUND',
          message: 'Leave request not found',
        });
      }
      const request = reqRows[0];

      // Self-approval check
      if (ctx.userId === request.user_id && ctx.role !== 'owner') {
        throw new ForbiddenException({
          code: 'FORBIDDEN_SELF_APPROVAL',
          message: 'Managers cannot approve their own leave requests',
        });
      }

      // Idempotent: already approved
      if (request.status === 'approved') {
        const { rows: allocs } = await client.query<LeaveDayAllocationRecord>(
          `SELECT * FROM leave_day_allocations WHERE leave_request_id = $1 ORDER BY day ASC`,
          [request.id],
        );
        return { ...request, allocations: allocs };
      }

      if (request.status !== 'pending') {
        throw new ConflictException({
          code: 'LEAVE_NOT_APPROVABLE',
          message: `Cannot approve leave request with status "${request.status}"`,
        });
      }

      // Serialize approval with time transitions, which lock the same user.
      await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [request.user_id]);

      // Query allocations to determine days by year
      const { rows: allocs } = await client.query<LeaveDayAllocationRecord>(
        `SELECT * FROM leave_day_allocations WHERE leave_request_id = $1 ORDER BY day ASC`,
        [request.id],
      );

      // Convert reservation to consumption
      if (request.type !== 'sick') {
        const daysByYear = new Map<number, number>();
        for (const a of allocs) {
          const yr = new Date(a.day).getUTCFullYear();
          const d = a.part === 'full' ? 1.0 : 0.5;
          daysByYear.set(yr, Number(((daysByYear.get(yr) ?? 0) + d).toFixed(1)));
        }

        for (const [year, days] of daysByYear.entries()) {
          const { rows: balances } = await client.query<LeaveBalanceRecord>(
            `SELECT * FROM leave_balances
             WHERE user_id = $1 AND type = $2 AND year = $3
             FOR UPDATE`,
            [request.user_id, request.type, year],
          );
          if (balances[0]) {
            const bal = balances[0];
            await client.query(
              `UPDATE leave_balances
               SET reserved_days = GREATEST(0, reserved_days - $1),
                   used_days = used_days + $1,
                   updated_at = now()
               WHERE id = $2`,
              [days, bal.id],
            );

            await client.query(
              `INSERT INTO leave_ledger_entries (balance_id, leave_request_id, kind, days, actor_id, note)
               VALUES ($1, $2, 'consumption', $3, $4, $5)`,
              [bal.id, request.id, days, ctx.userId, dto.decisionNote ?? 'Approved by manager'],
            );
          }
        }
      }

      const { rows: updatedRows } = await client.query<LeaveRequestRecord>(
        `UPDATE leave_requests
         SET status = 'approved',
             decided_by = $1,
             decided_at = now(),
             decision_note = $2,
             version = version + 1,
             updated_at = now()
         WHERE id = $3
         RETURNING *`,
        [ctx.userId, dto.decisionNote ?? null, request.id],
      );
      const updated = updatedRows[0];

      await this.audit(client, ctx, 'leave.approved', 'leave_request', updated.id, request, updated);
      await this.emitEvent(client, 'leave.approved', updated.id, {
        leaveRequestId: updated.id,
        userId: updated.user_id,
        decidedBy: ctx.userId,
      }, ctx);

      return {
        ...updated,
        allocations: allocs,
      };
    });
  }

  async rejectRequest(
    ctx: LeaveContext,
    requestId: string,
    dto: DecideLeaveDto,
  ): Promise<LeaveRequestWithDetails> {
    if (!this.isManager(ctx.role)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Only managers and owners can reject leave requests',
      });
    }

    return this.transactions.executeTransaction(async (client) => {
      const { rows: reqRows } = await client.query<LeaveRequestRecord>(
        `SELECT * FROM leave_requests WHERE id = $1 FOR UPDATE`,
        [requestId],
      );
      if (!reqRows[0]) {
        throw new NotFoundException({
          code: 'LEAVE_REQUEST_NOT_FOUND',
          message: 'Leave request not found',
        });
      }
      const request = reqRows[0];

      // Self-decision check
      if (ctx.userId === request.user_id && ctx.role !== 'owner') {
        throw new ForbiddenException({
          code: 'FORBIDDEN_SELF_APPROVAL',
          message: 'Managers cannot decide their own leave requests',
        });
      }

      // Idempotent: already rejected
      if (request.status === 'rejected') {
        const { rows: allocs } = await client.query<LeaveDayAllocationRecord>(
          `SELECT * FROM leave_day_allocations WHERE leave_request_id = $1 ORDER BY day ASC`,
          [request.id],
        );
        return { ...request, allocations: allocs };
      }

      if (request.status !== 'pending') {
        throw new ConflictException({
          code: 'LEAVE_ALREADY_DECIDED',
          message: `Cannot reject leave request with status "${request.status}"`,
        });
      }

      const { rows: allocs } = await client.query<LeaveDayAllocationRecord>(
        `SELECT * FROM leave_day_allocations WHERE leave_request_id = $1 ORDER BY day ASC`,
        [request.id],
      );

      // Release reserved balance
      if (request.type !== 'sick') {
        const daysByYear = new Map<number, number>();
        for (const a of allocs) {
          const yr = new Date(a.day).getUTCFullYear();
          const d = a.part === 'full' ? 1.0 : 0.5;
          daysByYear.set(yr, Number(((daysByYear.get(yr) ?? 0) + d).toFixed(1)));
        }

        for (const [year, days] of daysByYear.entries()) {
          const { rows: balances } = await client.query<LeaveBalanceRecord>(
            `SELECT * FROM leave_balances
             WHERE user_id = $1 AND type = $2 AND year = $3
             FOR UPDATE`,
            [request.user_id, request.type, year],
          );
          if (balances[0]) {
            const bal = balances[0];
            await client.query(
              `UPDATE leave_balances
               SET reserved_days = GREATEST(0, reserved_days - $1),
                   updated_at = now()
               WHERE id = $2`,
              [days, bal.id],
            );

            await client.query(
              `INSERT INTO leave_ledger_entries (balance_id, leave_request_id, kind, days, actor_id, note)
               VALUES ($1, $2, 'release', $3, $4, $5)`,
              [bal.id, request.id, days, ctx.userId, dto.decisionNote ?? 'Rejected by manager'],
            );
          }
        }
      }

      // Release allocations
      await client.query(
        `UPDATE leave_day_allocations
         SET released_at = now()
         WHERE leave_request_id = $1 AND released_at IS NULL`,
        [request.id],
      );

      const { rows: updatedRows } = await client.query<LeaveRequestRecord>(
        `UPDATE leave_requests
         SET status = 'rejected',
             decided_by = $1,
             decided_at = now(),
             decision_note = $2,
             version = version + 1,
             updated_at = now()
         WHERE id = $3
         RETURNING *`,
        [ctx.userId, dto.decisionNote ?? null, request.id],
      );
      const updated = updatedRows[0];

      await this.audit(client, ctx, 'leave.rejected', 'leave_request', updated.id, request, updated);
      await this.emitEvent(client, 'leave.rejected', updated.id, {
        leaveRequestId: updated.id,
        userId: updated.user_id,
        decidedBy: ctx.userId,
      }, ctx);

      return {
        ...updated,
        allocations: allocs.map((a) => ({ ...a, released_at: new Date() })),
      };
    });
  }

  async cancelRequest(ctx: LeaveContext, requestId: string): Promise<LeaveRequestWithDetails> {
    return this.transactions.executeTransaction(async (client) => {
      const { rows: reqRows } = await client.query<LeaveRequestRecord>(
        `SELECT * FROM leave_requests WHERE id = $1 FOR UPDATE`,
        [requestId],
      );
      if (!reqRows[0]) {
        throw new NotFoundException({
          code: 'LEAVE_REQUEST_NOT_FOUND',
          message: 'Leave request not found',
        });
      }
      const request = reqRows[0];

      // Anti-enumeration: unowned request returns 404 for technician
      if (!this.isManager(ctx.role) && request.user_id !== ctx.userId) {
        throw new NotFoundException({
          code: 'LEAVE_REQUEST_NOT_FOUND',
          message: 'Leave request not found',
        });
      }

      // Idempotent: already cancelled
      if (request.status === 'cancelled') {
        const { rows: allocs } = await client.query<LeaveDayAllocationRecord>(
          `SELECT * FROM leave_day_allocations WHERE leave_request_id = $1 ORDER BY day ASC`,
          [request.id],
        );
        return { ...request, allocations: allocs };
      }

      // Technicians can only cancel pending requests
      if (!this.isManager(ctx.role) && request.status !== 'pending') {
        throw new ConflictException({
          code: 'LEAVE_NOT_CANCELLABLE',
          message: 'Technicians can only cancel pending leave requests',
        });
      }

      if (request.status === 'rejected') {
        throw new ConflictException({
          code: 'LEAVE_NOT_CANCELLABLE',
          message: 'Cannot cancel an already rejected leave request',
        });
      }

      const { rows: allocs } = await client.query<LeaveDayAllocationRecord>(
        `SELECT * FROM leave_day_allocations WHERE leave_request_id = $1 ORDER BY day ASC`,
        [request.id],
      );

      // Release balance (either reserved or used depending on pending vs approved)
      if (request.type !== 'sick') {
        const daysByYear = new Map<number, number>();
        for (const a of allocs) {
          const yr = new Date(a.day).getUTCFullYear();
          const d = a.part === 'full' ? 1.0 : 0.5;
          daysByYear.set(yr, Number(((daysByYear.get(yr) ?? 0) + d).toFixed(1)));
        }

        for (const [year, days] of daysByYear.entries()) {
          const { rows: balances } = await client.query<LeaveBalanceRecord>(
            `SELECT * FROM leave_balances
             WHERE user_id = $1 AND type = $2 AND year = $3
             FOR UPDATE`,
            [request.user_id, request.type, year],
          );
          if (balances[0]) {
            const bal = balances[0];
            if (request.status === 'pending') {
              await client.query(
                `UPDATE leave_balances
                 SET reserved_days = GREATEST(0, reserved_days - $1), updated_at = now()
                 WHERE id = $2`,
                [days, bal.id],
              );
            } else if (request.status === 'approved') {
              await client.query(
                `UPDATE leave_balances
                 SET used_days = GREATEST(0, used_days - $1), updated_at = now()
                 WHERE id = $2`,
                [days, bal.id],
              );
            }

            await client.query(
              `INSERT INTO leave_ledger_entries (balance_id, leave_request_id, kind, days, actor_id, note)
               VALUES ($1, $2, 'release', $3, $4, $5)`,
              [bal.id, request.id, days, ctx.userId, 'Cancelled request'],
            );
          }
        }
      }

      // Mark allocations released
      await client.query(
        `UPDATE leave_day_allocations
         SET released_at = now()
         WHERE leave_request_id = $1 AND released_at IS NULL`,
        [request.id],
      );

      const { rows: updatedRows } = await client.query<LeaveRequestRecord>(
        `UPDATE leave_requests
         SET status = 'cancelled',
             version = version + 1,
             updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [request.id],
      );
      const updated = updatedRows[0];

      await this.audit(client, ctx, 'leave.cancelled', 'leave_request', updated.id, request, updated);
      await this.emitEvent(client, 'leave.cancelled', updated.id, {
        leaveRequestId: updated.id,
        userId: updated.user_id,
        cancelledBy: ctx.userId,
      }, ctx);

      return {
        ...updated,
        allocations: allocs.map((a) => ({ ...a, released_at: new Date() })),
      };
    });
  }

  async getBalances(
    ctx: LeaveContext,
    targetUserId: string,
    queryYear?: number,
  ): Promise<LeaveBalanceSummary[]> {
    if (!this.isManager(ctx.role) && ctx.userId !== targetUserId) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Cannot view leave balances of another user',
      });
    }

    const year = queryYear ?? this.clock.now().getUTCFullYear();
    const { rows: balances } = await this.pool.query<LeaveBalanceRecord>(
      `SELECT * FROM leave_balances WHERE user_id = $1 AND year = $2`,
      [targetUserId, year],
    );

    const types: LeaveType[] = ['vacation', 'overtime_compensation'];
    return types.map((t) => {
      const b = balances.find((r) => r.type === t);
      const entitled = Number(b?.entitled_days ?? 0);
      const reserved = Number(b?.reserved_days ?? 0);
      const used = Number(b?.used_days ?? 0);
      return {
        type: t,
        year,
        entitledDays: entitled,
        reservedDays: reserved,
        usedDays: used,
        availableDays: Number((entitled - (reserved + used)).toFixed(1)),
      };
    });
  }

  async adjustBalance(
    ctx: LeaveContext,
    targetUserId: string,
    dto: AdjustBalanceDto,
  ): Promise<LeaveBalanceSummary> {
    if (!this.isOwner(ctx.role)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Only owners can adjust leave balances',
      });
    }

    return this.transactions.executeTransaction(async (client) => {
      let { rows: balances } = await client.query<LeaveBalanceRecord>(
        `SELECT * FROM leave_balances
         WHERE user_id = $1 AND type = $2 AND year = $3
         FOR UPDATE`,
        [targetUserId, dto.type, dto.year],
      );

      if (!balances[0]) {
        const { rows: newBal } = await client.query<LeaveBalanceRecord>(
          `INSERT INTO leave_balances (user_id, type, year, entitled_days, reserved_days, used_days)
           VALUES ($1, $2, $3, $4, 0, 0)
           RETURNING *`,
          [targetUserId, dto.type, dto.year, dto.days],
        );
        balances = newBal;
      } else {
        const { rows: updated } = await client.query<LeaveBalanceRecord>(
          `UPDATE leave_balances
           SET entitled_days = entitled_days + $1, updated_at = now()
           WHERE id = $2
           RETURNING *`,
          [dto.days, balances[0].id],
        );
        balances = updated;
      }

      const bal = balances[0];
      await client.query(
        `INSERT INTO leave_ledger_entries (balance_id, kind, days, actor_id, note)
         VALUES ($1, 'adjustment', $2, $3, $4)`,
        [bal.id, dto.days, ctx.userId, dto.note],
      );

      await this.audit(
        client,
        ctx,
        'leave.balance_adjusted',
        'leave_balance',
        bal.id,
        null,
        bal,
        dto.note,
      );

      const entitled = Number(bal.entitled_days);
      const reserved = Number(bal.reserved_days);
      const used = Number(bal.used_days);

      return {
        type: bal.type,
        year: bal.year,
        entitledDays: entitled,
        reservedDays: reserved,
        usedDays: used,
        availableDays: Number((entitled - (reserved + used)).toFixed(1)),
      };
    });
  }

  async listRequests(
    ctx: LeaveContext,
    query: ListLeaveRequestsDto,
  ): Promise<{ items: LeaveRequestWithDetails[]; nextCursor: string | null; hasMore: boolean }> {
    const isMgr = this.isManager(ctx.role);
    const targetUserId = isMgr && query.userId ? query.userId : ctx.userId;

    const limit = query.limit ?? 20;
    const conditions: string[] = [];
    const values: unknown[] = [];
    let p = 1;

    if (!isMgr || query.userId) {
      conditions.push(`lr.user_id = $${p++}`);
      values.push(targetUserId);
    }

    if (query.status) {
      conditions.push(`lr.status = $${p++}`);
      values.push(query.status);
    }

    // plan.md decision 10: `?type=` filters server-side (vacation | overtime_compensation | sick).
    const typeFilter = (query as { type?: string }).type;
    if (typeFilter) {
      conditions.push(`lr.type = $${p++}`);
      values.push(typeFilter);
    }

    if (query.year) {
      conditions.push(`EXTRACT(YEAR FROM lr.start_date) = $${p++}`);
      values.push(query.year);
    }

    if (query.cursor) {
      try {
        const decoded = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8'));
        conditions.push(`(lr.created_at, lr.id) < ($${p++}, $${p++})`);
        values.push(decoded.at, decoded.id);
      } catch {
        // Ignore invalid cursor
      }
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    values.push(limit + 1);

    const { rows: requests } = await this.pool.query<
      LeaveRequestRecord & {
        first_name: string;
        last_name: string;
        email: string;
        avatar_storage_key?: string | null;
      }
    >(
      `SELECT lr.*, u.first_name, u.last_name, u.email,
              ma.storage_key AS avatar_storage_key
       FROM leave_requests lr
       JOIN users u ON u.id = lr.user_id
       LEFT JOIN media_attachments ma
         ON ma.id = u.avatar_media_id AND ma.scope = 'profile' AND ma.status = 'ready'
       ${whereClause}
       ORDER BY lr.created_at DESC, lr.id DESC
       LIMIT $${p}`,
      values,
    );

    const hasMore = requests.length > limit;
    if (hasMore) requests.pop();

    if (requests.length === 0) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    const requestIds = requests.map((r) => r.id);
    const { rows: allAllocations } = await this.pool.query<LeaveDayAllocationRecord>(
      `SELECT * FROM leave_day_allocations
       WHERE leave_request_id = ANY($1::uuid[])
       ORDER BY day ASC`,
      [requestIds],
    );

    const allocMap = new Map<string, LeaveDayAllocationRecord[]>();
    for (const a of allAllocations) {
      const list = allocMap.get(a.leave_request_id) ?? [];
      list.push(a);
      allocMap.set(a.leave_request_id, list);
    }

    const items: LeaveRequestWithDetails[] = requests.map((r) => ({
      ...r,
      allocations: allocMap.get(r.id) ?? [],
      user: {
        id: r.user_id,
        firstName: r.first_name,
        lastName: r.last_name,
        email: r.email,
        avatarUrl: this.avatarUrl(r.avatar_storage_key),
      },
    }));

    let nextCursor: string | null = null;
    if (hasMore && items.length > 0) {
      const last = items[items.length - 1];
      nextCursor = Buffer.from(
        JSON.stringify({ at: last.created_at.toISOString(), id: last.id }),
      ).toString('base64url');
    }

    return { items, nextCursor, hasMore };
  }

  async getRequest(ctx: LeaveContext, requestId: string): Promise<LeaveRequestWithDetails> {
    const { rows: reqs } = await this.pool.query<
      LeaveRequestRecord & {
        first_name: string;
        last_name: string;
        email: string;
        avatar_storage_key?: string | null;
      }
    >(
      `SELECT lr.*, u.first_name, u.last_name, u.email,
              ma.storage_key AS avatar_storage_key
       FROM leave_requests lr
       JOIN users u ON u.id = lr.user_id
       LEFT JOIN media_attachments ma
         ON ma.id = u.avatar_media_id AND ma.scope = 'profile' AND ma.status = 'ready'
       WHERE lr.id = $1`,
      [requestId],
    );

    const req = reqs[0];
    if (!req) {
      throw new NotFoundException({
        code: 'LEAVE_REQUEST_NOT_FOUND',
        message: 'Leave request not found',
      });
    }

    // Technician accessing someone else's request receives 404 (anti-enumeration)
    if (!this.isManager(ctx.role) && req.user_id !== ctx.userId) {
      throw new NotFoundException({
        code: 'LEAVE_REQUEST_NOT_FOUND',
        message: 'Leave request not found',
      });
    }

    const { rows: allocs } = await this.pool.query<LeaveDayAllocationRecord>(
      `SELECT * FROM leave_day_allocations WHERE leave_request_id = $1 ORDER BY day ASC`,
      [req.id],
    );

    return {
      ...req,
      allocations: allocs,
      user: {
        id: req.user_id,
        firstName: req.first_name,
        lastName: req.last_name,
        email: req.email,
        avatarUrl: this.avatarUrl(req.avatar_storage_key),
      },
    };
  }

  async getCalendar(ctx: LeaveContext, query: LeaveCalendarDto): Promise<LeaveCalendarItem[]> {
    const isMgr = this.isManager(ctx.role);

    const values: unknown[] = [query.startDate, query.endDate];
    let userFilter = '';
    if (query.userId) {
      values.push(query.userId);
      userFilter = `AND a.user_id = $3`;
    }

    const { rows } = await this.pool.query<{
      id: string;
      user_id: string;
      first_name: string;
      last_name: string;
      day: string;
      part: string;
      type: string;
      status: string;
      reason: string | null;
    }>(
      `SELECT a.id, a.user_id, u.first_name, u.last_name,
              a.day::text, a.part, lr.type, lr.status, lr.reason
       FROM leave_day_allocations a
       JOIN leave_requests lr ON lr.id = a.leave_request_id
       JOIN users u ON u.id = a.user_id
       WHERE a.day BETWEEN $1 AND $2
         AND a.released_at IS NULL
         ${userFilter}
       ORDER BY a.day ASC, u.last_name ASC, u.first_name ASC`,
      values,
    );

    return rows
      .filter((r) => {
        // Managers see all pending and approved
        if (isMgr) return true;
        // Technicians see own leaves in all statuses, or colleagues' approved leaves
        return r.user_id === ctx.userId || r.status === 'approved';
      })
      .map((r) => {
        const isSelf = r.user_id === ctx.userId;
        // For colleagues viewing another employee's sick leave: sanitize to generic 'absence'
        const displayType: LeaveType | 'absence' =
          !isMgr && !isSelf && r.type === 'sick' ? 'absence' : (r.type as LeaveType);
        // Do not expose colleague's private reason to peers
        const displayReason = isMgr || isSelf ? (r.reason ?? undefined) : undefined;

        return {
          id: r.id,
          userId: r.user_id,
          userFullName: `${r.first_name} ${r.last_name}`,
          day: r.day,
          part: r.part as LeaveCalendarItem['part'],
          type: displayType,
          status: r.status as LeaveCalendarItem['status'],
          reason: displayReason,
        };
      });
  }
}
