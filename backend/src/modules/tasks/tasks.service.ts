import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { TransactionService } from '../../database/transaction.service.js';
import { ClockService } from '../../common/services/clock.service.js';
import { ChatGateway } from '../chat/chat.gateway.js';
import type { CreateChecklistItemDto, CreateTaskDto } from './dto/create-task.dto.js';
import type { UpdateTaskDto } from './dto/update-task.dto.js';
import type { ListTasksDto } from './dto/list-tasks.dto.js';
import type {
  ChangeTaskStatusCommand,
  TaskChecklistItemRecord,
  TaskContext,
  TaskEventRecord,
  TaskRecord,
  TaskStatus,
  TaskWithDetails,
  ToggleChecklistCommand,
} from './tasks.types.js';

const ALLOWED_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  open: ['in_progress', 'cancelled'],
  in_progress: ['open', 'done', 'cancelled'],
  done: ['in_progress'],
  cancelled: [],
};

const TECHNICIAN_ALLOWED_TARGETS: Record<TaskStatus, TaskStatus[]> = {
  open: ['in_progress'],
  in_progress: ['open', 'done'],
  done: [],
  cancelled: [],
};

@Injectable()
export class TasksService {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly transactions: TransactionService,
    private readonly clock: ClockService,
    @Optional() private readonly chatGateway?: ChatGateway,
  ) {}

  private isManager(role: string): boolean {
    return role === 'owner' || role === 'manager';
  }

  private async writeAudit(
    client: PoolClient,
    ctx: TaskContext,
    action: string,
    entityId: string,
    before: unknown,
    after: unknown,
  ): Promise<void> {
    await client.query(
      `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, before, after)
       VALUES ($1, $2, $3, 'task', $4, $5::jsonb, $6::jsonb)`,
      [
        ctx.userId,
        ctx.role,
        action,
        entityId,
        before ? JSON.stringify(before) : null,
        after ? JSON.stringify(after) : null,
      ],
    );
  }

  private async writeOutbox(
    client: PoolClient,
    eventType: string,
    aggregateId: string,
    aggregateSeq: number,
    payload: Record<string, unknown>,
    ctx: TaskContext,
  ): Promise<void> {
    // ARCHITECTURE.md §5/§7: events caused by a sync operation carry
    // source='sync' and causation_id=op_id; every other caller stays 'api'.
    const source = ctx.source ?? 'api';
    const causationId = ctx.source === 'sync' ? (ctx.causationId ?? null) : null;
    await client.query(
      `INSERT INTO outbox_events (
         event_type, aggregate_type, aggregate_id, aggregate_seq, actor_id, actor_role, payload, source, causation_id
       )
       VALUES ($1, 'task', $2, $3, $4, $5, $6::jsonb, $7, $8::uuid)`,
      [eventType, aggregateId, aggregateSeq, ctx.userId, ctx.role, JSON.stringify(payload), source, causationId],
    );
  }

  async createTask(ctx: TaskContext, dto: CreateTaskDto): Promise<TaskWithDetails> {
    if (!this.isManager(ctx.role)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only managers can create tasks' });
    }

    const result = await this.transactions.executeTransaction(async (client) => {
      // 1. Validate project exists and is active
      const { rows: projRows } = await client.query<{ id: string; status: string }>(
        `SELECT id, status FROM projects WHERE id = $1 AND deleted_at IS NULL`,
        [dto.projectId],
      );
      if (!projRows[0]) {
        throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found' });
      }

      // 2. Validate assignee exists if provided
      if (dto.assigneeId) {
        const { rows: userRows } = await client.query<{ id: string }>(
          `SELECT id FROM users WHERE id = $1 AND status = 'active' AND deleted_at IS NULL`,
          [dto.assigneeId],
        );
        if (!userRows[0]) {
          throw new NotFoundException({ code: 'ASSIGNEE_NOT_FOUND', message: 'Assignee not found or inactive' });
        }
      }

      // 3. Insert task
      const { rows: taskRows } = await client.query<TaskRecord>(
        `INSERT INTO tasks (
           project_id, title, description, priority, status, assignee_id, due_date, access_instructions, created_by
         )
         VALUES ($1, $2, $3, $4, 'open', $5, $6, $7, $8)
         RETURNING *`,
        [
          dto.projectId,
          dto.title.trim(),
          dto.description ?? null,
          dto.priority ?? 'normal',
          dto.assigneeId ?? null,
          dto.dueDate ?? null,
          dto.accessInstructions ?? null,
          ctx.userId,
        ],
      );
      const task = taskRows[0];

      // 4. Insert checklist items if provided
      const checklistItems: TaskChecklistItemRecord[] = [];
      if (dto.checklist && dto.checklist.length > 0) {
        for (let i = 0; i < dto.checklist.length; i++) {
          const item = dto.checklist[i];
          const pos = item.position !== undefined ? item.position : i;
          const { rows: itemRows } = await client.query<TaskChecklistItemRecord>(
            `INSERT INTO task_checklist_items (task_id, position, label)
             VALUES ($1, $2, $3)
             RETURNING *`,
            [task.id, pos, item.label.trim()],
          );
          checklistItems.push(itemRows[0]);
        }
      }

      // 5. Audit & Outbox
      await this.writeAudit(client, ctx, 'task.created', task.id, null, task);

      if (task.assignee_id) {
        await this.writeOutbox(
          client,
          'task.assigned',
          task.id,
          task.version,
          {
            taskId: task.id,
            assigneeId: task.assignee_id,
            title: task.title,
            projectId: task.project_id,
          },
          ctx,
        );
      }

      return { ...task, checklist: checklistItems };
    });
    if (result.assignee_id) await this.chatGateway?.syncProjectRooms(result.assignee_id, result.project_id);
    return result;
  }

  async listTasks(
    ctx: TaskContext,
    query: ListTasksDto,
  ): Promise<{ items: TaskWithDetails[]; nextCursor: string | null; hasMore: boolean }> {
    const limit = query.limit ?? 20;
    const params: unknown[] = [];
    const where: string[] = ['true'];

    // RBAC: technicians can only see their own assigned tasks
    if (!this.isManager(ctx.role)) {
      params.push(ctx.userId);
      where.push(`t.assignee_id = $${params.length}`);
    } else if (query.assigneeId) {
      params.push(query.assigneeId);
      where.push(`t.assignee_id = $${params.length}`);
    }

    if (query.projectId) {
      params.push(query.projectId);
      where.push(`t.project_id = $${params.length}`);
    }

    if (query.status) {
      params.push(query.status);
      where.push(`t.status = $${params.length}`);
    }

    if (query.priority) {
      params.push(query.priority);
      where.push(`t.priority = $${params.length}`);
    }

    if (query.cursor) {
      try {
        const decoded = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')) as {
          at: string;
          id: string;
        };
        if (!decoded.at || !decoded.id) throw new Error();
        params.push(decoded.at, decoded.id);
        where.push(`(t.created_at, t.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
      } catch {
        throw new ConflictException({ code: 'INVALID_CURSOR', message: 'Cursor is malformed' });
      }
    }

    params.push(limit + 1);
    const { rows: taskRows } = await this.pool.query<TaskRecord>(
      `SELECT t.*
       FROM tasks t
       WHERE ${where.join(' AND ')}
       ORDER BY t.created_at DESC, t.id DESC
       LIMIT $${params.length}`,
      params,
    );

    const hasMore = taskRows.length > limit;
    const tasks = taskRows.slice(0, limit);

    if (tasks.length === 0) {
      return { items: [], nextCursor: null, hasMore: false };
    }

    // Fetch checklist items for returned tasks
    const taskIds = tasks.map((t) => t.id);
    const { rows: checklistRows } = await this.pool.query<TaskChecklistItemRecord>(
      `SELECT * FROM task_checklist_items
       WHERE task_id = ANY($1::uuid[])
       ORDER BY task_id, position ASC`,
      [taskIds],
    );

    const checklistMap = new Map<string, TaskChecklistItemRecord[]>();
    for (const item of checklistRows) {
      const list = checklistMap.get(item.task_id) ?? [];
      list.push(item);
      checklistMap.set(item.task_id, list);
    }

    const items: TaskWithDetails[] = tasks.map((t) => ({
      ...t,
      checklist: checklistMap.get(t.id) ?? [],
    }));

    let nextCursor: string | null = null;
    if (hasMore && items.length > 0) {
      const last = items[items.length - 1];
      nextCursor = Buffer.from(
        JSON.stringify({ at: last.created_at.toISOString(), id: last.id }),
      ).toString('base64url');
    }

    return { items, nextCursor, hasMore };
  }

  async getMyTasks(ctx: TaskContext): Promise<TaskWithDetails[]> {
    const { rows: tasks } = await this.pool.query<TaskRecord>(
      `SELECT * FROM tasks
       WHERE assignee_id = $1
       ORDER BY
         CASE status
           WHEN 'in_progress' THEN 1
           WHEN 'open' THEN 2
           WHEN 'done' THEN 3
           WHEN 'cancelled' THEN 4
         END,
         due_date ASC NULLS LAST,
         created_at DESC`,
      [ctx.userId],
    );

    if (tasks.length === 0) return [];

    const taskIds = tasks.map((t) => t.id);
    const { rows: checklistRows } = await this.pool.query<TaskChecklistItemRecord>(
      `SELECT * FROM task_checklist_items
       WHERE task_id = ANY($1::uuid[])
       ORDER BY task_id, position ASC`,
      [taskIds],
    );

    const checklistMap = new Map<string, TaskChecklistItemRecord[]>();
    for (const item of checklistRows) {
      const list = checklistMap.get(item.task_id) ?? [];
      list.push(item);
      checklistMap.set(item.task_id, list);
    }

    return tasks.map((t) => ({
      ...t,
      checklist: checklistMap.get(t.id) ?? [],
    }));
  }

  async getTask(ctx: TaskContext, taskId: string): Promise<TaskWithDetails> {
    const { rows } = await this.pool.query<TaskRecord>(
      `SELECT * FROM tasks WHERE id = $1`,
      [taskId],
    );
    const task = rows[0];

    // Per Architecture §9: hide existence (404) if technician is not the assignee
    if (!task || (!this.isManager(ctx.role) && task.assignee_id !== ctx.userId)) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found' });
    }

    const { rows: checklist } = await this.pool.query<TaskChecklistItemRecord>(
      `SELECT * FROM task_checklist_items WHERE task_id = $1 ORDER BY position ASC`,
      [taskId],
    );

    const { rows: events } = await this.pool.query<TaskEventRecord>(
      `SELECT * FROM task_events WHERE task_id = $1 ORDER BY at DESC`,
      [taskId],
    );

    return { ...task, checklist, events };
  }

  async updateTask(
    ctx: TaskContext,
    taskId: string,
    dto: UpdateTaskDto,
  ): Promise<TaskWithDetails> {
    if (!this.isManager(ctx.role)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only managers can update task details' });
    }

    return this.transactions.executeTransaction(async (client) => {
      const { rows } = await client.query<TaskRecord>(
        `SELECT * FROM tasks WHERE id = $1 FOR UPDATE`,
        [taskId],
      );
      const current = rows[0];
      if (!current) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found' });
      }

      // Optimistic locking check
      if (dto.expectedVersion !== undefined && current.version !== dto.expectedVersion) {
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: `Task version conflict: expected ${dto.expectedVersion}, got ${current.version}`,
        });
      }

      const updatedTitle = dto.title !== undefined ? dto.title.trim() : current.title;
      const updatedDescription = dto.description !== undefined ? dto.description : current.description;
      const updatedPriority = dto.priority !== undefined ? dto.priority : current.priority;
      const updatedDueDate = dto.dueDate !== undefined ? dto.dueDate : current.due_date;
      const updatedInstructions =
        dto.accessInstructions !== undefined ? dto.accessInstructions : current.access_instructions;

      const { rows: updatedRows } = await client.query<TaskRecord>(
        `UPDATE tasks
         SET title = $2,
             description = $3,
             priority = $4,
             due_date = $5,
             access_instructions = $6,
             version = version + 1,
             updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [
          taskId,
          updatedTitle,
          updatedDescription,
          updatedPriority,
          updatedDueDate,
          updatedInstructions,
        ],
      );
      const updated = updatedRows[0];

      await this.writeAudit(client, ctx, 'task.updated', taskId, current, updated);

      const { rows: checklist } = await client.query<TaskChecklistItemRecord>(
        `SELECT * FROM task_checklist_items WHERE task_id = $1 ORDER BY position ASC`,
        [taskId],
      );

      return { ...updated, checklist };
    });
  }

  async assignTask(
    ctx: TaskContext,
    taskId: string,
    assigneeId: string | null,
    expectedVersion?: number,
  ): Promise<TaskWithDetails> {
    if (!this.isManager(ctx.role)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only managers can assign tasks' });
    }

    const result = await this.transactions.executeTransaction(async (client) => {
      const { rows } = await client.query<TaskRecord>(
        `SELECT * FROM tasks WHERE id = $1 FOR UPDATE`,
        [taskId],
      );
      const current = rows[0];
      if (!current) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found' });
      }

      if (expectedVersion !== undefined && current.version !== expectedVersion) {
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: `Task version conflict: expected ${expectedVersion}, got ${current.version}`,
        });
      }

      if (assigneeId) {
        const { rows: userRows } = await client.query<{ id: string }>(
          `SELECT id FROM users WHERE id = $1 AND status = 'active' AND deleted_at IS NULL`,
          [assigneeId],
        );
        if (!userRows[0]) {
          throw new NotFoundException({ code: 'ASSIGNEE_NOT_FOUND', message: 'Assignee not found or inactive' });
        }
      }

      // Per Architecture §8.1: Reassignment (manager) resets in_progress -> open
      let targetStatus = current.status;
      if (current.status === 'in_progress' && assigneeId !== current.assignee_id) {
        targetStatus = 'open';
        await client.query(
          `INSERT INTO task_events (task_id, from_status, to_status, actor_id, at, via)
           VALUES ($1, 'in_progress', 'open', $2, now(), 'online')`,
          [taskId, ctx.userId],
        );
      }

      const { rows: updatedRows } = await client.query<TaskRecord>(
        `UPDATE tasks
         SET assignee_id = $2,
             status = $3,
             version = version + 1,
             updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [taskId, assigneeId, targetStatus],
      );
      const updated = updatedRows[0];

      await this.writeAudit(client, ctx, 'task.assigned', taskId, current, updated);

      // Emit outbox event task.assigned
      await this.writeOutbox(
        client,
        'task.assigned',
        taskId,
        updated.version,
        {
          taskId,
          oldAssigneeId: current.assignee_id,
          assigneeId,
          title: updated.title,
          status: updated.status,
        },
        ctx,
      );

      const { rows: checklist } = await client.query<TaskChecklistItemRecord>(
        `SELECT * FROM task_checklist_items WHERE task_id = $1 ORDER BY position ASC`,
        [taskId],
      );

      return { task: { ...updated, checklist }, previousAssigneeId: current.assignee_id };
    });
    if (result.previousAssigneeId) await this.chatGateway?.syncProjectRooms(result.previousAssigneeId, result.task.project_id);
    if (result.task.assignee_id) await this.chatGateway?.syncProjectRooms(result.task.assignee_id, result.task.project_id);
    return result.task;
  }

  async changeStatus(
    ctx: TaskContext,
    cmd: ChangeTaskStatusCommand,
  ): Promise<TaskWithDetails> {
    return this.transactions.executeTransaction(async (client) => {
      const { rows } = await client.query<TaskRecord>(
        `SELECT * FROM tasks WHERE id = $1 FOR UPDATE`,
        [cmd.taskId],
      );
      const current = rows[0];

      // Ownership / access check (404 if technician is not assignee)
      if (!current || (!this.isManager(ctx.role) && current.assignee_id !== ctx.userId)) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found' });
      }

      // Optimistic concurrency control
      if (cmd.expectedVersion !== undefined && current.version !== cmd.expectedVersion) {
        throw new ConflictException({
          code: 'VERSION_CONFLICT',
          message: `Task version conflict: expected ${cmd.expectedVersion}, got ${current.version}`,
        });
      }

      const fromStatus = current.status;
      const toStatus = cmd.toStatus;

      if (fromStatus === toStatus) {
        throw new ConflictException({
          code: 'TASK_ALREADY_IN_STATUS',
          message: `Task is already in status ${toStatus}`,
        });
      }

      // Check valid transitions
      const allowedTargets = this.isManager(ctx.role)
        ? ALLOWED_TRANSITIONS[fromStatus]
        : TECHNICIAN_ALLOWED_TARGETS[fromStatus];

      if (!allowedTargets.includes(toStatus)) {
        // Special case: technician attempting manager-only transition
        if (!this.isManager(ctx.role) && ALLOWED_TRANSITIONS[fromStatus].includes(toStatus)) {
          throw new ForbiddenException({
            code: 'FORBIDDEN_TRANSITION',
            message: `Technicians are not authorized to transition task from ${fromStatus} to ${toStatus}`,
          });
        }

        throw new ConflictException({
          code: 'TASK_INVALID_TRANSITION',
          message: `Cannot transition task from ${fromStatus} to ${toStatus}`,
          details: { allowed_targets: allowedTargets },
        });
      }

      // Update started_at and completed_at timestamps per state
      let startedAt = current.started_at;
      let completedAt = current.completed_at;

      if (toStatus === 'in_progress') {
        startedAt = startedAt ?? this.clock.now();
        completedAt = null; // if reopened from done
      } else if (toStatus === 'done') {
        completedAt = this.clock.now();
      }

      const { rows: updatedRows } = await client.query<TaskRecord>(
        `UPDATE tasks
         SET status = $2,
             started_at = $3,
             completed_at = $4,
             version = version + 1,
             updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [cmd.taskId, toStatus, startedAt, completedAt],
      );
      const updated = updatedRows[0];

      // Record in task_events history table
      await client.query(
        `INSERT INTO task_events (task_id, from_status, to_status, actor_id, at, via)
         VALUES ($1, $2, $3, $4, now(), $5)`,
        [cmd.taskId, fromStatus, toStatus, ctx.userId, cmd.via ?? 'online'],
      );

      // Audit log
      await this.writeAudit(client, ctx, 'task.status_changed', cmd.taskId, current, updated);

      // Emit domain event task.status.changed
      await this.writeOutbox(
        client,
        'task.status.changed',
        cmd.taskId,
        updated.version,
        {
          taskId: cmd.taskId,
          fromStatus,
          status: toStatus,
          assigneeId: updated.assignee_id,
          title: updated.title,
        },
        ctx,
      );

      const { rows: checklist } = await client.query<TaskChecklistItemRecord>(
        `SELECT * FROM task_checklist_items WHERE task_id = $1 ORDER BY position ASC`,
        [cmd.taskId],
      );

      return { ...updated, checklist };
    });
  }

  async toggleChecklist(
    ctx: TaskContext,
    cmd: ToggleChecklistCommand,
  ): Promise<TaskChecklistItemRecord> {
    return this.transactions.executeTransaction(async (client) => {
      // 1. Fetch task to check permissions
      const { rows: taskRows } = await client.query<TaskRecord>(
        `SELECT * FROM tasks WHERE id = $1 FOR UPDATE`,
        [cmd.taskId],
      );
      const task = taskRows[0];

      if (!task || (!this.isManager(ctx.role) && task.assignee_id !== ctx.userId)) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found' });
      }

      // 2. Fetch checklist item
      const { rows: itemRows } = await client.query<TaskChecklistItemRecord>(
        `SELECT * FROM task_checklist_items WHERE id = $1 AND task_id = $2 FOR UPDATE`,
        [cmd.itemId, cmd.taskId],
      );
      const item = itemRows[0];
      if (!item) {
        throw new NotFoundException({ code: 'CHECKLIST_ITEM_NOT_FOUND', message: 'Checklist item not found' });
      }

      // 3. Update checklist item
      const doneAt = cmd.isDone ? this.clock.now() : null;
      const doneBy = cmd.isDone ? ctx.userId : null;

      const { rows: updatedRows } = await client.query<TaskChecklistItemRecord>(
        `UPDATE task_checklist_items
         SET is_done = $3,
             done_at = $4,
             done_by = $5
         WHERE id = $1 AND task_id = $2
         RETURNING *`,
        [cmd.itemId, cmd.taskId, cmd.isDone, doneAt, doneBy],
      );

      await this.writeAudit(client, ctx, 'task.checklist_toggled', cmd.taskId, item, updatedRows[0]);

      return updatedRows[0];
    });
  }

  async addChecklistItem(
    ctx: TaskContext,
    taskId: string,
    dto: CreateChecklistItemDto,
  ): Promise<TaskChecklistItemRecord> {
    if (!this.isManager(ctx.role)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only managers can add checklist items' });
    }

    return this.transactions.executeTransaction(async (client) => {
      const { rows: taskRows } = await client.query<{ id: string }>(
        `SELECT id FROM tasks WHERE id = $1 FOR UPDATE`,
        [taskId],
      );
      if (!taskRows[0]) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found' });
      }

      let position = dto.position;
      if (position === undefined) {
        const { rows: maxRows } = await client.query<{ max_pos: number | null }>(
          `SELECT MAX(position) AS max_pos FROM task_checklist_items WHERE task_id = $1`,
          [taskId],
        );
        position = (maxRows[0]?.max_pos ?? -1) + 1;
      }

      const { rows } = await client.query<TaskChecklistItemRecord>(
        `INSERT INTO task_checklist_items (task_id, position, label)
         VALUES ($1, $2, $3)
         RETURNING *`,
        [taskId, position, dto.label.trim()],
      );

      await this.writeAudit(client, ctx, 'task.checklist_item_added', taskId, null, rows[0]);

      return rows[0];
    });
  }

  async deleteChecklistItem(
    ctx: TaskContext,
    taskId: string,
    itemId: string,
  ): Promise<void> {
    if (!this.isManager(ctx.role)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only managers can delete checklist items' });
    }

    await this.transactions.executeTransaction(async (client) => {
      const { rows } = await client.query<TaskChecklistItemRecord>(
        `DELETE FROM task_checklist_items
         WHERE id = $1 AND task_id = $2
         RETURNING *`,
        [itemId, taskId],
      );

      if (!rows[0]) {
        throw new NotFoundException({ code: 'CHECKLIST_ITEM_NOT_FOUND', message: 'Checklist item not found' });
      }

      await this.writeAudit(client, ctx, 'task.checklist_item_deleted', taskId, rows[0], null);
    });
  }
}
