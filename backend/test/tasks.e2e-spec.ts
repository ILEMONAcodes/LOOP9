import {
  ValidationPipe,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { describe, beforeAll, afterAll, it, expect, vi } from 'vitest';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../src/modules/auth/guards/roles.guard.js';
import { JwtStrategy } from '../src/modules/auth/strategies/jwt.strategy.js';
import { TasksController } from '../src/modules/tasks/tasks.controller.js';
import { TasksService } from '../src/modules/tasks/tasks.service.js';

const JWT_SECRET = 'tasks-e2e-only-secret-with-over-32-characters';
const MANAGER_ID = '8ed9206c-2217-4871-ad9a-1b839b1057ab';
const TECH_A_ID = 'c73d52c1-768b-4e68-86ad-6e8b7f3766df';
const TECH_B_ID = '7b7d3f86-f8da-4797-a6ac-7f23eb7bdf8e';
const PROJECT_ID = '0e5b7514-9fdd-4c90-ae65-5fe1e9d615ac';
const TASK_ID = '4fa63198-75c1-4ea5-802c-4739eb38c92b';
const ITEM_ID = '6d3fa5d1-1234-4ea5-802c-4739eb38c92b';

describe('Tasks & Work Orders E2E', () => {
  let app: NestFastifyApplication;
  let jwt: JwtService;

  const tasksMap = new Map<string, any>();
  const checklistMap = new Map<string, any[]>();

  const tasksService = {
    createTask: vi.fn(async (ctx: any, dto: any) => {
      const task = {
        id: TASK_ID,
        project_id: dto.projectId,
        title: dto.title,
        description: dto.description ?? null,
        priority: dto.priority ?? 'normal',
        status: 'open',
        assignee_id: dto.assigneeId ?? null,
        due_date: dto.dueDate ?? null,
        access_instructions: dto.accessInstructions ?? null,
        created_by: ctx.userId,
        started_at: null,
        completed_at: null,
        version: 1,
        created_at: new Date(),
        updated_at: new Date(),
      };
      const items = (dto.checklist ?? []).map((c: any, i: number) => ({
        id: ITEM_ID,
        task_id: TASK_ID,
        position: c.position ?? i,
        label: c.label,
        is_done: false,
        done_at: null,
        done_by: null,
      }));
      tasksMap.set(TASK_ID, task);
      checklistMap.set(TASK_ID, items);
      return { ...task, checklist: items };
    }),

    getMyTasks: vi.fn(async (ctx: any) => {
      return Array.from(tasksMap.values())
        .filter((t) => t.assignee_id === ctx.userId)
        .map((t) => ({ ...t, checklist: checklistMap.get(t.id) ?? [] }));
    }),

    listTasks: vi.fn(async (ctx: any, _query: any) => {
      let items = Array.from(tasksMap.values());
      if (ctx.role === 'technician') {
        items = items.filter((t) => t.assignee_id === ctx.userId);
      }
      return {
        items: items.map((t) => ({ ...t, checklist: checklistMap.get(t.id) ?? [] })),
        nextCursor: null,
        hasMore: false,
      };
    }),

    getTask: vi.fn(async (ctx: any, taskId: string) => {
      const task = tasksMap.get(taskId);
      if (!task || (ctx.role === 'technician' && task.assignee_id !== ctx.userId)) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found' });
      }
      return { ...task, checklist: checklistMap.get(taskId) ?? [] };
    }),

    changeStatus: vi.fn(async (ctx: any, cmd: any) => {
      const task = tasksMap.get(cmd.taskId);
      if (!task || (ctx.role === 'technician' && task.assignee_id !== ctx.userId)) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found' });
      }

      if (cmd.expectedVersion !== undefined && task.version !== cmd.expectedVersion) {
        throw new ConflictException({
          code: 'CONCURRENT_TASK_MODIFICATION',
          message: 'Task was modified by another request',
        });
      }

      if (ctx.role === 'technician' && cmd.toStatus === 'cancelled') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Technicians cannot cancel tasks',
        });
      }

      const updated = {
        ...task,
        status: cmd.toStatus,
        started_at: cmd.toStatus === 'in_progress' ? new Date() : task.started_at,
        completed_at: cmd.toStatus === 'done' ? new Date() : null,
        version: task.version + 1,
      };
      tasksMap.set(cmd.taskId, updated);
      return { ...updated, checklist: checklistMap.get(cmd.taskId) ?? [] };
    }),

    toggleChecklist: vi.fn(async (ctx: any, cmd: any) => {
      const task = tasksMap.get(cmd.taskId);
      if (!task || (ctx.role === 'technician' && task.assignee_id !== ctx.userId)) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found' });
      }
      const items = checklistMap.get(cmd.taskId) ?? [];
      const item = items.find((i) => i.id === cmd.itemId);
      if (!item) {
        throw new NotFoundException({
          code: 'CHECKLIST_ITEM_NOT_FOUND',
          message: 'Item not found',
        });
      }
      item.is_done = cmd.isDone;
      item.done_at = cmd.isDone ? new Date() : null;
      item.done_by = cmd.isDone ? ctx.userId : null;
      return item;
    }),

    assignTask: vi.fn(async (ctx: any, taskId: string, assigneeId: string | null) => {
      const task = tasksMap.get(taskId);
      if (!task) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found' });
      }
      const updated = {
        ...task,
        assignee_id: assigneeId,
        status: task.status === 'in_progress' ? 'open' : task.status,
        version: task.version + 1,
      };
      tasksMap.set(taskId, updated);
      return { ...updated, checklist: checklistMap.get(taskId) ?? [] };
    }),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({})],
      controllers: [TasksController],
      providers: [
        JwtStrategy,
        JwtAuthGuard,
        RolesGuard,
        { provide: ConfigService, useValue: { get: () => JWT_SECRET } },
        { provide: TasksService, useValue: tasksService },
      ],
    }).compile();

    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    jwt = app.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
  });

  function token(userId: string, role = 'technician'): string {
    return jwt.sign(
      { sub: userId, sid: `session-${userId}`, role, org: '11111111-1111-4111-8111-111111111111' },
      { secret: JWT_SECRET, expiresIn: '5m', algorithm: 'HS256' },
    );
  }

  it('rejects unauthenticated requests to tasks endpoints', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/tasks',
    });
    expect(res.statusCode).toBe(401);
  });

  it('manager creates a task with checklist items', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      headers: { authorization: `Bearer ${token(MANAGER_ID, 'manager')}` },
      payload: {
        projectId: PROJECT_ID,
        title: 'Heizungswartung',
        priority: 'high',
        assigneeId: TECH_A_ID,
        checklist: [{ position: 0, label: 'Druck prüfen' }],
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.id).toBe(TASK_ID);
    expect(body.title).toBe('Heizungswartung');
    expect(body.checklist.length).toBe(1);
    expect(body.status).toBe('open');
  });

  it('technician fetches their assigned tasks via /mine', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/tasks/mine',
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
    });

    expect(res.statusCode).toBe(200);
    const list = res.json();
    expect(list.length).toBe(1);
    expect(list[0].id).toBe(TASK_ID);
  });

  it('technician transitions task to in_progress and toggles checklist item', async () => {
    // 1. Change status to in_progress
    const statusRes = await app.inject({
      method: 'POST',
      url: `/api/v1/tasks/${TASK_ID}/status`,
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
      payload: { toStatus: 'in_progress', expectedVersion: 1 },
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json().status).toBe('in_progress');
    expect(statusRes.json().version).toBe(2);

    // 2. Toggle checklist item
    const checkRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/tasks/${TASK_ID}/checklist/${ITEM_ID}`,
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
      payload: { isDone: true },
    });
    expect(checkRes.statusCode).toBe(200);
    expect(checkRes.json().is_done).toBe(true);

    // 3. Complete task
    const doneRes = await app.inject({
      method: 'POST',
      url: `/api/v1/tasks/${TASK_ID}/status`,
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
      payload: { toStatus: 'done', expectedVersion: 2 },
    });
    expect(doneRes.statusCode).toBe(200);
    expect(doneRes.json().status).toBe('done');
  });

  it('denies technician from cancelling a task', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/tasks/${TASK_ID}/status`,
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
      payload: { toStatus: 'cancelled' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('denies technician B from viewing technician A task (returns 404)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/tasks/${TASK_ID}`,
      headers: { authorization: `Bearer ${token(TECH_B_ID, 'technician')}` },
    });
    expect(res.statusCode).toBe(404);
  });

  it('rejects status change with stale expectedVersion with 409 Conflict', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/tasks/${TASK_ID}/status`,
      headers: { authorization: `Bearer ${token(MANAGER_ID, 'manager')}` },
      payload: { toStatus: 'in_progress', expectedVersion: 1 }, // task is now version 3
    });
    expect(res.statusCode).toBe(409);
  });
});
