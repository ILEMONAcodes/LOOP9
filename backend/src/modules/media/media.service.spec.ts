import { BadRequestException, ForbiddenException, HttpException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { MediaService } from './media.service.js';
import type { TransactionService } from '../../database/transaction.service.js';
import type { R2StorageService } from './r2-storage.service.js';

describe('MediaService', () => {
  let service: MediaService;
  let mockPool: { query: ReturnType<typeof vi.fn> };
  let mockClient: { query: ReturnType<typeof vi.fn> };
  let mockR2: {
    bucket: string;
    getPresignedPutUrl: ReturnType<typeof vi.fn>;
    getPresignedGetUrl: ReturnType<typeof vi.fn>;
    headObject: ReturnType<typeof vi.fn>;
    getPublicUrl: ReturnType<typeof vi.fn>;
  };

  const USER_ID = '11111111-1111-4111-8111-111111111111';
  const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
  const ROOM_ID = '33333333-3333-4333-8333-333333333333';
  const TASK_ID = '55555555-5555-4555-8555-555555555555';
  const ATTACHMENT_ID = '44444444-4444-4444-8444-444444444444';
  const MANAGER_CTX = { userId: USER_ID, role: 'manager' };
  const TECH_CTX = { userId: USER_ID, role: 'technician' };

  beforeEach(() => {
    mockPool = {
      query: vi.fn(),
    };
    mockClient = {
      query: vi.fn(),
    };
    mockR2 = {
      bucket: 'test-bucket',
      getPresignedPutUrl: vi.fn(async () => 'https://r2.test/upload-presigned-url'),
      getPresignedGetUrl: vi.fn(async () => 'https://r2.test/download-presigned-url'),
      headObject: vi.fn(async () => ({ contentLength: 1024, contentType: 'image/png' })),
      getPublicUrl: vi.fn((key: string) => `https://pub.test/${key}`),
    };

    const transactions = {
      executeTransaction: vi.fn(async (fn: any) => fn(mockClient)),
    } as unknown as TransactionService;

    service = new MediaService(mockPool as unknown as Pool, mockR2 as unknown as R2StorageService, transactions);
  });

  describe('requestUploadUrl — chat scope (unchanged behavior)', () => {
    it('throws ForbiddenException if user is not an active room member', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });

      await expect(
        service.requestUploadUrl(TECH_CTX, {
          roomId: ROOM_ID,
          contentType: 'image/png',
          sizeBytes: 1024,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('creates pending media attachment record and returns presigned PUT URL', async () => {
      mockPool.query
        .mockResolvedValueOnce({ rows: [{ 1: 1 }] }) // membership check
        .mockResolvedValueOnce({ rows: [] }); // insert into media_attachments

      const result = await service.requestUploadUrl(TECH_CTX, {
        roomId: ROOM_ID,
        contentType: 'image/png',
        sizeBytes: 1024,
      });

      expect(result.uploadUrl).toBe('https://r2.test/upload-presigned-url');
      expect(result.publicUrl).toContain('https://pub.test/chat/');
      expect(result.expiresInSeconds).toBe(900);
      expect(mockR2.getPresignedPutUrl).toHaveBeenCalled();
      // Default scope (omitted) stays 'chat'.
      expect(mockPool.query.mock.calls[1][1][4]).toBe('chat');
    });
  });

  describe('requestUploadUrl — task scope (plan.md decision 7)', () => {
    it('rejects a non-assignee technician with 403', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ id: TASK_ID, assignee_id: OTHER_USER_ID }] });
      await expect(
        service.requestUploadUrl(TECH_CTX, {
          scope: 'task',
          taskId: TASK_ID,
          contentType: 'image/jpeg',
          sizeBytes: 1024,
        }),
      ).rejects.toMatchObject({ status: 403, response: { code: 'FORBIDDEN_NOT_ASSIGNEE' } });
    });

    it('allows the assignee technician and keys evidence under task/', async () => {
      mockPool.query
        .mockResolvedValueOnce({ rows: [{ id: TASK_ID, assignee_id: USER_ID }] })
        .mockResolvedValueOnce({ rows: [] });
      const result = await service.requestUploadUrl(TECH_CTX, {
        scope: 'task',
        taskId: TASK_ID,
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      });
      expect(result.storageKey).toContain(`task/${TASK_ID}/`);
      expect(mockPool.query.mock.calls[1][1][4]).toBe('task');
    });

    it('rejects non-image content types for task evidence (422)', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ id: TASK_ID, assignee_id: USER_ID }] });
      await expect(
        service.requestUploadUrl(TECH_CTX, {
          scope: 'task',
          taskId: TASK_ID,
          contentType: 'application/pdf',
          sizeBytes: 1024,
        }),
      ).rejects.toMatchObject({ status: 422, response: { code: 'MEDIA_TYPE_NOT_ALLOWED' } });
    });

    it('rejects unknown tasks with 404', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      await expect(
        service.requestUploadUrl(MANAGER_CTX, {
          scope: 'task',
          taskId: TASK_ID,
          contentType: 'image/jpeg',
          sizeBytes: 1024,
        }),
      ).rejects.toMatchObject({ status: 404, response: { code: 'TASK_NOT_FOUND' } });
    });
  });

  describe('confirmUpload — task ≤3 limit (plan.md decision 7)', () => {
    const attachment = {
      id: ATTACHMENT_ID,
      uploader_id: USER_ID,
      task_id: TASK_ID,
      scope: 'task',
      status: 'pending',
      storage_key: `task/${TASK_ID}/${ATTACHMENT_ID}`,
    };

    it('confirms the third allowed photo', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [attachment] }) // SELECT ... FOR UPDATE
        .mockResolvedValueOnce({ rows: [{ n: '2' }] }) // pending+ready count (excl. itself)
        .mockResolvedValueOnce({ rows: [{ ...attachment, status: 'ready' }] }); // update
      const result = await service.confirmUpload(TECH_CTX, ATTACHMENT_ID);
      expect(result.status).toBe('ready');
    });

    it('rejects the 4th photo with 422 MEDIA_TASK_ATTACHMENT_LIMIT before any write', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [attachment] })
        .mockResolvedValueOnce({ rows: [{ n: '3' }] });
      await expect(service.confirmUpload(TECH_CTX, ATTACHMENT_ID)).rejects.toMatchObject({
        status: 422,
        response: { code: 'MEDIA_TASK_ATTACHMENT_LIMIT' },
      });
      // COUNT query includes pending + ready only, excluding itself.
      const countSql = mockClient.query.mock.calls[1][0] as string;
      expect(countSql).toContain("status IN ('pending', 'ready')");
      expect(mockR2.headObject).not.toHaveBeenCalled();
    });

    it('rejects confirmations from anyone but the uploader', async () => {
      mockClient.query.mockResolvedValueOnce({
        rows: [{ ...attachment, uploader_id: OTHER_USER_ID }],
      });
      await expect(service.confirmUpload(TECH_CTX, ATTACHMENT_ID)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('throws if the object is missing from storage', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [attachment] })
        .mockResolvedValueOnce({ rows: [{ n: '0' }] });
      mockR2.headObject.mockResolvedValueOnce(null);
      await expect(service.confirmUpload(TECH_CTX, ATTACHMENT_ID)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('getMedia — visibility rules per scope', () => {
    const mediaRow = (scope: string, extra = {}) => ({
      id: ATTACHMENT_ID,
      scope,
      room_id: scope === 'chat' ? ROOM_ID : null,
      task_id: scope === 'task' ? TASK_ID : null,
      task_id_exists: true,
      storage_key: `k/${ATTACHMENT_ID}`,
      ...extra,
    });

    it('chat scope: member sees it, non-member gets 404', async () => {
      mockPool.query
        .mockResolvedValueOnce({ rows: [mediaRow('chat', { room_is_member: true })] });
      const rec = await service.getMedia(TECH_CTX, ATTACHMENT_ID);
      expect(rec.url).toBe('https://pub.test/k/44444444-4444-4444-8444-444444444444');

      mockPool.query.mockResolvedValueOnce({ rows: [mediaRow('chat', { room_is_member: false })] });
      await expect(service.getMedia(TECH_CTX, ATTACHMENT_ID)).rejects.toMatchObject({
        status: 404,
        response: { code: 'MEDIA_NOT_FOUND' },
      });
    });

    it('task scope: only assignee or managers', async () => {
      mockPool.query
        .mockResolvedValueOnce({ rows: [mediaRow('task', { is_assignee: true })] });
      await service.getMedia(TECH_CTX, ATTACHMENT_ID); // assignee passes

      mockPool.query.mockResolvedValueOnce({ rows: [mediaRow('task', { is_assignee: false })] });
      await expect(service.getMedia(TECH_CTX, ATTACHMENT_ID)).rejects.toMatchObject({
        status: 404,
      });
    });

    it('task scope: manager may view without being the assignee', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [mediaRow('task', { is_assignee: false })] });
      const rec = await service.getMedia(MANAGER_CTX, ATTACHMENT_ID);
      expect(rec.scope).toBe('task');
    });

    it('profile scope: readable by any authenticated colleague', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [mediaRow('profile')] });
      const rec = await service.getMedia(TECH_CTX, ATTACHMENT_ID);
      expect(rec.scope).toBe('profile');
    });
  });

  describe('listTaskAttachments', () => {
    it('applies the access rule and returns ready rows with URLs', async () => {
      mockPool.query
        .mockResolvedValueOnce({ rows: [{ id: TASK_ID, assignee_id: USER_ID }] }) // access
        .mockResolvedValueOnce({ rows: [{ id: ATTACHMENT_ID, storage_key: 'a', scope: 'task', task_id: TASK_ID }] });
      const items = await service.listTaskAttachments(TECH_CTX, TASK_ID);
      expect(items).toHaveLength(1);
      expect(items[0].url).toContain('https://pub.test/a');
    });

    it('denies non-assignee technicians', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ id: TASK_ID, assignee_id: OTHER_USER_ID }] });
      await expect(service.listTaskAttachments(TECH_CTX, TASK_ID)).rejects.toMatchObject({
        status: 403,
      });
    });
  });

  describe('legacy chat confirmUpload path', () => {
    it('still confirms without scope logic for chat attachments', async () => {
      mockClient.query
        .mockResolvedValueOnce({
          rows: [{ id: ATTACHMENT_ID, uploader_id: USER_ID, scope: 'chat', room_id: ROOM_ID, storage_key: 'chat/x' }],
        })
        .mockResolvedValueOnce({ rows: [{ id: ATTACHMENT_ID, status: 'ready', storage_key: 'chat/x' }] });
      const result = await service.confirmUpload(TECH_CTX, ATTACHMENT_ID);
      expect(result.status).toBe('ready');
      expect(mockR2.headObject).toHaveBeenCalledWith('chat/x');
    });
  });
});
