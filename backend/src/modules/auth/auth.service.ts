import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ConflictException,
  UnprocessableEntityException,
  HttpException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomBytes, createHash, randomUUID } from 'node:crypto';
import { PoolClient } from 'pg';
import * as argon2 from 'argon2';
import { TransactionService } from '../../database/transaction.service.js';
import { ClockService } from '../../common/services/clock.service.js';
import { R2StorageService } from '../media/r2-storage.service.js';
import { MailService } from '../mail/mail.service.js';
import type { AuthenticatedUser, LoginResult, UserRole } from './auth.types.js';
import { isValidOidcSessionRole, type OidcActiveRole, type OidcAuthMode } from './oidc.claims.js';

export interface OidcSessionContext {
  centralSid: string;
  authMode: OidcAuthMode;
  activeRole: OidcActiveRole;
  activeBundleId: string;
}
import {
  SMS_CODE_MAX_ATTEMPTS,
  SMS_CODE_TTL_MS,
  generateSmsCode,
  hashSmsCode,
  maskPhone,
  normalizeE164,
  phoneLookupVariants,
  smsCodePepper,
} from './phone.util.js';
import { randomInt } from 'node:crypto';
import { MIN_PASSWORD_LENGTH } from './password-policy.js';

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  role: UserRole;
  status: string;
  organization_id?: string;
  driver_license?: boolean | null;
  avatar_media_id?: string | null;
}

type RegistrationAvatar = { buffer: Buffer; mimetype: string; size: number };

const ACCESS_TTL_SECONDS = 15 * 60;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const refreshHash = (value: string) =>
  createHash('sha256').update(value).digest('hex');

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly clock: ClockService,
    private readonly transactions: TransactionService,
    private readonly r2: R2StorageService,
    private readonly mail: MailService,
  ) {}

  /** Test doubles omit activateOrganization; production pins the open transaction to the company. */
  private async useOrganization(client: PoolClient, organizationId: string | null | undefined): Promise<void> {
    if (!organizationId || typeof this.transactions.activateOrganization !== 'function') return;
    await this.transactions.activateOrganization(client, organizationId);
  }

  /** Phone registration and the public project lookup stay in the original company. */
  private async attachHomeOrganization(client: PoolClient): Promise<void> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM organizations ORDER BY created_at ASC LIMIT 1`,
    );
    await this.useOrganization(client, rows[0]?.id);
  }

  async login(identifier: { email?: string; phone?: string }, password: string): Promise<LoginResult> {
    if (!identifier.email && !identifier.phone) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION',
        message: 'Provide phone or email',
      });
    }
    if (identifier.email && identifier.phone) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION',
        message: 'Provide phone or email, not both',
      });
    }
    const phone = identifier.phone ? this.requireE164(identifier.phone) : null;
    const phoneVariants = phone ? phoneLookupVariants(phone) : [];
    if (identifier.email && !phone) {
      this.assertEmailShape(identifier.email);
    }
    const result = await this.transactions.executeTransaction(async (client) => {
      const { rows } = await client.query<UserRow & { mobile_enabled?: boolean }>(
        `SELECT id, email, password_hash, role, status, mobile_enabled, organization_id
         FROM users
         WHERE deleted_at IS NULL
           AND ((CASE WHEN $2::citext IS NULL THEN false ELSE email = $2 END)
                OR (CASE WHEN $1::text IS NULL THEN false ELSE regexp_replace(phone, '[^0-9]', '', 'g') = ANY($3::text[]) END))
         LIMIT 5 FOR SHARE`,
        [phone, identifier.email?.trim().toLowerCase() ?? null, phoneVariants],
      );
      if (rows.filter((row) => row.status === 'active').length > 1) {
        throw new ConflictException({
          code: 'AUTH_ORGANIZATION_AMBIGUOUS',
          message: 'This login matches more than one organization.',
        });
      }
      const user = rows.find((row) => row.status === 'active') ?? rows[0];
      if (!user || !(await argon2.verify(user.password_hash, password))) {
        if (user) {
          await this.auditLoginFailure(client, user, user.status);
        }
        return { failure: 'invalid' as const };
      }
      if (user.status !== 'active') {
        await this.auditLoginFailure(client, user, user.status);
        return { failure: 'status', status: user.status } as const;
      }
      if (phone && user.mobile_enabled === false) {
        await this.auditLoginFailure(client, user, 'mobile_disabled');
        return { failure: 'mobile_disabled' } as const;
      }

      const familyId = randomUUID();
      await this.useOrganization(client, user.organization_id);
      const issued = await this.issueRefresh(client, user, familyId);
      await client.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
      return { user, familyId, refreshToken: issued.token };
    }, { unscoped: true });
    if ('failure' in result && typeof result.failure === 'string') {
      if (result.failure === 'status') {
        throw new ForbiddenException({ code: this.statusErrorCode(result.status) });
      }
      if (result.failure === 'mobile_disabled') {
        throw new ForbiddenException({
          code: 'AUTH_MOBILE_ACCESS_DISABLED',
          message: 'Mobile access has been disabled for this account',
        });
      }
      throw new UnauthorizedException({
        code: 'AUTH_INVALID_CREDENTIALS',
        message: 'Phone or password is incorrect',
      });
    }
    return this.tokens(result.user, result.familyId, result.refreshToken);
  }

  private statusErrorCode(status: string): string {
    switch (status) {
      case 'pending_verification':
        return 'AUTH_PENDING_VERIFICATION';
      case 'pending_approval':
        return 'AUTH_PENDING_APPROVAL';
      case 'deactivated':
        return 'AUTH_ACCOUNT_DEACTIVATED';
      case 'invited':
        return 'AUTH_PENDING_APPROVAL';
      default:
        return 'AUTH_ACCOUNT_DEACTIVATED';
    }
  }

  private async auditLoginFailure(client: PoolClient, user: UserRow, status: string) {
    await client.query(
      `INSERT INTO audit_log
        (actor_id, actor_role, action, entity_type, entity_id, after)
       VALUES ($1, $2, 'auth.login_failed', 'user', $1, $3::jsonb)`,
      [user.id, user.role, JSON.stringify({ status })],
    );
  }

  private requireE164(raw: string): string {
    const normalized = normalizeE164(raw);
    if (!normalized) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION',
        message: 'phone must be E.164 with a leading + (e.g. +491701234567)',
      });
    }
    return normalized;
  }

  private assertEmailShape(email: string): void {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) {
      throw new UnprocessableEntityException({ code: 'VALIDATION', message: 'Invalid email' });
    }
  }

  get registrationEnabled(): boolean {
    return this.config.get<string>('AUTH_REGISTRATION_ENABLED') === 'true';
  }

  /**
   * Registration (plan.md §3): NO tokens issued; user starts as 'pending_verification'.
   * Production without a configured SMS provider fails cleanly (503) BEFORE any
   * row is written (safeguard 1); the dev/test fallback exposes the code only
   * when NODE_ENV ∈ {development,test} and it is explicitly enabled.
   */
  async register(dto: {
    phone: string;
    password: string;
    firstName: string;
    lastName: string;
    personnelNumber?: string;
    acceptedTerms: boolean;
    driverLicense?: boolean;
    projectCode?: string;
  }, avatar?: RegistrationAvatar): Promise<{ phoneMasked: string; message: string; devCode?: string; autoVerified?: boolean; project?: { id: string; name: string; code: string } }> {
    if (!this.registrationEnabled) {
      throw new NotFoundException({
        code: 'AUTH_REGISTRATION_DISABLED',
        message: 'Registration is not available',
      });
    }
    // Safeguard 1 (plan.md §5): in production without a configured SMS provider,
    // fail cleanly with 503 BEFORE any row is written (no user, no code row).
    const nodeEnv = process.env.NODE_ENV ?? 'production';
    const devFallbackEnabled = this.config.get('AUTH_SMS_DEV_FALLBACK') === 'true';
    const providerConfigured = !!this.config.get('AUTH_SMS_PROVIDER');
    let delivery: 'provider' | 'dev' | null = null;
    if (providerConfigured) delivery = 'provider';
    else if (nodeEnv !== 'production' && devFallbackEnabled) delivery = 'dev';
    if (!delivery) {
      throw new HttpException(
        { code: 'AUTH_SMS_UNAVAILABLE', message: 'SMS delivery is not available' },
        503,
      );
    }
    const phone = this.requireE164(dto.phone);
    const phoneVariants = phoneLookupVariants(phone);
    if (!dto.acceptedTerms) {
      throw new BadRequestException({ code: 'VALIDATION', message: 'Terms must be accepted' });
    }
    if (dto.password.length < MIN_PASSWORD_LENGTH) {
      throw new BadRequestException({ code: 'AUTH_PASSWORD_TOO_SHORT' });
    }

    const userId = randomUUID();
    const avatarId = avatar ? randomUUID() : null;
    const avatarStorageKey = avatarId ? `profile/${userId}/${avatarId}` : null;
    if (avatar && avatarStorageKey) {
      await this.r2.putObject(avatarStorageKey, avatar.buffer, avatar.mimetype);
    }

    const pepper = smsCodePepper(this.config);
    const code = generateSmsCode((size) => {
      const buf = Buffer.alloc(size);
      for (let i = 0; i < size; i += 2) {
        buf.writeUInt16BE(randomInt(63_000), i);
      }
      return buf;
    });

    try {
      const txResult = await this.transactions.executeTransaction(async (client) => {
      await this.attachHomeOrganization(client);
      let linkedProject: { id: string; name: string; code: string } | null = null;
      if (dto.projectCode && dto.projectCode.trim()) {
        const cleanCode = dto.projectCode.trim();
        let extractedIdOrCode = cleanCode;
        const schemeMatch = cleanCode.match(/counted-tech:\/\/project\/([0-9a-fA-F-]{36}|[A-Za-z0-9_-]+)/i);
        if (schemeMatch) extractedIdOrCode = schemeMatch[1];
        else {
          const urlMatch = cleanCode.match(/\/projects?\/([0-9a-fA-F-]{36}|[A-Za-z0-9_-]+)/i);
          if (urlMatch) extractedIdOrCode = urlMatch[1];
        }

        const isUuid = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(extractedIdOrCode);
        const { rows: projRows } = await client.query<{ id: string; name: string; code: string }>(
          `SELECT id, name, code FROM projects
           WHERE deleted_at IS NULL
             AND (${isUuid ? 'id = $1::uuid' : 'upper(code) = upper($1)'})
           LIMIT 1`,
          [extractedIdOrCode],
        );
        if (!projRows.length) {
          throw new BadRequestException({
            code: 'PROJECT_CODE_NOT_FOUND',
            message: 'Invalid project code or QR code',
          });
        }
        linkedProject = projRows[0];
      }

      const { rows } = await client.query<{ id: string; status: string }>(
        `SELECT id, status FROM users
         WHERE deleted_at IS NULL
           AND (phone = $1 OR regexp_replace(phone, '[^0-9]', '', 'g') = ANY($2::text[]))
         LIMIT 1 FOR SHARE`,
        [phone, phoneVariants],
      );
      if (rows[0]) {
        // Never silently reassign or overwrite an existing phone owner.
        throw new ConflictException({
          code: 'AUTH_PHONE_IN_USE',
          message: 'A request is already registered or pending for this phone number',
        });
      }
      if (dto.personnelNumber) {
        const pn = await client.query(
          'SELECT id FROM users WHERE personnel_number = $1 LIMIT 1',
          [dto.personnelNumber],
        );
        if (pn.rows[0]) {
          throw new ConflictException({
            code: 'PERSONNEL_NUMBER_IN_USE',
            message: 'Personnel number is already registered',
          });
        }
      }

      const initialStatus = delivery === 'dev' ? 'active' : 'pending_verification';
      const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });
      await client.query<{ id: string }>(
        `INSERT INTO users
          (phone, password_hash, role, first_name, last_name, personnel_number,
           status, accepted_terms_at, driver_license, avatar_media_id, id)
         VALUES ($1, $2, 'technician', $3, $4, $5, $6,
                 CASE WHEN $7 THEN now() ELSE NULL END, $8, $9, $10)
         RETURNING id`,
        [phone, passwordHash, dto.firstName, dto.lastName, dto.personnelNumber ?? null, initialStatus, !!dto.acceptedTerms, dto.driverLicense ?? null, avatarId, userId],
      );

      if (avatar && avatarId && avatarStorageKey) {
        await client.query(
          `INSERT INTO media_attachments
             (id, uploader_id, scope, storage_key, bucket, content_type, size_bytes, status)
           VALUES ($1, $2, 'profile', $3, $4, $5, $6, 'ready')`,
          [avatarId, userId, avatarStorageKey, this.r2.bucket, avatar.mimetype, avatar.size],
        );
      }

      if (linkedProject) {
        await client.query(
          `INSERT INTO project_memberships (project_id, user_id, manually_added)
           VALUES ($1, $2, true)
           ON CONFLICT (project_id, user_id)
           DO UPDATE SET ended_at = NULL, manually_added = true`,
          [linkedProject.id, userId],
        );

        const { rows: roomRows } = await client.query<{ id: string }>(
          `SELECT cr.id FROM chat_rooms cr
           WHERE cr.project_id = $1 AND cr.room_kind = 'project_group' AND cr.deleted_at IS NULL
           ORDER BY cr.created_at ASC LIMIT 1`,
          [linkedProject.id],
        );
        if (roomRows.length) {
          await client.query(
            `INSERT INTO chat_members (room_id, user_id, role)
             VALUES ($1, $2, 'member')
             ON CONFLICT (room_id, user_id)
             DO UPDATE SET left_at = NULL, joined_at = now()`,
            [roomRows[0].id, userId],
          );
        }

        await client.query(
          `INSERT INTO project_assignments (project_id, user_id, from_date, status)
           VALUES ($1, $2, CURRENT_DATE, 'active')
           ON CONFLICT DO NOTHING`,
          [linkedProject.id, userId],
        );

        await client.query(
          `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, after)
           VALUES ($1, 'technician', 'project.member_registered', 'project', $2, $3::jsonb)`,
          [userId, linkedProject.id, JSON.stringify({ projectId: linkedProject.id, userId, projectCode: linkedProject.code, registered: true })],
        );
      }

      if (delivery !== 'dev') {
        const expiresAt = new Date(this.clock.getTime() + SMS_CODE_TTL_MS);
        await client.query(
          `INSERT INTO phone_verifications (id, user_id, phone, code_hash, expires_at, attempts)
           VALUES ($1, $2, $3, $4, $5, 0)`,
          [randomUUID(), userId, phone, hashSmsCode(code, pepper), expiresAt.toISOString()],
        );
      }

      await client.query(
        `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, after)
         VALUES ($1, 'technician', $2, 'user', $1, $3::jsonb)`,
        [
          userId,
          delivery === 'dev' ? 'auth.registered_auto_verified' : 'auth.registered',
          JSON.stringify({ status: initialStatus, projectId: linkedProject?.id }),
        ],
      );
        return { userId, status: initialStatus, linkedProject };
      });

      const response: {
        phoneMasked: string;
        message: string;
        devCode?: string;
        autoVerified?: boolean;
        project?: { id: string; name: string; code: string };
      } = {
        phoneMasked: maskPhone(phone),
        message:
          delivery === 'dev'
            ? 'Registration complete. Your account is ready to use.'
            : 'Registration received. Enter the verification code sent to your phone.',
        ...(txResult.linkedProject ? { project: txResult.linkedProject } : {}),
      };
      if (delivery === 'dev') {
        response.autoVerified = true;
      }
      return response;
    } catch (error) {
      if (avatarStorageKey) await this.r2.deleteObject(avatarStorageKey).catch(() => undefined);
      throw error;
    }
  }

  async getProjectByCode(codeOrId: string): Promise<{ id: string; name: string; code: string; address?: string | null }> {
    const trimmed = codeOrId.trim();
    let extracted = trimmed;
    const schemeMatch = trimmed.match(/counted-tech:\/\/project\/([0-9a-fA-F-]{36}|[A-Za-z0-9_-]+)/i);
    if (schemeMatch) extracted = schemeMatch[1];
    else {
      const urlMatch = trimmed.match(/\/projects?\/([0-9a-fA-F-]{36}|[A-Za-z0-9_-]+)/i);
      if (urlMatch) extracted = urlMatch[1];
    }
    const isUuid = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(extracted);

    return this.transactions.executeTransaction(async (client) => {
      await this.attachHomeOrganization(client);
      const { rows } = await client.query<{ id: string; name: string; code: string; address: string | null }>(
        `SELECT id, name, code, address FROM projects
         WHERE deleted_at IS NULL
           AND (${isUuid ? 'id = $1::uuid' : 'upper(code) = upper($1)'})
         LIMIT 1`,
        [extracted],
      );
      if (!rows.length) {
        throw new NotFoundException({
          code: 'PROJECT_NOT_FOUND',
          message: 'No project found for this code',
        });
      }
      return rows[0];
    });
  }

  async verifyPhone(phoneRaw: string, code: string): Promise<{ message: string; status: string }> {
    const phone = this.requireE164(phoneRaw);
    const phoneVariants = phoneLookupVariants(phone);
    const pepper = smsCodePepper(this.config);
    const now = this.clock.getTime();

    const result = await this.transactions.executeTransaction(async (client) => {
      const { rows } = await client.query<{ id: string; user_id: string; status: string; attempts: number; expires_at: Date; consumed_at: Date | null; code_hash: string; organization_id?: string }>(
        `SELECT v.id, v.user_id, v.attempts, v.expires_at, v.consumed_at, v.code_hash, u.status, u.organization_id
         FROM phone_verifications v
         JOIN users u ON u.id = v.user_id AND u.deleted_at IS NULL
         WHERE (v.phone = $1 OR regexp_replace(v.phone, '[^0-9]', '', 'g') = ANY($2::text[]))
         ORDER BY v.created_at DESC
         LIMIT 1 FOR UPDATE OF v`,
        [phone, phoneVariants],
      );
      const row = rows[0];
      if (!row) {
        throw new BadRequestException({ code: 'AUTH_CODE_INVALID', message: 'Verification code is invalid' });
      }
      await this.useOrganization(client, row.organization_id);
      if (row.attempts >= SMS_CODE_MAX_ATTEMPTS) {
        throw new HttpException(
          { code: 'AUTH_CODE_ATTEMPTS_EXCEEDED', message: 'Too many attempts' },
          429,
        );
      }
      if (row.consumed_at || new Date(row.expires_at).getTime() <= now) {
        throw new BadRequestException({ code: 'AUTH_CODE_EXPIRED', message: 'Verification code has expired' });
      }
      if (row.code_hash !== hashSmsCode(code, pepper)) {
        const attempts = row.attempts + 1;
        await client.query(
          'UPDATE phone_verifications SET attempts = $2 WHERE id = $1',
          [row.id, attempts],
        );
        if (attempts >= SMS_CODE_MAX_ATTEMPTS) {
          throw new HttpException(
            { code: 'AUTH_CODE_ATTEMPTS_EXCEEDED', message: 'Too many attempts' },
            429,
          );
        }
        throw new BadRequestException({
          code: 'AUTH_CODE_INVALID',
          message: 'Verification code is invalid',
          details: [`Remaining attempts: ${SMS_CODE_MAX_ATTEMPTS - attempts}`],
        });
      }

      // Single-use + status advance pending_verification → pending_approval. No tokens issued.
      await client.query(
        `UPDATE phone_verifications SET consumed_at = now(), attempts = attempts + 1
         WHERE id = $1`,
        [row.id],
      );
      const updated = await client.query<{ status: string }>(
        `UPDATE users SET status = 'pending_approval', version = version + 1
         WHERE id = $1 AND status = 'pending_verification'
         RETURNING status`,
        [row.user_id],
      );
      if (updated.rows[0]) {
        await client.query(
          `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, after)
           VALUES ($1, 'technician', 'auth.phone_verified', 'user', $1, $2::jsonb)`,
          [row.user_id, JSON.stringify({ status: 'pending_approval' })],
        );
        return { status: 'pending_approval' as const };
      }
      return { status: row.status as 'already_verified' | string };
    }, { unscoped: true });

    return {
      message:
        result.status === 'pending_approval'
          ? 'Phone verified. An administrator must approve your account before you can log in.'
          : 'Phone already verified.',
      status: result.status,
    };
  }

  async refreshToken(refreshToken: string): Promise<LoginResult> {
    const result = await this.transactions.executeTransaction(async (client) => {
      const { rows } = await client.query<{
        id: string;
        user_id: string;
        family_id: string;
        central_sid: string | null;
        auth_mode: string | null;
        active_role_id: number | null;
        active_role_name: string | null;
        active_role_bundle_access_ids: unknown;
        active_bundle_id: string | null;
        expires_at: Date;
        revoked_at: Date | null;
        replaced_by: string | null;
        role: UserRole;
        status: string;
        password_hash: string;
        email: string;
        organization_id: string;
      }>(
        `SELECT rt.id, rt.user_id, rt.family_id, rt.central_sid,
                rt.auth_mode, rt.active_role_id, rt.active_role_name,
                rt.active_role_bundle_access_ids, rt.active_bundle_id,
                rt.expires_at, rt.revoked_at, rt.replaced_by,
                u.role, u.status, u.password_hash, u.email, u.organization_id
         FROM refresh_tokens rt JOIN users u
           ON u.id = rt.user_id
         WHERE rt.token_hash = $1 FOR UPDATE OF rt`,
        [refreshHash(refreshToken)],
      );
      const row = rows[0];
      if (!row) {
        return { failure: 'invalid' as const };
      }
      if (row.revoked_at || row.replaced_by) {
        await client.query(
          'UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE family_id = $1',
          [row.family_id],
        );
        await client.query(
          `INSERT INTO audit_log
            (actor_id, actor_role, action, entity_type, entity_id)
           VALUES ($1, $2, 'auth.refresh_token_reuse', 'refresh_token', $3)`,
          [row.user_id, row.role, row.id],
        );
        return { failure: 'reuse' as const };
      }
      if (
        new Date(row.expires_at).getTime() <= this.clock.getTime() ||
        row.status !== 'active'
      ) {
        await client.query(
          'UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE id = $1',
          [row.id],
        );
        return { failure: 'expired' as const };
      }
      if (
        row.central_sid != null &&
        !isValidOidcSessionRole({
          authMode: row.auth_mode,
          activeRoleId: row.active_role_id,
          activeRoleName: row.active_role_name,
          activeRoleBundleAccessIds: row.active_role_bundle_access_ids,
          activeBundleId: row.active_bundle_id,
        })
      ) {
        await client.query(
          'UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE id = $1',
          [row.id],
        );
        return { failure: 'expired' as const };
      }

      await this.useOrganization(client, row.organization_id);
      const next = randomBytes(32).toString('base64url');
      const nextId = randomUUID();
      await client.query(
        `INSERT INTO refresh_tokens
          (id, user_id, token_hash, family_id, expires_at, central_sid, organization_id, auth_mode, active_role_id, active_role_name, active_role_bundle_access_ids, active_bundle_id)
         VALUES ($1, $2, $3, $4, now() + interval '30 days', $5, $6, $7, $8, $9, $10::jsonb, $11)`,
        [
          nextId,
          row.user_id,
          refreshHash(next),
          row.family_id,
          row.central_sid ?? null,
          row.organization_id,
          row.auth_mode ?? null,
          row.active_role_id ?? null,
          row.active_role_name ?? null,
          row.active_role_bundle_access_ids != null ? JSON.stringify(row.active_role_bundle_access_ids) : null,
          row.active_bundle_id ?? null,
        ],
      );
      await client.query(
        'UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1',
        [row.id, nextId],
      );
      const user: UserRow = {
        id: row.user_id,
        email: row.email,
        password_hash: row.password_hash,
        role: row.role,
        status: row.status,
        organization_id: row.organization_id,
      };
      return { user, familyId: row.family_id, refreshToken: next };
    }, { unscoped: true });
    if ('failure' in result) {
      const code = result.failure === 'reuse'
        ? 'AUTH_REFRESH_TOKEN_REUSE'
        : result.failure === 'expired'
          ? 'AUTH_REFRESH_TOKEN_EXPIRED'
          : 'AUTH_INVALID_REFRESH_TOKEN';
      throw new UnauthorizedException({ code });
    }
    return this.tokens(result.user, result.familyId, result.refreshToken);
  }

  async logout(refreshToken: string): Promise<void> {
    await this.transactions.executeTransaction(async (client) => {
      const { rows } = await client.query<{ family_id: string }>(
        'SELECT family_id FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE',
        [refreshHash(refreshToken)],
      );
      if (!rows[0]) return;
      await client.query(
        'UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE family_id = $1',
        [rows[0].family_id],
      );
    }, { unscoped: true });
  }

  async changePassword(
    user: AuthenticatedUser,
    currentPassword: string,
    newPassword: string,
  ): Promise<LoginResult> {
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      throw new BadRequestException({ code: 'AUTH_PASSWORD_TOO_SHORT' });
    }
    const result = await this.transactions.executeTransaction(async (client) => {
      const { rows } = await client.query<UserRow>(
        `SELECT id, email, password_hash, role, status, organization_id FROM users
         WHERE id = $1 AND status = 'active' AND deleted_at IS NULL FOR UPDATE`,
        [user.sub],
      );
      const targetUser = rows[0];
      if (!targetUser || !(await argon2.verify(targetUser.password_hash, currentPassword))) return false;
      const hash = await argon2.hash(newPassword, { type: argon2.argon2id });
      await client.query(
        `UPDATE users SET password_hash = $2, version = version + 1
         WHERE id = $1`,
        [user.sub, hash],
      );
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now())
         WHERE user_id = $1`,
        [user.sub],
      );
      const familyId = randomUUID();
      const issued = await this.issueRefresh(client, targetUser, familyId);
      return { user: targetUser, familyId, refreshToken: issued.token };
    });
    if (!result) throw new UnauthorizedException({ code: 'AUTH_INVALID_CREDENTIALS' });
    return this.tokens(result.user, result.familyId, result.refreshToken);
  }

  async hashPassword(password: string): Promise<string> {
    if (password.length < MIN_PASSWORD_LENGTH) throw new BadRequestException(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
    return argon2.hash(password, { type: argon2.argon2id });
  }

  async getMe(userId: string) {
    const { user, vehicle } = await this.transactions.executeTransaction(async (client) => {
      const userRes = await client.query<{
        id: string;
        email: string;
        role: UserRole;
        first_name: string;
        last_name: string;
        personnel_number: string | null;
        status: string;
        daily_target_minutes: number;
        weekly_target_minutes: number | null;
        locale: string;
        phone: string | null;
        address: string | null;
        last_login_at: Date | null;
        version: number;
        created_at: Date;
        updated_at: Date;
        driver_license?: boolean | null;
        avatar_media_id?: string | null;
        bank_iban?: string | null;
        bank_bic?: string | null;
        bank_account_holder?: string | null;
        avatar_storage_key?: string | null;
      }>(
        `SELECT u.id, u.email, u.role, u.first_name, u.last_name,
                u.personnel_number, u.status, u.daily_target_minutes, u.weekly_target_minutes,
                u.locale, u.phone, u.address, u.last_login_at, u.version, u.created_at, u.updated_at,
                u.driver_license, u.avatar_media_id,
                u.bank_iban, u.bank_bic, u.bank_account_holder,
                ma.storage_key AS avatar_storage_key
         FROM users u
         LEFT JOIN media_attachments ma
           ON ma.id = u.avatar_media_id AND ma.scope = 'profile' AND ma.status = 'ready'
         WHERE u.id = $1 AND u.deleted_at IS NULL`,
        [userId],
      );

      const vehicleRes = await client.query<{
        id: string;
        plate: string;
        label: string | null;
        valid_from: Date;
        valid_to: Date | null;
      }>(
        `SELECT v.id, v.plate, v.label, a.valid_from, a.valid_to
         FROM vehicle_assignments a
         JOIN vehicles v ON v.id = a.vehicle_id
         WHERE a.user_id = $1 AND v.deleted_at IS NULL
           AND a.valid_from <= CURRENT_DATE
           AND (a.valid_to IS NULL OR a.valid_to >= CURRENT_DATE)
         ORDER BY a.valid_from DESC
         LIMIT 1`,
        [userId],
      );

      return { user: userRes.rows[0], vehicle: vehicleRes.rows[0] ?? null };
    });

    const u = user;
    if (!u) throw new UnauthorizedException({ code: 'AUTH_USER_NOT_FOUND' });
    const fullName = `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.email;
    return {
      id: u.id,
      email: u.email,
      role: u.role,
      firstName: u.first_name,
      lastName: u.last_name,
      name: fullName,
      first_name: u.first_name,
      last_name: u.last_name,
      personnelNumber: u.personnel_number,
      personnel_number: u.personnel_number,
      status: u.status,
      dailyTargetMinutes: u.daily_target_minutes,
      daily_target_minutes: u.daily_target_minutes,
      weeklyTargetMinutes: u.weekly_target_minutes,
      weekly_target_minutes: u.weekly_target_minutes,
      driverLicense: u.driver_license ?? null,
      driver_license: u.driver_license ?? null,
      avatarId: u.avatar_media_id ?? null,
      avatar_id: u.avatar_media_id ?? null,
      avatarUrl: u.avatar_storage_key ? this.r2.getPublicUrl(u.avatar_storage_key) : null,
      avatar_url: u.avatar_storage_key ? this.r2.getPublicUrl(u.avatar_storage_key) : null,
      locale: u.locale,
      phone: u.phone,
      address: u.address,
      bankIban: u.bank_iban ?? null,
      bankBic: u.bank_bic ?? null,
      bankAccountHolder: u.bank_account_holder ?? null,
      lastLoginAt: u.last_login_at,
      last_login_at: u.last_login_at,
      version: u.version,
      assignedVehicle: vehicle
        ? {
            id: vehicle.id,
            plate: vehicle.plate,
            label: vehicle.label,
            validFrom: vehicle.valid_from,
            validTo: vehicle.valid_to,
          }
        : null,
    };
  }

  async updateMe(
    userId: string,
    dto: {
      firstName?: string;
      lastName?: string;
      phone?: string | null;
      address?: string | null;
      locale?: string;
      driverLicense?: boolean | null;
      avatarId?: string | null;
      bankIban?: string | null;
      bankBic?: string | null;
      bankAccountHolder?: string | null;
    },
  ) {
    const result = await this.transactions.executeTransaction(async (client) => {
      // plan.md T1: a phone write through PATCH /auth/me must be E.164-validated and
      // conflict-checked exactly like registration (422 / 409 AUTH_PHONE_IN_USE).
      let normalizedPhone: string | null | undefined;
      if (dto.phone !== undefined) {
        if (dto.phone === null) {
          normalizedPhone = null;
        } else {
          normalizedPhone = normalizeE164(dto.phone);
          if (!normalizedPhone) {
            throw new HttpException({ code: 'VALIDATION' }, 422);
          }
        }
      }

      // plan.md T6 (me-fields): avatarId must reference the caller's own profile-scope media.
      if (dto.avatarId !== undefined && dto.avatarId !== null) {
        const { rows: avatarRows } = await client.query(
          `SELECT 1 FROM media_attachments
           WHERE id = $1 AND scope = 'profile' AND uploader_id = $2 AND status = 'ready'`,
          [dto.avatarId, userId],
        );
        if (avatarRows.length === 0) {
          throw new HttpException({ code: 'MEDIA_NOT_FOUND' }, 404);
        }
      }

      if (normalizedPhone === null) {
        await client.query(
          `UPDATE users SET phone = NULL, version = version + 1, updated_at = now()
           WHERE id = $1 AND deleted_at IS NULL`,
          [userId],
        );
      }

      const { rows } = await client.query(
        `UPDATE users SET
           first_name = COALESCE($2, first_name),
           last_name = COALESCE($3, last_name),
           phone = COALESCE($4, phone),
           address = COALESCE($5, address),
           locale = COALESCE($6, locale),
           driver_license = CASE WHEN $7::boolean IS NOT NULL THEN $7::boolean ELSE driver_license END,
           avatar_media_id = CASE WHEN $9::boolean THEN $8::uuid ELSE avatar_media_id END,
           bank_iban = CASE WHEN $10::boolean THEN NULLIF($11, '') ELSE bank_iban END,
           bank_bic = CASE WHEN $12::boolean THEN NULLIF($13, '') ELSE bank_bic END,
           bank_account_holder = CASE WHEN $14::boolean THEN NULLIF($15, '') ELSE bank_account_holder END,
           version = version + 1,
           updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL
         RETURNING id`,
        [
          userId,
          dto.firstName || null,
          dto.lastName || null,
          normalizedPhone ?? null,
          dto.address ?? null,
          dto.locale || null,
          dto.driverLicense === undefined ? null : dto.driverLicense,
          dto.avatarId === undefined ? null : dto.avatarId,
          // $9 flags "avatar field present" so `avatarId: null` clears the avatar
          // while an omitted field keeps the current value.
          dto.avatarId !== undefined,
          dto.bankIban !== undefined,
          dto.bankIban ?? null,
          dto.bankBic !== undefined,
          dto.bankBic ?? null,
          dto.bankAccountHolder !== undefined,
          dto.bankAccountHolder ?? null,
        ],
      );
      if (!rows[0]) return false;
      const changedFields = [
        ...(dto.firstName !== undefined ? ['first_name'] : []),
        ...(dto.lastName !== undefined ? ['last_name'] : []),
        ...(dto.phone !== undefined ? ['phone'] : []),
        ...(dto.address !== undefined ? ['address'] : []),
        ...(dto.locale !== undefined ? ['locale'] : []),
        ...(dto.driverLicense !== undefined ? ['driver_license'] : []),
        ...(dto.avatarId !== undefined ? ['avatar_media_id'] : []),
        ...(dto.bankIban !== undefined ? ['bank_iban'] : []),
        ...(dto.bankBic !== undefined ? ['bank_bic'] : []),
        ...(dto.bankAccountHolder !== undefined ? ['bank_account_holder'] : []),
      ];
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, after)
         SELECT id, role, 'auth.profile_updated', 'user', id, jsonb_build_object('fields', $2::text[])
         FROM users WHERE id = $1`,
        [userId, changedFields],
      );
      return true;
    }).catch((err: unknown) => {
      if (typeof err === 'object' && err && (err as { code?: string }).code === '23505') {
        throw new HttpException({ code: 'AUTH_PHONE_IN_USE' }, 409);
      }
      throw err;
    });
    if (!result) throw new UnauthorizedException({ code: 'AUTH_USER_NOT_FOUND' });
    return this.getMe(userId);
  }

  async requestPasswordReset(email: string): Promise<{ message: string; resetToken?: string }> {
    const normalizedEmail = email.trim().toLowerCase();
    const result = await this.transactions.executeTransaction(async (client) => {
      const { rows } = await client.query<UserRow>(
        `SELECT id, email, role, status, organization_id FROM users
         WHERE email = $1 AND deleted_at IS NULL
         LIMIT 5 FOR SHARE`,
        [normalizedEmail],
      );
      if (rows.filter((row) => row.status === 'active').length > 1) {
        throw new ConflictException({
          code: 'AUTH_ORGANIZATION_AMBIGUOUS',
          message: 'This email matches more than one organization.',
        });
      }
      const user = rows.find((row) => row.status === 'active') ?? rows[0];
      if (!user || user.status !== 'active') {
        return { success: true };
      }
      await this.useOrganization(client, user.organization_id);

      const token = randomBytes(32).toString('base64url');
      const tokenHash = createHash('sha256').update(token).digest('hex');

      // Invalidate any existing unused reset tokens for this user
      await client.query(
        `UPDATE password_resets SET used_at = now()
         WHERE user_id = $1 AND used_at IS NULL AND purpose = 'password_reset'`,
        [user.id],
      );

      // Insert new token with 1 hour expiration
      await client.query(
        `INSERT INTO password_resets (id, user_id, token_hash, purpose, expires_at)
         VALUES ($1, $2, $3, 'password_reset', now() + interval '1 hour')`,
        [randomUUID(), user.id, tokenHash],
      );

      await client.query(
        `INSERT INTO audit_log
          (actor_id, actor_role, action, entity_type, entity_id)
         VALUES ($1, $2, 'auth.password_reset_requested', 'user', $1)`,
        [user.id, user.role],
      );

      return { success: true, token };
    }, { unscoped: true });

    let mailSent = false;
    if (result.token) {
      mailSent = await this.dispatchPasswordResetEmail(normalizedEmail, result.token);
    }

    return {
      message: 'If an account exists with this email, instructions have been sent.',
      // Local/test only: expose token when SMTP is not configured (or send failed).
      ...(!mailSent && process.env.NODE_ENV !== 'production' && result.token
        ? { resetToken: result.token }
        : {}),
    };
  }

  /** Builds the admin reset URL and sends mail when SMTP is configured. */
  private async dispatchPasswordResetEmail(to: string, token: string): Promise<boolean> {
    if (!this.mail.isConfigured()) {
      if (process.env.NODE_ENV === 'production') {
        this.logger.error('SMTP is not configured; password reset email was not sent');
      }
      return false;
    }

    const base =
      this.config.get<string>('PASSWORD_RESET_BASE_URL')?.trim() ||
      this.config.get<string>('ADMIN_APP_URL')?.trim();
    if (!base) {
      this.logger.error(
        'PASSWORD_RESET_BASE_URL (or ADMIN_APP_URL) is required to send password reset emails',
      );
      return false;
    }

    const resetUrl = `${base.replace(/\/$/, '')}/en/auth/reset-password?token=${encodeURIComponent(token)}`;
    try {
      await this.mail.sendPasswordResetEmail({
        to,
        resetUrl,
        expiresInMinutes: 60,
      });
      return true;
    } catch (err) {
      this.logger.error(
        `Failed to send password reset email to ${to}`,
        err instanceof Error ? err.stack : undefined,
      );
      return false;
    }
  }

  async confirmPasswordReset(token: string, newPassword: string): Promise<void> {
    if (!token || typeof token !== 'string') {
      throw new BadRequestException({ code: 'AUTH_INVALID_RESET_TOKEN', message: 'Token is required' });
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      throw new BadRequestException({
        code: 'AUTH_PASSWORD_TOO_SHORT',
        message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
      });
    }

    const tokenHash = createHash('sha256').update(token.trim()).digest('hex');
    const result = await this.transactions.executeTransaction(async (client) => {
      const { rows } = await client.query<{
        id: string;
        user_id: string;
        expires_at: Date;
        used_at: Date | null;
        role: UserRole;
        status: string;
        organization_id: string;
      }>(
        `SELECT pr.id, pr.user_id, pr.expires_at, pr.used_at, u.role, u.status, u.organization_id
         FROM password_resets pr
         JOIN users u ON u.id = pr.user_id
         WHERE pr.token_hash = $1 FOR UPDATE OF pr`,
        [tokenHash],
      );

      const row = rows[0];
      if (!row) {
        return { failure: 'invalid' as const };
      }
      if (row.used_at) {
        await client.query(
          `INSERT INTO audit_log
            (actor_id, actor_role, action, entity_type, entity_id)
           VALUES ($1, $2, 'auth.password_reset_reuse', 'password_reset', $3)`,
          [row.user_id, row.role, row.id],
        );
        return { failure: 'reused' as const };
      }
      if (new Date(row.expires_at).getTime() <= this.clock.getTime()) {
        await client.query('UPDATE password_resets SET used_at = now() WHERE id = $1', [row.id]);
        return { failure: 'expired' as const };
      }
      if (row.status !== 'active') {
        return { failure: 'inactive' as const };
      }
      await this.useOrganization(client, row.organization_id);

      const hash = await argon2.hash(newPassword, { type: argon2.argon2id });
      await client.query(
        `UPDATE users SET password_hash = $2, version = version + 1 WHERE id = $1`,
        [row.user_id, hash],
      );
      await client.query(`UPDATE password_resets SET used_at = now() WHERE id = $1`, [row.id]);
      // Revoke all refresh tokens
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE user_id = $1`,
        [row.user_id],
      );
      await client.query(
        `INSERT INTO audit_log
          (actor_id, actor_role, action, entity_type, entity_id)
         VALUES ($1, $2, 'auth.password_reset_completed', 'user', $1)`,
        [row.user_id, row.role],
      );

      return { success: true };
    }, { unscoped: true });

    if ('failure' in result) {
      if (result.failure === 'reused') {
        throw new BadRequestException({
          code: 'AUTH_RESET_TOKEN_REUSED',
          message: 'This reset token has already been used',
        });
      }
      if (result.failure === 'expired') {
        throw new BadRequestException({
          code: 'AUTH_RESET_TOKEN_EXPIRED',
          message: 'This reset token has expired',
        });
      }
      throw new BadRequestException({
        code: 'AUTH_INVALID_RESET_TOKEN',
        message: 'Invalid or expired reset token',
      });
    }
  }

  async issueOidcSession(userId: string, oidc: OidcSessionContext): Promise<LoginResult> {
    return this.transactions.executeTransaction(async (client) => {
      const { rows } = await client.query<UserRow>(
        `SELECT id, email, password_hash, role, status, organization_id FROM users
         WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
        [userId],
      );
      const user = rows[0];
      if (!user || user.status !== 'active' || (user.role !== 'owner' && user.role !== 'manager')) {
        throw new ForbiddenException({
          code: 'OIDC_NOT_ADMIN',
          message: 'This Lulu account cannot open the admin app.',
        });
      }
      const familyId = randomUUID();
      await this.useOrganization(client, user.organization_id);
      const issued = await this.issueRefresh(client, user, familyId, oidc);
      await client.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
      await client.query(
        `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id)
         VALUES ($1, $2, 'auth.oidc_login', 'user', $1)`,
        [user.id, user.role],
      );
      return this.tokens(user, familyId, issued.token);
    }, { unscoped: true });
  }

  async revokeOidcSessionsByCentralSid(centralSid: string): Promise<void> {
    await this.transactions.executeTransaction(async (client) => {
      await client.query(
        `UPDATE refresh_tokens
         SET revoked_at = COALESCE(revoked_at, now())
         WHERE central_sid = $1 AND revoked_at IS NULL`,
        [centralSid],
      );
    }, { unscoped: true });
  }

  async revokeOidcSessionsForUser(userId: string): Promise<void> {
    await this.transactions.executeTransaction(async (client) => {
      await client.query(
        `UPDATE refresh_tokens
         SET revoked_at = COALESCE(revoked_at, now())
         WHERE user_id = $1 AND central_sid IS NOT NULL AND revoked_at IS NULL`,
        [userId],
      );
    }, { unscoped: true });
  }

  private async issueRefresh(client: PoolClient, user: UserRow, familyId: string, oidc: OidcSessionContext | null = null) {
    const token = randomBytes(32).toString('base64url');
    await client.query(
      `INSERT INTO refresh_tokens
        (id, user_id, token_hash, family_id, expires_at, central_sid, organization_id, auth_mode, active_role_id, active_role_name, active_role_bundle_access_ids, active_bundle_id)
       VALUES ($1, $2, $3, $4, now() + interval '30 days', $5, $6, $7, $8, $9, $10::jsonb, $11)`,
      [
        randomUUID(),
        user.id,
        refreshHash(token),
        familyId,
        oidc?.centralSid ?? null,
        user.organization_id ?? null,
        oidc?.authMode ?? null,
        oidc?.activeRole.id ?? null,
        oidc?.activeRole.name ?? null,
        oidc ? JSON.stringify(oidc.activeRole.bundleAccessIds) : null,
        oidc?.activeBundleId ?? null,
      ],
    );
    return { token };
  }

  private tokens(user: UserRow, sid: string, refreshToken: string): LoginResult {
    const payload: AuthenticatedUser & { iat: number } = {
      sub: user.id,
      role: user.role,
      sid,
      org: user.organization_id ?? '',
      iat: Math.floor(this.clock.getTime() / 1000),
    };
    const accessToken = this.jwt.sign(payload, {
      secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn: ACCESS_TTL_SECONDS,
      algorithm: 'HS256',
    });
    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: ACCESS_TTL_SECONDS,
    };
  }
}
