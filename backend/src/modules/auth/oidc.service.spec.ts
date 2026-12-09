import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import { AuthService } from './auth.service.js';
import { OidcService } from './oidc.service.js';
import { BACKCHANNEL_EVENT } from './oidc.claims.js';

const ENV: Record<string, string> = {
  OIDC_ISSUER: 'https://idp.example',
  OIDC_CLIENT_ID: 'employee-system',
  OIDC_CLIENT_SECRET: 'raw-secret',
  OIDC_REDIRECT_URI: 'https://timetracking-test-server.onrender.com/api/v1/auth/oidc/callback',
  ADMIN_APP_URL: 'https://timetracking-test-rwme.vercel.app',
  JWT_ACCESS_SECRET: 'x'.repeat(48),
};

function config() {
  return {
    get: (key: string) => ENV[key],
    getOrThrow: (key: string) => {
      if (!ENV[key]) throw new Error(`missing ${key}`);
      return ENV[key];
    },
  };
}

describe('OidcService', () => {
  const client = { query: vi.fn() };

  function build() {
    const transactions = {
      executeTransaction: vi.fn(async (fn: (trx: typeof client) => Promise<unknown>) => fn(client)),
      activateOrganization: vi.fn(async () => undefined),
    };
    const auth = new AuthService(
      { sign: vi.fn(() => 'jwt') } as never,
      config() as never,
      { getTime: () => 1_700_000_000_000 } as never,
      transactions as never,
      { getPublicUrl: vi.fn() } as never,
      { isConfigured: () => false, sendPasswordResetEmail: vi.fn() } as never,
    );
    return { oidc: new OidcService(config() as never, transactions as never, auth), auth };
  }

  beforeEach(() => {
    client.query.mockReset();
  });

  it('rejects a callback whose state cookie does not match', async () => {
    const { oidc } = build();
    await expect(
      oidc.completeCallback({ state: 'expected-state', code: 'auth-code', stateCookie: 'other-state' }),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'OIDC_STATE_MISMATCH' },
    });
    expect(client.query).not.toHaveBeenCalled();
  });

  it('rejects a reused, expired or unknown handoff code', async () => {
    client.query.mockResolvedValue({ rows: [] });
    const { oidc } = build();
    await expect(oidc.exchange('already-used-code')).rejects.toMatchObject({
      status: 400,
      response: { code: 'OIDC_HANDOFF_INVALID' },
    });
    const sql = String(client.query.mock.calls[0][0]);
    expect(sql).toContain('consumed_at IS NULL');
    expect(sql).toContain('expires_at > now()');
  });

  it('revokes only the refresh family that carries the logout sid', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'logout-key';
    jwk.alg = 'RS256';
    jwk.use = 'sig';
    const logoutToken = await new SignJWT({
      sid: 'central-sid-1',
      events: { [BACKCHANNEL_EVENT]: {} },
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'logout-key' })
      .setIssuer(ENV.OIDC_ISSUER)
      .setAudience(ENV.OIDC_CLIENT_ID)
      .setJti('logout-jti-1')
      .setIssuedAt()
      .setExpirationTime('2m')
      .sign(privateKey);

    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/.well-known/openid-configuration')) {
        return {
          ok: true,
          json: async () => ({
            issuer: ENV.OIDC_ISSUER,
            authorization_endpoint: `${ENV.OIDC_ISSUER}/oauth/authorize`,
            token_endpoint: `${ENV.OIDC_ISSUER}/oauth/token`,
            userinfo_endpoint: `${ENV.OIDC_ISSUER}/userinfo`,
            jwks_uri: `${ENV.OIDC_ISSUER}/jwks`,
          }),
        };
      }
      if (url.endsWith('/jwks')) {
        return { ok: true, json: async () => ({ keys: [jwk as JWK] }) };
      }
      throw new Error(`unexpected fetch ${url}`);
    }));

    const updates: unknown[][] = [];
    client.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (/INSERT INTO oidc_backchannel_events/.test(sql)) return { rows: [{ id: 'event-1' }] };
      if (/UPDATE refresh_tokens/.test(sql)) {
        updates.push(params ?? []);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [] };
    });

    try {
      const { oidc } = build();
      await oidc.backchannelLogout(logoutToken);
      expect(updates).toEqual([['central-sid-1']]);
      const updateSql = client.query.mock.calls
        .map((call) => String(call[0]))
        .find((sql) => sql.includes('UPDATE refresh_tokens'));
      expect(updateSql).toContain('central_sid = $1');
      expect(updateSql).toContain('revoked_at IS NULL');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('creates a separate local organization for a second Lulu organization', async () => {
    const statements: string[] = [];
    client.query.mockImplementation(async (sql: string) => {
      statements.push(sql);
      if (/INSERT INTO organizations/.test(sql)) return { rows: [{ id: 'org-2' }] };
      if (/FROM organization_external_ids/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
    const { oidc } = build();
    const organizationId = await oidc.ensureLocalOrganization(
      client as never,
      'https://idp.example',
      'lulu-org-2',
      'Second Company',
    );
    expect(organizationId).toBe('org-2');
    expect(statements.some((sql) => sql.includes('INSERT INTO organizations'))).toBe(true);
    expect(statements.some((sql) => sql.includes('INSERT INTO company_settings'))).toBe(true);
    expect(statements.some((sql) => sql.includes('INSERT INTO organization_external_ids'))).toBe(true);
    expect(statements.some((sql) => sql.includes('OIDC_ORGANIZATION_MISMATCH'))).toBe(false);
  });

  it('reuses the local organization already linked to that Lulu organization', async () => {
    client.query.mockImplementation(async (sql: string) => {
      if (/FROM organization_external_ids/.test(sql)) {
        return { rows: [{ organization_id: 'org-1' }] };
      }
      return { rows: [] };
    });
    const { oidc } = build();
    await expect(
      oidc.ensureLocalOrganization(client as never, 'https://idp.example', 'lulu-org-1', 'First'),
    ).resolves.toBe('org-1');
    expect(client.query).toHaveBeenCalledTimes(1);
  });

  it('exchanges a valid handoff and persists OIDC role claims on refresh_tokens', async () => {
    const refreshInserts: unknown[][] = [];
    client.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (/UPDATE oidc_handoffs/.test(sql)) {
        return {
          rows: [
            {
              user_id: 'user-1',
              central_sid: 'central-sid-1',
              auth_mode: 'iam',
              active_role_id: 4,
              active_role_name: 'Operations',
              active_role_bundle_access_ids: [5],
              active_bundle_id: '5',
            },
          ],
        };
      }
      if (/FROM users/.test(sql)) {
        return {
          rows: [
            {
              id: 'user-1',
              email: 'iam@example.com',
              password_hash: 'hash',
              role: 'manager',
              status: 'active',
              organization_id: 'org-1',
            },
          ],
        };
      }
      if (/INSERT INTO refresh_tokens/.test(sql)) {
        refreshInserts.push(params ?? []);
        return { rows: [] };
      }
      return { rows: [] };
    });

    const { oidc } = build();
    const result = await oidc.exchange('valid-handoff-code');
    expect(result.accessToken).toBe('jwt');
    expect(refreshInserts).toHaveLength(1);
    expect(refreshInserts[0].slice(4)).toEqual([
      'central-sid-1',
      'org-1',
      'iam',
      4,
      'Operations',
      '[5]',
      '5',
    ]);
  });

  it('revokes pre-role OIDC refresh tokens on refresh while allowing non-OIDC tokens', async () => {
    const revokedIds: unknown[][] = [];
    client.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (/FROM refresh_tokens rt/.test(sql)) {
        return {
          rows: [
            {
              id: 'rt-legacy',
              user_id: 'user-1',
              family_id: 'fam-1',
              central_sid: 'central-sid-legacy',
              auth_mode: null,
              active_role_id: null,
              active_role_name: null,
              active_role_bundle_access_ids: null,
              active_bundle_id: null,
              expires_at: new Date(1_800_000_000_000),
              revoked_at: null,
              replaced_by: null,
              role: 'owner',
              status: 'active',
              password_hash: 'hash',
              email: 'owner@example.com',
              organization_id: 'org-1',
            },
          ],
        };
      }
      if (/UPDATE refresh_tokens SET revoked_at/.test(sql)) {
        revokedIds.push(params ?? []);
        return { rows: [] };
      }
      return { rows: [] };
    });

    const { auth } = build();
    await expect(auth.refreshToken('legacy-rt')).rejects.toMatchObject({
      status: 401,
      response: { code: 'AUTH_REFRESH_TOKEN_EXPIRED' },
    });
    expect(revokedIds).toEqual([['rt-legacy']]);
  });
});
