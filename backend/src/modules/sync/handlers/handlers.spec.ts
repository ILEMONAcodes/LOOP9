import { describe, expect, it, vi } from 'vitest';
import { TaskStatusChangeSyncHandler, extractErrorCode } from './task.status_change.handler.js';
import { TaskChecklistToggleSyncHandler } from './task.checklist_toggle.handler.js';
import {
  LeaveRequestCancelSyncHandler,
  LeaveRequestCreateSyncHandler,
} from './leave.handlers.js';
import { ChatMessageSendSyncHandler } from './chat.message_send.handler.js';
import { MaterialLogCreateSyncHandler } from './material.log_create.handler.js';
import { SYNC_ERROR_CODES, type SyncOperationContext } from '../sync.contracts.js';

const USER_ID = 'c73d52c1-768b-4e68-86ad-6e8b7f3766df';
const TASK_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const ROOM_ID = '33333333-3333-4333-8333-333333333333';
const MESSAGE_ID = '66666666-6666-4666-8666-666666666666';

function opContext(
  opType: 'task.status_change' | 'task.checklist_toggle' | 'leave.request_create' | 'leave.request_cancel' | 'chat.message_send' | 'material.log_create',
  payload: Record<string, unknown>,
  overrides: Partial<SyncOperationContext> = {},
): SyncOperationContext {
  return {
    op: {
      op_id: '018f1c2e-9a01-7cc0-8a10-000000000042',
      device_seq: 1,
      op_type: opType,
      entity_key: `task:${TASK_ID}`,
      client_ts: '2026-03-02T09:00:00.000Z',
      payload,
    },
    handlerContext: { userId: USER_ID, role: 'technician' },
    clientTs: new Date('2026-03-02T09:00:00.000Z'),
    effectiveTs: new Date('2026-03-02T09:00:00.000Z'),
    clockOffsetMs: 0,
    serverReceivedAt: new Date('2026-03-02T09:00:01.000Z'),
    batch: {
      batchId: '1bbf6bd8-5c05-4a58-8fe2-0f37dda0d011',
      deviceId: '9f0f4d52-7c6e-4b3d-8dd9-9c2f2c52d381',
      sentAt: '2026-03-02T09:00:01.000Z',
    },
    protocolVersion: 1,
    ...overrides,
  } as SyncOperationContext;
}

/** exception shaped like a NestJS HttpException thrown by the owning services. */
function httpError(code: string): unknown {
  return Object.assign(new Error(code), { response: { code } });
}

/* ── task.status_change ───────────────────────────────────────────────── */

describe('TaskStatusChangeSyncHandler', () => {
  const validPayload = { task_id: TASK_ID, to_status: 'done', expected_version: 2 };
  const ctx = opContext('task.status_change', validPayload);

  it('validates the payload structure', () => {
    const handler = new TaskStatusChangeSyncHandler(
      {} as never,
      { query: vi.fn() } as never,
    );
    expect(handler.validate(ctx)).toEqual({ ok: true });
    expect(
      handler.validate(opContext('task.status_change', { task_id: TASK_ID })),
    ).toEqual({ ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID });
    expect(
      handler.validate(
        opContext('task.status_change', { task_id: TASK_ID, to_status: 'poo' }),
      ),
    ).toEqual({ ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID });
    expect(
      handler.validate(
        opContext('task.status_change', {
          task_id: TASK_ID,
          to_status: 'done',
          expected_version: 'two',
        }),
      ),
    ).toEqual({ ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID });
  });

  it('accepts same-target submissions idempotently without a service call', async () => {
    const tasks = { changeStatus: vi.fn() };
    const pool = {
      query: vi.fn(async () => ({ rows: [{ status: 'done' }], rowCount: 1 })),
    };
    const handler = new TaskStatusChangeSyncHandler(tasks as never, pool as never);

    const result = await handler.apply(ctx);

    expect(result).toEqual({
      task_id: TASK_ID,
      status: 'done',
      idempotent_accept: true,
    });
    expect(tasks.changeStatus).not.toHaveBeenCalled();
    expect(pool.query).toHaveBeenCalledWith(
      expect.stringContaining('SELECT status FROM tasks'),
      [TASK_ID],
    );
  });

  it('routes to TaskService.changeStatus through the op transaction with via=sync', async () => {
    const tasks = {
      changeStatus: vi.fn(async () => ({
        id: TASK_ID,
        status: 'done',
        version: 3,
        checklist: [],
      })),
    };
    const txClient = { query: vi.fn(async () => ({ rows: [{ status: 'open' }] })) };
    const handler = new TaskStatusChangeSyncHandler(tasks as never, {
      query: vi.fn(),
    } as never);

    const result = await handler.apply(
      opContext('task.status_change', validPayload, {
        handlerContext: {
          userId: USER_ID,
          role: 'technician',
          transactionClient: txClient as never,
        },
      } as never),
    );

    expect(tasks.changeStatus).toHaveBeenCalledWith(
      {
        userId: USER_ID,
        role: 'technician',
        source: 'sync',
        causationId: '018f1c2e-9a01-7cc0-8a10-000000000042',
      },
      {
        taskId: TASK_ID,
        toStatus: 'done',
        expectedVersion: 2,
        via: 'sync',
      },
    );
    expect(result).toEqual({ task_id: TASK_ID, status: 'done', version: 3 });
  });

  it('accepts idempotently when a concurrent caller applied the same target in the race window', async () => {
    const tasks = {
      changeStatus: vi.fn(async () => {
        throw httpError('TASK_ALREADY_IN_STATUS');
      }),
    };
    const pool = { query: vi.fn(async () => ({ rows: [{ status: 'open' }] })) };
    const handler = new TaskStatusChangeSyncHandler(tasks as never, pool as never);

    const result = await handler.apply(ctx);
    expect(result).toEqual({
      task_id: TASK_ID,
      status: 'done',
      idempotent_accept: true,
    });
  });

  it('classifies domain failures as permanent rejections', () => {
    const handler = new TaskStatusChangeSyncHandler({} as never, {} as never);
    expect(
      handler.classifyError(httpError('TASK_INVALID_TRANSITION')),
    ).toEqual({ retryable: false, code: 'TASK_INVALID_TRANSITION' });
    expect(handler.classifyError(httpError('VERSION_CONFLICT'))).toEqual({
      retryable: false,
      code: 'VERSION_CONFLICT',
    });
    expect(handler.classifyError(httpError('TASK_NOT_FOUND'))).toEqual({
      retryable: false,
      code: 'TASK_NOT_FOUND',
    });
  });
});

/* ── task.checklist_toggle ────────────────────────────────────────────── */

describe('TaskChecklistToggleSyncHandler', () => {
  it('validates and calls TasksService.toggleChecklist with via=sync', async () => {
    const tasks = {
      toggleChecklist: vi.fn(async () => ({
        id: ITEM_ID,
        task_id: TASK_ID,
        is_done: true,
        done_at: new Date('2026-03-02T09:31:00.000Z'),
      })),
    };
    const handler = new TaskChecklistToggleSyncHandler(tasks as never);
    const ctx = opContext('task.checklist_toggle', {
      task_id: TASK_ID,
      item_id: ITEM_ID,
      is_done: true,
    });

    expect(handler.validate(ctx)).toEqual({ ok: true });
    expect(
      handler.validate(
        opContext('task.checklist_toggle', { task_id: TASK_ID, item_id: ITEM_ID }),
      ),
    ).toEqual({ ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID });

    const result = await handler.apply(ctx);
    expect(tasks.toggleChecklist).toHaveBeenCalledWith(
      {
        userId: USER_ID,
        role: 'technician',
        source: 'sync',
        causationId: '018f1c2e-9a01-7cc0-8a10-000000000042',
      },
      { taskId: TASK_ID, itemId: ITEM_ID, isDone: true, via: 'sync' },
    );
    expect(result).toMatchObject({ item_id: ITEM_ID, is_done: true });
  });

  it('classifies failures per the owning service code', () => {
    const handler = new TaskChecklistToggleSyncHandler({} as never);
    expect(handler.classifyError(httpError('CHECKLIST_ITEM_NOT_FOUND'))).toEqual({
      retryable: false,
      code: 'CHECKLIST_ITEM_NOT_FOUND',
    });
  });
});

/* ── leave.request_create / cancel ────────────────────────────────────── */

describe('LeaveRequestCreateSyncHandler', () => {
  const validPayload = {
    type: 'vacation',
    start_date: '2026-03-16',
    end_date: '2026-03-17',
    first_day_part: 'full',
    last_day_part: 'full',
  };

  it('validates the payload structure', () => {
    const handler = new LeaveRequestCreateSyncHandler({} as never);
    expect(
      handler.validate(opContext('leave.request_create', validPayload)),
    ).toEqual({ ok: true });
    expect(
      handler.validate(
        opContext('leave.request_create', { ...validPayload, type: 'sabbatical' }),
      ),
    ).toEqual({ ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID });
    expect(
      handler.validate(
        opContext('leave.request_create', {
          ...validPayload,
          start_date: 'not-a-date',
        }),
      ),
    ).toEqual({ ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID });
  });

  it('keys offline idempotency on client_request_id = op_id and skips its entity_key when converting', async () => {
    const leave = {
      createRequest: vi.fn(async () => ({
        id: TASK_ID,
        status: 'pending',
        days_requested: 2,
      })),
    };
    const handler = new LeaveRequestCreateSyncHandler(leave as never);
    const result = await handler.apply(
      opContext('leave.request_create', validPayload, {
        op: {
          op_id: '018f1c2e-9a01-7cc0-8a10-000000000042',
          device_seq: 7,
          op_type: 'leave.request_create',
          entity_key: 'leave:local-3a',
          client_ts: '2026-03-02T09:10:00.000Z',
          payload: validPayload,
        },
      } as never),
    );

    expect(leave.createRequest).toHaveBeenCalledWith(
      {
        userId: USER_ID,
        role: 'technician',
        source: 'sync',
        causationId: '018f1c2e-9a01-7cc0-8a10-000000000042',
      },
      {
        type: 'vacation',
        startDate: '2026-03-16',
        endDate: '2026-03-17',
        firstDayPart: 'full',
        lastDayPart: 'full',
        clientRequestId: '018f1c2e-9a01-7cc0-8a10-000000000042',
      },
    );
    expect(result).toEqual({
      request_id: TASK_ID,
      status: 'pending',
      days_requested: 2,
      created_via_sync: true,
    });
  });

  it('classifies LEAVE_OVERLAP and balance rules as permanent rejections', () => {
    const handler = new LeaveRequestCreateSyncHandler({} as never);
    expect(handler.classifyError(httpError('LEAVE_OVERLAP'))).toEqual({
      retryable: false,
      code: 'LEAVE_OVERLAP',
    });
    expect(handler.classifyError(httpError('LEAVE_INSUFFICIENT_BALANCE'))).toEqual({
      retryable: false,
      code: 'LEAVE_INSUFFICIENT_BALANCE',
    });
  });
});

describe('LeaveRequestCancelSyncHandler', () => {
  const handler = new LeaveRequestCancelSyncHandler({ cancelRequest: vi.fn() } as never);

  it('accepts request_id from the payload or the entity_key fallback', () => {
    expect(
      handler.validate(
        opContext('leave.request_cancel', { request_id: TASK_ID }),
      ),
    ).toEqual({ ok: true });
    expect(
      handler.validate(
        opContext(
          'leave.request_cancel',
          {},
          {
            op: {
              op_id: '018f1c2e-9a01-7cc0-8a10-000000000042',
              device_seq: 8,
              op_type: 'leave.request_cancel',
              entity_key: `leave:${TASK_ID}`,
              client_ts: '2026-03-02T10:00:00.000Z',
              payload: {},
            },
          } as never,
        ),
      ),
    ).toEqual({ ok: true });
    expect(
      handler.validate(opContext('leave.request_cancel', {})),
    ).toEqual({ ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID });
  });

  it('calls LeaveService.cancelRequest', async () => {
    const leave = {
      cancelRequest: vi.fn(async () => ({ id: TASK_ID, status: 'cancelled' })),
    };
    const cancelHandler = new LeaveRequestCancelSyncHandler(leave as never);
    const result = await cancelHandler.apply(
      opContext('leave.request_cancel', { request_id: TASK_ID }),
    );
    expect(leave.cancelRequest).toHaveBeenCalledWith(
      {
        userId: USER_ID,
        role: 'technician',
        source: 'sync',
        causationId: '018f1c2e-9a01-7cc0-8a10-000000000042',
      },
      TASK_ID,
    );
    expect(result).toEqual({
      request_id: TASK_ID,
      status: 'cancelled',
      cancelled_via_sync: true,
    });
  });

  it('keeps LEAVE_NOT_CANCELLABLE permanent', () => {
    expect(handler.classifyError(httpError('LEAVE_NOT_CANCELLABLE'))).toEqual({
      retryable: false,
      code: 'LEAVE_NOT_CANCELLABLE',
    });
  });
});

/* ── chat.message_send ────────────────────────────────────────────────── */

describe('ChatMessageSendSyncHandler', () => {
  const validPayload = {
    room_id: ROOM_ID,
    client_message_id: MESSAGE_ID,
    body: 'Material arrived, starting on the dm.',
  };

  it('validates payload limits (body length, attachment count and ids)', () => {
    const handler = new ChatMessageSendSyncHandler({} as never);
    expect(
      handler.validate(opContext('chat.message_send', validPayload)),
    ).toEqual({ ok: true });
    expect(
      handler.validate(
        opContext('chat.message_send', {
          ...validPayload,
          body: 'x'.repeat(4001),
        }),
      ),
    ).toEqual({ ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID });
    expect(
      handler.validate(
        opContext('chat.message_send', {
          ...validPayload,
          body: 'why',
          client_message_id: 'nope',
        }),
      ),
    ).toEqual({ ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID });
    expect(
      handler.validate(
        opContext('chat.message_send', {
          ...validPayload,
          body: 'why',
          attachment_ids: Array.from({ length: 6 }, (_, i) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, '0')}`),
        }),
      ),
    ).toEqual({ ok: false, code: SYNC_ERROR_CODES.OP_PAYLOAD_INVALID });
  });

  it('passes the owning service contract (userId, roomId, SendMessageDto) and maps the result', async () => {
    const chat = {
      sendMessage: vi.fn(async () => ({
        id: '88888888-8888-4888-8888-888888888888',
        room_id: ROOM_ID,
        seq: 12,
        client_message_id: MESSAGE_ID,
      })),
    };
    const handler = new ChatMessageSendSyncHandler(chat as never);
    const result = await handler.apply(
      opContext('chat.message_send', {
        ...validPayload,
        attachment_ids: ['99999999-9999-4999-8999-999999999999'],
      }),
    );

    expect(chat.sendMessage).toHaveBeenCalledWith(
      USER_ID,
      ROOM_ID,
      {
        clientMessageId: MESSAGE_ID,
        body: 'Material arrived, starting on the dm.',
        attachmentIds: ['99999999-9999-4999-8999-999999999999'],
      },
      {
        source: 'sync',
        causationId: '018f1c2e-9a01-7cc0-8a10-000000000042',
      },
    );
    expect(result).toEqual({
      message_id: '88888888-8888-4888-8888-888888888888',
      room_id: ROOM_ID,
      seq: 12,
    });
  });

  it('classifies CHAT_NOT_MEMBER as permanent', () => {
    const handler = new ChatMessageSendSyncHandler({} as never);
    expect(handler.classifyError(httpError('CHAT_NOT_MEMBER'))).toEqual({
      retryable: false,
      code: 'CHAT_NOT_MEMBER',
    });
  });
});

/* ── helper shared by handlers ────────────────────────────────────────── */

describe('extractErrorCode', () => {
  it('reads the NestJS exception body code and plain code properties', () => {
    expect(extractErrorCode(httpError('LEAVE_OVERLAP'))).toBe('LEAVE_OVERLAP');
    expect(extractErrorCode('TIME_INVALID_TRANSITION')).toBeUndefined();
  });
});

/* ── material.log_create ─────────────────────────────────────────────── */

describe('MaterialLogCreateSyncHandler', () => {
  const MATERIAL_ID = '77777777-7777-4777-8777-777777777777';
  const PROJECT_ID = '88888888-8888-4888-8888-888888888888';

  const validPayload = { material_id: MATERIAL_ID, quantity: 2 };
  const ctx = opContext('material.log_create', validPayload);

  const makeHandler = (consumeMock: ReturnType<typeof vi.fn>) =>
    new MaterialLogCreateSyncHandler({ consume: consumeMock } as never);

  it('accepts catalog and manual payloads', () => {
    const handler = makeHandler(vi.fn());
    expect(handler.validate(ctx).ok).toBe(true);
    expect(
      handler.validate(opContext('material.log_create', { manual_name: 'Grease', unit: 'pcs', quantity: 1 })).ok,
    ).toBe(true);
  });

  it('rejects ambiguous ids, bad quantities and malformed uuids', () => {
    const handler = makeHandler(vi.fn());
    expect(
      handler.validate(opContext('material.log_create', { material_id: MATERIAL_ID, manual_name: 'X', quantity: 1 })).ok,
    ).toBe(false);
    expect(handler.validate(opContext('material.log_create', { material_id: MATERIAL_ID, quantity: 0 })).ok).toBe(false);
    expect(handler.validate(opContext('material.log_create', { manual_name: 'X', quantity: NaN })).ok).toBe(false);
    expect(
      handler.validate(opContext('material.log_create', { material_id: 'not-a-uuid', quantity: 1 })).ok,
    ).toBe(false);
    expect(
      handler.validate(opContext('material.log_create', { manual_name: 'X', quantity: 1, task_id: 'bad' })).ok,
    ).toBe(false);
  });

  it('applies via MaterialsService.consume with clientRequestId = op_id (idempotency)', async () => {
    const consume = vi.fn().mockResolvedValue({ id: 'c-1', material_id: MATERIAL_ID, quantity: '2' });
    const handler = makeHandler(consume);
    const result = (await handler.apply(ctx)) as Record<string, unknown>;
    expect(result.consumption_id).toBe('c-1');
    expect(consume.mock.calls[0][1]).toMatchObject({
      materialId: MATERIAL_ID,
      quantity: 2,
      clientRequestId: '018f1c2e-9a01-7cc0-8a10-000000000042',
    });
  });

  it('maps MATERIAL_STOCK_CONFLICT to a permanent error classification', () => {
    const handler = makeHandler(vi.fn());
    const classification = handler.classifyError(httpError('MATERIAL_STOCK_CONFLICT'));
    expect(classification).toEqual({ retryable: false, code: 'MATERIAL_STOCK_CONFLICT' });
  });
});
