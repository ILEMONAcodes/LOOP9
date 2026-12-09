/**
 * Shared validation and normalization helpers for admin client forms.
 * Aligned with backend constraints and NestJS ValidationPipe expectations.
 */

/** E.164 pattern required by backend phone.util.ts: '+' followed by 8..15 digits, starting 1..9 */
export const E164_REGEX = /^\+[1-9]\d{7,14}$/;

/** Basic email validation */
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Time string format: HH:MM (24-hour) */
export const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export function validateEmail(email: string): boolean {
  return EMAIL_REGEX.test(email.trim());
}

export function normalizePhone(raw: string): string {
  const stripped = raw.trim().replace(/[\s\-().]/g, "");
  if (stripped.startsWith("00")) return `+${stripped.slice(2)}`;
  if (!stripped.startsWith("+") && /^\d+$/.test(stripped)) return `+${stripped}`;
  return stripped;
}

export function validateE164Phone(phone: string): boolean {
  const normalized = normalizePhone(phone);
  return E164_REGEX.test(normalized);
}

export function validateNonNegativeDecimal(value: string, maxDecimals = 2): boolean {
  if (value.trim() === "") return true;
  const num = Number(value.replace(",", "."));
  if (Number.isNaN(num) || num < 0) return false;
  const parts = value.replace(",", ".").split(".");
  if (parts.length > 2) return false;
  if (parts.length === 2 && parts[1].length > maxDecimals) return false;
  return true;
}

export function validateDateRange(start: string, end: string): boolean {
  if (!start || !end) return true;
  return new Date(start).getTime() <= new Date(end).getTime();
}
