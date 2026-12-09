import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { R2StorageService } from '../media/r2-storage.service.js';
import type {
  CreateFolderDto,
  RenameFolderDto,
  RequestDocumentUploadDto,
  SendDocumentToClientDto,
} from './dto/documents.dto.js';

@Injectable()
export class DocumentsService {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly storage: R2StorageService,
  ) {}

  async folders() {
    const { rows } = await this.pool.query(
      `SELECT
         df.id,
         df.name,
         df.parent_id AS "parentId",
         COUNT(d.id)::int AS "fileCount"
       FROM document_folders df
       LEFT JOIN documents d ON d.folder_id = df.id AND d.status = 'ready'
       GROUP BY df.id, df.name, df.parent_id
       ORDER BY df.name`,
    );
    return rows;
  }

  async list(folderId?: string) {
    if (folderId === 'root') {
      const { rows } = await this.pool.query(
        `SELECT
           id,
           folder_id AS "folderId",
           name,
           content_type AS "contentType",
           size_bytes AS "sizeBytes",
           created_at AS "createdAt"
         FROM documents
         WHERE status = 'ready' AND folder_id IS NULL
         ORDER BY name`,
      );
      return rows;
    }

    if (folderId && folderId !== 'all') {
      const { rows } = await this.pool.query(
        `SELECT
           id,
           folder_id AS "folderId",
           name,
           content_type AS "contentType",
           size_bytes AS "sizeBytes",
           created_at AS "createdAt"
         FROM documents
         WHERE status = 'ready' AND folder_id = $1::uuid
         ORDER BY name`,
        [folderId],
      );
      return rows;
    }

    // When folderId is omitted or 'all', return all ready documents
    const { rows } = await this.pool.query(
      `SELECT
         id,
         folder_id AS "folderId",
         name,
         content_type AS "contentType",
         size_bytes AS "sizeBytes",
         created_at AS "createdAt"
       FROM documents
       WHERE status = 'ready'
       ORDER BY name`,
    );
    return rows;
  }

  async downloadUrl(id: string) {
    const { rows } = await this.pool.query(
      `SELECT storage_key FROM documents WHERE id = $1 AND status = 'ready'`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND' });
    return { url: await this.storage.getPresignedGetUrl(rows[0].storage_key, 300) };
  }

  async sendToClient(
    ctx: { userId: string; role: string },
    documentId: string,
    dto: SendDocumentToClientDto,
  ) {
    const { rows: docRows } = await this.pool.query(
      `SELECT id, name, content_type, size_bytes FROM documents WHERE id = $1 AND status = 'ready'`,
      [documentId],
    );
    if (!docRows[0]) {
      throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Document not found' });
    }

    const { rows: clientRows } = await this.pool.query(
      `SELECT id, name, email, contact_name FROM clients WHERE id = $1 AND deleted_at IS NULL`,
      [dto.clientId],
    );
    if (!clientRows[0]) {
      throw new NotFoundException({ code: 'CLIENT_NOT_FOUND', message: 'Client not found' });
    }

    const { rows: shareRows } = await this.pool.query(
      `INSERT INTO document_shares (document_id, client_id, shared_by, message)
       VALUES ($1, $2, $3, $4)
       RETURNING id, shared_at AS "sharedAt"`,
      [documentId, dto.clientId, ctx.userId, dto.message?.trim() || null],
    );
    const share = shareRows[0];

    // Write audit log
    await this.pool.query(
      `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, entity_id, after)
       VALUES ($1, $2, 'document.sent_to_client', 'document', $3, $4::jsonb)`,
      [
        ctx.userId,
        ctx.role,
        documentId,
        JSON.stringify({
          shareId: share.id,
          clientId: dto.clientId,
          clientName: clientRows[0].name,
          clientEmail: clientRows[0].email,
          message: dto.message?.trim() || null,
        }),
      ],
    );

    // Write outbox event for async notifications or customer delivery workers
    await this.pool.query(
      `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload)
       VALUES ('document.sent_to_client', 'document', $1, $2::jsonb)`,
      [
        documentId,
        JSON.stringify({
          shareId: share.id,
          documentId,
          documentName: docRows[0].name,
          clientId: dto.clientId,
          clientName: clientRows[0].name,
          clientEmail: clientRows[0].email,
          sharedBy: ctx.userId,
          message: dto.message?.trim() || null,
          sharedAt: share.sharedAt,
        }),
      ],
    );

    return {
      success: true,
      shareId: share.id,
      sharedAt: share.sharedAt,
    };
  }

  async requestUploadUrl(
    ctx: { userId: string; role: string },
    dto: RequestDocumentUploadDto,
  ) {
    const documentId = crypto.randomUUID();
    const sanitizedName = dto.name.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'document';
    const storageKey = `documents/${documentId}-${sanitizedName}`;

    const uploadUrl = await this.storage.getPresignedPutUrl(storageKey, dto.contentType, 900);

    const { rows } = await this.pool.query(
      `INSERT INTO documents (
         id,
         folder_id,
         name,
         storage_key,
         bucket,
         content_type,
         size_bytes,
         status,
         created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8)
       RETURNING
         id,
         folder_id AS "folderId",
         name,
         content_type AS "contentType",
         size_bytes AS "sizeBytes",
         status,
         created_at AS "createdAt"`,
      [
        documentId,
        dto.folderId || null,
        dto.name.trim(),
        storageKey,
        this.storage.bucket,
        dto.contentType,
        dto.sizeBytes,
        ctx.userId,
      ],
    );

    return {
      document: rows[0],
      uploadUrl,
      storageKey,
    };
  }

  async confirmUpload(
    _ctx: { userId: string; role: string },
    documentId: string,
  ) {
    const { rows } = await this.pool.query(
      `SELECT id, storage_key, status, name, content_type, size_bytes FROM documents WHERE id = $1`,
      [documentId],
    );
    if (!rows[0]) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND' });

    if (rows[0].status === 'ready') {
      return rows[0];
    }

    const head = await this.storage.headObject(rows[0].storage_key);
    if (!head) {
      throw new BadRequestException({
        code: 'UPLOAD_NOT_CONFIRMED',
        message: 'Uploaded file not found in storage',
      });
    }

    const { rows: updated } = await this.pool.query(
      `UPDATE documents
       SET status = 'ready', updated_at = now()
       WHERE id = $1
       RETURNING
         id,
         folder_id AS "folderId",
         name,
         content_type AS "contentType",
         size_bytes AS "sizeBytes",
         status,
         created_at AS "createdAt"`,
      [documentId],
    );

    return updated[0];
  }

  async createFolder(userId: string, body: CreateFolderDto) {
    const { rows } = await this.pool.query(
      `INSERT INTO document_folders (name, parent_id, created_by)
       VALUES ($1, $2, $3)
       RETURNING id, name, parent_id AS "parentId", 0 AS "fileCount"`,
      [body.name.trim(), body.parentId || null, userId],
    );
    return rows[0];
  }

  async renameFolder(id: string, body: RenameFolderDto) {
    const { rows } = await this.pool.query(
      `UPDATE document_folders
       SET name = $2, updated_at = now()
       WHERE id = $1
       RETURNING id, name, parent_id AS "parentId"`,
      [id, body.name.trim()],
    );
    if (!rows[0]) throw new NotFoundException({ code: 'DOCUMENT_FOLDER_NOT_FOUND' });
    return rows[0];
  }

  async deleteFolder(id: string) {
    const { rows } = await this.pool.query(
      `DELETE FROM document_folders WHERE id = $1 RETURNING id`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException({ code: 'DOCUMENT_FOLDER_NOT_FOUND' });
    return { success: true, id };
  }

  async deleteDocument(id: string) {
    const { rows } = await this.pool.query(
      `UPDATE documents SET status = 'archived', updated_at = now() WHERE id = $1 AND status <> 'archived' RETURNING id`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND' });
    return { success: true, id };
  }
}
