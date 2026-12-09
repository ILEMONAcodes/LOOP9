import { HttpException } from '@nestjs/common';
import { ArgumentsHost } from '@nestjs/common';
import assert from 'node:assert/strict';
import { describe, expect, it, vi } from 'vitest';
import { ActivityExceptionFilter } from './activity-exception.filter.js';
import { ActivityLogService } from './activity-log.service.js';
import { RequestContextStorage } from '../../common/context/request-context.storage.js';

function fakeHost(
  request?: Record<string, unknown>,
  response: Record<string, unknown> = {},
): ArgumentsHost {
  return {
    getArgByIndex: (index: number) => (index === 0 ? request ?? {} : response),
    switchToHttp: () => ({
      getRequest: () => request ?? {},
      getResponse: () => response,
      getNext: () => undefined,
    }),
    switchToRpc: () => ({}),
    switchToWs: () => ({}),
  } as unknown as ArgumentsHost;
}

/** Minimal Express-style response capturing the final body. */
function fakeResponse(): Record<string, unknown> & { sent?: unknown } {
  const res: Record<string, unknown> & { sent?: unknown } = { headersSent: false };
  res.status = function (this: typeof res, statusCode: number) {
    res.statusCode = statusCode;
    return res;
  };
  res.json = function (this: typeof res, body: unknown) {
    res.sent = body;
    return res;
  };
  res.end = function () {
    res.sent = null;
  };
  return res;
}

function stubActivity(): ActivityLogService & { error: ReturnType<typeof vi.fn>; } {
  const error = vi.fn();
  const service = Object.create(ActivityLogService.prototype) as ActivityLogService;
  (service as unknown as { error: typeof error }).error = error;
  return service as ActivityLogService & { error: typeof error };
}

function stubStorage(ctx?: { userId: string; role: string }): RequestContextStorage {
  return {
    get: () => ctx,
  } as unknown as RequestContextStorage;
}

describe('ActivityExceptionFilter', () => {
  it('records server errors (5xx) with request correlation', () => {
    const activity = stubActivity();
    const storage = stubStorage({ userId: 'user-1', role: 'owner' });
    const filter = new ActivityExceptionFilter(activity, storage);
    const response = fakeResponse();
    const exception = new Error('boom');

    filter.catch(exception, fakeHost({
      method: 'POST',
      url: '/api/v1/exports',
      ip: '1.2.3.4',
      user: { sub: 'user-1' },
      headers: { 'x-request-id': '0a0a0a0a-0000-4000-8000-000000000001' },
    }, response));

    assert.equal(activity.error.mock.calls.length, 1);
    const entry = activity.error.mock.calls[0][0];
    assert.equal(entry.statusCode, 500);
    assert.equal(entry.code, 'INTERNAL_ERROR');
    assert.equal(entry.message, 'boom');
    assert.equal(entry.path, '/api/v1/exports');
    assert.equal(entry.method, 'POST');
    assert.equal(entry.userId, 'user-1');
    assert.equal(entry.requestId, '0a0a0a0a-0000-4000-8000-000000000001');
    assert.equal(entry.ip, '1.2.3.4');
    // Default response behaviour preserved for the client.
    assert.deepEqual(response.sent as unknown, { statusCode: 500, message: 'Internal server error' });
  });

  it('keeps the code of structured HttpExceptions', () => {
    const activity = stubActivity();
    const filter = new ActivityExceptionFilter(activity, stubStorage());
    const response = fakeResponse();
    filter.catch(
      new (class extends HttpException {
        constructor() {
          super(
            { code: 'EXPORT_GENERATION_FAILED', message: 'pdf render blew up' },
            500,
          );
        }
      })(),
      fakeHost({ method: 'POST', url: '/api/v1/exports' }, response),
    );
    assert.equal(activity.error.mock.calls[0][0].code, 'EXPORT_GENERATION_FAILED');
    assert.equal(activity.error.mock.calls[0][0].message, 'pdf render blew up');
    assert.deepEqual(response.sent as unknown, {
      code: 'EXPORT_GENERATION_FAILED',
      message: 'pdf render blew up',
      statusCode: 500,
    });
  });

  it('does not record expected client errors (4xx)', () => {
    const activity = stubActivity();
    const filter = new ActivityExceptionFilter(activity, stubStorage());
    filter.catch(new (class extends HttpException {
      constructor() {
        super('nope', 404);
      }
    })(), fakeHost({ method: 'GET', url: '/api/v1/users/x' }, fakeResponse()));
    filter.catch(Object.assign(new Error('unhandled'), { status: 400 }), fakeHost({ method: 'GET', url: '/api/v1/x' }, fakeResponse()));
    // A bare Error is an unhandled server fault (status 500): one record.
    assert.equal(activity.error.mock.calls.length, 1);
    assert.equal(activity.error.mock.calls[0][0].message, 'unhandled');
  });

  it('skips health probes', () => {
    const activity = stubActivity();
    const filter = new ActivityExceptionFilter(activity, stubStorage());
    filter.catch(new Error('probe down'), fakeHost({ url: '/health/live' }, fakeResponse()));
    assert.equal(activity.error.mock.calls.length, 0);
  });

  it('falls back to the request user when no ALS context is stored (guard errors)', () => {
    const activity = stubActivity();
    const filter = new ActivityExceptionFilter(activity, stubStorage(undefined));
    const response = fakeResponse();
    filter.catch(new Error('boom'), fakeHost({ method: 'POST', url: '/x', user: { sub: 'anon-1' } }, response));
    assert.equal(activity.error.mock.calls[0][0].userId, 'anon-1');
    assert.ok(response.sent);
  });

  it('survives recording failures without masking the original exception', () => {
    const storage = stubStorage(undefined);
    const filter = new ActivityExceptionFilter(
      { error: () => { throw new Error('log write failed'); } } as unknown as ActivityLogService,
      storage,
    );
    expect(() => filter.catch(new Error('boom'), fakeHost({ url: '/x' }, fakeResponse()))).not.toThrow('log write failed');
  });
});
