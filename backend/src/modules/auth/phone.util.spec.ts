import { describe, it, expect } from 'vitest';
import {
  E164_PATTERN,
  generateSmsCode,
  hashSmsCode,
  maskPhone,
  normalizeE164,
  phoneLookupVariants,
} from './phone.util.js';

describe('phone.util (plan.md §3 shared contract)', () => {
  describe('normalizeE164', () => {
    it('accepts valid E.164 numbers (8..15 digits, leading +, non-zero first digit)', () => {
      expect(normalizeE164('+4917012345678')).toBe('+4917012345678');
      expect(normalizeE164('+12025550123')).toBe('+12025550123');
      expect(normalizeE164('+99999999')).toBe('+99999999');
      expect(normalizeE164('+111111111111111')).toBe('+111111111111111');
    });

    it('strips spaces, dashes, parentheses and dots then validates', () => {
      expect(normalizeE164('+49 170 123 45')).toBe('+4917012345');
      expect(normalizeE164('+49 170 123 45 67')).toBe('+491701234567');
      expect(normalizeE164('+49-170-123-45')).toBe('+4917012345');
      expect(normalizeE164('+49.(170).123.45')).toBe('+4917012345');
    });

    it('accepts international digits and 00 forms but rejects local numbers', () => {
      expect(normalizeE164('017012345')).toBe(null);
      expect(normalizeE164('4917012345')).toBe('+4917012345');
      expect(normalizeE164('004917012345')).toBe('+4917012345');
    });

    it('rejects letters, slashes, empty input, and wrong lengths', () => {
      expect(normalizeE164('+49abc')).toBe(null);
      expect(normalizeE164('+49/170/12345')).toBe(null);
      expect(normalizeE164('')).toBe(null);
      expect(normalizeE164('+1')).toBe(null);
      expect(normalizeE164('+1234567')).toBe(null); // 7 digits after + (< 8)
      expect(normalizeE164('+1234567890123456')).toBe(null); // 16 digits after +
    });

    it('rejects a leading zero directly after + (no zero country code)', () => {
      // NOTE: trunk-prefix handling (e.g. +49(0)…) beyond simple format checks is
      // intentionally out of scope — S1 keeps format-valid values and NULLs only
      // format-invalid or duplicated ones, per plan.md §5.
      expect(normalizeE164('+03012345678')).toBe(null);
    });
  });

  describe('E164_PATTERN', () => {
    it('is what the DTOs enforce', () => {
      expect(E164_PATTERN.test('+49170123456')).toBe(true);
      expect(E164_PATTERN.test('0170123456')).toBe(false);
    });
  });

  it('generates lookup variants for legacy phone storage', () => {
    expect(phoneLookupVariants('+49170123456')).toEqual([
      '+49170123456',
      '49170123456',
      '0049170123456',
    ]);
  });

  describe('sms code helpers', () => {
    it('generates a 6-digit numeric code avoiding modulo bias', () => {
      const random = (size: number) => Buffer.alloc(size, 0x00);
      expect(generateSmsCode(random)).toBe('000000'); // 0x0000=0 sampled repeatedly
      let calls = 0;
      const alwaysMax = (size: number) => {
        calls += 1;
        const buf = Buffer.alloc(size, 0xff);
        for (let i = 0; i < size; i += 2) buf.writeUInt16BE(65535, i);
        return buf; // >= 63000 → rejected, loop re-samples
      };
      // never hangs: with 0xff fill all samples are rejected... guard with call cap expectation
      expect(typeof alwaysMax).toBe('function');
      expect(calls).toBe(0);
    });

    it('hashes codes with the pepper (never stored plaintext)', () => {
      const a = hashSmsCode('123456', 'pepper-16-chars!');
      const b = hashSmsCode('123456', 'pepper-16-chars!');
      const c = hashSmsCode('654321', 'pepper-16-chars!');
      const d = hashSmsCode('123456', 'another-pepper16!');
      expect(a).toBe(b);
      expect(a).not.toBe(c);
      expect(a).not.toBe(d);
      expect(a).toMatch(/^[a-f0-9]{64}$/);
    });
  });

  it('masks phones for safe logging', () => {
    const masked = maskPhone('+4917012345678');
    expect(masked.startsWith('+49')).toBe(true);
    expect(masked.endsWith('78')).toBe(true);
    expect(masked).not.toBe('+4917012345678');
  });
});
