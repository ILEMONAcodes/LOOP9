/**
 * Shared mapping from backend auth error codes (plan.md §3) to i18n keys.
 * Each entry: [primary message key, optional detail key].
 */
import { extractErrorCode } from './api';

export const AUTH_ERROR_MESSAGE_KEYS: Record<string, { key: string; detailKey?: string }> = {
  AUTH_PENDING_VERIFICATION: { key: 'auth.errors.pendingVerification' },
  AUTH_PENDING_APPROVAL: { key: 'auth.errors.pendingApproval' },
  AUTH_ACCOUNT_DEACTIVATED: { key: 'auth.errors.deactivated' },
  AUTH_INVALID_CREDENTIALS: { key: 'auth.errors.invalidCredentials' },
  AUTH_CODE_INVALID: { key: 'auth.errors.codeInvalid' },
  AUTH_CODE_EXPIRED: { key: 'auth.errors.codeExpired' },
  AUTH_CODE_ATTEMPTS_EXCEEDED: { key: 'auth.errors.codeAttemptsExceeded' },
  AUTH_PHONE_IN_USE: { key: 'auth.errors.phoneInUse' },
  AUTH_SMS_UNAVAILABLE: { key: 'auth.errors.smsUnavailable' },
  AUTH_REGISTRATION_DISABLED: { key: 'auth.errors.registrationDisabled' },
  AUTH_PASSWORD_TOO_SHORT: { key: 'auth.errors.passwordTooShort' },
  PERSONNEL_NUMBER_IN_USE: { key: 'auth.errors.personnelNumberInUse' },
  VALIDATION: { key: 'auth.errors.validation' },
  NETWORK: { key: 'auth.errors.network' },
};

export function errorKeyFor(code?: string | null): string {
  if (!code) return 'auth.errors.generic';
  return AUTH_ERROR_MESSAGE_KEYS[code]?.key ?? 'auth.errors.generic';
}

/** Generic alert title for a failed operation (dictionaries `common.error`). */
export const ERROR_ALERT_TITLE_KEY = 'common.error';

/**
 * Translated message for a backend error code, from the dictionaries'
 * top-level `errors.*` section (mirrored from admin/src/dictionaries).
 * Returns null when the code has no translation, so callers can fall back
 * to the raw (usually English) server message.
 */
export function errorMessageForCode(
  code: string | null | undefined,
  t: (scope: string) => string,
): string | null {
  if (!code) return null;
  const key = `errors.${code}`;
  const translated = t(key);
  // i18n-js echoes the key itself when no translation matches.
  if (translated === key) return null;
  return translated;
}

/**
 * User-facing text for any backend error: the localized `errors.*` message
 * when the code is known, otherwise the server-provided message.
 */
export function errorTextFor(
  error: unknown,
  t: (scope: string) => string,
): string {
  const info = extractErrorCode(error);
  return errorMessageForCode(info.code, t) ?? info.message ?? String(error);
}
