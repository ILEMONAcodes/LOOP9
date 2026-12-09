import { Injectable } from '@nestjs/common';
import type {
  SyncErrorClassification,
  SyncHandler,
  SyncOperationContext,
  SyncValidationResult,
} from '../sync.contracts.js';
import { SYNC_ERROR_CODES } from '../sync.contracts.js';
import type { SendMessageDto } from '../../chat/dto/send-message.dto.js';
import { ChatService } from '../../chat/chat.service.js';
import { extractErrorCode } from './task.status_change.handler.js';

interface ChatMessageSendPayload {
  room_id?: unknown;
  client_message_id?: unknown;
  body?: unknown;
  attachment_ids?: unknown;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `chat.message_send` handler: calls ChatService.sendMessage (Task 10) which
 * enforces membership (`CHAT_NOT_MEMBER`) and dedupes by
 * `(room_id, sender_id, client_message_id)` — duplicate submissions replay
 * the stored message (ARCHITECTURE.md §7 conflict table).
 */
@Injectable()
export class ChatMessageSendSyncHandler implements SyncHandler {
  readonly opType = 'chat.message_send' as const;
  readonly availability = { available: true } as const;

  constructor(private readonly chat: ChatService) {}

  validate(ctx: SyncOperationContext): SyncValidationResult {
    const payload = ctx.op.payload as ChatMessageSendPayload | undefined;

    if (!payload || typeof payload !== 'object') {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (
      typeof payload.room_id !== 'string' ||
      !UUID_RE.test(payload.room_id) ||
      typeof payload.client_message_id !== 'string' ||
      !UUID_RE.test(payload.client_message_id) ||
      typeof payload.body !== 'string' ||
      payload.body.length === 0 ||
      payload.body.length > 4000
    ) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    if (
      payload.attachment_ids !== undefined &&
      (!Array.isArray(payload.attachment_ids) ||
        payload.attachment_ids.length > 5 ||
        !payload.attachment_ids.every(
          (id) => typeof id === 'string' && UUID_RE.test(id),
        ))
    ) {
      return { ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    return { ok: true };
  }

  async apply(ctx: SyncOperationContext): Promise<unknown> {
    const payload = ctx.op.payload as unknown as ChatMessageSendPayload & {
      room_id: string;
      client_message_id: string;
      body: string;
      attachment_ids?: string[];
    };

    const dto: SendMessageDto = {
      clientMessageId: payload.client_message_id,
      body: payload.body,
      ...(payload.attachment_ids !== undefined
        ? { attachmentIds: payload.attachment_ids }
        : {}),
    };

    const message = await this.chat.sendMessage(
      ctx.handlerContext.userId,
      payload.room_id,
      dto,
      // AC-S5: the chat outbox event carries sync provenance.
      { source: 'sync', causationId: ctx.op.op_id },
    );

    return {
      message_id: message.id,
      room_id: message.room_id,
      seq: message.seq,
    };
  }

  classifyError(error: unknown): SyncErrorClassification {
    const code = extractErrorCode(error);
    if (!code) {
      return { retryable: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID };
    }
    return { retryable: false, code };
  }
}
