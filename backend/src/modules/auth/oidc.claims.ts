import { UnauthorizedException } from '@nestjs/common';
import type { JWTPayload } from 'jose';

export const BACKCHANNEL_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

export type OidcAuthMode = 'root' | 'iam';

export interface OidcActiveRole {
  id: number;
  name: string;
  bundleAccessIds: number[];
}

export interface LaunchClaims {
  sub: string;
  sid: string;
  email: string | null;
  name: string | null;
  activeOrganizationId: string;
  activeBundleId: string;
  organizationName: string | null;
  authMode: OidcAuthMode;
  role: string;
  activeRole: OidcActiveRole;
}

function claimString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function claimText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function parsePositiveInt(value: unknown, errorMessage: string): number {
  if (typeof value === 'boolean' || value == null) {
    throw new UnauthorizedException({ code: 'OIDC_TOKEN_INVALID', message: errorMessage });
  }
  const raw = typeof value === 'number'
    ? (Number.isInteger(value) ? String(value) : '')
    : typeof value === 'string'
      ? value.trim()
      : '';
  if (!/^\+?\d+$/.test(raw)) {
    throw new UnauthorizedException({ code: 'OIDC_TOKEN_INVALID', message: errorMessage });
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new UnauthorizedException({ code: 'OIDC_TOKEN_INVALID', message: errorMessage });
  }
  return parsed;
}

export function parsePositiveIdList(value: unknown, claimName: string): number[] {
  if (!Array.isArray(value)) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: `ID token ${claimName} claim must be a list.`,
    });
  }
  const normalized: number[] = [];
  for (const item of value) {
    normalized.push(parsePositiveInt(item, `ID token ${claimName} contains an invalid ID.`));
  }
  if (new Set(normalized).size !== normalized.length) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: `ID token ${claimName} contains duplicate IDs.`,
    });
  }
  return normalized.sort((a, b) => a - b);
}

function sameNumberList(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((val, idx) => val === b[idx]);
}

function parseActiveRoleClaim(value: unknown): OidcActiveRole {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'ID token is missing the active_role claim.',
    });
  }
  const record = value as Record<string, unknown>;
  const name = claimString(record.name);
  if (!name) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'ID token contains an invalid active_role claim.',
    });
  }
  const id = parsePositiveInt(record.id, 'ID token contains an invalid active role ID.');

  const idsFromAccess = record.bundle_access_ids;
  const idsFromLegacy = record.bundle_access;
  if (idsFromAccess == null && idsFromLegacy == null) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'ID token active_role is missing bundle access IDs.',
    });
  }
  const bundleAccessIds = parsePositiveIdList(
    idsFromAccess != null ? idsFromAccess : idsFromLegacy,
    'active_role.bundle_access_ids',
  );
  if (idsFromAccess != null && idsFromLegacy != null) {
    const legacyIds = parsePositiveIdList(idsFromLegacy, 'active_role.bundle_access');
    if (!sameNumberList(legacyIds, bundleAccessIds)) {
      throw new UnauthorizedException({
        code: 'OIDC_TOKEN_INVALID',
        message: 'ID token active_role bundle access claims do not match.',
      });
    }
  }
  return { id, name, bundleAccessIds };
}

/**
 * Checks the auth_mode, role, organization, and bundle claims the central Lulu ID token must carry.
 * The JWT audience is checked separately when the signature is verified.
 */
export function assertIdTokenLaunch(claims: JWTPayload, expectedClientId: string): LaunchClaims {
  const sub = claimString(claims.sub);
  const sid = claimString(claims.sid);
  if (!sub || !sid) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'ID token is missing sub or sid.',
    });
  }

  const rawAuthMode = claimText(claims.auth_mode).trim().toLowerCase();
  if (rawAuthMode !== 'iam' && rawAuthMode !== 'root') {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'ID token is missing a valid auth_mode claim.',
    });
  }
  const authMode: OidcAuthMode = rawAuthMode;

  const activeRole = parseActiveRoleClaim(claims.active_role);
  const topLevelRole = claimText(claims.role).trim();
  if (topLevelRole.toLowerCase() !== activeRole.name.toLowerCase()) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'ID token role and active_role claims do not match.',
    });
  }
  const roleIsOwner = activeRole.name.toLowerCase() === 'owner';
  if (authMode === 'root' && !roleIsOwner) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'Root authentication must resolve to an owner role.',
    });
  }
  if (authMode === 'iam' && roleIsOwner) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'IAM authentication cannot resolve to the owner role.',
    });
  }

  const activeOrganizationId = claimString(claims.active_organization_id);
  const activeBundleId = claimText(claims.active_bundle_id);
  if (!activeOrganizationId) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'ID token is missing the selected organization.',
    });
  }
  if (!/^\d+$/.test(activeBundleId) || Number(activeBundleId) <= 0) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'ID token is missing the selected bundle.',
    });
  }

  const organizations = claims.organizations;
  if (!Array.isArray(organizations)) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'ID token does not contain organization memberships.',
    });
  }

  const activeOrg = organizations.find(
    (item): item is Record<string, unknown> =>
      !!item && typeof item === 'object' && claimText((item as Record<string, unknown>).organization_id) === activeOrganizationId,
  );
  if (!activeOrg) {
    throw new UnauthorizedException({
      code: 'OIDC_ORGANIZATION_MISMATCH',
      message: 'Selected organization is not present in the organization claims.',
    });
  }

  const organizationRole = activeOrg.role;
  if (!organizationRole || typeof organizationRole !== 'object' || Array.isArray(organizationRole)) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'Selected organization is missing its role claim.',
    });
  }
  const orgRoleRecord = organizationRole as Record<string, unknown>;
  const orgRoleName = claimText(orgRoleRecord.name).trim();
  if (orgRoleName.toLowerCase() !== activeRole.name.toLowerCase()) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: "Active role does not match the selected organization's role.",
    });
  }
  if (orgRoleRecord.bundle_access != null) {
    const orgRoleIds = parsePositiveIdList(orgRoleRecord.bundle_access, 'organizations.role.bundle_access');
    if (!sameNumberList(orgRoleIds, activeRole.bundleAccessIds)) {
      throw new UnauthorizedException({
        code: 'OIDC_TOKEN_INVALID',
        message: 'Active role bundle grants do not match the organization role claim.',
      });
    }
  }

  const bundles = activeOrg.bundles;
  if (!Array.isArray(bundles)) {
    throw new UnauthorizedException({
      code: 'OIDC_BUNDLE_MISMATCH',
      message: 'Selected organization has no valid bundle claim.',
    });
  }
  const activeBundle = bundles.find(
    (item): item is Record<string, unknown> =>
      !!item && typeof item === 'object' && claimText((item as Record<string, unknown>).id) === activeBundleId,
  );
  if (!activeBundle) {
    throw new UnauthorizedException({
      code: 'OIDC_BUNDLE_MISMATCH',
      message: 'Selected bundle is not assigned to the selected organization.',
    });
  }
  if (!activeRole.bundleAccessIds.includes(Number(activeBundleId))) {
    throw new UnauthorizedException({
      code: 'OIDC_BUNDLE_MISMATCH',
      message: 'Selected bundle is not granted by the active role.',
    });
  }
  if (claimText(activeBundle.oidc_client_id) !== expectedClientId) {
    throw new UnauthorizedException({
      code: 'OIDC_BUNDLE_MISMATCH',
      message: "Selected bundle's OIDC client ID does not match this relying party.",
    });
  }

  return {
    sub,
    sid,
    email: claimString(claims.email),
    name: claimString(claims.name),
    activeOrganizationId,
    activeBundleId,
    organizationName: claimString(activeOrg.name),
    authMode,
    role: topLevelRole,
    activeRole,
  };
}

/**
 * Verifies that back-channel UserInfo describes the exact same auth context,
 * tenant, bundle, and active role as the signed ID token.
 */
export function assertUserinfoMatchesIdToken(
  profile: Record<string, unknown>,
  claims: LaunchClaims,
): void {
  if (claimText(profile.active_organization_id) !== claims.activeOrganizationId) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'UserInfo active_organization_id does not match the ID token.',
    });
  }
  if (claimText(profile.active_bundle_id) !== claims.activeBundleId) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'UserInfo active_bundle_id does not match the ID token.',
    });
  }
  if (claimText(profile.auth_mode).trim().toLowerCase() !== claims.authMode) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'UserInfo auth_mode does not match the ID token.',
    });
  }
  if (claimText(profile.role).trim() !== claims.role) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'UserInfo role does not match the ID token.',
    });
  }
  let profileRole: OidcActiveRole;
  try {
    profileRole = parseActiveRoleClaim(profile.active_role);
  } catch {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'UserInfo active_role does not match the ID token.',
    });
  }
  if (
    profileRole.id !== claims.activeRole.id
    || profileRole.name !== claims.activeRole.name
    || !sameNumberList(profileRole.bundleAccessIds, claims.activeRole.bundleAccessIds)
  ) {
    throw new UnauthorizedException({
      code: 'OIDC_TOKEN_INVALID',
      message: 'UserInfo active_role does not match the ID token.',
    });
  }
}

export function isValidOidcSessionRole(input: {
  authMode: string | null;
  activeRoleId: number | null;
  activeRoleName: string | null;
  activeRoleBundleAccessIds: unknown;
  activeBundleId: string | null;
}): boolean {
  if (input.authMode !== 'root' && input.authMode !== 'iam') return false;
  if (typeof input.activeRoleId !== 'number' || !Number.isSafeInteger(input.activeRoleId) || input.activeRoleId <= 0) {
    return false;
  }
  const roleName = typeof input.activeRoleName === 'string' ? input.activeRoleName.trim() : '';
  if (!roleName) return false;
  const roleIsOwner = roleName.toLowerCase() === 'owner';
  if ((input.authMode === 'root') !== roleIsOwner) return false;

  if (!Array.isArray(input.activeRoleBundleAccessIds)) return false;
  const bundleIds: number[] = [];
  for (const item of input.activeRoleBundleAccessIds) {
    if (typeof item !== 'number' || !Number.isSafeInteger(item) || item <= 0) return false;
    bundleIds.push(item);
  }
  const activeBundlePk = input.activeBundleId && /^\d+$/.test(input.activeBundleId)
    ? Number(input.activeBundleId)
    : 0;
  if (activeBundlePk <= 0 || !bundleIds.includes(activeBundlePk)) return false;
  return true;
}

export function assertLogoutClaims(claims: JWTPayload): { sid: string | null; sub: string | null; jti: string } {
  const events = claims.events;
  if (!events || typeof events !== 'object' || Array.isArray(events) || !(BACKCHANNEL_EVENT in events)) {
    throw new UnauthorizedException({
      code: 'OIDC_LOGOUT_TOKEN_INVALID',
      message: 'Logout token is missing the backchannel logout event.',
    });
  }
  if ('nonce' in claims && claims.nonce != null) {
    throw new UnauthorizedException({
      code: 'OIDC_LOGOUT_TOKEN_INVALID',
      message: 'Backchannel logout token must not contain nonce.',
    });
  }
  const sid = claimString(claims.sid);
  const sub = claimString(claims.sub);
  const jti = claimString(claims.jti);
  if (!sid && !sub) {
    throw new UnauthorizedException({
      code: 'OIDC_LOGOUT_TOKEN_INVALID',
      message: 'Logout token must contain sid or sub.',
    });
  }
  if (!jti) {
    throw new UnauthorizedException({
      code: 'OIDC_LOGOUT_TOKEN_INVALID',
      message: 'Logout token is missing jti.',
    });
  }
  return { sid, sub, jti };
}
