import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import * as argon2 from 'argon2';
import type { JWK, JWTPayload } from 'jose';
import type { PoolClient } from 'pg';
import { TransactionService } from '../../database/transaction.service.js';
import { AuthService } from './auth.service.js';
import {
  assertIdTokenLaunch,
  assertLogoutClaims,
  assertUserinfoMatchesIdToken,
  isValidOidcSessionRole,
  type LaunchClaims,
  type OidcActiveRole,
  type OidcAuthMode,
} from './oidc.claims.js';
import type { LoginResult, UserRole } from './auth.types.js';
import { pkceChallenge, randomUrlToken, safeEqual, sha256Hex, verifyOidcJwt } from './oidc.tokens.js';

const TRANSACTION_TTL_SECONDS = 5 * 60;
const HANDOFF_TTL_SECONDS = 60;
const HTTP_TIMEOUT_MS = 10_000;

interface DiscoveryDocument {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
  jwks_uri: string;
}

interface OidcTransactionRow {
  nonce: string;
  code_verifier: string;
  client_id: string;
  redirect_uri: string;
  organization_id: string;
  bundle_id: string;
  return_to: string;
}

export interface OidcLoginStart {
  authorizationUrl: string;
  state: string;
}

export interface OidcCallbackInput {
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
  stateCookie?: string;
}

@Injectable()
export class OidcService {
  private readonly logger = new Logger(OidcService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly transactions: TransactionService,
    private readonly auth: AuthService,
  ) {}

  async startLogin(input: {
    organizationId: string;
    bundleId: string;
    clientId: string;
    returnTo?: string;
  }): Promise<OidcLoginStart> {
    const clientId = this.requireClient(input.clientId);
    const organizationId = input.organizationId.trim();
    const bundleId = input.bundleId.trim();
    if (!organizationId || organizationId.length > 64) {
      throw new BadRequestException({
        code: 'OIDC_LAUNCH_INVALID',
        message: 'A valid organization_id is required to launch this bundle.',
      });
    }
    if (!/^\d+$/.test(bundleId) || Number(bundleId) <= 0) {
      throw new BadRequestException({
        code: 'OIDC_LAUNCH_INVALID',
        message: 'A positive bundle_id is required to launch this bundle.',
      });
    }

    const state = randomUrlToken(32);
    const nonce = randomUrlToken(32);
    const codeVerifier = randomUrlToken(64);
    const returnTo = safeReturnTo(input.returnTo);
    const redirectUri = this.redirectUri();

    await this.transactions.executeTransaction(async (client) => {
      await client.query(
        `INSERT INTO oidc_transactions
          (state_hash, nonce, code_verifier, client_id, redirect_uri, organization_id, bundle_id, return_to, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + ($9::int * interval '1 second'))`,
        [
          sha256Hex(state),
          nonce,
          codeVerifier,
          clientId,
          redirectUri,
          organizationId,
          bundleId,
          returnTo,
          TRANSACTION_TTL_SECONDS,
        ],
      );
    });

    const metadata = await this.discovery();
    const query = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      scope: 'openid profile email organizations',
      organization_id: organizationId,
      bundle_id: bundleId,
      state,
      nonce,
      code_challenge: pkceChallenge(codeVerifier),
      code_challenge_method: 'S256',
    });
    return {
      authorizationUrl: `${metadata.authorization_endpoint}?${query.toString()}`,
      state,
    };
  }

  async completeCallback(input: OidcCallbackInput): Promise<{ location: string; state: string | null }> {
    const state = input.state?.trim() || '';
    if (!state) {
      return { location: this.adminErrorLocation('Central callback did not contain code and state.'), state: null };
    }
    if (input.error) {
      const message = (input.errorDescription || input.error).slice(0, 300);
      return { location: this.adminErrorLocation(message, await this.peekReturnTo(state)), state };
    }
    if (!input.stateCookie || !safeEqual(state, input.stateCookie)) {
      throw new BadRequestException({
        code: 'OIDC_STATE_MISMATCH',
        message: 'OIDC state cookie does not match callback state.',
      });
    }
    if (!input.code) {
      return {
        location: this.adminErrorLocation('Central callback did not contain code and state.', await this.peekReturnTo(state)),
        state,
      };
    }

    const tx = await this.consumeTransaction(state);
    try {
      const tokens = await this.exchangeCode(input.code, tx);
      const claims = await this.validateIdToken(tokens.id_token, tx);
      const profile = await this.fetchUserinfo(tokens.access_token, claims.sub);
      assertUserinfoMatchesIdToken(profile, claims);
      const email = claimString(profile.email) ?? claims.email;
      const name = claimString(profile.name) ?? claims.name;
      const code = await this.provisionAndHandoff({
        issuer: this.issuer(),
        subject: claims.sub,
        email,
        displayName: name,
        centralSid: claims.sid,
        organizationId: claims.activeOrganizationId,
        organizationName: claims.organizationName,
        activeBundleId: claims.activeBundleId,
        authMode: claims.authMode,
        activeRole: claims.activeRole,
      });
      return { location: this.adminCompleteLocation(code, tx.return_to), state };
    } catch (error) {
      if (error instanceof HttpException) {
        this.logger.warn(`OIDC callback rejected: ${exceptionMessage(error)}`);
        return { location: this.adminErrorLocation(exceptionMessage(error), tx.return_to), state };
      }
      this.logger.error('OIDC callback failed', error instanceof Error ? error.stack : undefined);
      return { location: this.adminErrorLocation('OIDC callback failed.', tx.return_to), state };
    }
  }

  async exchange(code: string): Promise<LoginResult> {
    const codeHash = sha256Hex(code);
    return this.transactions.executeTransaction(async (client) => {
      const consumed = await client.query<{
        user_id: string;
        central_sid: string;
        auth_mode: string | null;
        active_role_id: number | null;
        active_role_name: string | null;
        active_role_bundle_access_ids: unknown;
        active_bundle_id: string | null;
      }>(
        `UPDATE oidc_handoffs
         SET consumed_at = now()
         WHERE code_hash = $1 AND consumed_at IS NULL AND expires_at > now()
         RETURNING user_id, central_sid, auth_mode, active_role_id, active_role_name, active_role_bundle_access_ids, active_bundle_id`,
        [codeHash],
      );
      const row = consumed.rows[0];
      if (!row) {
        throw new BadRequestException({
          code: 'OIDC_HANDOFF_INVALID',
          message: 'OIDC login handoff is missing, expired or already used.',
        });
      }
      if (
        !isValidOidcSessionRole({
          authMode: row.auth_mode,
          activeRoleId: row.active_role_id,
          activeRoleName: row.active_role_name,
          activeRoleBundleAccessIds: row.active_role_bundle_access_ids,
          activeBundleId: row.active_bundle_id,
        })
      ) {
        throw new UnauthorizedException({
          code: 'OIDC_HANDOFF_INVALID',
          message: 'OIDC login handoff is missing valid role authorization.',
        });
      }
      return this.auth.issueOidcSession(row.user_id, {
        centralSid: row.central_sid,
        authMode: row.auth_mode as OidcAuthMode,
        activeRole: {
          id: row.active_role_id as number,
          name: (row.active_role_name as string).trim(),
          bundleAccessIds: row.active_role_bundle_access_ids as number[],
        },
        activeBundleId: row.active_bundle_id as string,
      });
    }, { unscoped: true });
  }

  async backchannelLogout(logoutToken: string): Promise<void> {
    const claims = await this.validateLogoutToken(logoutToken);
    const logout = assertLogoutClaims(claims);
    const audience = claims.aud;
    const clientId = Array.isArray(audience) ? plainText(audience[0]) || this.clientId() : plainText(audience) || this.clientId();
    try {
      await this.transactions.executeTransaction(async (client) => {
        const inserted = await client.query(
          `INSERT INTO oidc_backchannel_events (issuer, client_id, jti, payload)
           VALUES ($1, $2, $3, $4::jsonb)
           ON CONFLICT (issuer, jti) DO NOTHING
           RETURNING id`,
          [this.issuer(), clientId, logout.jti, JSON.stringify({ sid: logout.sid, sub: logout.sub })],
        );
        if (!inserted.rows[0]) return;
        if (logout.sid) {
          await this.auth.revokeOidcSessionsByCentralSid(logout.sid);
          return;
        }
        const identity = await client.query<{ user_id: string }>(
          `SELECT user_id FROM external_identities WHERE issuer = $1 AND subject = $2`,
          [this.issuer(), logout.sub],
        );
        for (const row of identity.rows) {
          await this.auth.revokeOidcSessionsForUser(row.user_id);
        }
      }, { unscoped: true });
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
      if (code === '23505') return;
      throw error;
    }
  }

  adminErrorLocation(message: string, returnTo?: string | null): string {
    const locale = localeFromReturnTo(returnTo);
    const url = new URL(`/${locale}/auth/login`, this.adminBase());
    url.searchParams.set('error', message.slice(0, 300));
    return url.toString();
  }

  private adminCompleteLocation(code: string, returnTo: string): string {
    const locale = localeFromReturnTo(returnTo);
    const url = new URL(`/${locale}/auth/oidc/complete`, this.adminBase());
    url.searchParams.set('code', code);
    url.searchParams.set('return_to', returnTo);
    return url.toString();
  }

  private async consumeTransaction(state: string): Promise<OidcTransactionRow> {
    const stateHash = sha256Hex(state);
    return this.transactions.executeTransaction(async (client) => {
      const updated = await client.query<OidcTransactionRow>(
        `UPDATE oidc_transactions
         SET consumed_at = now()
         WHERE state_hash = $1 AND consumed_at IS NULL AND expires_at > now()
         RETURNING nonce, code_verifier, client_id, redirect_uri, organization_id, bundle_id, return_to`,
        [stateHash],
      );
      const tx = updated.rows[0];
      if (!tx) {
        throw new BadRequestException({
          code: 'OIDC_TRANSACTION_INVALID',
          message: 'OIDC login transaction is missing, expired or already used.',
        });
      }
      if (tx.redirect_uri !== this.redirectUri() || tx.client_id !== this.clientId()) {
        throw new BadRequestException({
          code: 'OIDC_TRANSACTION_INVALID',
          message: 'OIDC transaction redirect URI does not match the server-side client configuration.',
        });
      }
      return tx;
    });
  }

  private async peekReturnTo(state: string): Promise<string | null> {
    try {
      return await this.transactions.executeTransaction(async (client) => {
        const { rows } = await client.query<{ return_to: string }>(
          `SELECT return_to FROM oidc_transactions WHERE state_hash = $1`,
          [sha256Hex(state)],
        );
        return rows[0]?.return_to ?? null;
      });
    } catch {
      return null;
    }
  }

  private async exchangeCode(code: string, tx: OidcTransactionRow): Promise<{ id_token: string; access_token: string }> {
    const metadata = await this.discovery();
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: tx.redirect_uri,
      code_verifier: tx.code_verifier,
    });
    const response = await this.request(metadata.token_endpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${Buffer.from(`${tx.client_id}:${this.clientSecret()}`).toString('base64')}`,
      },
      body,
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      this.logger.error(`OIDC token endpoint returned ${response.status}: ${text.slice(0, 1000)}`);
      throw new HttpException(
        { code: 'OIDC_TOKEN_EXCHANGE_FAILED', message: 'Central token exchange failed.' },
        502,
      );
    }
    const tokens = (await response.json()) as { id_token?: string; access_token?: string };
    if (!tokens.id_token || !tokens.access_token) {
      throw new HttpException(
        { code: 'OIDC_TOKEN_EXCHANGE_FAILED', message: 'Central token response did not contain the expected tokens.' },
        502,
      );
    }
    return { id_token: tokens.id_token, access_token: tokens.access_token };
  }

  private async validateIdToken(idToken: string, tx: OidcTransactionRow): Promise<LaunchClaims & JWTPayload> {
    const payload = await verifyOidcJwt(idToken, await this.jwks(), {
      issuer: this.issuer(),
      audience: tx.client_id,
      requiredClaims: ['iss', 'sub', 'aud', 'exp', 'iat', 'nonce', 'sid'],
    });
    const nonce = plainText(payload.nonce);
    if (!safeEqual(nonce, tx.nonce)) {
      throw new UnauthorizedException({
        code: 'OIDC_TOKEN_INVALID',
        message: 'ID token nonce does not match the login transaction.',
      });
    }
    const launch = assertIdTokenLaunch(payload, tx.client_id);
    if (launch.activeOrganizationId !== tx.organization_id || launch.activeBundleId !== tx.bundle_id) {
      throw new UnauthorizedException({
        code: 'OIDC_ORGANIZATION_MISMATCH',
        message: 'ID token organization or bundle does not match the login transaction.',
      });
    }
    return { ...payload, ...launch };
  }

  private async validateLogoutToken(logoutToken: string): Promise<JWTPayload> {
    return verifyOidcJwt(logoutToken, await this.jwks(), {
      issuer: this.issuer(),
      audience: this.clientId(),
      requiredClaims: ['iss', 'aud', 'exp', 'iat', 'jti', 'events'],
    });
  }

  private async fetchUserinfo(accessToken: string, expectedSubject: string): Promise<Record<string, unknown>> {
    const metadata = await this.discovery();
    const response = await this.request(metadata.userinfo_endpoint, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new HttpException({ code: 'OIDC_USERINFO_FAILED', message: 'Central UserInfo request failed.' }, 502);
    }
    const profile = (await response.json()) as Record<string, unknown>;
    if (plainText(profile.sub) !== expectedSubject) {
      throw new UnauthorizedException({
        code: 'OIDC_TOKEN_INVALID',
        message: 'UserInfo subject does not match ID token subject.',
      });
    }
    return profile;
  }

  private async provisionAndHandoff(input: {
    issuer: string;
    subject: string;
    email: string | null;
    displayName: string | null;
    centralSid: string;
    organizationId: string;
    organizationName: string | null;
    activeBundleId: string;
    authMode: OidcAuthMode;
    activeRole: OidcActiveRole;
  }): Promise<string> {
    const code = randomUrlToken(32);
    await this.transactions.executeTransaction(async (client) => {
      const organizationId = await this.ensureLocalOrganization(
        client,
        input.issuer,
        input.organizationId,
        input.organizationName,
      );
      await this.transactions.activateOrganization(client, organizationId);
      const user = await this.findOrCreateUser(client, input, organizationId);
      if (user.status !== 'active' || (user.role !== 'owner' && user.role !== 'manager')) {
        throw new ForbiddenException({
          code: 'OIDC_NOT_ADMIN',
          message: 'This Lulu account cannot open the admin app.',
        });
      }
      await client.query(
        `INSERT INTO oidc_handoffs
          (code_hash, user_id, central_sid, expires_at, organization_id, auth_mode, active_role_id, active_role_name, active_role_bundle_access_ids, active_bundle_id)
         VALUES ($1, $2, $3, now() + ($4::int * interval '1 second'), $5, $6, $7, $8, $9::jsonb, $10)`,
        [
          sha256Hex(code),
          user.id,
          input.centralSid,
          HANDOFF_TTL_SECONDS,
          organizationId,
          input.authMode,
          input.activeRole.id,
          input.activeRole.name,
          JSON.stringify(input.activeRole.bundleAccessIds),
          input.activeBundleId,
        ],
      );
    }, { unscoped: true });
    return code;
  }

  /** Finds the local company for a Lulu organization, or creates that company on first launch. */
  async ensureLocalOrganization(
    client: PoolClient,
    issuer: string,
    externalId: string,
    displayName: string | null,
  ): Promise<string> {
    const existing = await client.query<{ organization_id: string }>(
      `SELECT organization_id FROM organization_external_ids WHERE issuer = $1 AND external_id = $2`,
      [issuer, externalId],
    );
    if (existing.rows[0]) return existing.rows[0].organization_id;

    const name = displayName?.trim() || `Lulu ${externalId}`;
    const created = await client.query<{ id: string }>(
      `INSERT INTO organizations (name) VALUES ($1) RETURNING id`,
      [name],
    );
    const organizationId = created.rows[0]?.id;
    if (!organizationId) {
      throw new UnauthorizedException({
        code: 'OIDC_TOKEN_INVALID',
        message: 'Could not create the local organization.',
      });
    }
    await client.query(
      `INSERT INTO company_settings (organization_id, company_name) VALUES ($1, $2)`,
      [organizationId, name],
    );
    await client.query(
      `INSERT INTO organization_external_ids (issuer, external_id, display_name, organization_id)
       VALUES ($1, $2, $3, $4)`,
      [issuer, externalId, name, organizationId],
    );
    return organizationId;
  }

  private async findOrCreateUser(
    client: PoolClient,
    input: {
      issuer: string;
      subject: string;
      email: string | null;
      displayName: string | null;
      authMode: OidcAuthMode;
    },
    organizationId: string,
  ): Promise<{ id: string; role: UserRole; status: string }> {
    const localRole: UserRole = input.authMode === 'root' ? 'owner' : 'manager';
    const identity = await client.query<{ user_id: string }>(
      `SELECT user_id FROM external_identities
       WHERE organization_id = $1 AND issuer = $2 AND subject = $3`,
      [organizationId, input.issuer, input.subject],
    );
    if (identity.rows[0]) {
      await client.query(
        `UPDATE external_identities
         SET email = $4, display_name = $5, updated_at = now()
         WHERE organization_id = $1 AND issuer = $2 AND subject = $3`,
        [organizationId, input.issuer, input.subject, input.email, input.displayName],
      );
      const user = await client.query<{ id: string; role: UserRole; status: string }>(
        `SELECT id, role, status FROM users WHERE id = $1 AND organization_id = $2 AND deleted_at IS NULL`,
        [identity.rows[0].user_id, organizationId],
      );
      if (!user.rows[0]) {
        throw new UnauthorizedException({
          code: 'OIDC_TOKEN_INVALID',
          message: 'External identity points to a missing local user.',
        });
      }
      if (user.rows[0].role !== localRole) {
        await client.query(
          `UPDATE users SET role = $1, updated_at = now() WHERE id = $2 AND organization_id = $3`,
          [localRole, user.rows[0].id, organizationId],
        );
        return { ...user.rows[0], role: localRole };
      }
      return user.rows[0];
    }

    let linked = input.email
      ? (
          await client.query<{ id: string; role: UserRole; status: string }>(
            `SELECT id, role, status FROM users
             WHERE deleted_at IS NULL AND organization_id = $2 AND email = $1::citext
             LIMIT 1`,
            [input.email, organizationId],
          )
        ).rows[0]
      : undefined;

    if (linked && linked.role !== localRole) {
      await client.query(
        `UPDATE users SET role = $1, updated_at = now() WHERE id = $2 AND organization_id = $3`,
        [localRole, linked.id, organizationId],
      );
      linked = { ...linked, role: localRole };
    }

    if (!linked) {
      const passwordHash = await argon2.hash(randomBytes(32).toString('base64url'), { type: argon2.argon2id });
      const names = splitName(input.displayName, input.email);
      const inserted = await client.query<{ id: string; role: UserRole; status: string }>(
        `INSERT INTO users (email, password_hash, role, first_name, last_name, status, organization_id)
         VALUES ($1, $2, $3, $4, $5, 'active', $6)
         RETURNING id, role, status`,
        [input.email, passwordHash, localRole, names.first, names.last, organizationId],
      );
      linked = inserted.rows[0];
    }

    if (!linked) {
      throw new UnauthorizedException({
        code: 'OIDC_TOKEN_INVALID',
        message: 'Could not create the local user.',
      });
    }
    await client.query(
      `INSERT INTO external_identities (user_id, issuer, subject, email, display_name, organization_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [linked.id, input.issuer, input.subject, input.email, input.displayName, organizationId],
    );
    return linked;
  }

  private async discovery(): Promise<DiscoveryDocument> {
    const issuer = this.issuer();
    const url = `${issuer}/.well-known/openid-configuration`;
    const response = await this.request(url);
    if (!response.ok) {
      this.logger.error(`OIDC discovery failed (${response.status}) for ${url}`);
      throw new ServiceUnavailableException({
        code: 'OIDC_DISCOVERY_FAILED',
        message: 'Could not read the central OIDC discovery document.',
      });
    }
    const metadata = (await response.json()) as Partial<DiscoveryDocument>;
    if (String(metadata.issuer ?? '').replace(/\/+$/, '') !== issuer) {
      throw new ServiceUnavailableException({
        code: 'OIDC_DISCOVERY_FAILED',
        message: 'OIDC discovery issuer does not match configured OIDC_ISSUER.',
      });
    }
    for (const field of ['authorization_endpoint', 'token_endpoint', 'userinfo_endpoint', 'jwks_uri'] as const) {
      if (!metadata[field]) {
        throw new ServiceUnavailableException({
          code: 'OIDC_DISCOVERY_FAILED',
          message: `OIDC discovery metadata is missing ${field}.`,
        });
      }
    }
    return metadata as DiscoveryDocument;
  }

  private async jwks(): Promise<JWK[]> {
    const metadata = await this.discovery();
    const response = await this.request(metadata.jwks_uri);
    if (!response.ok) {
      this.logger.error(`OIDC JWKS fetch failed (${response.status}) for ${metadata.jwks_uri}`);
      throw new ServiceUnavailableException({
        code: 'OIDC_DISCOVERY_FAILED',
        message: 'Could not read the central JWKS.',
      });
    }
    const body = (await response.json()) as { keys?: JWK[] };
    if (!Array.isArray(body.keys) || body.keys.length === 0) {
      throw new ServiceUnavailableException({
        code: 'OIDC_DISCOVERY_FAILED',
        message: 'Central JWKS did not contain signing keys.',
      });
    }
    return body.keys;
  }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    return fetch(url, { ...init, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
  }

  private issuer(): string {
    const issuer = this.config.get<string>('OIDC_ISSUER')?.trim().replace(/\/+$/, '') ?? '';
    if (!issuer) {
      throw new ServiceUnavailableException({
        code: 'OIDC_NOT_CONFIGURED',
        message: 'Set OIDC_ISSUER before starting Lulu sign-in.',
      });
    }
    return issuer;
  }

  private clientId(): string {
    return this.config.get<string>('OIDC_CLIENT_ID')?.trim() || 'employee-system';
  }

  private requireClient(requested: string): string {
    const clientId = this.clientId();
    if (!requested.trim() || requested.trim() !== clientId) {
      throw new BadRequestException({
        code: 'OIDC_LAUNCH_INVALID',
        message: 'This OIDC client_id is not configured on this relying party.',
      });
    }
    return clientId;
  }

  private clientSecret(): string {
    const secret = this.config.get<string>('OIDC_CLIENT_SECRET') ?? '';
    if (!secret) {
      throw new ServiceUnavailableException({
        code: 'OIDC_NOT_CONFIGURED',
        message: 'Set OIDC_CLIENT_SECRET before starting Lulu sign-in.',
      });
    }
    return secret;
  }

  private redirectUri(): string {
    const configured = this.config.get<string>('OIDC_REDIRECT_URI')?.trim();
    if (configured) return configured;
    return 'https://timetracking-test-server.onrender.com/api/v1/auth/oidc/callback';
  }

  private adminBase(): string {
    const configured = this.config.get<string>('ADMIN_APP_URL')?.trim().replace(/\/+$/, '');
    return configured || 'https://timetracking-test-rwme.vercel.app';
  }
}

function claimString(value: unknown): string | null {
  const text = plainText(value).trim();
  return text || null;
}

function plainText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function exceptionMessage(error: HttpException): string {
  const body = error.getResponse();
  if (typeof body === 'string') return body.slice(0, 300);
  if (body && typeof body === 'object' && 'message' in body) {
    const message = (body as { message: unknown }).message;
    if (typeof message === 'string') return message.slice(0, 300);
    if (Array.isArray(message)) return message.join(', ').slice(0, 300);
  }
  return 'OIDC callback failed.';
}

export function safeReturnTo(value: string | undefined): string {
  const candidate = (value ?? '/de/dashboard').trim();
  if (
    candidate.length > 2048
    || !candidate.startsWith('/')
    || candidate.startsWith('//')
    || candidate.includes('\\')
    || candidate.includes('://')
    || hasControlCharacter(candidate)
  ) {
    return '/de/dashboard';
  }
  return candidate;
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) < 32) return true;
  }
  return false;
}

function localeFromReturnTo(value: string | null | undefined): string {
  const match = /^\/(en|de|zh)(?=\/|$)/.exec(value ?? '');
  return match?.[1] ?? 'de';
}

function splitName(displayName: string | null, email: string | null): { first: string; last: string } {
  const source = (displayName ?? '').trim();
  if (source) {
    const parts = source.split(/\s+/);
    if (parts.length === 1) return { first: parts[0].slice(0, 100), last: '-' };
    return { first: parts[0].slice(0, 100), last: parts.slice(1).join(' ').slice(0, 100) };
  }
  const local = email?.split('@')[0]?.trim();
  return { first: (local || 'Lulu').slice(0, 100), last: 'User' };
}
