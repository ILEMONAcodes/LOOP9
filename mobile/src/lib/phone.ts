/**
 * Phone helpers — mirror of backend/src/modules/auth/phone.util.ts (plan.md §3).
 * NO default country: the country selector supplies '+<cc>'; a number without '+'
 * is invalid on this side as well.
 */
export const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

export function normalizeE164(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  let stripped = raw.trim().replace(/[\s\-().]/g, '');
  if (stripped.startsWith('00')) stripped = `+${stripped.slice(2)}`;
  else if (!stripped.startsWith('+') && /^\d+$/.test(stripped)) stripped = `+${stripped}`;
  return E164_PATTERN.test(stripped) ? stripped : null;
}

/**
 * Builds an E.164 number from an explicit country selection + whatever the user
 * typed in the phone field. Forgiving on common input habits, strict on the
 * final result (plan.md §3 — backend never infers the country):
 *  - non-digit characters are ignored,
 *  - a full international number typed into the field ("+49 1512 3456789"
 *    or "4915123456789" when <country> already supplies that dial code) is used
 *    instead of concatenating the dial code a second time,
 *  - a legacy trunk-prefix '0' ("01512 …") is dropped after the dial code,
 *  - anything that still fails normalizeE164 (e.g. too short) returns null.
 */
export function composeE164(country: Country | null, subscriber: string): string | null {
  if (!country || !country.dial) return null;
  const digits = typeof subscriber === 'string' ? subscriber.replace(/[^0-9]/g, '') : '';
  if (!digits) return null;

  const dialDigits = country.dial.slice(1); // dial is stored as '+<cc>'

  // If the user already typed the country code into the field, don't prefix twice.
  let local = digits.startsWith(dialDigits) ? digits.slice(dialDigits.length) : digits;

  // NANP dial codes are stored as '1' + area code (e.g. +1684). Users commonly
  // type just the area code ("684 733 1234") — accept that too.
  if (local === digits && dialDigits.startsWith('1') && digits.startsWith(dialDigits.slice(1))) {
    local = digits.slice(dialDigits.length - 1);
  }

  // Drop legacy trunk prefix zero(s).
  while (local.startsWith('0')) local = local.slice(1);
  if (!local) return null;

  return normalizeE164(`+${dialDigits}${local}`);
}

export function maskPhone(phone: string): string {
  if (phone.length <= 4) return phone;
  return `${phone.slice(0, 3)}${'*'.repeat(Math.max(0, phone.length - 6))}${phone.slice(-2)}`;
}

import { allCountries } from 'country-telephone-data';

export type Country = { code: string; dial: string; name: string; flag: string };

/**
 * Helper to generate regional indicator flag emoji from ISO 3166-1 alpha-2 code
 */
export function getCountryFlag(iso2: string): string {
  if (!iso2 || iso2.length !== 2) return '🌐';
  const codePoints = iso2
    .toUpperCase()
    .split('')
    .map((char) => 127397 + char.charCodeAt(0));
  return String.fromCodePoint(...codePoints);
}

/**
 * Priority list preserving DACH-first, then EEA (plan.md A3)
 */
const PRIORITY_ISO_CODES = [
  'DE', 'AT', 'CH', // DACH
  'BE', 'BG', 'CZ', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU',
  'IE', 'IS', 'IT', 'LI', 'LT', 'LU', 'LV', 'NL', 'NO', 'PL', 'PT',
  'RO', 'SE', 'SI', 'SK', // EEA
];

function buildCountryCodes(): Country[] {
  const countryMap = new Map<string, Country>();

  for (const c of allCountries) {
    const code = c.iso2.toUpperCase();
    if (!countryMap.has(code)) {
      countryMap.set(code, {
        code,
        dial: `+${c.dialCode}`,
        name: c.name,
        flag: getCountryFlag(code),
      });
    }
  }

  const priorityList: Country[] = [];
  for (const code of PRIORITY_ISO_CODES) {
    const found = countryMap.get(code);
    if (found) {
      priorityList.push(found);
      countryMap.delete(code);
    }
  }

  const restList = Array.from(countryMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  );

  return [...priorityList, ...restList];
}

/**
 * Full world country selector list: DACH-first, then EEA, followed by all remaining world countries.
 * Explicit search; intentionally NO preselected default.
 */
export const COUNTRY_CODES: Country[] = buildCountryCodes();

export const DEFAULT_COUNTRY_DIAL = '';
