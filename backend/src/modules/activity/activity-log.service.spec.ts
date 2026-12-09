import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { ActivityLogService } from './activity-log.service.js';

type Query = { text: string; values: unknown[] };

function stubPool(): { query: (text: string, values: unknown[]) => Promise<unknown>; queries: Query[] } {
  const queries: Query[] = [];
  return {
    queries,
    query: async (text: string, values: unknown[]) => {
      queries.push({ text, values });
      return { rowCount: 1 };
    },
  };
}

/** Resolve the fire-and-forget write promise. */
async function flush(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
  await new Promise<void>((resolve) => setImmediate(resolve));
}

describe('ActivityLogService write', () => {  it('suppreses identical (kind, code, message) entries within the window', async () => {
    const pool = stubPool();
    const service = Object.create(ActivityLogService.prototype) as ActivityLogService;
    (service as unknown as { pool: typeof pool }).pool = pool;

    service.error({ code: 'EXPORT_FAILED', message: 'export failed', context: { attempt: 1 } });
    service.error({ code: 'EXPORT_FAILED', message: 'export failed', context: { attempt: 2 } });
    service.error({ code: 'EXPORT_FAILED', message: 'export failed DIFFERENT', context: { attempt: 3 } });
    await flush();

    // One suppressed insert, one written, one honest different-message insert.
    assert.equal(pool.queries.length, 3);
    for (const q of pool.queries) {
      assert.match(q.text, /WITH repeat AS/);
      assert.match(q.text, /WHERE NOT EXISTS \(SELECT 1 FROM repeat\)/);
    }
    assert.deepEqual(pool.queries[0].values.slice(0, 3), ['error', 'EXPORT_FAILED', 'export failed']);
  });

  it('normalizes non-uuid request ids out of the insert', async () => {
    const pool = stubPool();
    const service = Object.create(ActivityLogService.prototype) as ActivityLogService;
    (service as unknown as { pool: typeof pool }).pool = pool;

    service.error({ code: 'X', message: 'm', requestId: 'garbage-' + 'x'.repeat(60) });
    await flush();

    const [kind, code, , , , , , , requestId] = pool.queries[0].values;
    assert.deepEqual([kind, code, requestId], ['error', 'X', null]);
  });

  it('truncates oversized stacks instead of failing the insert', async () => {
    const pool = stubPool();
    const service = Object.create(ActivityLogService.prototype) as ActivityLogService;
    (service as unknown as { pool: typeof pool }).pool = pool;

    service.error({ code: 'X', message: 'm', stack: 's'.repeat(20_000) });
    await flush();

    assert.ok((pool.queries[0].values.at(3) as string).length <= 8_000);
  });
});
