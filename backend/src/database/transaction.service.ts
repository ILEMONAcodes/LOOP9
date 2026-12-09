import { Inject, Injectable, Optional } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Pool, PoolClient } from 'pg';
import {
  RequestContext,
  RequestContextStorage,
} from '../common/context/request-context.storage.js';
import { DATABASE_POOL } from './database.constants.js';
import { ASSUME_TENANT_ROLE_SQL } from './tenant-scope.js';

@Injectable()
export class TransactionService {
  private readonly activeTransaction = new AsyncLocalStorage<PoolClient>();

  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    @Optional() private readonly contexts?: RequestContextStorage,
  ) {}

  executeWithClient<T>(trx: PoolClient, work: (trx: PoolClient) => Promise<T>): Promise<T> {
    const active = this.activeTransaction.getStore();
    if (active && active !== trx) {
      throw new Error('Cannot join a different active database transaction');
    }
    return this.activeTransaction.run(trx, () => work(trx));
  }

  /** Clears the bypass and pins later statements in this transaction to one company. */
  async activateOrganization(client: PoolClient, organizationId: string): Promise<void> {
    await client.query(`SELECT set_config('app.tenant_scope', '', true)`);
    await client.query(`SELECT set_config('app.organization_id', $1, true)`, [organizationId]);
  }

  async executeTransaction<T>(
    work: (trx: PoolClient) => Promise<T>,
    options?: { unscoped?: boolean },
  ): Promise<T> {
    const active = this.activeTransaction.getStore();
    // Nested domain-service calls join the outer transaction instead of checking out another client.
    if (active) return this.executeWithClient(active, work);

    const trx = await this.pool.connect();
    let started = false;
    // A fatal PostgreSQL connection error is otherwise emitted as an
    // unhandled Client event and terminates the Node process. The pending
    // query/transaction will still reject and follow the normal rollback path.
    const onClientError = (error: Error) => {
      console.error('[database] transaction client error', error);
    };
    // Real pg clients are EventEmitters. Lightweight test doubles may only
    // implement the PoolClient query/release surface.
    const supportsClientEvents =
      typeof trx.on === 'function' && typeof trx.removeListener === 'function';
    if (supportsClientEvents) trx.on('error', onClientError);

    try {
      await trx.query('BEGIN');
      started = true;
      await trx.query(ASSUME_TENANT_ROLE_SQL);
      if (options?.unscoped) {
        await trx.query(`SELECT set_config('app.tenant_scope', 'all', true)`);
        await trx.query(`SELECT set_config('app.organization_id', '', true)`);
      } else {
        const organizationId = this.contexts?.get()?.organizationId;
        if (organizationId) await this.activateOrganization(trx, organizationId);
      }
      const result = await this.activeTransaction.run(trx, () => work(trx));
      await trx.query('COMMIT');
      started = false;
      return result;
    } catch (error) {
      if (started) await trx.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      if (supportsClientEvents) trx.removeListener('error', onClientError);
      trx.release();
    }
  }

  /** Runs work once per company, with that company on the request and the transaction. */
  async forEachOrganization<T>(work: (organizationId: string) => Promise<T>): Promise<T[]> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT id FROM organizations ORDER BY created_at`,
    );
    const results: T[] = [];
    for (const row of rows) {
      results.push(await this.withOrganization(row.id, () => work(row.id)));
    }
    return results;
  }

  async withOrganization<T>(
    organizationId: string,
    work: (trx: PoolClient) => Promise<T>,
  ): Promise<T> {
    const current = this.contexts?.get();
    const next: RequestContext = {
      userId: current?.userId ?? 'system',
      role: current?.role ?? 'system',
      requestId: current?.requestId,
      ip: current?.ip,
      organizationId,
    };
    if (!this.contexts) return this.executeTransaction(work);
    return this.contexts.run(next, () => this.executeTransaction(work));
  }
}
