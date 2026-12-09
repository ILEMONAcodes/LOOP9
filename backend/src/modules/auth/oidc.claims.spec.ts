import { describe, expect, it } from 'vitest';
import { generateKeyPair, exportJWK, SignJWT, type JWK } from 'jose';
import {
  assertIdTokenLaunch,
  assertUserinfoMatchesIdToken,
  isValidOidcSessionRole,
} from './oidc.claims.js';
import { verifyOidcJwt } from './oidc.tokens.js';

const ISSUER = 'https://idp.example';
const CLIENT_ID = 'employee-system';

function launchClaims(overrides: Record<string, unknown> = {}) {
  return {
    sub: 'user-1',
    sid: 'sid-1',
    nonce: 'nonce-1',
    email: 'ada@example.com',
    name: 'Ada Admin',
    auth_mode: 'root',
    role: 'owner',
    active_role: {
      id: 1,
      name: 'owner',
      bundle_access_ids: [7],
    },
    active_organization_id: 'org-1',
    active_bundle_id: '7',
    organizations: [
      {
        organization_id: 'org-1',
        name: 'Counted',
        role: { name: 'owner', bundle_access: [7] },
        bundles: [{ id: '7', oidc_client_id: CLIENT_ID }],
      },
    ],
    ...overrides,
  };
}

describe('OIDC ID token claims', () => {
  it('accepts valid root (owner) launch claims', () => {
    const parsed = assertIdTokenLaunch(launchClaims(), CLIENT_ID);
    expect(parsed.authMode).toBe('root');
    expect(parsed.role).toBe('owner');
    expect(parsed.activeRole).toEqual({ id: 1, name: 'owner', bundleAccessIds: [7] });
  });

  it('accepts valid iam (non-owner) launch claims using legacy bundle_access field', () => {
    const parsed = assertIdTokenLaunch(
      launchClaims({
        auth_mode: 'iam',
        role: 'Operations',
        active_role: { id: 12, name: 'Operations', bundle_access: [5, 7] },
        organizations: [
          {
            organization_id: 'org-1',
            name: 'Counted',
            role: { name: 'operations', bundle_access: [7, 5] },
            bundles: [{ id: '7', oidc_client_id: CLIENT_ID }],
          },
        ],
      }),
      CLIENT_ID,
    );
    expect(parsed.authMode).toBe('iam');
    expect(parsed.activeRole).toEqual({ id: 12, name: 'Operations', bundleAccessIds: [5, 7] });
  });

  it('rejects missing or invalid auth_mode', () => {
    expect(() =>
      assertIdTokenLaunch(launchClaims({ auth_mode: 'guest' }), CLIENT_ID),
    ).toThrow(expect.objectContaining({ status: 401 }));
  });

  it('rejects root authentication with a non-owner role', () => {
    expect(() =>
      assertIdTokenLaunch(
        launchClaims({
          auth_mode: 'root',
          role: 'manager',
          active_role: { id: 2, name: 'manager', bundle_access_ids: [7] },
        }),
        CLIENT_ID,
      ),
    ).toThrow(expect.objectContaining({ status: 401 }));
  });

  it('rejects iam authentication with the owner role', () => {
    expect(() =>
      assertIdTokenLaunch(
        launchClaims({
          auth_mode: 'iam',
          role: 'owner',
          active_role: { id: 1, name: 'owner', bundle_access_ids: [7] },
        }),
        CLIENT_ID,
      ),
    ).toThrow(expect.objectContaining({ status: 401 }));
  });

  it('rejects mismatched top-level role vs active_role.name', () => {
    expect(() =>
      assertIdTokenLaunch(launchClaims({ role: 'manager' }), CLIENT_ID),
    ).toThrow(expect.objectContaining({ status: 401 }));
  });

  it('rejects conflicting active_role.bundle_access_ids and bundle_access', () => {
    expect(() =>
      assertIdTokenLaunch(
        launchClaims({
          active_role: { id: 1, name: 'owner', bundle_access_ids: [7], bundle_access: [8] },
        }),
        CLIENT_ID,
      ),
    ).toThrow(expect.objectContaining({ status: 401 }));
  });

  it('rejects duplicate or boolean IDs in bundle_access_ids', () => {
    expect(() =>
      assertIdTokenLaunch(
        launchClaims({ active_role: { id: 1, name: 'owner', bundle_access_ids: [7, 7] } }),
        CLIENT_ID,
      ),
    ).toThrow(expect.objectContaining({ status: 401 }));
    expect(() =>
      assertIdTokenLaunch(
        launchClaims({ active_role: { id: 1, name: 'owner', bundle_access_ids: [true, 7] } }),
        CLIENT_ID,
      ),
    ).toThrow(expect.objectContaining({ status: 401 }));
  });

  it('rejects when selected bundle is not granted by active_role', () => {
    expect(() =>
      assertIdTokenLaunch(
        launchClaims({
          active_role: { id: 1, name: 'owner', bundle_access_ids: [3] },
          organizations: [
            {
              organization_id: 'org-1',
              name: 'Counted',
              role: { name: 'owner', bundle_access: [3] },
              bundles: [{ id: '7', oidc_client_id: CLIENT_ID }],
            },
          ],
        }),
        CLIENT_ID,
      ),
    ).toThrow(expect.objectContaining({
      status: 401,
      response: expect.objectContaining({ code: 'OIDC_BUNDLE_MISMATCH' }),
    }));
  });

  it('rejects when organization role does not match active_role', () => {
    expect(() =>
      assertIdTokenLaunch(
        launchClaims({
          organizations: [
            {
              organization_id: 'org-1',
              name: 'Counted',
              role: { name: 'manager', bundle_access: [7] },
              bundles: [{ id: '7', oidc_client_id: CLIENT_ID }],
            },
          ],
        }),
        CLIENT_ID,
      ),
    ).toThrow(expect.objectContaining({ status: 401 }));
  });

  it('rejects a bundle whose client id does not match this relying party', () => {
    expect(() =>
      assertIdTokenLaunch(
        launchClaims({
          organizations: [
            {
              organization_id: 'org-1',
              name: 'Counted',
              role: { name: 'owner', bundle_access: [7] },
              bundles: [{ id: '7', oidc_client_id: 'some-other-app' }],
            },
          ],
        }),
        CLIENT_ID,
      ),
    ).toThrow(expect.objectContaining({
      status: 401,
      response: expect.objectContaining({ code: 'OIDC_BUNDLE_MISMATCH' }),
    }));
  });

  it('rejects a token whose selected bundle is missing', () => {
    expect(() =>
      assertIdTokenLaunch(
        launchClaims({
          organizations: [
            {
              organization_id: 'org-1',
              role: { name: 'owner', bundle_access: [7] },
              bundles: [{ id: '9', oidc_client_id: CLIENT_ID }],
            },
          ],
        }),
        CLIENT_ID,
      ),
    ).toThrow(expect.objectContaining({
      response: expect.objectContaining({ code: 'OIDC_BUNDLE_MISMATCH' }),
    }));
  });

  it('validates UserInfo claims against ID token', () => {
    const parsed = assertIdTokenLaunch(launchClaims(), CLIENT_ID);
    expect(() =>
      assertUserinfoMatchesIdToken(
        {
          active_organization_id: 'org-1',
          active_bundle_id: 7,
          auth_mode: 'root',
          role: 'owner',
          active_role: { id: 1, name: 'owner', bundle_access_ids: [7] },
        },
        parsed,
      ),
    ).not.toThrow();

    expect(() =>
      assertUserinfoMatchesIdToken(
        {
          active_organization_id: 'org-1',
          active_bundle_id: 7,
          auth_mode: 'iam',
          role: 'owner',
          active_role: { id: 1, name: 'owner', bundle_access_ids: [7] },
        },
        parsed,
      ),
    ).toThrow(expect.objectContaining({ status: 401 }));
  });

  it('validates stored OIDC session role metadata', () => {
    expect(
      isValidOidcSessionRole({
        authMode: 'root',
        activeRoleId: 1,
        activeRoleName: 'owner',
        activeRoleBundleAccessIds: [5, 7],
        activeBundleId: '5',
      }),
    ).toBe(true);
    expect(
      isValidOidcSessionRole({
        authMode: null,
        activeRoleId: null,
        activeRoleName: null,
        activeRoleBundleAccessIds: null,
        activeBundleId: null,
      }),
    ).toBe(false);
    expect(
      isValidOidcSessionRole({
        authMode: 'iam',
        activeRoleId: 2,
        activeRoleName: 'manager',
        activeRoleBundleAccessIds: [9],
        activeBundleId: '5',
      }),
    ).toBe(false);
  });

  it('rejects an RS256 token presented to the wrong audience', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'test-key';
    jwk.alg = 'RS256';
    jwk.use = 'sig';
    const token = await new SignJWT({ sid: 'sid-1', nonce: 'nonce-1' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer(ISSUER)
      .setSubject('user-1')
      .setAudience('some-other-app')
      .setIssuedAt()
      .setExpirationTime('2m')
      .sign(privateKey);

    await expect(
      verifyOidcJwt(token, [jwk as JWK], {
        issuer: ISSUER,
        audience: CLIENT_ID,
        requiredClaims: ['iss', 'sub', 'aud', 'exp', 'iat'],
      }),
    ).rejects.toMatchObject({
      status: 401,
      response: { code: 'OIDC_TOKEN_INVALID' },
    });
  });
});
