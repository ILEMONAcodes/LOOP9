import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { MaterialsService } from './materials.service.js';
import type { PoolClient } from 'pg';

/**
 * Catalog management (plan P2 wiring): owners/managers manage materials and
 * stock; technicians get FORBIDDEN; SKU conflicts map to MATERIAL_SKU_IN_USE;
 * version-guarded updates reject stale writes with VERSION_CONFLICT; negative
 * adjustmentsbelow zero are rejected without a write.
 */

type Ctx = { userId: string; role: string };

const OWNER: Ctx = { userId: 'owner-1', role: 'owner' };
const TECH: Ctx = { userId: 'tech-1', role: 'technician' };

const MATERIAL = {
  id: 'm-1', sku: 'AC-1', name: 'Air filter', category: 'spare', unit: 'pcs',
  available_quantity: '10.000', unit_price: '19.90', version: 3, deleted_at: null,
};

function makePool() {
  const calls: { sql: string; params: unknown[] }[] = [];
  const state = {
    materialRow: { ...MATERIAL } as Record<string, any>,
    skuConflict: null as string | null, // next INSERT/UPDATE with a sku column raises 23505
  };
  const pool = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params: params ?? [] });
      if (/INSERT INTO audit_log/.test(sql)) return { rows: [] };
      if (/INSERT INTO materials/.test(sql)) {
        if (state.skuConflict) throw Object.assign(new Error('unik'), { code: '23505' });
        state.materialRow = {
          ...state.materialRow,
          sku: params![0], name: params![1], category: params![2], unit: params![3],
          available_quantity: String(params![4] ?? 0), unit_price: params![5] ?? null, version: 1,
        };
        return { rows: [{ ...state.materialRow }] };
      }
      if (/UPDATE materials SET deleted_at = now\(\)/.test(sql)) {
        if (!state.materialRow || !state.materialRow.id || state.materialRow.deleted_at) return { rows: [] };
        state.materialRow = { ...state.materialRow, deleted_at: new Date() };
        return { rows: [{ id: state.materialRow.id }] };
      }
      if (/UPDATE materials SET deleted_at = NULL/.test(sql)) {
        if (state.skuConflict) throw Object.assign(new Error('unik'), { code: '23505' });
        state.materialRow = { ...state.materialRow, deleted_at: null };
        state.materialRow.iteration = 1;
        return { rows: [{ ...state.materialRow }] };
      }
      return { rows: [] };
    }),
    calls,
    state,
  };
  return pool;
}

function serviceForTx(client: any) {
  const tx = {
    executeTransaction: vi.fn(async (fn: (c: PoolClient) => Promise<any>) => fn(client)),
  };
  return { svc: new MaterialsService({} as any, tx as any), tx };
}

function serviceForPool(pool: ReturnType<typeof makePool>) {
  return new MaterialsService(pool as any, { executeTransaction: vi.fn() } as any);
}

let pool: ReturnType<typeof makePool>;

beforeEach(() => {
  pool = makePool();
});

describe('MaterialsService catalog management', () => {
  it('technician is FORBIDDEN on catalog writes', async () => {
    const svc = serviceForPool(pool);
    await expect(svc.create(TECH, {
      sku: 'X-1', name: 'n', category: 'c', unit: 'pcs',
    })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('creates a material with opening stock and logs an audit entry', async () => {
    const svc = serviceForPool(pool);
    const row = await svc.create(OWNER, {
      sku: 'NEW-1', name: 'Grease', category: 'consumable', unit: 'kg',
      availableQuantity: 5, unitPrice: 9.99,
    });
    expect(row.sku).toBe('NEW-1');
    expect(String(row.available_quantity)).toBe('5');
    expect(row.version).toBe(1);
    const audit = pool.calls.find((c) => /INSERT INTO audit_log/.test(c.sql));
    expect(audit).toBeDefined();
  });

  it('maps a duplicate SKU to 409 MATERIAL_SKU_IN_USE', async () => {
    const svc = serviceForPool(pool);
    pool.state.skuConflict = 'AC-1';
    await expect(svc.create(OWNER, {
      sku: 'AC-1', name: 'dup', category: 'c', unit: 'pcs',
    })).rejects.toMatchObject({
      response: { code: 'MATERIAL_SKU_IN_USE' },
    });
  });

  it('updates with matching version and bumps it', async () => {
    const client = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        pool.calls.push({ sql, params: params ?? [] });
        if (/SELECT id, sku, name/.test(sql) && /FOR UPDATE/.test(sql)) {
          return { rows: [{ ...pool.state.materialRow }] };
        }
        if (/UPDATE materials/.test(sql)) {
          pool.state.materialRow = {
            ...pool.state.materialRow,
            name: params![2], unit_price: params![5], version: pool.state.materialRow.version + 1,
          };
          return { rows: [{ ...pool.state.materialRow }] };
        }
        if (/INSERT INTO audit_log/.test(sql)) return { rows: [] };
        return { rows: [] };
      }),
    } as any;
    const { svc } = serviceForTx(client);
    const row = await svc.update(OWNER, 'm-1', {
      name: 'Air filter +', unitPrice: 21.5, version: 3,
    });
    expect(row.name).toBe('Air filter +');
    expect(Number(row.version)).toBe(4);
  });

  it('rejects a stale version with 409 VERSION_CONFLICT (no write)', async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (/FOR UPDATE/.test(sql)) return { rows: [{ ...pool.state.materialRow }] };
        return { rows: [] };
      }),
    } as any;
    const { svc } = serviceForTx(client);
    await expect(svc.update(OWNER, 'm-1', {
      name: 'x', version: 2,
    })).rejects.toMatchObject({
      response: { code: 'VERSION_CONFLICT' },
    });
    const write = pool.calls.find((c) => /UPDATE materials/.test(c.sql));
    expect(write).toBeUndefined();
  });

  it('adjustStock restocks and clamps at zero via MATERIAL_STOCK_NEGATIVE', async () => {
    const client = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        if (/FOR UPDATE/.test(sql)) return { rows: [{ ...pool.state.materialRow }] };
        if (/UPDATE materials/.test(sql)) {
          const newQty = Number(pool.state.materialRow.available_quantity) + Number(params![1]);
          pool.state.materialRow = {
            ...pool.state.materialRow,
            available_quantity: String(newQty),
            version: pool.state.materialRow.version + 1,
          };
          return { rows: [{ ...pool.state.materialRow }] };
        }
        if (/INSERT INTO audit_log/.test(sql)) return { rows: [] };
        return { rows: [] };
      }),
    } as any;
    const { svc } = serviceForTx(client);
    const row = await svc.adjustStock(OWNER, 'm-1', { delta: 5, note: 'delivery' });
    expect(String(row.available_quantity)).toBe('15');

    await expect(svc.adjustStock(OWNER, 'm-1', { delta: -100 }))
      .rejects.toMatchObject({ response: { code: 'MATERIAL_STOCK_NEGATIVE' } });
  });

  it('archives and restores', async () => {
    const svc = serviceForPool(pool);
    const done = await svc.archive(OWNER, 'm-1');
    expect(done).toEqual({ id: 'm-1', archived: true });

    const restored = await svc.restore(OWNER, 'm-1');
    expect(restored.id).toBe('m-1');
  });

  it('archive of a missing/archived material 404s', async () => {
    const svc = serviceForPool(pool);
    pool.state.materialRow = { ...pool.state.materialRow, deleted_at: new Date() };
    await expect(svc.archive(OWNER, 'm-1')).rejects.toBeInstanceOf(NotFoundException);
  });
});
