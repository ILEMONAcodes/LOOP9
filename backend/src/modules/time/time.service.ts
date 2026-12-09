import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { organizationPredicate } from '../../database/tenant-scope.js';
import { TransactionService } from '../../database/transaction.service.js';
import { ClockService } from '../../common/services/clock.service.js';
import {
  RequestContext,
  RequestContextStorage,
} from '../../common/context/request-context.storage.js';
import {
  SegmentType,
  TimeCorrectionDto,
  TimeState,
  TransitionLocationDto,
} from './dto/time.dto.js';
import type {
  ApplyTransitionCommand,
  TimeTransitionContext,
} from './time-transition.contracts.js';
import { ProjectsService } from '../projects/projects.service.js';
import type {
  GeofenceAction,
  GeofenceEvaluation,
} from '../geo/geo.contracts.js';
import { GeofenceService } from '../geo/geofence.service.js';

const ALLOWED: Record<TimeState, TimeState[]> = {
  idle: ['working'],
  stopped: ['working'],
  working: ['driving', 'break', 'stopped'],
  driving: ['working', 'break', 'stopped'],
  break: ['working', 'stopped'],
};

interface ShiftRow {
  id: string;
  current_state: Exclude<TimeState, 'idle'>;
  started_at: Date;
  ended_at: Date | null;
}

@Injectable()
export class TimeService {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly transactions: TransactionService,
    private readonly contextStorage: RequestContextStorage,
    private readonly clock: ClockService,
    private readonly projects: ProjectsService,
    private readonly geofence: GeofenceService,
  ) {}

  private context(): RequestContext {
    const ctx = this.contextStorage.get();
    if (!ctx) {
      throw new UnauthorizedException(
        'Authenticated request context is required',
      );
    }
    return ctx;
  }

  private requireManager(): RequestContext {
    const ctx = this.context();
    if (ctx.role !== 'owner' && ctx.role !== 'manager') {
      throw new ForbiddenException();
    }
    return ctx;
  }

  private async transaction<T>(
    work: (client: PoolClient) => Promise<T>,
    externalClient?: PoolClient,
  ): Promise<T> {
    try {
      return externalClient
        ? await this.transactions.executeWithClient(externalClient, work)
        : await this.transactions.executeTransaction(work);
    } catch (error) {
      const code = (error as { code?: string })?.code;

      if (code === '23P01' || code === '23505') {
        throw new ConflictException({
          code: 'TIME_OVERLAP',
          message: 'The requested time interval conflicts with an active interval',
        });
      }

      if (code === '23503') {
        throw new NotFoundException({
          code: 'RELATED_RESOURCE_NOT_FOUND',
        });
      }

      throw error;
    }
  }

  private async lockUser(
    client: PoolClient,
    userId: string,
    requireActive = true,
  ) {
    const { rows } = await client.query(
      `SELECT id FROM users
       WHERE id = $1
         AND ($2::boolean = false OR status = 'active')
         AND deleted_at IS NULL
       FOR UPDATE`,
      [userId, requireActive],
    );

    if (!rows[0]) {
      throw new NotFoundException({ code: 'USER_NOT_FOUND' });
    }
  }

  private async writeAudit(
    client: PoolClient,
    ctx: RequestContext,
    action: string,
    entityId: string,
    after: unknown,
  ) {
    await client.query(
      `INSERT INTO audit_log
        (actor_id, actor_role, action, entity_type, entity_id, after)
       VALUES ($1, $2, $3, 'time', $4, $5::jsonb)`,
      [ctx.userId, ctx.role, action, entityId, JSON.stringify(after)],
    );
  }

  private async requireAvailableForWork(
    client: PoolClient,
    userId: string,
    occurredAt: Date,
  ): Promise<void> {
    const { rows: settings } = await client.query<{ timezone: string }>(
      `SELECT timezone FROM company_settings WHERE ${organizationPredicate()}`,
    );
    const timezone = settings[0]?.timezone ?? 'Europe/Berlin';
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(occurredAt);
    const value = (type: string) => parts.find((part) => part.type === type)!.value;
    const day = `${value('year')}-${value('month')}-${value('day')}`;
    // AM ends at local noon; PM starts at local noon.
    const dayPart = Number(value('hour')) < 12 ? 'am' : 'pm';
    const { rows } = await client.query<{
      id: string; end_date: string; part: string;
    }>(
      `SELECT lr.id, lr.end_date::text, a.part
       FROM leave_day_allocations a
       JOIN leave_requests lr ON lr.id = a.leave_request_id
       WHERE a.user_id = $1 AND a.day = $2::date
         AND a.released_at IS NULL AND lr.status = 'approved'`,
      [userId, day],
    );
    const leave = rows.find((row) => row.part === 'full' || row.part === dayPart);
    if (leave) {
      throw new ConflictException({
        code: 'EMPLOYEE_ON_LEAVE',
        message: 'Cannot start or resume work during approved leave',
        details: {
          leaveRequestId: leave.id,
          endDate: leave.end_date,
          day,
          dayPart: leave.part,
          timezone,
        },
      });
    }
  }

  private async writeOutbox(
    client: PoolClient,
    eventType: string,
    aggregateId: string,
    payload: Record<string, unknown>,
    aggregateType: 'work_shift' | 'time_entry' = 'work_shift',
    meta?: { source: 'api' | 'sync' | 'job' | 'system'; causationId?: string | null },
  ) {
    // Events caused by a sync op carry source='sync' and causation_id=op_id
    // (ARCHITECTURE.md §5/§7, AC-S5); every other caller stays 'api'.
    await client.query(
      `INSERT INTO outbox_events
        (event_type, aggregate_type, aggregate_id, payload, source, causation_id)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6::uuid)`,
      [
        eventType,
        aggregateType,
        aggregateId,
        JSON.stringify(payload),
        meta?.source ?? 'api',
        meta?.causationId ?? null,
      ],
    );
  }

  async applyTransition(
    ctx: TimeTransitionContext,
    cmd: ApplyTransitionCommand,
  ) {
    const userId = cmd.targetUserId ?? ctx.userId;
    const { toState, projectId, location } = cmd;
    const occurredAt = cmd.occurredAt ?? this.clock.now();
    // Offline provenance (§7 rule 6): claimed vs effective instants and the
    // ledger op id are stored on the created entry; outbox events from a sync
    // op are source='sync' with causation_id=op_id (AC-S5).
    const isSync = cmd.source === 'sync';
    const outboxMeta = {
      source: (isSync ? 'sync' : 'api') as 'api' | 'sync',
      causationId: cmd.syncOpId ?? null,
    };

    if (
      ctx.userId !== userId &&
      !['owner', 'manager', 'system'].includes(ctx.role)
    ) {
      throw new ForbiddenException();
    }

    if (Number.isNaN(occurredAt.getTime())) {
      throw new ConflictException({ code: 'TIME_TIMESTAMP_INVALID' });
    }

    if (location) {
      this.validateLocation(location);
    }

    const actor: RequestContext = {
      userId: ctx.userId,
      role: ctx.role,
      requestId: ctx.requestId ?? null,
      ip: ctx.ip ?? null,
    };

    const result = await this.transaction(async (client) => {
      await this.lockUser(client, userId);

      if (toState === 'working' || toState === 'driving') {
        await this.requireAvailableForWork(client, userId, occurredAt);
      }

      const { rows: openRows } = await client.query<ShiftRow>(
        `SELECT id, current_state, started_at, ended_at
         FROM work_shifts
         WHERE user_id = $1
           AND ended_at IS NULL
         FOR UPDATE`,
        [userId],
      );

      const shift = openRows[0];

      let fromState: TimeState;

      if (shift) {
        fromState = shift.current_state;
      } else {
        const { rows: previousRows } = await client.query(
          `SELECT id
           FROM work_shifts
           WHERE user_id = $1
             AND ended_at IS NOT NULL
           ORDER BY ended_at DESC
           LIMIT 1`,
          [userId],
        );

        fromState = previousRows[0] ? 'stopped' : 'idle';
      }

      if (!ALLOWED[fromState].includes(toState)) {
        if (fromState === toState) {
          throw new ConflictException({
            code: 'TIME_ALREADY_IN_STATE',
            message: `User is already in ${toState}`,
            details: {
              allowed_targets: ALLOWED[fromState],
            },
          });
        }

        throw new ConflictException({
          code: 'TIME_INVALID_TRANSITION',
          message: `Cannot transition from ${fromState} to ${toState}`,
          details: {
            allowed_targets: ALLOWED[fromState],
          },
        });
      }

      // BR-G2 / ARCHITECTURE.md §6.1: location is accepted only as part of a
      // permitted transition action. This privacy guard runs before anything is
      // persisted, so a rejected command stores no coordinates (AC-G3/G5).
      const permittedAction = this.permittedGeofenceAction(
        location,
        toState,
        fromState,
      );

      if (location && !permittedAction) {
        throw new UnprocessableEntityException({
          code: 'GEO_LOCATION_NOT_PERMITTED',
        });
      }

      const { rows: currentEntryRows } = shift
        ? await client.query(
            `SELECT id, type, project_id, started_at, is_verified_onsite
             FROM time_entries
             WHERE shift_id = $1
               AND user_id = $2
               AND status = 'active'
               AND ended_at IS NULL
             FOR UPDATE`,
            [shift.id, userId],
          )
        : { rows: [] };

      const currentEntry = currentEntryRows[0] as
        | {
            id: string;
            type: SegmentType;
            project_id: string | null;
          }
        | undefined;

      if (shift && !currentEntry) {
        throw new ConflictException({
          code: 'TIME_SHIFT_SEGMENT_INCONSISTENT',
        });
      }

      let resolvedProjectId = projectId ?? null;

      if (toState === 'driving' && !resolvedProjectId) {
        throw new ConflictException({
          code: 'TIME_PROJECT_REQUIRED',
        });
      }

      if (
        toState === 'working' &&
        fromState === 'driving' &&
        !resolvedProjectId
      ) {
        throw new ConflictException({
          code: 'TIME_PROJECT_REQUIRED',
        });
      }

      if (
        toState === 'working' &&
        fromState === 'break' &&
        !resolvedProjectId
      ) {
        const { rows: lastWorkRows } = await client.query(
          `SELECT project_id
           FROM time_entries
           WHERE shift_id = $1
             AND user_id = $2
             AND type = 'work'
             AND status = 'active'
           ORDER BY started_at DESC
           LIMIT 1`,
          [shift!.id, userId],
        );

        resolvedProjectId = lastWorkRows[0]?.project_id ?? null;
      }

      if (toState === 'break') {
        resolvedProjectId = null;
      }

      if (toState === 'stopped') {
        resolvedProjectId = null;
      }

      if (resolvedProjectId) {
        const project = await this.projects.getGeofence(
          resolvedProjectId,
          client,
        );

        if (project.status !== 'active') {
          throw new NotFoundException({
            code: 'PROJECT_NOT_FOUND',
          });
        }
      }

      // The action defines which project a location is verified against
      // (ARCHITECTURE.md §6.1): clock_in/site_arrival target the effective
      // project of the new segment; site_departure/clock_out the project the
      // technician is leaving via the segment being closed.
      const evaluationProjectId =
        permittedAction === 'clock_in' || permittedAction === 'site_arrival'
          ? resolvedProjectId
          : permittedAction
            ? currentEntry?.project_id ?? null
            : null;

      if (location && permittedAction && !evaluationProjectId) {
        throw new UnprocessableEntityException({
          code: 'GEO_PROJECT_REQUIRED',
          message:
            'The transition action permits a location but no usable project exists',
        });
      }

      let evaluation: GeofenceEvaluation | null = null;

      if (permittedAction && evaluationProjectId) {
        // Read-only evaluation; nothing is persisted before the state change
        // (ARCHITECTURE.md §6.2 step 4), so failures here store nothing (AC-G5).
        evaluation = await this.geofence.evaluate({
          userId,
          projectId: evaluationProjectId,
          action: permittedAction,
          location: location ?? undefined,
          effectiveAt: occurredAt.toISOString(),
        });
      }

      let activeShift = shift;

      if (!activeShift) {
        // company_settings is a singleton; its row supplies the timezone for work_date.
        const { rows } = await client.query<ShiftRow>(
          `INSERT INTO work_shifts
            (user_id, started_at, current_state, state_changed_at, work_date)
           SELECT $1, $2::timestamptz, 'working', $2::timestamptz,
                  ($2::timestamptz AT TIME ZONE o.timezone)::date
           FROM company_settings o
           WHERE ${organizationPredicate('o.organization_id')}
           RETURNING id, current_state, started_at, ended_at`,
          [userId, occurredAt],
        );

        activeShift = rows[0];

        if (!activeShift) {
          throw new NotFoundException({
            code: 'COMPANY_SETTINGS_NOT_FOUND',
          });
        }
      }

      if (currentEntry) {
        await client.query(
          `UPDATE time_entries
           SET ended_at = $2::timestamptz,
               duration_seconds =
                 floor(
                   extract(epoch FROM ($2::timestamptz - started_at))
                 )::integer
           WHERE id = $1
             AND status = 'active'
             AND ended_at IS NULL`,
          [currentEntry.id, occurredAt],
        );
      }

      let newEntry:
        | {
            id: string;
            type: SegmentType;
            project_id: string | null;
            started_at: Date;
            is_verified_onsite: boolean;
          }
        | null = null;

      if (toState !== 'stopped') {
        const type: SegmentType =
          toState === 'driving'
            ? 'travel'
            : toState === 'break'
              ? 'break'
              : 'work';

        // BR-G1: only outcome `inside` sets the on-site verification flag.
        const isVerifiedOnsite =
          !!evaluation &&
          evaluation.outcome === 'inside' &&
          (permittedAction === 'clock_in' ||
            permittedAction === 'site_arrival');

        const { rows } = await client.query(
          `INSERT INTO time_entries
            (shift_id, user_id, type, project_id, started_at,
             is_verified_onsite, created_by, source, claimed_started_at,
             sync_event_id)
           VALUES ($1, $2, $3, $4, $5::timestamptz, $6, $2, $7, $8::timestamptz, $9::uuid)
           RETURNING id, type, project_id, started_at, is_verified_onsite`,
          [
            activeShift.id,
            userId,
            type,
            resolvedProjectId,
            occurredAt,
            isVerifiedOnsite,
            isSync ? 'sync' : 'online',
            cmd.claimedAt ?? null,
            cmd.syncOpId ?? null,
          ],
        );

        newEntry = rows[0];
      }

      if (toState === 'stopped') {
        await client.query(
          `UPDATE work_shifts
           SET current_state = 'stopped',
               state_changed_at = $3::timestamptz,
               ended_at = $3::timestamptz,
               version = version + 1
           WHERE id = $1
             AND user_id = $2
             AND ended_at IS NULL`,
          [activeShift.id, userId, occurredAt],
        );
      } else {
        await client.query(
          `UPDATE work_shifts
           SET current_state = $2,
               state_changed_at = $3::timestamptz,
               version = version + 1
           WHERE id = $1
             AND user_id = $4
             AND ended_at IS NULL`,
          [activeShift.id, toState, occurredAt, userId],
        );
      }

      // Verification persistence in the same transaction as the shift/segment
      // it verifies (DDS §5): the segment created or closed by the transition
      // is the referenced entry. `no_location` for a project clock-in is
      // recorded too (ARCHITECTURE.md §6.2 step 6).
      if (evaluation) {
        const verificationEntryId =
          permittedAction === 'clock_in' || permittedAction === 'site_arrival'
            ? newEntry?.id
            : currentEntry?.id;

        if (permittedAction && verificationEntryId) {
          await this.geofence.record(client, evaluation, {
            timeEntryId: String(verificationEntryId),
            userId,
            projectId: evaluationProjectId,
            action: permittedAction,
            location: location ?? undefined,
          });

          // Ids and outcome only — never coordinates (PRD §9, event catalog).
          await this.writeOutbox(
            client,
            'geofence.verified',
            String(verificationEntryId),
            {
              timeEntryId: verificationEntryId,
              projectId: evaluationProjectId,
              outcome: evaluation.outcome,
              verified: evaluation.verified,
            },
            'time_entry',
            outboxMeta,
          );
        }
      }

      const eventType =
        fromState === 'idle' || fromState === 'stopped'
          ? 'time.shift.started'
          : toState === 'stopped'
            ? 'time.shift.stopped'
            : 'time.state.changed';

      const auditData = {
        userId,
        shiftId: activeShift.id,
        fromState,
        toState,
        projectId: resolvedProjectId,
        entryId: newEntry?.id ?? null,
      };

      await this.writeAudit(
        client,
        actor,
        'time.transition',
        activeShift.id,
        auditData,
      );

      await this.writeOutbox(
        client,
        eventType,
        activeShift.id,
        auditData,
        'work_shift',
        outboxMeta,
      );

      return {
        shiftId: activeShift.id,
        state: toState,
        fromState,
        entry: newEntry,
        transitionedAt: occurredAt.toISOString(),
        verified: evaluation?.verified ?? false,
        verificationOutcome: evaluation?.outcome ?? null,
      };
    }, ctx.transactionClient);

    return result;
  }

  /**
   * BR-G2: the permission to carry a location is a property of the transition
   * action (ARCHITECTURE.md §6.1), not of existing state, so the first clock-in
   * qualifies. Location labels per the §6.1 table: clock_in, site_arrival,
   * site_departure, clock_out; all other transitions reject locations.
   */
  private permittedGeofenceAction(
    hasLocation: TransitionLocationDto | undefined,
    toState: TimeState,
    fromState: TimeState,
  ): GeofenceAction | null {
    void hasLocation;

    if (
      (fromState === 'idle' || fromState === 'stopped') &&
      toState === 'working'
    ) {
      return 'clock_in';
    }

    if (fromState === 'driving' && toState === 'working') {
      return 'site_arrival';
    }

    if (fromState === 'working' && toState === 'driving') {
      return 'site_departure';
    }

    if (toState === 'stopped') {
      return 'clock_out';
    }

    return null;
  }

  private validateLocation(location: TransitionLocationDto) {
    if (
      !Number.isFinite(location.lat) ||
      location.lat < -90 ||
      location.lat > 90 ||
      !Number.isFinite(location.lng) ||
      location.lng < -180 ||
      location.lng > 180 ||
      !Number.isFinite(location.accuracyM) ||
      location.accuracyM <= 0 ||
      Number.isNaN(Date.parse(location.capturedAt))
    ) {
      throw new ConflictException({
        code: 'TIME_LOCATION_INVALID',
      });
    }
  }

  async getState(userId: string) {
    const ctx = this.context();

    if (ctx.userId !== userId) {
      throw new ForbiddenException();
    }

    const { rows } = await this.pool.query(
      `SELECT s.id AS shift_id, s.current_state, s.started_at, s.state_changed_at,
              s.work_date, s.needs_review, s.version,
              e.id AS entry_id, e.type AS entry_type, e.project_id,
              e.started_at AS entry_started_at,
              CASE
                WHEN e.id IS NULL THEN NULL
                ELSE floor(extract(epoch FROM (now() - e.started_at)))::integer
              END AS elapsed_seconds
       FROM work_shifts s
       LEFT JOIN time_entries e
         ON e.shift_id = s.id
        AND e.user_id = s.user_id
        AND e.status = 'active'
        AND e.ended_at IS NULL
       WHERE s.user_id = $1
         AND s.ended_at IS NULL
       ORDER BY s.started_at DESC
       LIMIT 1`,
      [userId],
    );

    if (rows[0]) {
      return {
        state: rows[0].current_state,
        ...rows[0],
      };
    }

    const { rows: previous } = await this.pool.query(
      `SELECT id AS shift_id, ended_at, current_state
       FROM work_shifts
       WHERE user_id = $1
       ORDER BY started_at DESC
       LIMIT 1`,
      [userId],
    );

    return previous[0]
      ? {
          state: 'stopped',
          ...previous[0],
        }
      : {
          state: 'idle',
          shift_id: null,
        };
  }

  async getPresence() {
    const ctx = this.requireManager();

    const { rows: tableRows } = await this.pool.query(
      `SELECT to_regclass('public.leave_requests') IS NOT NULL AS has_leave_requests`,
    );

    const leaveState = tableRows[0]?.has_leave_requests
      ? `WHEN s.id IS NULL AND EXISTS (
          SELECT 1
          FROM leave_requests lr
          WHERE lr.user_id = u.id
            AND lr.status = 'approved'
            AND (now() AT TIME ZONE o.timezone)::date
                BETWEEN lr.start_date AND lr.end_date
        ) THEN 'on_leave'`
      : '';

    const { rows } = await this.pool.query(
      `SELECT u.id AS user_id, u.first_name, u.last_name,
              CASE
                ${leaveState}
                WHEN s.id IS NULL THEN 'off_duty'
                ELSE s.current_state
              END AS state,
              COALESCE(e.is_verified_onsite, false) AS verified,
              CASE
                WHEN s.id IS NULL
                  AND ${
                    tableRows[0]?.has_leave_requests
                      ? `EXISTS (
                SELECT 1
                FROM leave_requests lr
                WHERE lr.user_id = u.id
                  AND lr.status = 'approved'
                  AND (now() AT TIME ZONE o.timezone)::date
                      BETWEEN lr.start_date AND lr.end_date
              )`
                      : 'false'
                  }
                  THEN 'on_leave'
                WHEN s.current_state = 'driving' THEN 'driving'
                WHEN s.current_state = 'working'
                  AND COALESCE(e.is_verified_onsite, false)
                  THEN 'on_site_verified'
                WHEN s.current_state = 'working' THEN 'working'
                WHEN s.current_state = 'break' THEN 'break'
                ELSE 'off_duty'
              END AS radar_category,
              e.project_id, s.state_changed_at
       FROM users u
       CROSS JOIN company_settings o
       LEFT JOIN work_shifts s
         ON s.user_id = u.id
        AND s.ended_at IS NULL
       LEFT JOIN time_entries e
         ON e.shift_id = s.id
        AND e.user_id = s.user_id
        AND e.status = 'active'
        AND e.ended_at IS NULL
       WHERE u.status = 'active'
         AND u.deleted_at IS NULL
         AND ${organizationPredicate('o.organization_id')}
         AND u.organization_id = o.organization_id
       ORDER BY u.last_name, u.first_name, u.id`,
    );

    return rows;
  }

  async correct(dto: TimeCorrectionDto) {
    const ctx = this.requireManager();

    if (dto.operation === 'adjust_times' && !dto.entryId) {
      throw new ConflictException({
        code: 'TIME_ENTRY_REQUIRED',
      });
    }

    if (dto.operation === 'insert_segment' && !dto.shiftId) {
      throw new ConflictException({
        code: 'TIME_SHIFT_REQUIRED',
      });
    }

    if (dto.operation === 'insert_segment' && !dto.type) {
      throw new ConflictException({
        code: 'TIME_SEGMENT_TYPE_REQUIRED',
      });
    }

    if (
      dto.operation === 'insert_segment' &&
      (!dto.startedAt || !dto.endedAt)
    ) {
      throw new ConflictException({
        code: 'TIME_CORRECTION_TIMES_REQUIRED',
      });
    }

    if (dto.operation === 'void' && !dto.entryId) {
      throw new ConflictException({
        code: 'TIME_ENTRY_REQUIRED',
      });
    }

    const corrected = await this.transaction(async (client) => {
      let original: Record<string, unknown> | undefined;
      let shiftId = dto.shiftId;
      let userId: string;

      if (dto.entryId) {
        const { rows } = await client.query(
          `SELECT id, shift_id, user_id, type, project_id, started_at,
                  ended_at, duration_seconds, status, is_verified_onsite
           FROM time_entries
           WHERE id = $1
           FOR UPDATE`,
          [dto.entryId],
        );

        original = rows[0];

        if (!original) {
          throw new NotFoundException();
        }

        shiftId = String(original.shift_id);
        userId = String(original.user_id);
      } else {
        const { rows } = await client.query(
          `SELECT user_id, ended_at
           FROM work_shifts
           WHERE id = $1
           FOR UPDATE`,
          [shiftId],
        );

        if (!rows[0]) {
          throw new NotFoundException();
        }

        userId = String(rows[0].user_id);
      }

      await this.lockUser(client, userId, false);

      const { rows: shiftRows } = await client.query(
        `SELECT id, user_id, ended_at
         FROM work_shifts
         WHERE id = $1
         FOR UPDATE`,
        [shiftId],
      );

      if (!shiftRows[0]) {
        throw new NotFoundException();
      }

      let newEntryId: string | null = null;

      if (dto.operation === 'void') {
        if (original!.status !== 'active') {
          throw new ConflictException({
            code: 'TIME_ENTRY_NOT_ACTIVE',
          });
        }

        if (!original!.ended_at) {
          throw new ConflictException({
            code: 'TIME_CANNOT_VOID_OPEN_ENTRY',
          });
        }

        await client.query(
          `UPDATE time_entries
           SET status = 'voided'
           WHERE id = $1
             AND status = 'active'`,
          [dto.entryId],
        );
      } else if (dto.operation === 'adjust_times') {
        if (original!.status !== 'active') {
          throw new ConflictException({
            code: 'TIME_ENTRY_NOT_ACTIVE',
          });
        }

        const startedAt = dto.startedAt ?? String(original!.started_at);
        const endedAt =
          dto.endedAt === undefined
            ? original!.ended_at
            : dto.endedAt;

        const correctedType = dto.type ?? String(original!.type);

        const correctedProjectId =
          correctedType === 'break'
            ? null
            : dto.projectId === undefined
              ? original!.project_id
              : dto.projectId;

        if (correctedType === 'travel' && !correctedProjectId) {
          throw new ConflictException({
            code: 'TIME_PROJECT_REQUIRED',
          });
        }

        if (correctedProjectId) {
          const project = await this.projects.getGeofence(
            String(correctedProjectId),
            client,
          );

          if (project.status !== 'active') {
            throw new NotFoundException({
              code: 'PROJECT_NOT_FOUND',
            });
          }
        }

        if (
          endedAt &&
          Date.parse(String(endedAt)) < Date.parse(startedAt)
        ) {
          throw new ConflictException({
            code: 'TIME_OUT_OF_ORDER',
          });
        }

        await client.query(
          `UPDATE time_entries
           SET status = 'superseded'
           WHERE id = $1
             AND status = 'active'`,
          [dto.entryId],
        );

        const { rows } = await client.query(
          `INSERT INTO time_entries
            (shift_id, user_id, type, project_id, started_at, ended_at,
             duration_seconds, status, supersedes_id, is_verified_onsite,
             source, created_by)
           VALUES ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz,
             CASE
               WHEN $6::timestamptz IS NULL THEN NULL
               ELSE floor(
                 extract(epoch FROM ($6::timestamptz - $5::timestamptz))
               )::integer
             END,
             'active', $7, $8, 'correction', $9)
           RETURNING id, started_at, ended_at, duration_seconds, type, project_id`,
          [
            shiftId,
            userId,
            correctedType,
            correctedProjectId,
            startedAt,
            endedAt,
            dto.entryId,
            original!.is_verified_onsite,
            ctx.userId,
          ],
        );

        newEntryId = rows[0].id;

        if (!original!.ended_at && endedAt) {
          await client.query(
            `UPDATE work_shifts
             SET current_state = 'stopped',
                 ended_at = $2::timestamptz,
                 state_changed_at = $2::timestamptz,
                 version = version + 1
             WHERE id = $1
               AND ended_at IS NULL`,
            [shiftId, endedAt],
          );
        }
      } else {
        if (shiftRows[0].ended_at && (!dto.startedAt || !dto.endedAt)) {
          throw new ConflictException({
            code: 'TIME_CORRECTION_TIMES_REQUIRED',
          });
        }

        const startedAt = dto.startedAt!;
        const endedAt = dto.endedAt!;

        if (endedAt && Date.parse(endedAt) < Date.parse(startedAt)) {
          throw new ConflictException({
            code: 'TIME_OUT_OF_ORDER',
          });
        }

        const type = dto.type!;
        const projectId =
          type === 'break' ? null : dto.projectId ?? null;

        if (type === 'travel' && !projectId) {
          throw new ConflictException({
            code: 'TIME_PROJECT_REQUIRED',
          });
        }

        if (projectId) {
          const project = await this.projects.getGeofence(
            projectId,
            client,
          );

          if (project.status !== 'active') {
            throw new NotFoundException({
              code: 'PROJECT_NOT_FOUND',
            });
          }
        }

        const { rows } = await client.query(
          `INSERT INTO time_entries
            (shift_id, user_id, type, project_id, started_at, ended_at,
             duration_seconds, status, source, created_by)
           VALUES ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz,
             CASE
               WHEN $6::timestamptz IS NULL THEN NULL
               ELSE floor(
                 extract(epoch FROM ($6::timestamptz - $5::timestamptz))
               )::integer
             END,
             'active', 'correction', $7)
           RETURNING id, started_at, ended_at, duration_seconds, type, project_id`,
          [
            shiftId,
            userId,
            type,
            projectId,
            startedAt,
            endedAt,
            ctx.userId,
          ],
        );

        newEntryId = rows[0].id;
      }

      const { rows: correctionRows } = await client.query(
        `INSERT INTO time_corrections
          (original_entry_id, new_entry_id, actor_id, operation, reason)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, original_entry_id, new_entry_id, actor_id,
                   operation, reason, created_at`,
        [
          dto.entryId ?? null,
          newEntryId,
          ctx.userId,
          dto.operation,
          dto.reason,
        ],
      );

      const event = {
        correctionId: correctionRows[0].id,
        shiftId,
        userId,
        operation: dto.operation,
        reason: dto.reason,
      };

      await this.writeAudit(
        client,
        ctx,
        'time.corrected',
        String(shiftId),
        event,
      );

      await this.writeOutbox(
        client,
        'time.corrected',
        String(shiftId),
        event,
      );

      return {
        ...correctionRows[0],
        replacementEntryId: newEntryId,
      };
    });

    return corrected;
  }

  async getSummary(userId: string, monthParam?: string) {
    const now = new Date(this.clock.getTime());
    const yearMonth = monthParam && /^\d{4}-\d{2}$/.test(monthParam)
      ? monthParam
      : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    const [yearStr, monthStr] = yearMonth.split('-');
    const year = parseInt(yearStr, 10);
    const month = parseInt(monthStr, 10);

    const startOfMonth = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
    const endOfMonth = new Date(Date.UTC(year, month, 1, 0, 0, 0));

    // Get user target minutes
    const { rows: userRows } = await this.pool.query<{ daily_target_minutes: number }>(
      `SELECT daily_target_minutes FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [userId],
    );
    const dailyTargetMinutes = userRows[0]?.daily_target_minutes ?? 480;

    // Get all active time entries in the month for work and travel
    const { rows: entries } = await this.pool.query<{
      id: string;
      type: string;
      started_at: Date;
      ended_at: Date | null;
      duration_seconds: number | null;
    }>(
      `SELECT id, type, started_at, ended_at, duration_seconds
       FROM time_entries
       WHERE user_id = $1
         AND status = 'active'
         AND type IN ('work', 'travel')
         AND started_at >= $2 AND started_at < $3`,
      [userId, startOfMonth.toISOString(), endOfMonth.toISOString()],
    );

    let totalWorkedSeconds = 0;
    const nowEpoch = Math.floor(this.clock.getTime() / 1000);

    for (const entry of entries) {
      if (entry.ended_at && entry.duration_seconds != null) {
        totalWorkedSeconds += Number(entry.duration_seconds);
      } else if (!entry.ended_at) {
        // Active open segment: compute elapsed up to now
        const startEpoch = Math.floor(new Date(entry.started_at).getTime() / 1000);
        totalWorkedSeconds += Math.max(0, nowEpoch - startEpoch);
      }
    }

    // Compute working days in month (Mon-Fri)
    let workingDays = 0;
    const cur = new Date(Date.UTC(year, month - 1, 1));
    while (cur < endOfMonth) {
      const dayOfWeek = cur.getUTCDay();
      if (dayOfWeek !== 0 && dayOfWeek !== 6) {
        workingDays++;
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
    }

    const targetSeconds = workingDays * dailyTargetMinutes * 60;

    const formatHoursMinutes = (sec: number) => {
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      return `${h}:${String(m).padStart(2, '0')}`;
    };

    return {
      workedSeconds: totalWorkedSeconds,
      workedMinutes: Math.floor(totalWorkedSeconds / 60),
      workedHours: Number((totalWorkedSeconds / 3600).toFixed(2)),
      workedFormatted: formatHoursMinutes(totalWorkedSeconds),
      targetSeconds,
      targetMinutes: Math.floor(targetSeconds / 60),
      targetHours: Number((targetSeconds / 3600).toFixed(2)),
      targetFormatted: formatHoursMinutes(targetSeconds),
      workingDays,
      month: yearMonth,
    };
  }

  async getEntries(userId: string, from?: string, to?: string, limit = 50) {
    const params: unknown[] = [userId];
    let whereClause = `WHERE te.user_id = $1 AND te.status = 'active'`;

    if (from) {
      params.push(from);
      whereClause += ` AND te.started_at >= $${params.length}`;
    }
    if (to) {
      params.push(to);
      whereClause += ` AND te.started_at <= $${params.length}`;
    }

    params.push(Math.min(Math.max(1, limit), 1000));
    const limitIndex = params.length;

    const { rows } = await this.pool.query(
      `SELECT te.id, te.shift_id, te.user_id, te.type, te.project_id,
              te.started_at, te.ended_at, te.duration_seconds, te.status,
              te.is_verified_onsite, te.claimed_started_at,
              p.name as project_name, p.code as project_code, p.address as project_address
       FROM time_entries te
       LEFT JOIN projects p ON p.id = te.project_id
       ${whereClause}
       ORDER BY te.started_at DESC
       LIMIT $${limitIndex}`,
      params,
    );

    return rows.map((r: any) => ({
      id: r.id,
      shiftId: r.shift_id,
      userId: r.user_id,
      type: r.type,
      projectId: r.project_id,
      projectName: r.project_name,
      projectCode: r.project_code,
      projectAddress: r.project_address,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      durationSeconds: r.duration_seconds,
      status: r.status,
      isVerifiedOnsite: r.is_verified_onsite,
      claimedStartedAt: r.claimed_started_at,
    }));
  }
}

