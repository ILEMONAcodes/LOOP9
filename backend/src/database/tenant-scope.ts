import type { Pool, QueryResult } from 'pg';
import type { RequestContextStorage } from '../common/context/request-context.storage.js';

/** The database owner bypasses row security. Transactions assume this role instead. */
export const ASSUME_TENANT_ROLE_SQL = 'SET LOCAL ROLE app_tenant';

/** Matches the caller's organization. An unset session variable matches nothing. */
export function organizationPredicate(column = 'organization_id'): string {
  return `${column} = NULLIF(current_setting('app.organization_id', true), '')::uuid`;
}

/**
 * Applies the request organization to pooled autocommit queries.
 * The setting is transaction-local, so a returned client cannot leak it.
 * `pool.connect()` is left alone; callers that hold a client set the scope themselves.
 */
export function bindPoolToRequestOrganization(pool: Pool, contexts: RequestContextStorage): Pool {
  const original = pool.query.bind(pool) as Pool['query'];
  const wrapped = async (queryText: unknown, values?: unknown): Promise<QueryResult> => {
    const organizationId = contexts.get()?.organizationId;
    if (!organizationId || typeof queryText !== 'string') {
      return original(queryText as never, values as never);
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(ASSUME_TENANT_ROLE_SQL);
      await client.query(`SELECT set_config('app.tenant_scope', '', true)`);
      await client.query(`SELECT set_config('app.organization_id', $1, true)`, [organizationId]);
      const result = await client.query(queryText, values as never[]);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  };
  pool.query = wrapped as Pool['query'];
  return pool;
}
