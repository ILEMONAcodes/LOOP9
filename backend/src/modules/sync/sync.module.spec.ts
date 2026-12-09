import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import type { SyncHandler } from './sync.contracts.js';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { SYNC_ERROR_CODES, SYNC_HANDLER_REGISTRY } from './sync.contracts.js';
import { SyncModule } from './sync.module.js';
import { TimeService } from '../time/time.service.js';
import { TasksService } from '../tasks/tasks.service.js';
import { LeaveService } from '../leave/leave.service.js';
import { ChatService } from '../chat/chat.service.js';

describe('SyncModule handler registry', () => {
  it('registers the real handlers for every owned op type and keeps the material slot unavailable', async () => {
    const moduleRef = await Test.createTestingModule({
      // ConfigModule is global in the real app; the auth/media modules read
      // it at construction time.
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          // Minimal config values construction-time validation looks for; the
          // registry wiring itself never contacts the database or JWS layer.
          load: [
            () => ({
              DATABASE_URL: 'postgres://unused:unused@127.0.0.1:5/unused',
              JWT_ACCESS_SECRET: 'sync-module-spec-secret-more-32-characters',
              JWT_REFRESH_SECRET: 'sync-module-spec-refresh-secret',
            }),
          ],
        }),
        SyncModule,
      ],
    })
      // Registry construction never touches the database.
      .overrideProvider(DATABASE_POOL)
      .useValue({ query: async () => ({ rows: [] as unknown[] }) })
      .overrideProvider(TimeService)
      .useValue({ applyTransition: async () => ({}) })
      .overrideProvider(TasksService)
      .useValue({ changeStatus: async () => ({}), toggleChecklist: async () => ({}) })
      .overrideProvider(LeaveService)
      .useValue({ createRequest: async () => ({}), cancelRequest: async () => ({}) })
      .overrideProvider(ChatService)
      .useValue({ sendMessage: async () => ({}) })
      .compile();

    const registry = moduleRef.get(SYNC_HANDLER_REGISTRY) as ReadonlyMap<
      string,
      SyncHandler
    >;

    for (const opType of [
      'time.transition',
      'task.status_change',
      'task.checklist_toggle',
      'leave.request_create',
      'leave.request_cancel',
      'chat.message_send',
    ] as const) {
      const handler = registry.get(opType);
      expect(handler, opType).toBeDefined();
      expect(handler!.availability).toEqual({ available: true });
      // Presence of the full SyncHandler surface (prototype methods).
      expect(
        'validate' in handler! &&
          'apply' in handler! &&
          'classifyError' in handler!,
      ).toBe(true);
    }

    // plan.md decision 4/11: Materials has an owner now, so material.log_create
    // is a live handler (previously a pending slot); it reuses
    // MaterialsService.consume, so T5 inventory safeguards hold on the sync path.
    const materialHandler = registry.get('material.log_create');
    expect(materialHandler).toBeDefined();
    expect(materialHandler!.availability).toEqual({ available: true });
    expect(
      'validate' in materialHandler! && 'apply' in materialHandler! && 'classifyError' in materialHandler!,
    ).toBe(true);
  });
});
