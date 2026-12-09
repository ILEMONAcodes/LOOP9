import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AuthService } from './auth.service.js';
import { hashSmsCode as storedHash } from './phone.util.js';
import * as argon2 from 'argon2';
import type { PoolClient } from 'pg';

/**
 * Registration chain unit tests (plan.md §3/T2) with a mocked transaction client,
 * following the established repo pattern (see auth.password-reset.spec.ts).
 * Real end-to-end behavior is verified separately against the live dev DB
 * (scripts/verify-phone-auth.mjs) — see IMPLEMENTATION_PROGRESS.md.
 */

const REG_ENABLED = {
  JWT_ACCESS_SECRET: '0'.repeat(48),
  AUTH_REGISTRATION_ENABLED: 'true',
  AUTH_SMS_DEV_FALLBACK: 'true',
  AUTH_SMS_CODE_PEPPER: 'p9e4p7p2e5r8l1n3'.repeat(2).slice(0, 32),
};

type QueryResult = { rows: any[] };

function makeClient(): { query: ReturnType<typeof vi.fn>; released: { value: boolean } } & PoolClient {
  const released = { value: false };
  return {
    query: vi.fn(),
    released,
  } as unknown as any;
}

function service(client: PoolClient, env: Record<string, string> = REG_ENABLED) {
  const transactions = {
    executeTransaction: vi.fn(async (fn: (c: PoolClient) => Promise<any>) => fn(client)),
  };
  const svc = new AuthService(
    { sign: vi.fn(() => 'jwt') } as any,
    { get: (key: string) => env[key], getOrThrow: (key: string) => env[key] } as any,
    { getTime: () => 1_760_000_000_000 } as any,
    transactions as any,
    { getPublicUrl: vi.fn() } as any,
    { isConfigured: () => false, sendPasswordResetEmail: vi.fn() } as any,
  );
  return { svc, transactions };
}

let client: ReturnType<typeof makeClient>;

// Must match the ClockService mock below (1_760_000_000_000 ms).
const MOCK_NOW = 1_760_000_000_000;
const expiresIn = (ms: number) => new Date(MOCK_NOW + ms);

beforeEach(() => {
  client = makeClient();
});

describe('AuthService.register (plan.md §3, safeguard 1)', () => {
  const dto = {
    phone: '+49170123456',
    password: 'super-secure-passphrase',
    firstName: 'Ada',
    lastName: 'Technikerin',
    acceptedTerms: true,
  };

  it('404 when AUTH_REGISTRATION_ENABLED is off (flag-gated, default off)', async () => {
    const { svc } = service(client, {
      JWT_ACCESS_SECRET: '0'.repeat(48),
      AUTH_SMS_DEV_FALLBACK: 'true',
      AUTH_SMS_CODE_PEPPER: REG_ENABLED.AUTH_SMS_CODE_PEPPER,
    });
    await expect(svc.register(dto)).rejects.toMatchObject({
      status: 404,
      response: { code: 'AUTH_REGISTRATION_DISABLED' },
    });
    expect(client.query).not.toHaveBeenCalled();
  });

  it('503 AUTH_SMS_UNAVAILABLE in production without a provider — no rows written', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const { svc } = service(client, { ...REG_ENABLED, AUTH_SMS_DEV_FALLBACK: 'true' });
      await expect(svc.register(dto)).rejects.toMatchObject({
        status: 503,
        response: { code: 'AUTH_SMS_UNAVAILABLE' },
      });
      expect(client.query).not.toHaveBeenCalled();
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('dev fallback auto-verifies user and sets status to active', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    try {
      let insertedStatus = '';
      client.query.mockImplementation((sql: string, params?: any[]) => {
        if (/SELECT id, status FROM users/.test(sql)) return { rows: [] };
        if (/INSERT INTO users/.test(sql)) {
          insertedStatus = params?.[5];
          return { rows: [{ id: 'u1' }] };
        }
        if (/INSERT INTO audit_log/.test(sql)) return { rows: [] };
        return { rows: [] };
      });
      const { svc } = service(client);
      const res = await svc.register(dto);
      expect(res.phoneMasked).toMatch(/^\+49\*+56$/);
      expect(res.autoVerified).toBe(true);
      expect(insertedStatus).toBe('active');
      // No tokens issued at registration
      expect(Object.keys(res)).not.toContain('accessToken');
      expect(Object.keys(res)).not.toContain('refreshToken');
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('409 AUTH_PHONE_IN_USE — never overwrites an existing phone owner', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    try {
      client.query.mockImplementation((sql: string) => {
        if (/SELECT id, status FROM users/.test(sql)) return { rows: [{ id: 'existing', status: 'active' }] };
        return { rows: [] };
      });
      const { svc } = service(client);
      await expect(svc.register(dto)).rejects.toMatchObject({
        status: 409,
        response: { code: 'AUTH_PHONE_IN_USE' },
      });
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('422 VALIDATION for non-E.164 phone (no +, no default country)', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    try {
      const { svc } = service(client);
      await expect(svc.register({ ...dto, phone: '01701234567' })).rejects.toMatchObject({
        status: 422,
        response: { code: 'VALIDATION' },
      });
      expect(client.query).not.toHaveBeenCalled();
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('400 when terms are not accepted, and no rows are written', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    try {
      const { svc } = service(client);
      await expect(svc.register({ ...dto, acceptedTerms: false })).rejects.toMatchObject({
        status: 400,
      });
      expect(client.query).not.toHaveBeenCalled();
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('stores a hashed (never plaintext) verification code when provider is configured', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      client.query.mockImplementation((sql: string) => {
        if (/SELECT id, status FROM users/.test(sql)) return { rows: [] };
        if (/INSERT INTO users/.test(sql)) return { rows: [{ id: 'u1' }] };
        return { rows: [] };
      });
      const { svc } = service(client, { ...REG_ENABLED, AUTH_SMS_PROVIDER: 'mock' });
      await svc.register(dto);

      const insertVerif = client.query.mock.calls.find(
        (c: any[]) => typeof c[0] === 'string' && /INSERT INTO phone_verifications/.test(c[0]),
      );
      expect(insertVerif).toBeDefined();
      const params = insertVerif![1] as any[];
      expect(params[3]).toMatch(/^[a-f0-9]{64}$/);
      // 10-minute TTL (plan.md §3)
      expect(new Date(params[4]).getTime() - MOCK_NOW).toBe(10 * 60 * 1000);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('rejects registration with PROJECT_CODE_NOT_FOUND when invalid project code is provided', async () => {
    client.query.mockImplementation((sql: string) => {
      if (/SELECT id, name, code FROM projects/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
    const { svc } = service(client);
    await expect(svc.register({ ...dto, projectCode: 'NONEXISTENT' })).rejects.toMatchObject({
      status: 400,
      response: { code: 'PROJECT_CODE_NOT_FOUND' },
    });
  });

  it('automatically adds employee to project_memberships, chat_members, and project_assignments when valid project code is provided', async () => {
    client.query.mockImplementation((sql: string) => {
      if (/SELECT id, name, code FROM projects/.test(sql)) return { rows: [{ id: 'p-123', name: 'Tower Berlin', code: 'TB1234' }] };
      if (/SELECT id, status FROM users/.test(sql)) return { rows: [] };
      if (/INSERT INTO users/.test(sql)) return { rows: [{ id: 'u1' }] };
      if (/SELECT cr\.id FROM chat_rooms/.test(sql)) return { rows: [{ id: 'room-123' }] };
      return { rows: [] };
    });
    const { svc } = service(client);
    const result = await svc.register({ ...dto, projectCode: 'TB1234' });
    expect(result.project).toEqual({ id: 'p-123', name: 'Tower Berlin', code: 'TB1234' });

    const insertMembership = client.query.mock.calls.find(
      (c: any[]) => typeof c[0] === 'string' && /INSERT INTO project_memberships/.test(c[0]),
    );
    expect(insertMembership).toBeDefined();
    expect(insertMembership![1][0]).toBe('p-123');

    const insertChat = client.query.mock.calls.find(
      (c: any[]) => typeof c[0] === 'string' && /INSERT INTO chat_members/.test(c[0]),
    );
    expect(insertChat).toBeDefined();
    expect(insertChat![1][0]).toBe('room-123');

    const insertAssignment = client.query.mock.calls.find(
      (c: any[]) => typeof c[0] === 'string' && /INSERT INTO project_assignments/.test(c[0]),
    );
    expect(insertAssignment).toBeDefined();
    expect(insertAssignment![1][0]).toBe('p-123');
  });
});

describe('AuthService.verifyPhone (plan.md §3/T2)', () => {
  const pepper = REG_ENABLED.AUTH_SMS_CODE_PEPPER;

  it('advances pending_verification → pending_approval, single-use, NO tokens', async () => {
    client.query.mockImplementation((sql: string) => {
      if (/SELECT v\.id/.test(sql)) {
        return {
          rows: [{
            id: 'v1', user_id: 'u1', status: 'pending_verification',
            attempts: 0, expires_at: expiresIn(60_000),
            consumed_at: null, code_hash: storedHash('123456', pepper),
          }],
        };
      }
      if (/UPDATE phone_verifications SET consumed_at/.test(sql)) return { rows: [] };
      if (/UPDATE users SET status = 'pending_approval'/.test(sql)) return { rows: [{ status: 'pending_approval' }] };
      if (/INSERT INTO audit_log/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
    const { svc } = service(client);
    const res = await svc.verifyPhone('+49170123456', '123456');
    expect(res.status).toBe('pending_approval');
    expect(res.message).toMatch(/approv/i);
    expect(Object.keys(res)).not.toContain('accessToken');
    expect(Object.keys(res)).not.toContain('refreshToken');
  });

  it('400 AUTH_CODE_INVALID and counts attempts for a wrong code', async () => {
    client.query.mockImplementation((sql: string) => {
      if (/SELECT v\.id/.test(sql)) {
        return {
          rows: [{
            id: 'v1', user_id: 'u1', status: 'pending_verification',
            attempts: 0, expires_at: expiresIn(60_000),
            consumed_at: null, code_hash: storedHash('123456', pepper),
          }],
        };
      }
      if (/UPDATE phone_verifications SET attempts/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
    const { svc } = service(client);
    await expect(svc.verifyPhone('+49170123456', '999999')).rejects.toMatchObject({
      status: 400,
      response: { code: 'AUTH_CODE_INVALID', details: ['Remaining attempts: 2'] },
    });
  });

  it('429 AUTH_CODE_ATTEMPTS_EXCEEDED after the third wrong attempt', async () => {
    client.query.mockImplementation((sql: string) => {
      if (/SELECT v\.id/.test(sql)) {
        return {
          rows: [{
            id: 'v1', user_id: 'u1', status: 'pending_verification',
            attempts: 2, expires_at: expiresIn(60_000),
            consumed_at: null, code_hash: storedHash('123456', pepper),
          }],
        };
      }
      if (/UPDATE phone_verifications SET attempts/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
    const { svc } = service(client);
    await expect(svc.verifyPhone('+49170123456', '999999')).rejects.toMatchObject({
      status: 429,
      response: { code: 'AUTH_CODE_ATTEMPTS_EXCEEDED' },
    });
  });

  it('429 at entry when attempts are already exhausted', async () => {
    client.query.mockImplementation((sql: string) => {
      if (/SELECT v\.id/.test(sql)) {
        return {
          rows: [{
            id: 'v1', user_id: 'u1', status: 'pending_verification',
            attempts: 3, expires_at: expiresIn(60_000),
            consumed_at: null, code_hash: storedHash('123456', pepper),
          }],
        };
      }
      return { rows: [] };
    });
    const { svc } = service(client);
    await expect(svc.verifyPhone('+49170123456', '123456')).rejects.toMatchObject({
      status: 429,
      response: { code: 'AUTH_CODE_ATTEMPTS_EXCEEDED' },
    });
  });

  it('400 AUTH_CODE_EXPIRED for an expired code', async () => {
    client.query.mockImplementation((sql: string) => {
      if (/SELECT v\.id/.test(sql)) {
        return {
          rows: [{
            id: 'v1', user_id: 'u1', status: 'pending_verification',
            attempts: 0, expires_at: expiresIn(-60_000),
            consumed_at: null, code_hash: storedHash('123456', pepper),
          }],
        };
      }
      return { rows: [] };
    });
    const { svc } = service(client);
    await expect(svc.verifyPhone('+49170123456', '123456')).rejects.toMatchObject({
      status: 400,
      response: { code: 'AUTH_CODE_EXPIRED' },
    });
  });

  it('400 AUTH_CODE_INVALID when no pending verification exists (replay protection)', async () => {
    client.query.mockImplementation(() => ({ rows: [] }));
    const { svc } = service(client);
    await expect(svc.verifyPhone('+49170123456', '123456')).rejects.toMatchObject({
      status: 400,
      response: { code: 'AUTH_CODE_INVALID' },
    });
  });
});

describe('AuthService.login status gating (plan.md §3/T3)', () => {
  const passwordOk = 'correct-password';
  let realHash: string;
  beforeAll(async () => {
    realHash = await argon2.hash(passwordOk, { type: argon2.argon2id });
  });

  const loginMocks = (status: string) => {
    client.query.mockImplementation((sql: string) => {
      if (/SELECT id, email, password_hash, role, status/.test(sql)) {
        return {
          rows: [{
            id: 'u1', email: null, password_hash: realHash, role: 'technician', status,
          }],
        };
      }
      if (/INSERT INTO audit_log/.test(sql)) return { rows: [] };
      if (/INSERT INTO refresh_tokens/.test(sql)) return { rows: [] };
      if (/UPDATE users SET last_login_at/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
  };

  it('pending_verification → 403 AUTH_PENDING_VERIFICATION (no token)', async () => {
    loginMocks('pending_verification');
    const { svc } = service(client);
    await expect(
      svc.login({ phone: '+49170123456' }, passwordOk),
    ).rejects.toMatchObject({ status: 403, response: { code: 'AUTH_PENDING_VERIFICATION' } });
  });

  it('pending_approval → 403 AUTH_PENDING_APPROVAL', async () => {
    loginMocks('pending_approval');
    const { svc } = service(client);
    await expect(
      svc.login({ phone: '+49170123456' }, passwordOk),
    ).rejects.toMatchObject({ status: 403, response: { code: 'AUTH_PENDING_APPROVAL' } });
  });

  it('deactivated → 403 AUTH_ACCOUNT_DEACTIVATED', async () => {
    loginMocks('deactivated');
    const { svc } = service(client);
    await expect(
      svc.login({ phone: '+49170123456' }, passwordOk),
    ).rejects.toMatchObject({ status: 403, response: { code: 'AUTH_ACCOUNT_DEACTIVATED' } });
  });

  it('422 VALIDATION for non-E.164 login input (no +)', async () => {
    const { svc } = service(client);
    await expect(
      svc.login({ phone: '0170 12345' }, passwordOk),
    ).rejects.toMatchObject({ status: 422, response: { code: 'VALIDATION' } });
    expect(client.query).not.toHaveBeenCalled();
  });

  it('422 VALIDATION when both or neither identifier is provided (xor)', async () => {
    const { svc } = service(client);
    await expect(
      svc.login({ email: 'a@b.co', phone: '+49170123456' }, passwordOk),
    ).rejects.toMatchObject({ status: 422, response: { code: 'VALIDATION' } });
    await expect(
      svc.login({}, passwordOk),
    ).rejects.toMatchObject({ status: 422, response: { code: 'VALIDATION' } });
  });

  it('401 AUTH_INVALID_CREDENTIALS for a wrong password', async () => {
    client.query.mockImplementation((sql: string) => {
      if (/SELECT id, email, password_hash, role, status/.test(sql)) {
        return {
          rows: [{
            id: 'u1', email: null, password_hash: 'hash', role: 'technician', status: 'active',
          }],
        };
      }

      if (/INSERT INTO audit_log/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
    // force argon2.verify to reject via matching real hash for the right pw only
    const realHash = await argon2.hash(passwordOk, { type: argon2.argon2id });
    client.query.mockRestore();
    client.query.mockImplementation((sql: string) => {
      if (/SELECT id, email, password_hash, role, status/.test(sql)) {
        return { rows: [{ id: 'u1', email: null, password_hash: realHash, role: 'technician', status: 'active' }] };
      }
      if (/INSERT INTO refresh_tokens/.test(sql)) return { rows: [] };
      if (/UPDATE users SET last_login_at/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
    const { svc } = service(client);
    await expect(
      svc.login({ phone: '+49170123456' }, 'wrong-password'),
    ).rejects.toMatchObject({ status: 401, response: { code: 'AUTH_INVALID_CREDENTIALS' } });
  });
});
