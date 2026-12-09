import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { DocumentsService } from './documents.service.js';
import type { R2StorageService } from '../media/r2-storage.service.js';

describe('DocumentsService', () => {
  let service: DocumentsService;
  let mockPool: { query: ReturnType<typeof vi.fn> };
  let mockR2: {
    bucket: string;
    getPresignedPutUrl: ReturnType<typeof vi.fn>;
    getPresignedGetUrl: ReturnType<typeof vi.fn>;
    headObject: ReturnType<typeof vi.fn>;
  };

  const USER_ID = '11111111-1111-4111-8111-111111111111';
  const DOC_ID = '22222222-2222-4222-8222-222222222222';
  const CLIENT_ID = '33333333-3333-4333-8333-333333333333';
  const FOLDER_ID = '44444444-4444-4444-8444-444444444444';
  const CONTEXT = { userId: USER_ID, role: 'manager' };

  beforeEach(() => {
    mockPool = {
      query: vi.fn(),
    };
    mockR2 = {
      bucket: 'test-bucket',
      getPresignedPutUrl: vi.fn(async () => 'https://r2.test/upload-presigned-url'),
      getPresignedGetUrl: vi.fn(async () => 'https://r2.test/download-presigned-url'),
      headObject: vi.fn(async () => ({ contentLength: 2048, contentType: 'application/pdf' })),
    };

    service = new DocumentsService(mockPool as unknown as Pool, mockR2 as unknown as R2StorageService);
  });

  describe('folders', () => {
    it('returns folders with fileCount', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [
          { id: FOLDER_ID, name: 'Project Plans', parentId: null, fileCount: 3 },
        ],
      });

      const res = await service.folders();
      expect(res).toHaveLength(1);
      expect(res[0].name).toBe('Project Plans');
      expect(res[0].fileCount).toBe(3);
      expect(mockPool.query).toHaveBeenCalledWith(expect.stringContaining('COUNT(d.id)::int AS "fileCount"'));
    });
  });

  describe('list', () => {
    it('returns all ready documents when folderId is omitted', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [
          { id: DOC_ID, folderId: FOLDER_ID, name: 'Doc1.pdf', contentType: 'application/pdf', sizeBytes: 1024 },
          { id: 'doc-2', folderId: null, name: 'Doc2.pdf', contentType: 'application/pdf', sizeBytes: 2048 },
        ],
      });

      const res = await service.list();
      expect(res).toHaveLength(2);
      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringMatching(/FROM documents\s+WHERE status = 'ready'\s+ORDER BY name/),
      );
    });

    it('returns root documents when folderId is "root"', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [{ id: 'doc-2', folderId: null, name: 'Doc2.pdf', contentType: 'application/pdf', sizeBytes: 2048 }],
      });

      const res = await service.list('root');
      expect(res).toHaveLength(1);
      expect(mockPool.query).toHaveBeenCalledWith(expect.stringContaining('folder_id IS NULL'));
    });

    it('returns folder documents when folderId is a UUID', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [{ id: DOC_ID, folderId: FOLDER_ID, name: 'Doc1.pdf', contentType: 'application/pdf', sizeBytes: 1024 }],
      });

      const res = await service.list(FOLDER_ID);
      expect(res).toHaveLength(1);
      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining('folder_id = $1::uuid'),
        [FOLDER_ID],
      );
    });
  });

  describe('downloadUrl', () => {
    it('returns presigned GET URL for ready document', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [{ storage_key: 'documents/test.pdf' }],
      });

      const res = await service.downloadUrl(DOC_ID);
      expect(res.url).toBe('https://r2.test/download-presigned-url');
      expect(mockR2.getPresignedGetUrl).toHaveBeenCalledWith('documents/test.pdf', 300);
    });

    it('throws NotFoundException when document does not exist or is not ready', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });

      await expect(service.downloadUrl(DOC_ID)).rejects.toThrow(NotFoundException);
    });
  });

  describe('sendToClient', () => {
    it('validates document, client, records share, audit log, and outbox event', async () => {
      // 1. Doc check
      mockPool.query.mockResolvedValueOnce({
        rows: [{ id: DOC_ID, name: 'Blueprint.pdf', content_type: 'application/pdf', size_bytes: 4096 }],
      });
      // 2. Client check
      mockPool.query.mockResolvedValueOnce({
        rows: [{ id: CLIENT_ID, name: 'Alpine AG', email: 'alpine@example.com', contact_name: 'Markus' }],
      });
      // 3. Insert document_shares
      mockPool.query.mockResolvedValueOnce({
        rows: [{ id: 'share-1', sharedAt: new Date().toISOString() }],
      });
      // 4. Insert audit_log
      mockPool.query.mockResolvedValueOnce({ rowCount: 1 });
      // 5. Insert outbox_events
      mockPool.query.mockResolvedValueOnce({ rowCount: 1 });

      const res = await service.sendToClient(CONTEXT, DOC_ID, {
        clientId: CLIENT_ID,
        message: 'Please review this architectural drawing.',
      });

      expect(res.success).toBe(true);
      expect(res.shareId).toBe('share-1');

      // Verify audit call
      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO audit_log'),
        expect.arrayContaining([USER_ID, 'manager', DOC_ID]),
      );

      // Verify outbox event
      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO outbox_events'),
        expect.arrayContaining([DOC_ID]),
      );
    });

    it('throws NotFoundException if document does not exist', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });

      await expect(
        service.sendToClient(CONTEXT, DOC_ID, { clientId: CLIENT_ID }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException if client does not exist', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [{ id: DOC_ID, name: 'Blueprint.pdf', content_type: 'application/pdf', size_bytes: 4096 }],
      });
      mockPool.query.mockResolvedValueOnce({ rows: [] });

      await expect(
        service.sendToClient(CONTEXT, DOC_ID, { clientId: CLIENT_ID }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('requestUploadUrl and confirmUpload', () => {
    it('creates pending document and returns presigned PUT URL', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [
          {
            id: DOC_ID,
            folderId: FOLDER_ID,
            name: 'Safety_Manual.pdf',
            contentType: 'application/pdf',
            sizeBytes: 2048,
            status: 'pending',
          },
        ],
      });

      const res = await service.requestUploadUrl(CONTEXT, {
        name: 'Safety_Manual.pdf',
        contentType: 'application/pdf',
        sizeBytes: 2048,
        folderId: FOLDER_ID,
      });

      expect(res.uploadUrl).toBe('https://r2.test/upload-presigned-url');
      expect(res.document.status).toBe('pending');
      expect(mockR2.getPresignedPutUrl).toHaveBeenCalled();
    });

    it('confirms upload after verifying file in storage', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [{ id: DOC_ID, storage_key: 'documents/key.pdf', status: 'pending' }],
      });
      mockPool.query.mockResolvedValueOnce({
        rows: [{ id: DOC_ID, name: 'Safety_Manual.pdf', status: 'ready' }],
      });

      const res = await service.confirmUpload(CONTEXT, DOC_ID);
      expect(res.status).toBe('ready');
      expect(mockR2.headObject).toHaveBeenCalledWith('documents/key.pdf');
    });

    it('throws BadRequestException if object is missing from storage upon confirm', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [{ id: DOC_ID, storage_key: 'documents/key.pdf', status: 'pending' }],
      });
      mockR2.headObject.mockResolvedValueOnce(null);

      await expect(service.confirmUpload(CONTEXT, DOC_ID)).rejects.toThrow(BadRequestException);
    });
  });

  describe('folder and document management', () => {
    it('creates folder', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [{ id: FOLDER_ID, name: 'New Folder', parentId: null, fileCount: 0 }],
      });

      const res = await service.createFolder(USER_ID, { name: 'New Folder' });
      expect(res.name).toBe('New Folder');
      expect(res.id).toBe(FOLDER_ID);
    });

    it('deletes folder', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [{ id: FOLDER_ID }],
      });

      const res = await service.deleteFolder(FOLDER_ID);
      expect(res.success).toBe(true);
    });

    it('archives document', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [{ id: DOC_ID }],
      });

      const res = await service.deleteDocument(DOC_ID);
      expect(res.success).toBe(true);
    });
  });
});
