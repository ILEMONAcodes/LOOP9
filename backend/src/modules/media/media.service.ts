import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { TransactionService } from '../../database/transaction.service.js';
import { R2StorageService } from './r2-storage.service.js';
import {
  TASK_IMAGE_TYPES,
  type MediaScope,
  type RequestUploadUrlDto,
} from './dto/request-upload-url.dto.js';
import { type MediaAttachmentRecord, type UploadUrlResponse } from './media.types.js';

/**
 * plan.md decision 7 / T6 — scoped media.
 *
 * Scope-specific permissions (all enforced server-side):
 *  - chat:   active room members only (unchanged).
 *  - task:   task assignees, plus owner/manager for any task; images only;
 *            ≤3 attachments per task (pending + ready) enforced in confirmUpload.
 *  - profile: uploader-only storage rows, but readable by every authenticated
 *             user so avatars render in chat and the directory.
 */
@Injectable()
export class MediaService {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    private readonly r2: R2StorageService,
    private readonly transactions: TransactionService,
  ) {}

  async  requestUploadUrl(
    ctx: { userId: string; role: string },
    dto: RequestUploadUrlDto,
  ): Promise<UploadUrlResponse> {
    const scope: MediaScope = dto.scope ?? 'chat';

    if (scope === 'chat') {
      const { rows: memberRows } = await this.pool.query(
        `SELECT 1 FROM chat_members cm JOIN chat_rooms cr ON cr.id=cm.room_id
         JOIN users u ON u.id=cm.user_id
         WHERE cm.room_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL AND cr.deleted_at IS NULL
           AND (cr.project_id IS NULL OR EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id=cr.project_id AND pm.user_id=$2 AND pm.ended_at IS NULL))
           AND (cr.room_kind <> 'admin' OR u.role IN ('owner','manager'))`,
        [dto.roomId, ctx.userId],
      );
      if (memberRows.length === 0) {
        throw new ForbiddenException({ code: 'CHAT_NOT_MEMBER' });
      }
    } else if (scope === 'task') {
      await this.assertTaskAttachmentAccess(ctx, dto.taskId!);
      if (!TASK_IMAGE_TYPES.includes(dto.contentType as (typeof TASK_IMAGE_TYPES)[number])) {
        throw new HttpException(
          { code: 'MEDIA_TYPE_NOT_ALLOWED', message: 'Task photos accept images only' },
          422,
        );
      }
    } else {
      // profile — any authenticated user may upload their own avatar.
    }

    const attachmentId = crypto.randomUUID();
    const storageKey =
      scope === 'chat'
        ? `chat/${dto.roomId}/${attachmentId}`
        : scope === 'task'
          ? `task/${dto.taskId}/${attachmentId}`
          : `profile/${ctx.userId}/${attachmentId}`;
    const bucket = this.r2.bucket;

    await this.pool.query(
      `INSERT INTO media_attachments (
         id, uploader_id, room_id, task_id, scope, storage_key, bucket, content_type, size_bytes,
         sha256, status, width, height, expires_pending_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending', $11, $12, now() + interval '15 minutes')`,
      [
        attachmentId,
        ctx.userId,
        scope === 'chat' ? dto.roomId : null,
        scope === 'task' ? dto.taskId : null,
        scope,
        storageKey,
        bucket,
        dto.contentType,
        dto.sizeBytes,
        dto.sha256 ?? null,
        dto.width ?? null,
        dto.height ?? null,
      ],
    );

    const uploadUrl = await this.r2.getPresignedPutUrl(storageKey, dto.contentType, 900);
    const publicUrl = this.r2.getPublicUrl(storageKey);

    return {
      id: attachmentId,
      uploadUrl,
      storageKey,
      publicUrl,
      expiresInSeconds: 900,
    };
  }

  /** Task-photo write access: technician must be the assignee; owner/manager always allowed. */
  private async assertTaskAttachmentAccess(
    ctx: { userId: string; role: string },
    taskId: string,
  ): Promise<void> {
    const { rows } = await this.pool.query<{ id: string; assignee_id: string | null }>(
      `SELECT id, assignee_id FROM tasks WHERE id = $1`,
      [taskId],
    );
    if (rows.length === 0) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND' });
    }
    const isManager = ctx.role === 'owner' || ctx.role === 'manager';
    if (!isManager && rows[0].assignee_id !== ctx.userId) {
      throw new ForbiddenException({ code: 'FORBIDDEN_NOT_ASSIGNEE' });
    }
  }

  async confirmUpload(
    ctx: { userId: string; role: string },
    attachmentId: string,
  ): Promise<MediaAttachmentRecord> {
    return this.transactions.executeTransaction(async (client) => {
      const { rows } = await client.query<MediaAttachmentRecord>(
        `SELECT * FROM media_attachments WHERE id = $1 FOR UPDATE`,
        [attachmentId],
      );
      if (rows.length === 0) {
        throw new NotFoundException({ code: 'MEDIA_NOT_FOUND' });
      }
      const attachment = rows[0];
      if (attachment.uploader_id !== ctx.userId) {
        throw new ForbiddenException({ code: 'FORBIDDEN_NOT_UPLOADER' });
      }

      if (attachment.scope === 'task') {
        // plan.md decision 7: ≤3 task photos, counting pending + ready rows.
        const { rows: countRows } = await client.query<{ n: string }>(
          `SELECT COUNT(*)::text AS n FROM media_attachments
           WHERE task_id = $1 AND scope = 'task' AND status IN ('pending', 'ready') AND id <> $2`,
          [attachment.task_id, attachmentId],
        );
        if (Number(countRows[0].n) >= 3) {
          throw new HttpException(
            { code: 'MEDIA_TASK_ATTACHMENT_LIMIT', message: 'Maximum 3 photos per task' },
            422,
          );
        }
      }

      const head = await this.r2.headObject(attachment.storage_key);
      if (!head) {
        throw new BadRequestException({
          code: 'MEDIA_UPLOAD_NOT_FOUND',
          message: 'Object has not been uploaded to storage yet',
        });
      }

      const { rows: updatedRows } = await client.query<MediaAttachmentRecord>(
        `UPDATE media_attachments
         SET status = 'ready'
         WHERE id = $1
         RETURNING *`,
        [attachmentId],
      );

      const updated = updatedRows[0];
      return {
        ...updated,
        url: this.r2.getPublicUrl(updated.storage_key),
      };
    });
  }

  async getMedia(
    ctx: { userId: string; role: string },
    attachmentId: string,
  ): Promise<MediaAttachmentRecord> {
    const { rows } = await this.pool.query<
      MediaAttachmentRecord & {
        room_is_member: boolean;
        is_assignee: boolean;
        room_id: string | null;
        task_id: string | null;
        task_assignee_id: string | null;
      }
    >(
      `SELECT m.*,
              EXISTS (
                SELECT 1 FROM chat_members cm JOIN chat_rooms cr ON cr.id=cm.room_id
                JOIN users u ON u.id=cm.user_id
                WHERE cm.room_id = m.room_id AND cm.user_id = $1 AND cm.left_at IS NULL AND cr.deleted_at IS NULL
                  AND (cr.project_id IS NULL OR EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id=cr.project_id AND pm.user_id=$1 AND pm.ended_at IS NULL))
                  AND (cr.room_kind <> 'admin' OR u.role IN ('owner','manager'))
              ) as room_is_member,
              EXISTS (
                SELECT 1 FROM tasks t
                WHERE t.id = m.task_id AND t.assignee_id = $1
              ) as is_assignee
       FROM media_attachments m
       WHERE m.id = $2`,
      [ctx.userId, attachmentId],
    );

    if (rows.length === 0) {
      throw new NotFoundException({ code: 'MEDIA_NOT_FOUND' });
    }
    const attachment = rows[0];
    const isManager = ctx.role === 'owner' || ctx.role === 'manager';

    switch (attachment.scope) {
      case 'task': {
        if (attachment.task_id && !isManager && !attachment.is_assignee) {
          throw new NotFoundException({ code: 'MEDIA_NOT_FOUND' });
        }
        break;
      }
      case 'profile': {
        // Avatars are visible to all authenticated colleagues.
        break;
      }
      default: {
        if (!attachment.room_is_member) {
          throw new NotFoundException({ code: 'MEDIA_NOT_FOUND' });
        }
      }
    }

    return {
      ...attachment,
      url: this.r2.getPublicUrl(attachment.storage_key),
    };
  }

  /** plan.md decision 7 — list endpoint for task evidence ready for viewing. */
  async listTaskAttachments(
    ctx: { userId: string; role: string },
    taskId: string,
  ): Promise<MediaAttachmentRecord[]> {
    await this.assertTaskAttachmentAccess(ctx, taskId);

    const { rows } = await this.pool.query<MediaAttachmentRecord>(
      `SELECT * FROM media_attachments
       WHERE task_id = $1 AND scope = 'task' AND status = 'ready'
       ORDER BY created_at ASC`,
      [taskId],
    );
    return rows.map((row) => ({ ...row, url: this.r2.getPublicUrl(row.storage_key) }));
  }
}
