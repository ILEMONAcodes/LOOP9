import { Module } from '@nestjs/common';
import type {
  SyncHandler,
  SyncHandlerMap,
  SyncOperationType,
} from './sync.contracts.js';
import { SYNC_HANDLER_REGISTRY } from './sync.contracts.js';
import { AuthModule } from '../auth/auth.module.js';
import { ActivityModule } from '../activity/activity.module.js';
import { TimeModule } from '../time/time.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { LeaveModule } from '../leave/leave.module.js';
import { ChatModule } from '../chat/chat.module.js';
import { MaterialsModule } from '../materials/materials.module.js';
import { SyncController } from './sync.controller.js';
import { SyncBatchEngine } from './sync.engine.js';
import { SyncScrubService } from './sync.scrub.service.js';
import { SyncService } from './sync.service.js';
import { TimeTransitionSyncHandler } from './handlers/time.transition.handler.js';
import { TaskStatusChangeSyncHandler } from './handlers/task.status_change.handler.js';
import { TaskChecklistToggleSyncHandler } from './handlers/task.checklist_toggle.handler.js';
import {
  LeaveRequestCreateSyncHandler,
  LeaveRequestCancelSyncHandler,
} from './handlers/leave.handlers.js';
import { ChatMessageSendSyncHandler } from './handlers/chat.message_send.handler.js';
import { MaterialLogCreateSyncHandler } from './handlers/material.log_create.handler.js';

/**
 * Handler slot for op types whose owning module is not implemented yet:
 * Materials has no owner (PRD Q2 — decision open). Applying such an operation
 * fails retryable `SYNC_HANDLER_NOT_AVAILABLE`: it stays on the device and is
 * retried later, never dropped (ARCHITECTURE.md §7, PRD Q2).
 */
// All documented op types now have live handlers; new op types added to
// SyncOperationType must either ship a handler or add a slot here via
// UnavailableModuleSyncHandler so devices retry instead of silently dropping.

function buildHandlerMap(
  timeHandler: TimeTransitionSyncHandler,
  taskStatusHandler: TaskStatusChangeSyncHandler,
  taskChecklistHandler: TaskChecklistToggleSyncHandler,
  leaveCreateHandler: LeaveRequestCreateSyncHandler,
  leaveCancelHandler: LeaveRequestCancelSyncHandler,
  chatSendHandler: ChatMessageSendSyncHandler,
  materialLogHandler: MaterialLogCreateSyncHandler,
): SyncHandlerMap {
  const handlers = new Map<SyncOperationType, SyncHandler>();
  handlers.set('time.transition', timeHandler);
  handlers.set('task.status_change', taskStatusHandler);
  handlers.set('task.checklist_toggle', taskChecklistHandler);
  handlers.set('leave.request_create', leaveCreateHandler);
  handlers.set('leave.request_cancel', leaveCancelHandler);
  handlers.set('chat.message_send', chatSendHandler);
  handlers.set('material.log_create', materialLogHandler);
  return handlers;
}

/**
 * SyncModule (Task 7, ARCHITECTURE.md §7) — the anti-corruption layer between
 * the offline mobile client and the domain services. It owns `/sync/batch`,
 * the op ledger and the conflict endpoints; client operations themselves
 * never become domain events (AC-S5). `time.transition` delegates to Task 4's
 * `TimeService.applyTransition`; task/ leave/chat handlers delegate to the
 * Tasks/Leave/Chat/Materials services.
 */
@Module({
  imports: [AuthModule, ActivityModule, TimeModule, TasksModule, LeaveModule, ChatModule, MaterialsModule],
  controllers: [SyncController],
  providers: [
    TimeTransitionSyncHandler,
    TaskStatusChangeSyncHandler,
    TaskChecklistToggleSyncHandler,
    LeaveRequestCreateSyncHandler,
    LeaveRequestCancelSyncHandler,
    ChatMessageSendSyncHandler,
    MaterialLogCreateSyncHandler,
    {
      provide: SYNC_HANDLER_REGISTRY,
      useFactory: buildHandlerMap,
      inject: [
        TimeTransitionSyncHandler,
        TaskStatusChangeSyncHandler,
        TaskChecklistToggleSyncHandler,
        LeaveRequestCreateSyncHandler,
        LeaveRequestCancelSyncHandler,
        ChatMessageSendSyncHandler,
        MaterialLogCreateSyncHandler,
      ],
    },
    SyncBatchEngine,
    SyncService,
    SyncScrubService,
  ],
  exports: [SyncBatchEngine],
})
export class SyncModule {}
