import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { TasksService } from './tasks.service.js';
import type { TransactionService } from '../../database/transaction.service.js';
import { ClockService } from '../../common/services/clock.service.js';

describe('TasksService', () => {
  let service: TasksService;
  let mockPool: Partial<Pool>;
  let mockClient: Partial<PoolClient>;
  let mockTransactions: Partial<TransactionService>;
  let clock: ClockService;

  const MANAGER_CTX = { userId: 'manager-uuid-1', role: 'manager' };
  const TECH_A_CTX = { userId: 'tech-uuid-a', role: 'technician' };
  const TECH_B_CTX = { userId: 'tech-uuid-b', role: 'technician' };
  const PROJECT_ID = 'project-uuid-1';
  const TASK_ID = 'task-uuid-1';

  beforeEach(() => {
    mockClient = {
      query: vi.fn(),
    };

    mockPool = {
      query: vi.fn(),
    };

    mockTransactions = {
      executeTransaction: vi.fn(async (cb) => cb(mockClient as PoolClient)),
    };

    clock = new ClockService();

    service = new TasksService(
      mockPool as Pool,
      mockTransactions as TransactionService,
      clock,
    );
  });

  describe('createTask', () => {
    it('creates a task with checklist items as manager', async () => {
      const taskRow = {
        id: TASK_ID,
        project_id: PROJECT_ID,
        title: 'Install solar panel',
        priority: 'high',
        status: 'open',
        assignee_id: TECH_A_CTX.userId,
        version: 1,
      };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [{ id: PROJECT_ID, status: 'active' }] }) // check project
        .mockResolvedValueOnce({ rows: [{ id: TECH_A_CTX.userId }] }) // check assignee
        .mockResolvedValueOnce({ rows: [taskRow] }) // insert task
        .mockResolvedValueOnce({ rows: [{ id: 'item-1', task_id: TASK_ID, position: 0, label: 'Inspect roof' }] }) // insert checklist
        .mockResolvedValueOnce({ rowCount: 1 }) // write audit
        .mockResolvedValueOnce({ rowCount: 1 }); // write outbox

      const result = await service.createTask(MANAGER_CTX, {
        projectId: PROJECT_ID,
        title: 'Install solar panel',
        priority: 'high',
        assigneeId: TECH_A_CTX.userId,
        checklist: [{ position: 0, label: 'Inspect roof' }],
      });

      expect(result.id).toBe(TASK_ID);
      expect(result.checklist.length).toBe(1);
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO outbox_events'),
        expect.arrayContaining(['task.assigned']),
      );
    });

    it('denies a technician from creating tasks', async () => {
      await expect(
        service.createTask(TECH_A_CTX, {
          projectId: PROJECT_ID,
          title: 'Not allowed',
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('changeStatus state machine', () => {
    it('allows technician to transition own task from open to in_progress', async () => {
      const currentTask = {
        id: TASK_ID,
        status: 'open',
        assignee_id: TECH_A_CTX.userId,
        started_at: null,
        completed_at: null,
        version: 1,
        title: 'Repair valve',
      };
      const updatedTask = { ...currentTask, status: 'in_progress', version: 2, started_at: new Date() };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [currentTask] }) // SELECT for update
        .mockResolvedValueOnce({ rows: [updatedTask] }) // UPDATE task
        .mockResolvedValueOnce({ rowCount: 1 }) // INSERT task_events
        .mockResolvedValueOnce({ rowCount: 1 }) // write audit
        .mockResolvedValueOnce({ rowCount: 1 }) // write outbox
        .mockResolvedValueOnce({ rows: [] }); // checklist

      const result = await service.changeStatus(TECH_A_CTX, {
        taskId: TASK_ID,
        toStatus: 'in_progress',
        expectedVersion: 1,
      });

      expect(result.status).toBe('in_progress');
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO task_events'),
        [TASK_ID, 'open', 'in_progress', TECH_A_CTX.userId, 'online'],
      );
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO outbox_events'),
        expect.arrayContaining(['task.status.changed']),
      );
    });

    it('allows technician to pause task: in_progress -> open', async () => {
      const currentTask = {
        id: TASK_ID,
        status: 'in_progress',
        assignee_id: TECH_A_CTX.userId,
        version: 2,
      };
      const updatedTask = { ...currentTask, status: 'open', version: 3 };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [currentTask] })
        .mockResolvedValueOnce({ rows: [updatedTask] })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({ rows: [] });

      const result = await service.changeStatus(TECH_A_CTX, {
        taskId: TASK_ID,
        toStatus: 'open',
      });
      expect(result.status).toBe('open');
    });

    it('allows technician to complete task: in_progress -> done', async () => {
      const currentTask = {
        id: TASK_ID,
        status: 'in_progress',
        assignee_id: TECH_A_CTX.userId,
        version: 2,
      };
      const updatedTask = { ...currentTask, status: 'done', version: 3, completed_at: new Date() };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [currentTask] })
        .mockResolvedValueOnce({ rows: [updatedTask] })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({ rows: [] });

      const result = await service.changeStatus(TECH_A_CTX, {
        taskId: TASK_ID,
        toStatus: 'done',
      });
      expect(result.status).toBe('done');
    });

    it('rejects invalid transition: open -> done (must be in_progress first)', async () => {
      const currentTask = {
        id: TASK_ID,
        status: 'open',
        assignee_id: TECH_A_CTX.userId,
        version: 1,
      };
      (mockClient.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rows: [currentTask] });

      await expect(
        service.changeStatus(TECH_A_CTX, {
          taskId: TASK_ID,
          toStatus: 'done',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('denies technician from reopening completed task (done -> in_progress is manager only)', async () => {
      const currentTask = {
        id: TASK_ID,
        status: 'done',
        assignee_id: TECH_A_CTX.userId,
        version: 3,
      };
      (mockClient.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rows: [currentTask] });

      await expect(
        service.changeStatus(TECH_A_CTX, {
          taskId: TASK_ID,
          toStatus: 'in_progress',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('allows manager to reopen completed task: done -> in_progress', async () => {
      const currentTask = {
        id: TASK_ID,
        status: 'done',
        assignee_id: TECH_A_CTX.userId,
        version: 3,
      };
      const updatedTask = { ...currentTask, status: 'in_progress', version: 4 };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [currentTask] })
        .mockResolvedValueOnce({ rows: [updatedTask] })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({ rowCount: 1 })
        .mockResolvedValueOnce({ rows: [] });

      const result = await service.changeStatus(MANAGER_CTX, {
        taskId: TASK_ID,
        toStatus: 'in_progress',
      });
      expect(result.status).toBe('in_progress');
    });

    it('denies technician from cancelling a task', async () => {
      const currentTask = {
        id: TASK_ID,
        status: 'open',
        assignee_id: TECH_A_CTX.userId,
        version: 1,
      };
      (mockClient.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rows: [currentTask] });

      await expect(
        service.changeStatus(TECH_A_CTX, {
          taskId: TASK_ID,
          toStatus: 'cancelled',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('returns 404 when technician tries to modify another technician task', async () => {
      const currentTask = {
        id: TASK_ID,
        status: 'open',
        assignee_id: TECH_B_CTX.userId, // Assigned to Tech B
        version: 1,
      };
      (mockClient.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rows: [currentTask] });

      await expect(
        service.changeStatus(TECH_A_CTX, {
          taskId: TASK_ID,
          toStatus: 'in_progress',
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('optimistic locking', () => {
    it('throws VERSION_CONFLICT if expectedVersion does not match current version', async () => {
      const currentTask = {
        id: TASK_ID,
        status: 'open',
        assignee_id: TECH_A_CTX.userId,
        version: 5,
      };
      (mockClient.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rows: [currentTask] });

      await expect(
        service.changeStatus(TECH_A_CTX, {
          taskId: TASK_ID,
          toStatus: 'in_progress',
          expectedVersion: 4, // stale version
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('reassignment', () => {
    it('resets in_progress task to open when manager reassigns to new technician', async () => {
      const currentTask = {
        id: TASK_ID,
        status: 'in_progress',
        assignee_id: TECH_A_CTX.userId,
        version: 2,
        title: 'Fix generator',
      };
      const updatedTask = {
        ...currentTask,
        status: 'open',
        assignee_id: TECH_B_CTX.userId,
        version: 3,
      };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [currentTask] }) // SELECT for update
        .mockResolvedValueOnce({ rows: [{ id: TECH_B_CTX.userId }] }) // check user
        .mockResolvedValueOnce({ rowCount: 1 }) // insert task_events reset
        .mockResolvedValueOnce({ rows: [updatedTask] }) // UPDATE task
        .mockResolvedValueOnce({ rowCount: 1 }) // write audit
        .mockResolvedValueOnce({ rowCount: 1 }) // write outbox
        .mockResolvedValueOnce({ rows: [] }); // checklist

      const result = await service.assignTask(MANAGER_CTX, TASK_ID, TECH_B_CTX.userId);

      expect(result.status).toBe('open');
      expect(result.assignee_id).toBe(TECH_B_CTX.userId);
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO outbox_events'),
        expect.arrayContaining(['task.assigned']),
      );
    });
  });

  describe('toggleChecklist', () => {
    it('toggles checklist item for assigned technician', async () => {
      const task = { id: TASK_ID, assignee_id: TECH_A_CTX.userId };
      const item = { id: 'item-1', task_id: TASK_ID, is_done: false, label: 'Safety check' };
      const updatedItem = { ...item, is_done: true, done_by: TECH_A_CTX.userId, done_at: new Date() };

      (mockClient.query as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce({ rows: [task] }) // SELECT task
        .mockResolvedValueOnce({ rows: [item] }) // SELECT item
        .mockResolvedValueOnce({ rows: [updatedItem] }) // UPDATE item
        .mockResolvedValueOnce({ rowCount: 1 }); // write audit

      const result = await service.toggleChecklist(TECH_A_CTX, {
        taskId: TASK_ID,
        itemId: 'item-1',
        isDone: true,
      });

      expect(result.is_done).toBe(true);
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE task_checklist_items'),
        ['item-1', TASK_ID, true, expect.any(Date), TECH_A_CTX.userId],
      );
    });

    it('denies technician from toggling checklist item on another technician task', async () => {
      const task = { id: TASK_ID, assignee_id: TECH_B_CTX.userId };
      (mockClient.query as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ rows: [task] });

      await expect(
        service.toggleChecklist(TECH_A_CTX, {
          taskId: TASK_ID,
          itemId: 'item-1',
          isDone: true,
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
