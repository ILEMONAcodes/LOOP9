import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { organizationPredicate } from '../../database/tenant-scope.js';
import { TransactionService } from '../../database/transaction.service.js';
import { RequestContext, RequestContextStorage } from '../../common/context/request-context.storage.js';
import { AuthService } from '../auth/auth.service.js';
import { R2StorageService } from '../media/r2-storage.service.js';
import { ActivityLogService } from '../activity/activity-log.service.js';
import { ChatGateway } from '../chat/chat.gateway.js';
import type {
  AuditQueryDto,
  ClientDto,
  CostRateDto,
  CreateGroupRoomDto,
  CreateUserDto,
  CompanySettingsDto,
  JobTitleDto,
  ListUsersQueryDto,
  ProjectAssignmentDto,
  ProjectDto,
  ProjectScheduleRowDto,
  UpdateProjectAssignmentDto,
  UpdateProjectDto,
  UpdateClientDto,
  UpdateJobTitleDto,
  UpdateUserDto,
  UpdateVehicleDto,
  VehicleAssignmentDto,
  VehicleDto,
} from './dto/admin.dto.js';

type DbRow = Record<string, unknown>;

/** A window/break must run forward in time (Europe/Berlin local, no midnight crossing). */
export function validateScheduleRow(start: string, end: string): boolean {
  const toMin = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : NaN;
  };
  const s = toMin(start);
  const e = toMin(end);
  return Number.isInteger(s) && Number.isInteger(e) && e > s;
}

@Injectable()
export class AdminService {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly transactions: TransactionService,
    private readonly contextStorage: RequestContextStorage,
    private readonly auth: AuthService,
    private readonly r2: R2StorageService,
    private readonly activity: ActivityLogService,
    @Optional() private readonly chatGateway?: ChatGateway,
  ) {}

  private context(): RequestContext {
    const ctx = this.contextStorage.get();
    if (!ctx) throw new UnauthorizedException('Authenticated request context is required');
    return ctx;
  }

  private requireRole(...roles: string[]): RequestContext {
    const ctx = this.context();
    if (!roles.includes(ctx.role)) throw new ForbiddenException();
    return ctx;
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    try {
      return await this.transactions.executeTransaction(work);
    } catch (error) {
      const code = (error as { code?: string })?.code;
      const detail = (error as { detail?: string })?.detail;
      const constraint = (error as { constraint?: string })?.constraint;
      if (constraint === 'ux_users_phone' || (detail && detail.includes('ux_users_phone'))) {
        throw new ConflictException({
          code: 'AUTH_PHONE_IN_USE',
          message: 'Phone number is already in use',
        });
      }
      if (code === '23505' || code === '23P01' || code === '23514') {
        throw new ConflictException({
          code: code === '23P01' ? 'DATE_RANGE_CONFLICT' : 'RESOURCE_CONFLICT',
          message: 'The requested change conflicts with existing data',
        });
      }
      if (code === '23503') {
        throw new NotFoundException({ code: 'RELATED_RESOURCE_NOT_FOUND' });
      }
      throw error;
    }
  }

  private async leaveChatRooms(userId: string, adminOnly = false): Promise<void> {
    if (!this.chatGateway) return;
    const { rows } = await this.pool.query<{ room_id: string }>(
      `SELECT cm.room_id FROM chat_members cm JOIN chat_rooms cr ON cr.id=cm.room_id
       WHERE cm.user_id=$1 AND ($2::boolean = false OR cr.room_kind='admin')`, [userId, adminOnly],
    );
    for (const row of rows) await this.chatGateway.leaveSocketRoom(userId, row.room_id);
  }

  private async joinChatRooms(userId: string): Promise<void> {
    if (!this.chatGateway) return;
    const { rows } = await this.pool.query<{ room_id: string }>(
      `SELECT cm.room_id FROM chat_members cm JOIN chat_rooms cr ON cr.id=cm.room_id
       JOIN users u ON u.id=cm.user_id
       WHERE cm.user_id=$1 AND cm.left_at IS NULL AND cr.deleted_at IS NULL
         AND (cr.project_id IS NULL OR EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id=cr.project_id AND pm.user_id=$1 AND pm.ended_at IS NULL))
         AND (cr.room_kind <> 'admin' OR u.role IN ('owner','manager'))`, [userId],
    );
    for (const row of rows) await this.chatGateway.joinSocketRoom(userId, row.room_id);
  }

  private async audit(
    client: PoolClient,
    ctx: RequestContext,
    action: string,
    entityType: string,
    entityId: string | null,
    before?: unknown,
    after?: unknown,
  ): Promise<void> {
    await client.query(
      `INSERT INTO audit_log
        (actor_id, actor_role, action, entity_type, entity_id, before, after, request_id, ip)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::uuid, $9::inet)`,
      [
        ctx.userId,
        ctx.role,
        action,
        entityType,
        entityId,
        before === undefined ? null : JSON.stringify(before),
        after === undefined ? null : JSON.stringify(after),
        ctx.requestId ?? null,
        ctx.ip ?? null,
      ],
    );
  }

  /** SQL fragment joining the user's ready profile-scope avatar (if any). */
  private static readonly USER_AVATAR_JOIN = `
    LEFT JOIN media_attachments ma
      ON ma.id = u.avatar_media_id AND ma.scope = 'profile' AND ma.status = 'ready'`;

  /** Address is admin-visible only; kept out of technician-facing endpoints. */
  private static readonly USER_COLUMNS = `
    u.id, u.email, u.phone, u.role, u.first_name, u.last_name,
    u.personnel_number, u.status, u.daily_target_minutes, u.weekly_target_minutes,
    u.address, u.locale, u.last_login_at, u.version, u.created_at, u.updated_at,
    u.driver_license, u.driver_license AS "driverLicense",
    u.mobile_enabled AS "mobile_enabled", u.mobile_enabled AS "mobileEnabled",
    u.location_verification_required AS "location_verification_required", u.location_verification_required AS "locationVerification",
    u.avatar_media_id AS "avatarId", ma.storage_key AS "avatarKey"`;

  /** Turn the avatar storage key into a public URL and drop internal columns. */
  private mapUserAvatar<T extends { avatarId?: string | null; avatarKey?: string | null }>(
    rows: T[],
  ): Array<Omit<T, 'avatarKey'> & { avatarUrl: string | null }> {
    return rows.map(({ avatarKey, ...rest }) => ({
      ...rest,
      avatarUrl: avatarKey ? this.r2.getPublicUrl(avatarKey) : null,
    }));
  }

  private async userRow(client: PoolClient, ctx: RequestContext, id: string) {
    const { rows } = await client.query(
      `SELECT ${AdminService.USER_COLUMNS}
       FROM users u ${AdminService.USER_AVATAR_JOIN}
       WHERE u.id = $1 AND u.deleted_at IS NULL`,
      [id],
    );
    return rows[0] as DbRow | undefined;
  }

  private managerCanEditRole(ctx: RequestContext, role: string): void {
    if (ctx.role === 'manager' && role !== 'technician') {
      throw new ForbiddenException({ code: 'FORBIDDEN_ROLE_CHANGE' });
    }
  }

  /** §2: server-side role/status filtering (combined filters supported). */
  async listUsers(query: ListUsersQueryDto = {}) {
    this.requireRole('owner', 'manager');
    const params: unknown[] = [];
    const where: string[] = ['u.deleted_at IS NULL'];
    if (query.role) {
      params.push(query.role);
      where.push(`u.role = $${params.length}`);
    }
    if (query.status) {
      params.push(query.status);
      where.push(`u.status = $${params.length}`);
    }
    const { rows } = await this.pool.query(
      `SELECT ${AdminService.USER_COLUMNS}
       FROM users u ${AdminService.USER_AVATAR_JOIN}
       WHERE ${where.join(' AND ')}
       ORDER BY u.last_name, u.first_name, u.id`,
      params,
    );
    return this.mapUserAvatar(rows);
  }

  async getUser(id: string) {
    const ctx = this.context();
    if (ctx.role === 'technician' && ctx.userId !== id) throw new NotFoundException();
    if (!['owner', 'manager', 'technician'].includes(ctx.role)) throw new ForbiddenException();
    const { rows } = await this.pool.query(
      `SELECT ${AdminService.USER_COLUMNS}
       FROM users u ${AdminService.USER_AVATAR_JOIN}
       WHERE u.id = $1 AND u.deleted_at IS NULL`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException();
    return this.mapUserAvatar(rows)[0];
  }

  async createUser(dto: CreateUserDto) {
    const ctx = this.requireRole('owner', 'manager');
    this.managerCanEditRole(ctx, dto.role);
    const passwordHash = await this.auth.hashPassword(dto.password);
    const phone = dto.phone ?? null;
    return this.transaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO users
          (email, phone, password_hash, role, first_name, last_name,
           personnel_number, status, daily_target_minutes, weekly_target_minutes, locale, driver_license)
         VALUES (lower($1), $2, $3, $4, $5, $6, $7, 'active', $8, $9, $10, $11)
         RETURNING id, email, phone, role, first_name, last_name,
                   personnel_number, status, daily_target_minutes, weekly_target_minutes,
                   locale, driver_license, version, created_at`,
        [dto.email, phone, passwordHash, dto.role, dto.firstName, dto.lastName,
          dto.personnelNumber ?? null, dto.dailyTargetMinutes ?? 480,
          dto.weeklyTargetMinutes ?? null, dto.locale ?? 'de', dto.driverLicense ?? null],
      );
      await this.audit(client, ctx, 'user.created', 'user', rows[0].id, undefined, rows[0]);
      return rows[0];
    });
  }

  async updateUser(id: string, dto: UpdateUserDto) {
    const ctx = this.requireRole('owner', 'manager');
    if (ctx.role === 'manager' && dto.role !== undefined) {
      throw new ForbiddenException({ code: 'FORBIDDEN_ROLE_CHANGE' });
    }
    if (dto.role) this.managerCanEditRole(ctx, dto.role);
    const passwordHash = dto.password ? await this.auth.hashPassword(dto.password) : undefined;
    return this.transaction(async (client) => {
      const before = await this.userRow(client, ctx, id);
      if (!before) throw new NotFoundException();
      this.managerCanEditRole(ctx, String(before.role));
      const values: unknown[] = [id];
      const fields: string[] = [];
      const add = (column: string, value: unknown) => {
        values.push(value);
        fields.push(`${column} = $${values.length}`);
      };
      if (dto.email !== undefined) add('email', dto.email.toLowerCase());
      if (dto.phone !== undefined) add('phone', dto.phone);
      if (passwordHash !== undefined) add('password_hash', passwordHash);
      if (dto.role !== undefined) add('role', dto.role);
      if (dto.firstName !== undefined) add('first_name', dto.firstName);
      if (dto.lastName !== undefined) add('last_name', dto.lastName);
      if (dto.personnelNumber !== undefined) add('personnel_number', dto.personnelNumber);
      if (dto.address !== undefined) add('address', dto.address);
      if (dto.dailyTargetMinutes !== undefined) add('daily_target_minutes', dto.dailyTargetMinutes);
      if (dto.weeklyTargetMinutes !== undefined) add('weekly_target_minutes', dto.weeklyTargetMinutes);
      if (dto.locale !== undefined) add('locale', dto.locale);
      if (dto.driverLicense !== undefined) add('driver_license', dto.driverLicense);
      if (dto.mobileEnabled !== undefined) add('mobile_enabled', dto.mobileEnabled);
      if (dto.locationVerification !== undefined) add('location_verification_required', dto.locationVerification);
      if (!fields.length) return before;
      fields.push('version = version + 1');
      const { rows } = await client.query(
        `UPDATE users SET ${fields.join(', ')}
         WHERE id = $1 AND deleted_at IS NULL
         RETURNING id`,
        values,
      );
      if (dto.role !== undefined || passwordHash !== undefined) {
        await client.query(
          `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now())
           WHERE user_id = $1`,
          [id],
        );
      }
      await this.audit(client, ctx, 'user.updated', 'user', id, before, rows[0]);
      // Re-read with the avatar join so the response includes the current avatarUrl.
      const updated = await this.userRow(client, ctx, id);
      if (dto.role === 'technician' && before.role !== 'technician') await this.leaveChatRooms(id, true);
      return updated ? this.mapUserAvatar([updated])[0] : rows[0];
    });
  }

  async deactivateUser(id: string) {
    const ctx = this.requireRole('owner', 'manager');
    if (id === ctx.userId) throw new ConflictException({ code: 'CANNOT_DEACTIVATE_SELF' });
    return this.transaction(async (client) => {
      const before = await this.userRow(client, ctx, id);
      if (!before) throw new NotFoundException();
      this.managerCanEditRole(ctx, String(before.role));
      const { rows } = await client.query(
        `UPDATE users SET status = 'deactivated', version = version + 1
         WHERE id = $1 AND deleted_at IS NULL
         RETURNING id, email, role, first_name, last_name, status, version`,
        [id],
      );
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now())
         WHERE user_id = $1`,
        [id],
      );
      await client.query(
        `UPDATE user_devices SET is_active = false, invalidated_reason = 'user_deactivated'
         WHERE user_id = $1 AND is_active = true`,
        [id],
      );
      await this.audit(client, ctx, 'user.deactivated', 'user', id, before, rows[0]);
      await this.leaveChatRooms(id);
      return rows[0];
    });
  }

  async reactivateUser(id: string) {
    const ctx = this.requireRole('owner', 'manager');
    return this.transaction(async (client) => {
      const before = await this.userRow(client, ctx, id);
      if (!before) throw new NotFoundException();
      this.managerCanEditRole(ctx, String(before.role));
      const { rows } = await client.query(
        `UPDATE users SET status = 'active', version = version + 1
         WHERE id = $1 AND status = 'deactivated'
         RETURNING id, email, role, first_name, last_name, status, version`,
        [id],
      );
      if (!rows[0]) throw new ConflictException({ code: 'USER_NOT_DEACTIVATED' });
      await this.audit(client, ctx, 'user.reactivated', 'user', id, before, rows[0]);
      await this.joinChatRooms(id);
      return rows[0];
    });
  }

  /** plan.md §3: pending_approval → active. Owner/manager only, audited, idempotent. */
  async approveUser(id: string) {
    const ctx = this.requireRole('owner', 'manager');
    return this.transaction(async (client) => {
      const before = await this.userRow(client, ctx, id);
      if (!before) throw new NotFoundException();
      const { rows } = await client.query(
        `UPDATE users SET status = 'active', version = version + 1
         WHERE id = $1 AND status IN ('pending_approval', 'pending_verification')
         RETURNING id, email, phone, role, first_name, last_name, status, version`,
        [id],
      );
      if (!rows[0]) {
        // Idempotent: approving an already-active account is a no-op; other status
        // transitions (invited/deactivated) are rejected explicitly.
        const current = await client.query<{ status: string }>(
          'SELECT status FROM users WHERE id = $1 AND deleted_at IS NULL',
          [id],
        );
        if (current.rows[0]?.status === 'active') {
          await this.audit(
            client,
            ctx,
            'user.approved',
            'user',
            id,
            before,
            { id, status: 'active', note: 'idempotent: already active' },
          );
          return { id, email: null, phone: null, role: null, first_name: null, last_name: null, status: 'active', version: null };
        }
        throw new ConflictException({
          code: 'USER_NOT_PENDING_APPROVAL',
          message: `Account status '${current.rows[0]?.status ?? 'unknown'}' cannot be approved`,
        });
      }
      await this.audit(client, ctx, 'user.approved', 'user', id, before, rows[0]);
      return rows[0];
    });
  }

  async listClients() {
    const ctx = this.context();
    const { rows } = await this.pool.query(
      `SELECT
         c.id,
         c.name,
         c.external_ref,
         c.contact_name AS "contactName",
         c.email,
         c.phone,
         c.created_at,
         c.updated_at,
         (
           SELECT p.name
           FROM projects p
           WHERE p.client_id = c.id AND p.deleted_at IS NULL
           ORDER BY p.created_at DESC
           LIMIT 1
         ) AS "projectName"
       FROM clients c WHERE c.deleted_at IS NULL
       AND ($1 <> 'technician' OR EXISTS (
         SELECT 1 FROM projects p WHERE p.client_id = c.id AND p.status = 'active' AND p.deleted_at IS NULL))
       ORDER BY c.name, c.id`,
      [ctx.role],
    );
    return rows;
  }

  async getClient(id: string) {
    const ctx = this.context();
    const { rows } = await this.pool.query(
      `SELECT
         c.id,
         c.name,
         c.external_ref,
         c.contact_name AS "contactName",
         c.email,
         c.phone,
         c.created_at,
         c.updated_at,
         (
           SELECT p.name
           FROM projects p
           WHERE p.client_id = c.id AND p.deleted_at IS NULL
           ORDER BY p.created_at DESC
           LIMIT 1
         ) AS "projectName"
       FROM clients c WHERE c.id = $1 AND c.deleted_at IS NULL
       AND ($2 <> 'technician' OR EXISTS (
         SELECT 1 FROM projects p WHERE p.client_id = c.id AND p.status = 'active' AND p.deleted_at IS NULL))`,
      [id, ctx.role],
    );
    if (!rows[0]) throw new NotFoundException();
    return rows[0];
  }

  async createClient(dto: ClientDto) {
    const ctx = this.requireRole('owner', 'manager');
    return this.transaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO clients (name, external_ref, contact_name, email, phone)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, external_ref, contact_name AS "contactName", email, phone, created_at`,
        [
          dto.name,
          dto.externalRef ?? null,
          dto.contactName ?? null,
          dto.email ?? null,
          dto.phone ?? null,
        ],
      );
      await this.audit(client, ctx, 'client.created', 'client', rows[0].id, undefined, rows[0]);
      return rows[0];
    });
  }

  async updateClient(id: string, dto: UpdateClientDto) {
    const ctx = this.requireRole('owner', 'manager');
    return this.transaction(async (client) => {
      const { rows: oldRows } = await client.query(
        `SELECT id, name, external_ref, contact_name, email, phone FROM clients
         WHERE id = $1 AND deleted_at IS NULL`,
        [id],
      );
      if (!oldRows[0]) throw new NotFoundException();
      const { rows } = await client.query(
        `UPDATE clients SET
           name = COALESCE($2, name),
           external_ref = CASE WHEN $3::boolean THEN $4 ELSE external_ref END,
           contact_name = CASE WHEN $5::boolean THEN $6 ELSE contact_name END,
           email = CASE WHEN $7::boolean THEN $8 ELSE email END,
           phone = CASE WHEN $9::boolean THEN $10 ELSE phone END
         WHERE id = $1
         RETURNING id, name, external_ref, contact_name AS "contactName", email, phone, updated_at`,
        [
          id,
          dto.name ?? null,
          dto.externalRef !== undefined,
          dto.externalRef ?? null,
          dto.contactName !== undefined,
          dto.contactName ?? null,
          dto.email !== undefined,
          dto.email ?? null,
          dto.phone !== undefined,
          dto.phone ?? null,
        ],
      );
      await this.audit(client, ctx, 'client.updated', 'client', id, oldRows[0], rows[0]);
      return rows[0];
    });
  }

  async deleteClient(id: string) {
    const ctx = this.requireRole('owner', 'manager');
    return this.softDelete(ctx, 'clients', 'client', id, 'client.deleted');
  }

  private static readonly PROJECT_COLUMNS = `
    p.id, p.client_id, p.name, p.code, p.address,
    ST_Y(p.location::geometry) AS latitude,
    ST_X(p.location::geometry) AS longitude,
    p.geofence_radius_m, p.access_instructions, p.status, p.version,
    p.work_type, p.unit, p.price_per, p.eur_per_hour,
    p.start_date, p.end_date, p.reminder_date,
    p.created_at, p.updated_at`;

  /** Attach the screenshot-218 schedule (rows + timecalculation) to project rows. */
  private async attachSchedule(
    client: Pool | PoolClient,
    rows: Array<Record<string, unknown>>,
  ): Promise<DbRow[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id as string);
    const scheduleRes = await client.query(
      `SELECT s.project_id, s.timecalculation,
              r.id, r.kind, r.day_of_week AS day, to_char(r.start_time, 'HH24:MI') AS start,
              to_char(r.end_time, 'HH24:MI') AS "end"
       FROM project_schedule s
       LEFT JOIN project_schedule_rows r ON r.schedule_id = s.id
       WHERE s.project_id = ANY($1::uuid[])
       ORDER BY s.project_id, r.position, r.id`,
      [ids],
    );
    const byProject = new Map<string, { timecalculation: boolean; schedule: unknown[] }>();
    for (const s of scheduleRes.rows) {
      const entry =
        byProject.get(s.project_id as string) ?? { timecalculation: Boolean(s.timecalculation), schedule: [] };
      if (s.id) {
        entry.schedule.push({ kind: s.kind, day: s.day, start: s.start, end: s.end });
      }
      byProject.set(s.project_id as string, entry);
    }
    return rows.map((r) => ({ ...r, schedule: byProject.get(r.id as string) ?? { timecalculation: false, schedule: [] } }));
  }

  /**
   * §6D: replace-all semantics for the work-time schedule. An empty array with
   * timecalculation=false clears the schedule; rows are Europe/Berlin local times.
   */
  private async saveSchedule(
    client: PoolClient,
    projectId: string,
    dto: ProjectDto | UpdateProjectDto,
  ): Promise<void> {
    const schedule = dto.schedule;
    const timecalculation = dto.timecalculation;
    if (schedule === undefined && timecalculation === undefined) return;
    for (const row of schedule ?? []) {
      if (validateScheduleRow(row.start, row.end)) continue;
      throw new BadRequestException({
        code: 'VALIDATION',
        message: 'Schedule end time must be after start time (HH:MM)',
      });
    }
    const existing = await client.query<{ id: string }>(
      'SELECT id FROM project_schedule WHERE project_id = $1',
      [projectId],
    );
    const scheduleId = existing.rows[0]?.id;
    // No rows at all (and no true timecalculation) → drop the schedule entirely.
    if (schedule !== undefined && schedule.length === 0 && (timecalculation ?? false) === false) {
      if (scheduleId) await client.query('DELETE FROM project_schedule WHERE id = $1', [scheduleId]);
      return;
    }
    let id = scheduleId;
    if (id) {
      const nextCalc =
        timecalculation !== undefined ? timecalculation : schedule !== undefined ? true : false;
      await client.query('UPDATE project_schedule SET timecalculation = $2, updated_at = now() WHERE id = $1', [
        id,
        nextCalc,
      ]);
      if (schedule !== undefined) {
        await client.query('DELETE FROM project_schedule_rows WHERE schedule_id = $1', [id]);
      }
    } else {
      const { rows } = await client.query(
        'INSERT INTO project_schedule (project_id, timecalculation) VALUES ($1, $2) RETURNING id',
        [projectId, timecalculation ?? (schedule ? true : false)],
      );
      id = rows[0].id;
    }
    if (schedule !== undefined && id) {
      const values = schedule.map((row, i) => [id, row.kind, row.day, row.start, row.end, i]);
      if (values.length) {
        await client.query(
          `INSERT INTO project_schedule_rows (schedule_id, kind, day_of_week, start_time, end_time, position)
           VALUES ${values
             .map((_, i) => `($${i * 6 + 1}::uuid, $${i * 6 + 2}, $${i * 6 + 3}::smallint, $${i * 6 + 4}::time, $${i * 6 + 5}::time, $${i * 6 + 6})`)
             .join(', ')}`,
          values.flat(),
        );
      }
    }
  }

  async listProjects() {
    const ctx = this.context();
    const { rows } = await this.pool.query(
      `SELECT ${AdminService.PROJECT_COLUMNS}
       FROM projects p WHERE p.deleted_at IS NULL
       AND ($1 <> 'technician' OR p.status = 'active')
       ORDER BY p.name, p.id`,
      [ctx.role],
    );
    return this.attachSchedule(this.pool, rows);
  }

  async getProject(id: string) {
    const ctx = this.context();
    const project = await this.projectRow(this.pool, id);
    if (!project || (ctx.role === 'technician' && project.status !== 'active')) {
      throw new NotFoundException();
    }
    return project;
  }

  /** §6C/§6D date + schedule validation shared by create/update. */
  private validateProjectDates(dto: ProjectDto | UpdateProjectDto): void {
    const start = dto.startDate ?? undefined;
    const end = dto.endDate ?? undefined;
    if (start && end && start.slice(0, 10) > end.slice(0, 10)) {
      throw new BadRequestException({ code: 'VALIDATION', message: 'Project start_date must not be after end_date' });
    }
  }

  private async projectRow(client: Pool | PoolClient, id: string) {
    const ctx = this.context();
    const { rows } = await client.query(
      `SELECT ${AdminService.PROJECT_COLUMNS}
       FROM projects p WHERE p.id = $1 AND p.deleted_at IS NULL`,
      [id],
    );
    return rows.length ? (await this.attachSchedule(client, rows))[0] : undefined;
  }

  async createProject(dto: ProjectDto) {
    const ctx = this.requireRole('owner', 'manager');
    this.validateProjectDates(dto);
    return this.transaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO projects
          (client_id, name, code, address, location,
           geofence_radius_m, access_instructions, status,
           work_type, unit, price_per, eur_per_hour, start_date, end_date, reminder_date)
         VALUES ($1, $2, $3, $4,
           ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography, $7, $8, $9,
           $10, $11, $12, $13, $14::date, $15::date, $16::date)
         RETURNING id, client_id, name, code, address,
                   ST_Y(location::geometry) AS latitude, ST_X(location::geometry) AS longitude,
                   geofence_radius_m, access_instructions, status, version, created_at`,
        [dto.clientId ?? null, dto.name, dto.code, dto.address ?? null,
          dto.longitude, dto.latitude, dto.geofenceRadiusM, dto.accessInstructions ?? null,
          dto.status ?? 'planned',
          dto.workType ?? null, dto.unit ?? null, dto.pricePer ?? null, dto.eurPerHour ?? null,
          dto.startDate ?? null, dto.endDate ?? null, dto.reminderDate ?? null],
      );
      await this.saveSchedule(client, rows[0].id as string, dto);
      // §4: every project starts with its project-group chat room, created in the
      // same transaction; the roster grows via task/assignment sync afterwards.
      await this.createProjectRoom(client, ctx, rows[0].id as string, dto.name);
      const full = (await this.attachSchedule(client, [rows[0]]))[0];
      await this.audit(client, ctx, 'project.created', 'project', full.id as string, undefined, full);
      return full;
    });
  }

  async updateProject(id: string, dto: UpdateProjectDto) {
    const ctx = this.requireRole('owner', 'manager');
    if ((dto.latitude === undefined) !== (dto.longitude === undefined)) {
      throw new ConflictException({ code: 'PROJECT_COORDINATES_REQUIRE_PAIR' });
    }
    this.validateProjectDates(dto);
    return this.transaction(async (client) => {
      const before = await this.projectRow(client, id);
      if (!before) throw new NotFoundException();
      const fields: string[] = [];
      const values: unknown[] = [id];
      const add = (column: string, value: unknown) => {
        values.push(value);
        fields.push(`${column} = $${values.length}`);
      };
      if (dto.clientId !== undefined) add('client_id', dto.clientId);
      if (dto.name !== undefined) add('name', dto.name);
      if (dto.code !== undefined) add('code', dto.code);
      if (dto.address !== undefined) add('address', dto.address);
      if (dto.geofenceRadiusM !== undefined) add('geofence_radius_m', dto.geofenceRadiusM);
      if (dto.accessInstructions !== undefined) add('access_instructions', dto.accessInstructions);
      if (dto.status !== undefined) add('status', dto.status);
      if (dto.workType !== undefined) add('work_type', dto.workType);
      if (dto.unit !== undefined) add('unit', dto.unit);
      if (dto.pricePer !== undefined) add('price_per', dto.pricePer);
      if (dto.eurPerHour !== undefined) add('eur_per_hour', dto.eurPerHour);
      if (dto.startDate !== undefined) add('start_date', dto.startDate ? dto.startDate.slice(0, 10) : null);
      if (dto.endDate !== undefined) add('end_date', dto.endDate ? dto.endDate.slice(0, 10) : null);
      if (dto.reminderDate !== undefined) add('reminder_date', dto.reminderDate ? dto.reminderDate.slice(0, 10) : null);
      if (dto.latitude !== undefined && dto.longitude !== undefined) {
        values.push(dto.longitude, dto.latitude);
        fields.push(`location = ST_SetSRID(ST_MakePoint($${values.length - 1}, $${values.length}), 4326)::geography`);
      }
      if (!fields.length && dto.schedule === undefined && dto.timecalculation === undefined) return before;
      if (fields.length) {
        fields.push('version = version + 1');
        await client.query(
          `UPDATE projects SET ${fields.join(', ')}
           WHERE id = $1 AND deleted_at IS NULL`,
          values,
        );
      }
      await this.saveSchedule(client, id, dto);
      const updated = await this.projectRow(client, id);
      await this.audit(client, ctx, 'project.updated', 'project', id, before, updated);
      return updated!;
    });
  }

  async deleteProject(id: string) {
    const ctx = this.requireRole('owner', 'manager');
    return this.softDelete(ctx, 'projects', 'project', id, 'project.deleted');
  }

  /* ─────────────────── §6E: project employee assignments ─────────────────── */

  /**
   * §4: create the project's group chat room at project creation time so the
   * admin roster never has to find-or-create it later. Membership starts with
   * the creating owner/manager; the task-assignment trigger and the project
   * assignment sync add members from there. The creator also gets a
   * project_memberships row — project-scoped rooms are only visible through it.
   */
  private async createProjectRoom(
    client: PoolClient,
    ctx: RequestContext,
    projectId: string,
    name: string,
  ): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO chat_rooms (type, name, project_id, created_by, room_kind)
       VALUES ('group', $1, $2, $3, 'project_group')
       RETURNING id, type, name, project_id, room_kind, created_by, created_at`,
      [name, projectId, ctx.userId],
    );
    const roomId = rows[0].id as string;
    await client.query(
      `INSERT INTO project_memberships (project_id, user_id, manually_added)
       VALUES ($1, $2, true)
       ON CONFLICT (project_id, user_id)
       DO UPDATE SET ended_at = NULL, manually_added = true`,
      [projectId, ctx.userId],
    );
    await client.query(
      `INSERT INTO chat_members (room_id, user_id, role)
       VALUES ($1, $2, 'moderator')
       ON CONFLICT (room_id, user_id)
       DO UPDATE SET left_at = NULL, joined_at = now()`,
      [roomId, ctx.userId],
    );
    await this.chatGateway?.joinSocketRoom(ctx.userId, roomId);
    await this.audit(client, ctx, 'chat.group_created', 'chat_room', roomId, undefined,
      { name, projectId, roomKind: 'project_group', memberIds: [ctx.userId] });
    return roomId;
  }

  /** Current = active assignment whose end date has not passed; anything else is former. */
  private static readonly ASSIGNMENT_CURRENT_SQL = `a.status = 'active' AND (a.to_date IS NULL OR a.to_date >= CURRENT_DATE)`;

  /**
   * Keep chat visibility aligned with assignments: active assignments get the
   * project_memberships row (visibility gate) plus a chat_members seat in the
   * project's group room — mirroring what the task-assignment trigger does.
   * An ended assignment only drops the seat when task assignments or a manual
   * add do not separately justify the membership.
   */
  private async syncMembership(
    client: PoolClient,
    projectId: string,
    userId: string,
    active: boolean,
    endedOn: string | null,
  ): Promise<void> {
    if (active) {
      const { rows: joined } = await client.query<{ id: string }>(
        `WITH pm AS (
           INSERT INTO project_memberships (project_id, user_id)
           VALUES ($1, $2)
           ON CONFLICT (project_id, user_id) DO UPDATE SET ended_at = NULL
         ), rooms AS (
           SELECT id FROM chat_rooms
           WHERE project_id = $1 AND room_kind = 'project_group' AND deleted_at IS NULL
         ), cm AS (
           INSERT INTO chat_members (room_id, user_id, role)
           SELECT r.id, $2, 'member' FROM rooms r
           ON CONFLICT (room_id, user_id) DO UPDATE SET left_at = NULL, joined_at = now()
           WHERE chat_members.left_at IS NOT NULL
           RETURNING room_id AS id
         )
         SELECT id FROM cm`,
        [projectId, userId],
      );
      for (const row of joined) await this.chatGateway?.joinSocketRoom(userId, row.id);
    } else {
      // setProjectMember's rule applies too: task-assigned users stay members.
      await client.query(
        `UPDATE project_memberships
         SET ended_at = CASE WHEN task_assignment_count > 0 THEN NULL
                             ELSE COALESCE(ended_at, $3::timestamptz, now()) END
         WHERE project_id = $1 AND user_id = $2`,
        [projectId, userId, endedOn],
      );
      const { rows: left } = await client.query<{ room_id: string }>(
        `UPDATE chat_members cm SET left_at = now()
         FROM chat_rooms cr
         WHERE cm.room_id = cr.id AND cr.project_id = $1
           AND cr.room_kind = 'project_group' AND cm.user_id = $2 AND cm.left_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM project_memberships pm
             WHERE pm.project_id = $1 AND pm.user_id = $2 AND pm.ended_at IS NULL)
         RETURNING cm.room_id`,
        [projectId, userId],
      );
      for (const row of left) await this.chatGateway?.leaveSocketRoom(userId, row.room_id);
    }
  }

  private assignmentShouldBeCurrent(row: { status: string; to_date: string | null }): boolean {
    return row.status === 'active' && (!row.to_date || row.to_date >= new Date().toISOString().slice(0, 10));
  }

  async listProjectAssignments(projectId: string) {
    const ctx = this.context();
    if (ctx.role === 'technician') throw new ForbiddenException();
    const { rows: projects } = await this.pool.query(
      'SELECT id FROM projects WHERE id = $1 AND deleted_at IS NULL',
      [projectId],
    );
    if (!projects[0]) throw new NotFoundException();
    const { rows } = await this.pool.query(
      `SELECT a.id, a.project_id, a.user_id, a.from_date, a.to_date, a.status,
              a.created_at, a.updated_at,
              u.first_name, u.last_name, u.role,
              ma.storage_key AS "avatarKey",
              (${AdminService.ASSIGNMENT_CURRENT_SQL}) AS is_current
       FROM project_assignments a
       JOIN users u ON u.id = a.user_id AND u.deleted_at IS NULL
       LEFT JOIN media_attachments ma
         ON ma.id = u.avatar_media_id AND ma.scope = 'profile' AND ma.status = 'ready'
       WHERE a.project_id = $1
       ORDER BY a.from_date ASC, a.id`,
      [projectId],
    );
    return this.mapUserAvatar(rows);
  }

  async createProjectAssignment(projectId: string, dto: ProjectAssignmentDto) {
    const ctx = this.requireRole('owner', 'manager');
    const fromDate = dto.from.slice(0, 10);
    const toDate = dto.to ? dto.to.slice(0, 10) : null;
    if (toDate && toDate < fromDate) {
      throw new BadRequestException({ code: 'VALIDATION', message: 'Assignment end date must not be before start date' });
    }
    return this.transaction(async (client) => {
      const { rows: projects } = await client.query(
        'SELECT id FROM projects WHERE id = $1 AND deleted_at IS NULL',
        [projectId],
      );
      if (!projects[0]) throw new NotFoundException();
      const { rows: users } = await client.query(
        'SELECT id, status FROM users WHERE id = $1 AND deleted_at IS NULL',
        [dto.userId],
      );
      if (!users[0]) throw new NotFoundException();
      const { rows } = await client.query(
        `INSERT INTO project_assignments (project_id, user_id, from_date, to_date, status)
         VALUES ($1, $2, $3::date, $4::date, $5)
         RETURNING id, project_id, user_id, from_date, to_date, status, created_at, updated_at`,
        [projectId, dto.userId, fromDate, toDate, toDate && toDate < fromDate ? 'ended' : 'active'],
      );
      await this.syncMembership(client, projectId, dto.userId, this.assignmentShouldBeCurrent(rows[0] as { status: string; to_date: string | null }), toDate);
      await this.audit(client, ctx, 'project.assignment_created', 'project_assignment', rows[0].id as string, undefined, rows[0]);
      this.activity.info({
        code: 'PROJECT_ASSIGNMENT_CREATED',
        message: `Employee assigned to project`,
        userId: ctx.userId,
        context: { projectId, assignmentId: rows[0].id, employeeId: dto.userId },
      });
      return { ...rows[0], is_current: this.assignmentShouldBeCurrent(rows[0] as { status: string; to_date: string | null }) };
    });
  }

  async updateProjectAssignment(projectId: string, assignmentId: string, dto: UpdateProjectAssignmentDto) {
    const ctx = this.requireRole('owner', 'manager');
    return this.transaction(async (client) => {
      const { rows: oldRows } = await client.query(
        `SELECT id, project_id, user_id, from_date, to_date, status
         FROM project_assignments WHERE id = $1 AND project_id = $2`,
        [assignmentId, projectId],
      );
      if (!oldRows[0]) throw new NotFoundException();
      const toDate = dto.to !== undefined ? (dto.to ? dto.to.slice(0, 10) : null) : (oldRows[0].to_date as string | null);
      const status = dto.status ?? (oldRows[0].status as string);
      if (toDate && toDate < String(oldRows[0].from_date)) {
        throw new BadRequestException({ code: 'VALIDATION', message: 'Assignment end date must not be before start date' });
      }
      const { rows } = await client.query(
        `UPDATE project_assignments SET to_date = $3::date, status = $4, updated_at = now()
         WHERE id = $1 AND project_id = $2
         RETURNING id, project_id, user_id, from_date, to_date, status, created_at, updated_at`,
        [assignmentId, projectId, toDate, status],
      );
      const next = { status, to_date: toDate };
      await this.syncMembership(client, projectId, oldRows[0].user_id as string, this.assignmentShouldBeCurrent(next), toDate);
      await this.audit(client, ctx, 'project.assignment_updated', 'project_assignment', assignmentId, oldRows[0], rows[0]);
      return { ...rows[0], is_current: this.assignmentShouldBeCurrent(next) };
    });
  }

  async listVehicles() {
    const ctx = this.context();
    const { rows } = await this.pool.query(
      `SELECT v.id, v.plate, v.label, v.created_at, v.updated_at,
              a.user_id AS assigned_user_id, a.valid_from, a.valid_to
       FROM vehicles v LEFT JOIN vehicle_assignments a
         ON a.vehicle_id = v.id
        AND a.valid_from <= CURRENT_DATE AND (a.valid_to IS NULL OR a.valid_to >= CURRENT_DATE)
       WHERE v.deleted_at IS NULL
         AND ($1 <> 'technician' OR a.user_id = $2)
       ORDER BY v.plate, v.id`,
      [ctx.role, ctx.userId],
    );
    return rows;
  }

  async getVehicle(id: string) {
    const ctx = this.context();
    const { rows } = await this.pool.query(
      `SELECT v.id, v.plate, v.label, v.created_at, v.updated_at,
              a.user_id AS assigned_user_id, a.valid_from, a.valid_to
       FROM vehicles v LEFT JOIN vehicle_assignments a
         ON a.vehicle_id = v.id
        AND a.valid_from <= CURRENT_DATE AND (a.valid_to IS NULL OR a.valid_to >= CURRENT_DATE)
        AND ($2 <> 'technician' OR a.user_id = $3)
       WHERE v.id = $1 AND v.deleted_at IS NULL
         AND ($2 <> 'technician' OR a.user_id IS NOT NULL)`,
      [id, ctx.role, ctx.userId],
    );
    if (!rows[0]) throw new NotFoundException();
    return rows[0];
  }

  async createVehicle(dto: VehicleDto) {
    const ctx = this.requireRole('owner');
    return this.transaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO vehicles (plate, label)
         VALUES (upper($1), $2)
         RETURNING id, plate, label, created_at`,
        [dto.plate.trim(), dto.label ?? null],
      );
      await this.audit(client, ctx, 'vehicle.created', 'vehicle', rows[0].id, undefined, rows[0]);
      return rows[0];
    });
  }

  async updateVehicle(id: string, dto: UpdateVehicleDto) {
    const ctx = this.requireRole('owner');
    return this.transaction(async (client) => {
      const { rows: oldRows } = await client.query(
        `SELECT id, plate, label FROM vehicles
         WHERE id = $1 AND deleted_at IS NULL`,
        [id],
      );
      if (!oldRows[0]) throw new NotFoundException();
      const { rows } = await client.query(
        `UPDATE vehicles SET plate = COALESCE(upper($2), plate),
          label = CASE WHEN $3::boolean THEN $4 ELSE label END
         WHERE id = $1
         RETURNING id, plate, label, updated_at`,
        [id, dto.plate?.trim() ?? null, dto.label !== undefined, dto.label ?? null],
      );
      await this.audit(client, ctx, 'vehicle.updated', 'vehicle', id, oldRows[0], rows[0]);
      return rows[0];
    });
  }

  async deleteVehicle(id: string) {
    const ctx = this.requireRole('owner');
    return this.softDelete(ctx, 'vehicles', 'vehicle', id, 'vehicle.deleted');
  }

  async assignVehicle(vehicleId: string, dto: VehicleAssignmentDto) {
    const ctx = this.requireRole('owner', 'manager');
    return this.transaction(async (client) => {
      const { rows: users } = await client.query(
        `SELECT id, status FROM users WHERE id = $1 AND deleted_at IS NULL`,
        [dto.userId],
      );
      if (!users[0]) throw new NotFoundException();
      if (users[0].status !== 'active') throw new ConflictException({ code: 'USER_NOT_ACTIVE' });
      const { rows } = await client.query(
        `INSERT INTO vehicle_assignments
          (vehicle_id, user_id, valid_from, valid_to)
         SELECT v.id, $2, $3::date, $4::date FROM vehicles v
         WHERE v.id = $1 AND v.deleted_at IS NULL
         RETURNING id, vehicle_id, user_id, valid_from, valid_to, created_at`,
        [vehicleId, dto.userId, dto.validFrom, dto.validTo ?? null],
      );
      if (!rows[0]) throw new NotFoundException();
      await this.audit(client, ctx, 'vehicle.assignment_created', 'vehicle_assignment', rows[0].id, undefined, rows[0]);
      return rows[0];
    });
  }

  async listVehicleAssignments(vehicleId: string) {
    const ctx = this.context();
    if (ctx.role === 'technician') throw new ForbiddenException();
    const { rows: vehicles } = await this.pool.query(
      'SELECT id FROM vehicles WHERE id = $1 AND deleted_at IS NULL',
      [vehicleId],
    );
    if (!vehicles[0]) throw new NotFoundException();
    const { rows } = await this.pool.query(
      `SELECT a.id, a.vehicle_id, a.user_id, a.valid_from, a.valid_to,
              u.first_name, u.last_name, u.email
       FROM vehicle_assignments a JOIN users u
         ON u.id = a.user_id
       WHERE a.vehicle_id = $1
       ORDER BY a.valid_from DESC, a.id`,
      [vehicleId],
    );
    return rows;
  }

  async endVehicleAssignment(vehicleId: string, assignmentId: string, validTo: string) {
    const ctx = this.requireRole('owner', 'manager');
    return this.transaction(async (client) => {
      const { rows: oldRows } = await client.query(
        `SELECT id, vehicle_id, user_id, valid_from, valid_to
         FROM vehicle_assignments WHERE vehicle_id = $1 AND id = $2`,
        [vehicleId, assignmentId],
      );
      if (!oldRows[0]) throw new NotFoundException();
      const { rows } = await client.query(
        `UPDATE vehicle_assignments SET valid_to = $3::date
         WHERE vehicle_id = $1 AND id = $2
         RETURNING id, vehicle_id, user_id, valid_from, valid_to`,
        [vehicleId, assignmentId, validTo],
      );
      await this.audit(client, ctx, 'vehicle.assignment_ended', 'vehicle_assignment', assignmentId, oldRows[0], rows[0]);
      return rows[0];
    });
  }

  async listCostRates(userId: string) {
    const ctx = this.requireRole('owner');
    const { rows: users } = await this.pool.query(
      'SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL',
      [userId],
    );
    if (!users[0]) throw new NotFoundException();
    const { rows } = await this.pool.query(
      `SELECT id, user_id, labor_rate_per_hour,
              travel_rate_per_hour, valid_from, valid_to, created_at
       FROM user_cost_rates WHERE user_id = $1
       ORDER BY valid_from DESC, id`,
      [userId],
    );
    return rows;
  }

  async createCostRate(userId: string, dto: CostRateDto) {
    const ctx = this.requireRole('owner');
    return this.transaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO user_cost_rates
          (user_id, labor_rate_per_hour, travel_rate_per_hour, valid_from, valid_to)
         SELECT u.id, $2, $3, $4::date, $5::date FROM users u
         WHERE u.id = $1 AND u.deleted_at IS NULL
         RETURNING id, user_id, labor_rate_per_hour,
                   travel_rate_per_hour, valid_from, valid_to, created_at`,
        [userId, dto.laborRatePerHour, dto.travelRatePerHour, dto.validFrom, dto.validTo ?? null],
      );
      if (!rows[0]) throw new NotFoundException();
      await this.audit(client, ctx, 'user.cost_rate_created', 'user_cost_rate', rows[0].id, undefined, rows[0]);
      return rows[0];
    });
  }

  async updateCostRate(userId: string, rateId: string, dto: CostRateDto) {
    const ctx = this.requireRole('owner');
    return this.transaction(async (client) => {
      const { rows: oldRows } = await client.query(
        `SELECT id, user_id, labor_rate_per_hour,
                travel_rate_per_hour, valid_from, valid_to
         FROM user_cost_rates WHERE user_id = $1 AND id = $2`,
        [userId, rateId],
      );
      if (!oldRows[0]) throw new NotFoundException();
      const { rows } = await client.query(
        `UPDATE user_cost_rates SET labor_rate_per_hour = $3,
          travel_rate_per_hour = $4, valid_from = $5::date, valid_to = $6::date
         WHERE user_id = $1 AND id = $2
         RETURNING id, user_id, labor_rate_per_hour,
                   travel_rate_per_hour, valid_from, valid_to`,
        [userId, rateId, dto.laborRatePerHour, dto.travelRatePerHour,
          dto.validFrom, dto.validTo ?? null],
      );
      await this.audit(client, ctx, 'user.cost_rate_updated', 'user_cost_rate', rateId, oldRows[0], rows[0]);
      return rows[0];
    });
  }

  async getCompanySettings() {
    this.requireRole('owner', 'manager');
    const { rows } = await this.pool.query(
      `SELECT organization_id AS id, company_name AS name, timezone, holiday_region, settings
       FROM company_settings WHERE ${organizationPredicate()}`,
    );
    if (!rows[0]) throw new NotFoundException();
    return rows[0];
  }

  async updateCompanySettings(dto: CompanySettingsDto) {
    const ctx = this.requireRole('owner');
    return this.transaction(async (client) => {
      const { rows: oldRows } = await client.query(
        `SELECT organization_id AS id, company_name AS name, timezone, holiday_region, settings
         FROM company_settings WHERE ${organizationPredicate()}`,
      );
      if (!oldRows[0]) throw new NotFoundException();
      const { rows } = await client.query(
        `UPDATE company_settings SET
          company_name = COALESCE($1, company_name), timezone = COALESCE($2, timezone),
          holiday_region = CASE WHEN $3::boolean THEN $4 ELSE holiday_region END,
          settings = CASE
            WHEN $5::boolean AND $7::boolean THEN
              jsonb_set(jsonb_set(settings, '{geofenceEnabled}', to_jsonb($6::boolean), true), '{defaultVacationDays}', to_jsonb($8::numeric), true)
            WHEN $5::boolean THEN
              jsonb_set(settings, '{geofenceEnabled}', to_jsonb($6::boolean), true)
            WHEN $7::boolean THEN
              jsonb_set(settings, '{defaultVacationDays}', to_jsonb($8::numeric), true)
            ELSE settings END
         WHERE ${organizationPredicate()}
         RETURNING organization_id AS id, company_name AS name, timezone, holiday_region, settings`,
        [dto.name ?? null, dto.timezone ?? null,
          dto.holidayRegion !== undefined, dto.holidayRegion ?? null,
          dto.geofenceEnabled !== undefined, dto.geofenceEnabled ?? false,
          dto.defaultVacationDays !== undefined, dto.defaultVacationDays ?? null],
      );
      await this.audit(client, ctx, 'company.settings_updated', 'company_settings', String(rows[0].id), oldRows[0], rows[0]);
      return rows[0];
    });
  }

  async createGroupRoom(dto: CreateGroupRoomDto) {
    const ctx = this.requireRole('owner', 'manager');
    return this.transaction(async (client) => {
      const members = [...new Set([ctx.userId, ...(dto.memberIds ?? [])])];
      if (dto.projectId) {
        const { rows: projectRows } = await client.query(
          `SELECT id FROM projects WHERE id=$1 AND deleted_at IS NULL`, [dto.projectId],
        );
        if (!projectRows.length) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND' });
      }
      const { rows: activeUsers } = await client.query(
        `SELECT id FROM users WHERE id = ANY($1::uuid[])
          AND status = 'active' AND deleted_at IS NULL`,
        [members],
      );
      if (activeUsers.length !== members.length) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND' });
      if (dto.projectId) {
        const { rows: projectMembers } = await client.query(
          `SELECT user_id FROM project_memberships WHERE project_id=$1 AND user_id=ANY($2::uuid[]) AND ended_at IS NULL`,
          [dto.projectId, members],
        );
        if (projectMembers.length !== members.length) throw new ForbiddenException({ code: 'PROJECT_MEMBER_REQUIRED' });
      }
      const { rows } = await client.query(
        `INSERT INTO chat_rooms (type, name, project_id, created_by, room_kind)
         VALUES ('group', $1, $2, $3, CASE WHEN $2::uuid IS NULL THEN 'group' ELSE 'project_group' END)
         RETURNING id, type, name, project_id, room_kind, sort_order, created_by, created_at`,
        [dto.name, dto.projectId ?? null, ctx.userId],
      );
      await client.query(
        `INSERT INTO chat_members (room_id, user_id, role)
         SELECT $1, member_id, CASE WHEN member_id = $2 THEN 'moderator' ELSE 'member' END
         FROM unnest($3::uuid[]) AS member_id`,
        [rows[0].id, ctx.userId, members],
      );
      for (const memberId of members) await this.chatGateway?.joinSocketRoom(memberId, rows[0].id);
      await this.audit(client, ctx, 'chat.group_created', 'chat_room', rows[0].id, undefined,
        { ...rows[0], memberIds: members });
      return { ...rows[0], is_pinned: rows[0].sort_order < 10, memberIds: members };
    });
  }

  async queryAudit(query: AuditQueryDto) {
    const ctx = this.requireRole('owner');
    const limit = query.limit ?? 50;
    const params: unknown[] = [];
    const where: string[] = ['true'];
    const addFilter = (field: string, value: string | undefined) => {
      if (value === undefined) return;
      params.push(value);
      where.push(`${field} = $${params.length}`);
    };
    addFilter('action', query.action);
    addFilter('entity_type', query.entityType);
    addFilter('actor_id', query.actorId);
    let cursor: { at: string; id: string } | undefined;
    if (query.cursor) {
      try {
        const parsed = JSON.parse(Buffer.from(query.cursor, 'base64url').toString()) as { at: string; id: string };
        if (!parsed.at || !parsed.id || Number.isNaN(Date.parse(parsed.at))) throw new Error();
        cursor = parsed;
      } catch {
        throw new ConflictException({ code: 'INVALID_AUDIT_CURSOR' });
      }
    }
    if (cursor) {
      params.push(cursor.at, cursor.id);
      where.push(`(at, id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
    }
    params.push(limit + 1);
    const { rows } = await this.pool.query(
      `SELECT id, actor_id, actor_role, action, entity_type,
              entity_id, before, after, reason, request_id, ip, at
       FROM audit_log WHERE ${where.join(' AND ')}
       ORDER BY at DESC, id DESC LIMIT $${params.length}`,
      params,
    );
    const hasMore = rows.length > limit;
    const data = rows.slice(0, limit);
    const last = data.at(-1) as DbRow | undefined;
    const nextCursor = hasMore && last
      ? Buffer.from(JSON.stringify({ at: last.at, id: last.id })).toString('base64url')
      : null;
    return { data, meta: { limit, nextCursor } };
  }

  async activeUserDirectory(userIds: string[]) {
    const ctx = this.context();
    const { rows } = await this.pool.query(
      `SELECT id, email, role, first_name, last_name
       FROM users WHERE id = ANY($1::uuid[])
         AND status = 'active' AND deleted_at IS NULL`,
      [userIds],
    );
    return rows;
  }

  private async softDelete(
    ctx: RequestContext,
    table: 'clients' | 'projects' | 'vehicles',
    entityType: string,
    id: string,
    action: string,
  ) {
    return this.transaction(async (client) => {
      const { rows: oldRows } = await client.query(
        `SELECT id FROM ${table} WHERE id = $1 AND deleted_at IS NULL`,
        [id],
      );
      if (!oldRows[0]) throw new NotFoundException();
      const { rows } = await client.query(
        `UPDATE ${table} SET deleted_at = now() WHERE id = $1
         RETURNING id, deleted_at`,
        [id],
      );
      await this.audit(client, ctx, action, entityType, id, oldRows[0], rows[0]);
      return rows[0];
    });
  }

  async listJobTitles() {
    this.requireRole('owner', 'manager');
    const { rows } = await this.pool.query(
      `SELECT id, name, created_at, updated_at
       FROM job_titles
       WHERE deleted_at IS NULL
       ORDER BY name ASC, id ASC`,
    );
    return rows;
  }

  async createJobTitle(dto: JobTitleDto) {
    const ctx = this.requireRole('owner', 'manager');
    const name = dto.name.trim();
    return this.transaction(async (client) => {
      const { rows: existing } = await client.query(
        `SELECT id FROM job_titles WHERE lower(name) = lower($1) AND deleted_at IS NULL`,
        [name],
      );
      if (existing.length > 0) {
        throw new ConflictException({
          code: 'RESOURCE_CONFLICT',
          message: 'A job title with this name already exists',
        });
      }

      const { rows: softDeleted } = await client.query(
        `SELECT id FROM job_titles WHERE lower(name) = lower($1) AND deleted_at IS NOT NULL LIMIT 1`,
        [name],
      );

      let row: DbRow;
      if (softDeleted[0]) {
        const { rows } = await client.query(
          `UPDATE job_titles
           SET name = $1, deleted_at = NULL, updated_at = now()
           WHERE id = $2
           RETURNING id, name, created_at, updated_at`,
          [name, softDeleted[0].id],
        );
        row = rows[0];
      } else {
        const { rows } = await client.query(
          `INSERT INTO job_titles (name)
           VALUES ($1)
           RETURNING id, name, created_at, updated_at`,
          [name],
        );
        row = rows[0];
      }

      await this.audit(client, ctx, 'job_title.created', 'job_title', row.id as string, undefined, row);
      this.activity.info({
        code: 'JOB_TITLE_CREATED',
        message: `Job title "${row.name}" created`,
        userId: ctx.userId,
        context: { jobTitleId: row.id, name: row.name },
      });
      return row;
    });
  }

  async updateJobTitle(id: string, dto: UpdateJobTitleDto) {
    const ctx = this.requireRole('owner', 'manager');
    const name = dto.name.trim();
    return this.transaction(async (client) => {
      const { rows: oldRows } = await client.query(
        `SELECT id, name, created_at, updated_at
         FROM job_titles
         WHERE id = $1 AND deleted_at IS NULL`,
        [id],
      );
      if (!oldRows[0]) throw new NotFoundException();

      const { rows: dupe } = await client.query(
        `SELECT id FROM job_titles
         WHERE lower(name) = lower($1) AND id <> $2 AND deleted_at IS NULL`,
        [name, id],
      );
      if (dupe.length > 0) {
        throw new ConflictException({
          code: 'RESOURCE_CONFLICT',
          message: 'A job title with this name already exists',
        });
      }

      const { rows } = await client.query(
        `UPDATE job_titles
         SET name = $1, updated_at = now()
         WHERE id = $2 AND deleted_at IS NULL
         RETURNING id, name, created_at, updated_at`,
        [name, id],
      );
      await this.audit(client, ctx, 'job_title.renamed', 'job_title', id, oldRows[0], rows[0]);
      this.activity.info({
        code: 'JOB_TITLE_RENAMED',
        message: `Job title renamed from "${oldRows[0].name}" to "${rows[0].name}"`,
        userId: ctx.userId,
        context: { jobTitleId: id, oldName: oldRows[0].name, newName: rows[0].name },
      });
      return rows[0];
    });
  }

  async deleteJobTitle(id: string) {
    const ctx = this.requireRole('owner', 'manager');
    return this.transaction(async (client) => {
      const { rows: oldRows } = await client.query(
        `SELECT id, name FROM job_titles WHERE id = $1 AND deleted_at IS NULL`,
        [id],
      );
      if (!oldRows[0]) throw new NotFoundException();

      const { rows: userRef } = await client.query(
        `SELECT COUNT(*)::int AS count FROM users WHERE job_title_id = $1 AND deleted_at IS NULL`,
        [id],
      );
      if (Number(userRef[0]?.count) > 0) {
        throw new ConflictException({
          code: 'JOB_TITLE_IN_USE',
          message: `Job title is currently assigned to ${userRef[0].count} employee(s)`,
        });
      }

      const { rows } = await client.query(
        `UPDATE job_titles
         SET deleted_at = now()
         WHERE id = $1 AND deleted_at IS NULL
         RETURNING id, deleted_at`,
        [id],
      );
      await this.audit(client, ctx, 'job_title.deleted', 'job_title', id, oldRows[0], rows[0]);
      this.activity.info({
        code: 'JOB_TITLE_DELETED',
        message: `Job title "${oldRows[0].name}" deleted`,
        userId: ctx.userId,
        context: { jobTitleId: id, name: oldRows[0].name },
      });
      return rows[0];
    });
  }
}

export const USER_DIRECTORY = Symbol('USER_DIRECTORY');
export interface UserDirectory {
  activeUserDirectory(userIds: string[]): Promise<DbRow[]>;
}
