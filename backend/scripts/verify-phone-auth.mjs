/**
 * Live end-to-end verification of the plan.md §3 phone-auth chain against a real
 * database (dev/test use only):
 *   register (dev fallback code) → verify-phone → approve (direct SQL) → login.
 * Creates a disposable test user and deletes it + its artifacts afterwards
 * (phone_verifications first — FK order).
 *
 * Usage: node --env-file=../.env.local scripts/verify-phone-auth.mjs
 * Requires: migrations applied (S1/S2), AUTH_REGISTRATION_ENABLED=true,
 * AUTH_SMS_DEV_FALLBACK=true, AUTH_SMS_CODE_PEPPER set in the env file.
 */
import { Pool } from 'pg';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { ClockService } from '../dist/common/services/clock.service.js';
import { TransactionService } from '../dist/database/transaction.service.js';
import { AuthService } from '../dist/modules/auth/auth.service.js';

const PHONE = process.env.VERIFY_PHONE ?? '+499000000010';
const PASSWORD = 'l1ve-verification-pass';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}${detail ? ` (${detail})` : ''}`);
};

const authCode = async (fn) => {
  try {
    await fn();
    return 'NO_ERROR';
  } catch (e) {
    return e?.response?.code ?? String(e);
  }
};

const cfgValues = Object.fromEntries(
  ['AUTH_REGISTRATION_ENABLED', 'AUTH_SMS_DEV_FALLBACK', 'AUTH_SMS_CODE_PEPPER'].map(
    (k) => [k, process.env[k]],
  ),
);
if (cfgValues.AUTH_REGISTRATION_ENABLED !== 'true' || cfgValues.AUTH_SMS_DEV_FALLBACK !== 'true'
    || !cfgValues.AUTH_SMS_CODE_PEPPER) {
  console.error('Set AUTH_REGISTRATION_ENABLED=true, AUTH_SMS_DEV_FALLBACK=true and AUTH_SMS_CODE_PEPPER (>=16 chars) in the env file before running this script.');
  process.exit(1);
}

process.env.NODE_ENV = process.env.NODE_ENV || 'test';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 2,
  connectionTimeoutMillis: 30_000,
});
const sinkErr = (e) => console.error('cleanup/conn note:', e.message);

async function unscoped(sql, params) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_scope', 'all', true)`);
    const result = await client.query(sql, params);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

let auth;
try {
  const transactions = new TransactionService(pool);
  auth = new AuthService(
    new JwtService({ signOptions: null }),
    new ConfigService(cfgValues),
    new ClockService(),
    transactions,
  );
} catch (e) {
  sinkErr(e);
  process.exit(1);
}

try {
  // ---- pre-cleanup (FK order matters) ----
  await unscoped(`DELETE FROM phone_verifications WHERE phone = $1`, [PHONE]).catch(sinkErr);
  await unscoped(`DELETE FROM refresh_tokens WHERE user_id IN (SELECT id FROM users WHERE phone = $1)`, [PHONE]).catch(sinkErr);
  await unscoped(`DELETE FROM audit_log WHERE entity_id IN (SELECT id FROM users WHERE phone = $1)`, [PHONE]).catch(sinkErr);
  await unscoped(`DELETE FROM users WHERE phone = $1`, [PHONE]).catch(sinkErr);

  // 1) register (201 pattern, masked phone, dev code)
  const registerRes = await auth.register({
    phone: PHONE,
    password: PASSWORD,
    firstName: 'Live',
    lastName: 'Verifier',
    acceptedTerms: true,
  });
  check('register writes user + verification', !!registerRes.phoneMasked);
  check('register returns devCode only in dev/test', /^\d{6}$/.test(registerRes.devCode ?? ''));
  check('register response carries NO tokens', !registerRes.accessToken && !registerRes.refreshToken);

  // 2) wrong code rejected (attempts counted)
  check('wrong code → AUTH_CODE_INVALID',
    (await authCode(() => auth.verifyPhone(PHONE, '000000'))) === 'AUTH_CODE_INVALID');

  // 3) correct code advances to pending_approval, no tokens returned
  const verified = await auth.verifyPhone(PHONE, registerRes.devCode);
  check('verify-phone → pending_approval, NO tokens',
    verified.status === 'pending_approval' && !verified.accessToken && !verified.refreshToken,
    JSON.stringify(verified));

  // 4) code single-use
  const reuse = await authCode(() => auth.verifyPhone(PHONE, registerRes.devCode));
  check('code is single-use', ['AUTH_CODE_INVALID', 'AUTH_CODE_EXPIRED'].includes(reuse), reuse);

  // 5) login before approval → 403 AUTH_PENDING_APPROVAL
  check('login before approval → AUTH_PENDING_APPROVAL',
    (await authCode(() => auth.login({ phone: PHONE }, PASSWORD))) === 'AUTH_PENDING_APPROVAL');

  // 6) approval flip — endpoint covered by unit + HTTP wiring tests.
  await unscoped(`UPDATE users SET status = 'active' WHERE phone = $1`, [PHONE]);

  // 7) phone login after approval → tokens
  const login = await auth.login({ phone: PHONE }, PASSWORD);
  check('phone login after approval → tokens',
    !!(login.accessToken && login.refreshToken && login.tokenType === 'Bearer'));

  // 8) duplicate registration never overwrites
  check('duplicate phone registration → AUTH_PHONE_IN_USE',
    (await authCode(() => auth.register({
      phone: PHONE, password: PASSWORD, firstName: 'X', lastName: 'Y', acceptedTerms: true,
    }))) === 'AUTH_PHONE_IN_USE');

  // 9) wrong password → AUTH_INVALID_CREDENTIALS
  check('wrong password → AUTH_INVALID_CREDENTIALS',
    (await authCode(() => auth.login({ phone: PHONE }, 'wrong-password-attempt'))) === 'AUTH_INVALID_CREDENTIALS');

  // 10) non-E.164 login → 422 VALIDATION
  check('non-E.164 login → VALIDATION',
    (await authCode(() => auth.login({ phone: '0170 12345' }, PASSWORD))) === 'VALIDATION');

  // 11) refresh rotation still works (legacy path intact)
  const refreshed = await auth.refreshToken(login.refreshToken);
  check('refresh rotation unchanged', !!(refreshed.accessToken && refreshed.refreshToken));
} catch (e) {
  check('unexpected error', false, `${e?.response?.code ?? ''} ${e?.message ?? e}`);
} finally {
  await unscoped(`DELETE FROM phone_verifications WHERE phone = $1`, [PHONE]).catch(sinkErr);
  await unscoped(`DELETE FROM refresh_tokens WHERE user_id IN (SELECT id FROM users WHERE phone = $1)`, [PHONE]).catch(sinkErr);
  await unscoped(`DELETE FROM audit_log WHERE entity_id IN (SELECT id FROM users WHERE phone = $1)`, [PHONE]).catch(sinkErr);
  await unscoped(`DELETE FROM users WHERE phone = $1`, [PHONE]).catch(sinkErr);
  await pool.end().catch(sinkErr);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
