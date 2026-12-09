import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AuthModule } from '../auth/auth.module.js';
import { ActivityExceptionFilter } from './activity-exception.filter.js';
import { ActivityController } from './activity.controller.js';
import { ActivityLogService } from './activity-log.service.js';

/**
 * ActivityModule — activity/error log backing the admin panel "Activity" view.
 *
 * `ActivityLogService` is exported so feature modules (export, sync, queue)
 * record their own errors and info events; the global catch-all exception
 * filter (APP_FILTER) records failed HTTP requests (5xx). Health probes and
 * 4xx client errors are skipped.
 */
@Module({
  imports: [AuthModule],
  controllers: [ActivityController],
  providers: [
    ActivityLogService,
    { provide: APP_FILTER, useClass: ActivityExceptionFilter },
  ],
  exports: [ActivityLogService],
})
export class ActivityModule {}
