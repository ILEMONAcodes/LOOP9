import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { TransactionService } from '../../database/transaction.service.js';
import type { ConsumeMaterialDto } from './dto/consume-material.dto.js';
import type { ListMaterialsDto } from './dto/list-materials.dto.js';
import type { CreateMaterialDto } from './dto/create-material.dto.js';
import type { UpdateMaterialDto } from './dto/update-material.dto.js';
import type { StockAdjustmentDto } from './dto/stock-adjustment.dto.js';
import type { MaterialContext, MaterialRecord } from './materials.types.js';

@Injectable()
export class MaterialsService {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool, private readonly tx: TransactionService) {}

  async list(dto: ListMaterialsDto) {
    const values: unknown[] = [];
    const archived = dto.archived === 'true';
    const where = [archived ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL'];
    if (dto.search) { values.push(`%${dto.search}%`); where.push(`(name ILIKE $${values.length} OR sku ILIKE $${values.length})`); }
    if (dto.category) { values.push(dto.category); where.push(`category = $${values.length}`); }
    if (dto.available === 'true') where.push('available_quantity > 0');
    const { rows } = await this.pool.query(`SELECT id, sku, name, category, unit, available_quantity, unit_price, version FROM materials WHERE ${where.join(' AND ')} ORDER BY name`, values);
    return rows;
  }

  async get(id: string) {
    const { rows } = await this.pool.query('SELECT id, sku, name, category, unit, available_quantity, unit_price, version FROM materials WHERE id = $1 AND deleted_at IS NULL', [id]);
    if (!rows[0]) throw new NotFoundException({ code: 'MATERIAL_NOT_FOUND' });
    return rows[0];
  }

  async consume(ctx: MaterialContext, dto: ConsumeMaterialDto) {
    if (!['owner', 'manager', 'technician'].includes(ctx.role)) throw new ForbiddenException({ code: 'FORBIDDEN' });

    // plan.md decision 4: materialId XOR manualName.
    if (!!dto.materialId === !!dto.manualName) {
      throw new BadRequestException({
        code: 'MATERIAL_ITEM_AMBIGUOUS',
        message: 'Provide exactly one of materialId (catalog) or manualName (manual entry)',
      });
    }
    const manual = !dto.materialId;

    // Material consumption is independent from projects and tasks. Existing
    // attribution columns remain optional for historical records.

    return this.tx.executeTransaction(async (client) => {
      if (dto.clientRequestId) { const existing = await client.query('SELECT * FROM material_consumptions WHERE client_request_id = $1', [dto.clientRequestId]); if (existing.rows[0]) return existing.rows[0]; }

      let materialUnit: string;
      let materialRow: MaterialRecord | undefined;
      if (manual) {
        if (!dto.unit || dto.unit.trim().length === 0) {
          throw new BadRequestException({ code: 'MATERIAL_UNIT_REQUIRED', message: 'Manual consumption requires a unit' });
        }
        materialUnit = dto.unit.trim();
      } else {
        const material = await client.query('SELECT * FROM materials WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [dto.materialId]);
        if (!material.rows[0]) throw new NotFoundException({ code: 'MATERIAL_NOT_FOUND' });
        materialRow = material.rows[0] as MaterialRecord;
        materialUnit = materialRow.unit;
        if (Number(materialRow.available_quantity) < dto.quantity) throw new ConflictException({ code: 'MATERIAL_STOCK_CONFLICT', message: 'Requested quantity exceeds available stock' });
      }

      if (dto.taskId) {
        const task = await client.query(`SELECT t.id, t.project_id, t.assignee_id FROM tasks t WHERE t.id = $1`, [dto.taskId]);
        if (!task.rows[0]) throw new NotFoundException({ code: 'TASK_NOT_FOUND' });
        if (ctx.role === 'technician' && task.rows[0].assignee_id !== ctx.userId) throw new ForbiddenException({ code: 'TASK_NOT_ASSIGNED' });
        if (dto.projectId && dto.projectId !== task.rows[0].project_id) throw new BadRequestException({ code: 'PROJECT_TASK_MISMATCH' });
        dto.projectId = dto.projectId || task.rows[0].project_id;
      }
      if (manual && !dto.taskId && dto.projectId && ctx.role === 'technician') {
        // Keep PROJECT_NOT_ASSIGNED when a project is attributed, per plan decision 4.
        const assignment = await client.query('SELECT 1 FROM tasks WHERE project_id = $1 AND assignee_id = $2 LIMIT 1', [dto.projectId, ctx.userId]);
        if (!assignment.rows[0]) throw new ForbiddenException({ code: 'PROJECT_NOT_ASSIGNED' });
      }

      let rows;
      if (manual) {
        // Manual entry: consumption row only — NO materials stock write (plan §1, decision 4).
        ({ rows } = await client.query(`INSERT INTO material_consumptions (client_request_id, manual_name, manual_unit, task_id, project_id, user_id, quantity, unit, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [dto.clientRequestId || null, dto.manualName!.trim(), materialUnit, dto.taskId || null, dto.projectId || null, ctx.userId, dto.quantity, materialUnit, dto.note || null]));
      } else {
        // Catalog entry: stock decrement + optimistic version bump (unchanged).
        await client.query('UPDATE materials SET available_quantity = available_quantity - $1, version = version + 1, updated_at = now() WHERE id = $2', [dto.quantity, dto.materialId]);
        ({ rows } = await client.query(`INSERT INTO material_consumptions (client_request_id, material_id, task_id, project_id, user_id, quantity, unit, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [dto.clientRequestId || null, dto.materialId, dto.taskId || null, dto.projectId || null, ctx.userId, dto.quantity, materialUnit, dto.note || null]));
      }
      await client.query(`INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, after) VALUES ($1,$2,'material.consumed','material_consumption',$3,$4::jsonb)`, [ctx.userId, ctx.role, rows[0].id, JSON.stringify({ materialId: dto.materialId ?? null, manualName: dto.manualName ?? null, quantity: dto.quantity })]);
      return rows[0];
    });
  }

  async listConsumption(ctx: MaterialContext, scope: { taskId?: string; projectId?: string }) {
    const values: unknown[] = ctx.role === 'technician' ? [ctx.userId] : []; const where = ctx.role === 'technician' ? ['mc.user_id = $1'] : ['1=1'];
    if (scope.taskId) { values.push(scope.taskId); where.push(`mc.task_id = $${values.length}`); }
    if (scope.projectId) { values.push(scope.projectId); where.push(`mc.project_id = $${values.length}`); }
    const { rows } = await this.pool.query(`SELECT mc.*, m.sku, COALESCE(m.name, mc.manual_name) AS name FROM material_consumptions mc LEFT JOIN materials m ON m.id = mc.material_id WHERE ${where.join(' AND ')} ORDER BY mc.created_at DESC`, values);
    return rows;
  }

  // ---------------------------------------------------------------------------
  // Catalog management (plan P2): the admin dashboard manages materials and
  // stock; technicians only ever see the read/consume surface above.
  // ---------------------------------------------------------------------------

  private assertManager(ctx: MaterialContext) {
    if (ctx.role !== 'owner' && ctx.role !== 'manager') {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only owners and managers can manage materials' });
    }
  }

  /** Map the unique-SKU violation to the admin-localized 409 (23505). */
  private static mapSkuConflict(code?: string): void {
    if (code === '23505') {
      throw new ConflictException({
        code: 'MATERIAL_SKU_IN_USE',
        message: 'Another material already uses this SKU',
      });
    }
  }

  async create(ctx: MaterialContext, dto: CreateMaterialDto): Promise<MaterialRecord> {
    this.assertManager(ctx);
    const { rows } = await this.pool
      .query<MaterialRecord>(
        `INSERT INTO materials (sku, name, category, unit, available_quantity, unit_price, version)
         VALUES ($1, $2, $3, $4, $5, $6, 1)
         RETURNING id, sku, name, category, unit, available_quantity, unit_price, version`,
        [
          dto.sku.trim(),
          dto.name.trim(),
          dto.category.trim(),
          dto.unit.trim(),
          dto.availableQuantity ?? 0,
          dto.unitPrice ?? null,
        ],
      )
      .catch((err: { code?: string }) => {
        MaterialsService.mapSkuConflict(err.code);
        throw err;
      });
    const material = rows[0];
    await this.audit(ctx, 'material.created', material.id, { sku: material.sku, name: material.name });
    return material;
  }

  async update(ctx: MaterialContext, id: string, dto: UpdateMaterialDto): Promise<MaterialRecord> {
    this.assertManager(ctx);
    return this.tx.executeTransaction(async (client) => {
      const current = await client.query<MaterialRecord & { deleted_at: Date | null }>(
        'SELECT id, sku, name, category, unit, available_quantity, unit_price, version, deleted_at FROM materials WHERE id = $1 FOR UPDATE',
        [id],
      );
      const material = current.rows[0];
      if (!material || material.deleted_at) throw new NotFoundException({ code: 'MATERIAL_NOT_FOUND' });
      if (material.version !== dto.version) {
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: 'Someone else changed this material in the meantime',
        });
      }

      const sku = (dto.sku ?? material.sku).trim();
      const { rows } = await client.query<MaterialRecord>(
        `UPDATE materials
         SET sku = $2, name = $3, category = $4, unit = $5, unit_price = $6, version = version + 1, updated_at = now()
         WHERE id = $1
         RETURNING id, sku, name, category, unit, available_quantity, unit_price, version`,
        [id, sku, (dto.name ?? material.name).trim(), dto.category ?? material.category, dto.unit ?? material.unit, dto.unitPrice === undefined ? material.unit_price : dto.unitPrice],
      ).catch((err: { code?: string }) => {
        MaterialsService.mapSkuConflict(err.code);
        throw err;
      });

      // Consumers holding older cached copies must refresh when the identity
      // fields change; quantity changes flow through consumption/adjustments.
      await this.audit(ctx, 'material.updated', id, {
        before: { sku: material.sku, name: material.name, category: material.category, unit: material.unit, unitPrice: material.unit_price },
        after: { sku: rows[0].sku, name: rows[0].name, category: rows[0].category, unit: rows[0].unit, unitPrice: rows[0].unit_price },
      }, client);
      return rows[0];
    });
  }

  /** Positive delta restocks, negative delta corrects after a count (clamped ≥ 0 by DB). */
  async adjustStock(ctx: MaterialContext, id: string, dto: StockAdjustmentDto): Promise<MaterialRecord> {
    this.assertManager(ctx);
    if (!Number.isFinite(dto.delta)) {
      throw new BadRequestException({ code: 'VALIDATION', message: 'Stock delta must be a number' });
    }
    return this.tx.executeTransaction(async (client) => {
      const current = await client.query<MaterialRecord & { deleted_at: Date | null }>(
        'SELECT id, sku, available_quantity, version, deleted_at FROM materials WHERE id = $1 FOR UPDATE',
        [id],
      );
      const material = current.rows[0];
      if (!material || material.deleted_at) throw new NotFoundException({ code: 'MATERIAL_NOT_FOUND' });

      if (Number(material.available_quantity) + dto.delta < 0) {
        throw new ConflictException({
          code: 'MATERIAL_STOCK_NEGATIVE',
          message: 'Stock cannot go below zero',
        });
      }

      const { rows } = await client.query<MaterialRecord>(
        `UPDATE materials
         SET available_quantity = available_quantity + $2, version = version + 1, updated_at = now()
         WHERE id = $1
         RETURNING id, sku, name, category, unit, available_quantity, unit_price, version`,
        [id, dto.delta],
      );

      await this.audit(ctx, 'material.stock_adjusted', id, {
        delta: dto.delta,
        note: dto.note ?? null,
        availableQuantity: Number(rows[0].available_quantity),
      }, client);
      return rows[0];
    });
  }

  /** Soft-delete (archive); consumptions keep their history through the FK. */
  async archive(ctx: MaterialContext, id: string): Promise<{ id: string; archived: true }> {
    this.assertManager(ctx);
    const { rows } = await this.pool.query<{ id: string }>(
      `UPDATE materials SET deleted_at = now(), updated_at = now()
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING id`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException({ code: 'MATERIAL_NOT_FOUND' });
    await this.audit(ctx, 'material.archived', id, {});
    return { id, archived: true };
  }

  async restore(ctx: MaterialContext, id: string): Promise<MaterialRecord> {
    this.assertManager(ctx);
    const { rows } = await this.pool
      .query<MaterialRecord>(
        `UPDATE materials SET deleted_at = NULL, updated_at = now()
         WHERE id = $1 AND deleted_at IS NOT NULL
         RETURNING id, sku, name, category, unit, available_quantity, unit_price, version`,
        [id],
      )
      .catch((err: { code?: string }) => {
        MaterialsService.mapSkuConflict(err.code);
        throw err;
      });
    if (!rows[0]) throw new NotFoundException({ code: 'MATERIAL_NOT_FOUND' });
    await this.audit(ctx, 'material.restored', id, {});
    return rows[0];
  }

  private async audit(ctx: MaterialContext, action: string, entityId: string, info: unknown, client?: PoolClient) {
    const q = client ?? this.pool;
    await q.query(
      `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, after)
       VALUES ($1, $2, $3, 'material', $4, $5::jsonb)`,
      [ctx.userId, ctx.role, action, entityId, JSON.stringify(info)],
    );
  }
}
