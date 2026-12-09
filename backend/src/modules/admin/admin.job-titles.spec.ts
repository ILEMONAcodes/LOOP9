import { ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminService } from './admin.service.js';

describe('AdminService job titles', () => {
  let service: AdminService;
  let pool: { query: ReturnType<typeof vi.fn> };
  let client: { query: ReturnType<typeof vi.fn> };
  let transactions: { executeTransaction: ReturnType<typeof vi.fn> };
  let contextStorage: { get: ReturnType<typeof vi.fn> };
  let auth: { hashPassword: ReturnType<typeof vi.fn> };
  let activity: { info: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    client = {
      query: vi.fn(),
    };
    pool = {
      query: vi.fn(),
    };
    transactions = {
      executeTransaction: vi.fn().mockImplementation((fn: (c: typeof client) => unknown) => fn(client)),
    };
    contextStorage = {
      get: vi.fn().mockReturnValue({ userId: 'u-1', role: 'owner' }),
    };
    auth = {
      hashPassword: vi.fn().mockResolvedValue('hashed-pw'),
    };
    activity = {
      info: vi.fn(),
      error: vi.fn(),
    };

    service = new AdminService(
      pool as any,
      transactions as any,
      contextStorage as any,
      auth as any,
      { getPublicUrl: vi.fn() } as any,
      activity as any,
    );
  });

  describe('listJobTitles', () => {
    it('returns active job titles ordered by name', async () => {
      const mockTitles = [
        { id: 'jt-1', name: 'Carpenter', created_at: '2026-01-01', updated_at: '2026-01-01' },
        { id: 'jt-2', name: 'Electrician', created_at: '2026-01-01', updated_at: '2026-01-01' },
      ];
      pool.query.mockResolvedValueOnce({ rows: mockTitles });

      const res = await service.listJobTitles();
      expect(res).toEqual(mockTitles);
      expect(pool.query).toHaveBeenCalledWith(
        expect.stringContaining('FROM job_titles'),
      );
    });
  });

  describe('createJobTitle', () => {
    it('creates a new title, audits, and emits activity event', async () => {
      // 1. Check active duplicate -> none
      client.query.mockResolvedValueOnce({ rows: [] });
      // 2. Check soft-deleted -> none
      client.query.mockResolvedValueOnce({ rows: [] });
      // 3. Insert new row
      client.query.mockResolvedValueOnce({
        rows: [{ id: 'jt-1', name: 'Plumber', created_at: '2026-01-01', updated_at: '2026-01-01' }],
      });
      // 4. Audit insert
      client.query.mockResolvedValueOnce({ rows: [] });

      const res = await service.createJobTitle({ name: '  Plumber  ' });
      expect(res.name).toBe('Plumber');
      expect(activity.info).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'JOB_TITLE_CREATED',
          message: expect.stringContaining('Plumber'),
        }),
      );
    });

    it('reactivates a previously soft-deleted title', async () => {
      // 1. Check active duplicate -> none
      client.query.mockResolvedValueOnce({ rows: [] });
      // 2. Check soft-deleted -> found existing
      client.query.mockResolvedValueOnce({ rows: [{ id: 'jt-soft' }] });
      // 3. Update reactivated
      client.query.mockResolvedValueOnce({
        rows: [{ id: 'jt-soft', name: 'Plumber', created_at: '2026-01-01', updated_at: '2026-02-01' }],
      });
      // 4. Audit
      client.query.mockResolvedValueOnce({ rows: [] });

      const res = await service.createJobTitle({ name: 'Plumber' });
      expect(res.id).toBe('jt-soft');
      expect(client.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE job_titles'),
        expect.arrayContaining(['Plumber', 'jt-soft']),
      );
    });

    it('rejects duplicate active name with ConflictException', async () => {
      client.query.mockResolvedValueOnce({ rows: [{ id: 'jt-existing' }] });

      await expect(service.createJobTitle({ name: 'Plumber' })).rejects.toThrow(ConflictException);
    });
  });

  describe('updateJobTitle', () => {
    it('renames title, audits, and emits activity event', async () => {
      // 1. Find existing
      client.query.mockResolvedValueOnce({
        rows: [{ id: 'jt-1', name: 'Plumber', created_at: '2026-01-01', updated_at: '2026-01-01' }],
      });
      // 2. Check duplicate for other rows -> none
      client.query.mockResolvedValueOnce({ rows: [] });
      // 3. Update row
      client.query.mockResolvedValueOnce({
        rows: [{ id: 'jt-1', name: 'Master Plumber', created_at: '2026-01-01', updated_at: '2026-02-01' }],
      });
      // 4. Audit
      client.query.mockResolvedValueOnce({ rows: [] });

      const res = await service.updateJobTitle('jt-1', { name: 'Master Plumber' });
      expect(res.name).toBe('Master Plumber');
      expect(activity.info).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'JOB_TITLE_RENAMED',
        }),
      );
    });

    it('throws 404 when title does not exist', async () => {
      client.query.mockResolvedValueOnce({ rows: [] });

      await expect(service.updateJobTitle('jt-unknown', { name: 'Anything' })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws 409 when target name conflicts with another active title', async () => {
      client.query.mockResolvedValueOnce({
        rows: [{ id: 'jt-1', name: 'Plumber', created_at: '2026-01-01', updated_at: '2026-01-01' }],
      });
      client.query.mockResolvedValueOnce({ rows: [{ id: 'jt-2' }] });

      await expect(service.updateJobTitle('jt-1', { name: 'Electrician' })).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('deleteJobTitle', () => {
    it('soft-deletes title if not referenced by any user', async () => {
      // 1. Existing title
      client.query.mockResolvedValueOnce({
        rows: [{ id: 'jt-1', name: 'Plumber' }],
      });
      // 2. Check user reference count -> 0
      client.query.mockResolvedValueOnce({
        rows: [{ count: 0 }],
      });
      // 3. Update deleted_at
      client.query.mockResolvedValueOnce({
        rows: [{ id: 'jt-1', deleted_at: '2026-02-01' }],
      });
      // 4. Audit
      client.query.mockResolvedValueOnce({ rows: [] });

      const res = await service.deleteJobTitle('jt-1');
      expect(res.id).toBe('jt-1');
      expect(activity.info).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'JOB_TITLE_DELETED',
        }),
      );
    });

    it('blocks deletion with 409 JOB_TITLE_IN_USE if assigned to employees', async () => {
      // 1. Existing title
      client.query.mockResolvedValueOnce({
        rows: [{ id: 'jt-1', name: 'Plumber' }],
      });
      // 2. Check user reference count -> 3
      client.query.mockResolvedValueOnce({
        rows: [{ count: 3 }],
      });

      await expect(service.deleteJobTitle('jt-1')).rejects.toMatchObject({
        response: {
          code: 'JOB_TITLE_IN_USE',
          message: 'Job title is currently assigned to 3 employee(s)',
        },
      });
    });

    it('throws 404 when title does not exist', async () => {
      client.query.mockResolvedValueOnce({ rows: [] });

      await expect(service.deleteJobTitle('jt-unknown')).rejects.toThrow(NotFoundException);
    });
  });
});
