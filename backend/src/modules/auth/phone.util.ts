/**
 * Shared phone/verification helpers (plan.md §3 contract).
 * E.164 normalization: strip spaces/dashes/parentheses/dots; the result must be
 * '+' + 8..15 digits starting with a non-zero digit. There is NO default
 * country — the backend never infers a country code (plan.md safeguard 2).
 */
import { createHash } from 'node:crypto';

export const E164_PATTERN = /^\+[1-9]\d{7,14}$/;
export const SMS_CODE_TTL_MS = 10 * 60 * 1000;
export const SMS_CODE_MAX_ATTEMPTS = 3;

export function normalizeE164(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  let stripped = raw.trim().replace(/[\s\-().]/g, '');
  if (stripped.startsWith('00')) stripped = `+${stripped.slice(2)}`;
  else if (!stripped.startsWith('+') && /^\d+$/.test(stripped)) stripped = `+${stripped}`;
  if (!E164_PATTERN.test(stripped)) return null;
  return stripped;
}

/** Values used to find legacy rows stored as +..., 00..., or formatted digits. */
export function phoneLookupVariants(canonical: string): string[] {
  const digits = canonical.slice(1);
  return [canonical, digits, `00${digits}`];
}

export function normalizeE164OrThrow(raw: string): string {
  const normalized = normalizeE164(raw);
  if (!normalized) {
    throw Object.assign(new Error('VALIDATION'), { code: 'VALIDATION' });
  }
  return normalized;
}

export function maskPhone(phone: string): string {
  if (phone.length <= 4) return phone;
  return `${phone.slice(0, 3)}${'*'.repeat(Math.max(0, phone.length - 6))}${phone.slice(-2)}`;
}

export function smsCodePepper(config: { get: (key: string) => string | undefined }): string {
  const pepper = config.get('AUTH_SMS_CODE_PEPPER');
  if (!pepper || pepper.length < 16) {
    throw new Error('AUTH_SMS_CODE_PEPPER must be configured with at least 16 characters');
  }
  return pepper;
}

export function generateSmsCode(random: (size: number) => Buffer): string {
  // 6-digit numeric code, uniformly sampled without modulo bias.
  const digits: string[] = [];
  while (digits.length < 6) {
    const buf = random(2);
    const value = buf.readUInt16BE(0);
    if (value < 63_000) digits.push(String(value % 10));
  }
  return digits.join('');
}

export function hashSmsCode(code: string, pepper: string): string {
  return createHash('sha256').update(`${pepper}:${code}`).digest('hex');
}
