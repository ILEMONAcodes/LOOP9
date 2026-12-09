import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MaterialsService } from './materials.service.js';
import type { PoolClient } from 'pg';

/**
 * plan.md §3 T5 — Materials inventory safeguard:
 *  - Manual entries insert a consumption row ONLY; no `UPDATE materials` may run
 *    (stock + version unchanged).
 *  - Catalog entries keep stock decrement, version+1, MATERIAL_STOCK_CONFLICT and
 *    clientRequestId idempotency exactly as before (existing behavior, re-asserted).
 */

type Ctx = { userId: string; role: string };

const TECH: Ctx = { userId: 'tech-1', role: 'technician' };

const MATERIAL = {
  id: 'm-1', sku: 'AC-1', name: 'Air filter', category: 'spare', unit: 'pcs',
  available_quantity: '10.000', unit_price: '19.90', version: 3,
};

function makeClient() {
  const state = {
    material: { rows: [{ ...MATERIAL, ...{ ...{} } }] },
    consumptionInserts: [] as any[],
  };
  const client = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      if (/SELECT \* FROM materials/.test(sql)) return { rows: state.material.rows };
      if (/SELECT 1 FROM tasks/.test(sql)) return { rows: [{ '?column?': 1 }] };
      if (/SELECT t\.id, t\.project_id/.test(sql)) {
        return { rows: [{ id: 'task-1', project_id: 'proj-1', assignee_id: TECH.userId }] };
      }
      if (/INSERT INTO material_consumptions/.test(sql)) {
        // Manual insert params: [clientRequestId, manualName, manualUnit, taskId,
        // projectId, userId, quantity, unit, note]; catalog insert params: [clientRequestId,
        // materialId, taskId, projectId, userId, quantity, unit, note].
        const p = params ?? [];
        const isManual = /manual_name/.test(sql);
        const row = isManual
          ? {
              id: `c-${state.consumptionInserts.length + 1}`,
              material_id: null,
              manual_name: p[1] ?? null,
              manual_unit: p[2] ?? null,
              task_id: p[3] ?? null,
              project_id: p[4] ?? null,
              user_id: p[5] ?? null,
              quantity: p[6] ?? null,
              unit: p[7] ?? null,
              note: p[8] ?? null,
            }
          : {
              id: `c-${state.consumptionInserts.length + 1}`,
              material_id: p[1] ?? null,
              manual_name: null,
              manual_unit: null,
              task_id: p[2] ?? null,
              project_id: p[3] ?? null,
              user_id: p[4] ?? null,
              quantity: p[5] ?? null,
              unit: p[6] ?? null,
              note: p[7] ?? null,
            };
        state.consumptionInserts.push(row);
        return { rows: [row] };
      }
      if (/INSERT INTO audit_log/.test(sql)) return { rows: [] };
      return { rows: [] };
    }),
    state,
  } as unknown as { query: any; state: typeof state } & PoolClient;
  return client;
}

function service(client: PoolClient) {
  const tx = {
    executeTransaction: vi.fn(async (fn: (c: PoolClient) => Promise<any>) => fn(client)),
  };
  return {
    svc: new MaterialsService({} as any, tx as any),
    tx,
  };
}

let client: ReturnType<typeof makeClient>;

beforeEach(() => {
  client = makeClient();
});

describe('MaterialsService.consume — manual branch (plan.md decision 4, T5)', () => {
  it('accepts manual entry WITHOUT taskId/projectId and never touches materials', async () => {
    const { svc } = service(client);
    const row = await svc.consume(TECH, {
      manualName: 'Grease cartridge',
      unit: 'pcs',
      quantity: 2,
    });
    expect(row.manual_name).toBe('Grease cartridge');
    expect(row.material_id).toBeNull();
    // The exact safeguard: no UPDATE materials statement executes.
    expect(client.query.mock.calls.filter((c: any[]) => /UPDATE materials SET/.test(c[0]))).toHaveLength(0);
  });

  it('requires a unit for manual entries', async () => {
    const { svc } = service(client);
    await expect(
      svc.consume(TECH, { manualName: 'Rope', quantity: 1 } as any),
    ).rejects.toMatchObject({ status: 400, response: { code: 'MATERIAL_UNIT_REQUIRED' } });
    // rolled back inside tx semantics: no insert attempted
    expect(client.query.mock.calls.filter((c: any[]) => /INSERT INTO material_consumptions/.test(c[0]))).toHaveLength(0);
  });

  it('rejects providing both materialId and manualName (422-style BAD_REQUEST)', async () => {
    const { svc } = service(client);
    await expect(
      svc.consume(TECH, {
        materialId: 'm-1', manualName: 'X', quantity: 1, taskId: 'task-1',
      } as any),
    ).rejects.toMatchObject({ response: { code: 'MATERIAL_ITEM_AMBIGUOUS' } });
  });

  it('keeps PROJECT_NOT_ASSIGNED for technicians when a project is attributed to a manual entry', async () => {
    // No task assignment row for this user.
    client.query.mockImplementation(async (sql: string) => {
      if (/SELECT 1 FROM tasks/.test(sql)) return { rows: [] };
      if (/INSERT INTO audit_log/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
    const { svc } = service(client);
    await expect(
      svc.consume(TECH, { manualName: 'X', unit: 'm', quantity: 1, projectId: 'proj-1' } as any),
    ).rejects.toMatchObject({ response: { code: 'PROJECT_NOT_ASSIGNED' } });
  });
});

describe('MaterialsService.consume — catalog branch invariance (plan.md §1 decision 4, T5)', () => {
  it('decrements stock, bumps version and records catalog consumption (unchanged behavior)', async () => {
    const { svc, tx } = service(client);
    const row = await svc.consume(TECH, { materialId: 'm-1', quantity: 2, taskId: 'task-1' });
    expect(row.material_id).toBe('m-1');
    const updates = client.query.mock.calls.filter(
      (c: any[]) => /UPDATE materials SET available_quantity/.test(c[0]),
    );
    expect(updates).toHaveLength(1);
    expect(updates[0][1][0]).toBe(2); // params: [quantity, materialId]
    expect(updates[0][1][1]).toBe('m-1');
    expect(String(updates[0][0])).toMatch(/version = version \+ 1/);
    expect(tx.executeTransaction).toHaveBeenCalledOnce();
  });

  it('rejects over-consumption with MATERIAL_STOCK_CONFLICT before any write', async () => {
    client.state.material.rows[0].available_quantity = '1.000';
    const { svc } = service(client);
    await expect(
      svc.consume(TECH, { materialId: 'm-1', quantity: 5, projectId: 'proj-1' } as any),
    ).rejects.toMatchObject({ response: { code: 'MATERIAL_STOCK_CONFLICT' } });
    expect(client.query.mock.calls.filter((c: any[]) => /UPDATE materials SET/.test(c[0]))).toHaveLength(0);
    expect(client.state.consumptionInserts).toHaveLength(0);
  });

  it('keeps clientRequestId idempotency (replay returns the original row)', async () => {
    const existing = { id: 'c-orig', material_id: 'm-1', quantity: '1' };
    client.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (/SELECT \* FROM material_consumptions WHERE client_request_id/.test(sql)) {
        return { rows: [existing] };
      }
      return { rows: [] };
    });
    const { svc } = service(client);
    const row = await svc.consume(TECH, {
      materialId: 'm-1', taskId: 'task-1', quantity: 1, clientRequestId: 'req-9',
    } as any);
    expect(row).toBe(existing);
    expect(client.query.mock.calls.filter((c: any[]) => /UPDATE materials SET/.test(c[0]))).toHaveLength(0);
  });
});
