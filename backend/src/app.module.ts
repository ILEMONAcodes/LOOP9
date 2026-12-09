import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { resolve } from 'node:path';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { RequestContextInterceptor } from './common/context/request-context.interceptor.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { ActivityModule } from './modules/activity/activity.module.js';
import { ExportModule } from './modules/export/export.module.js';
import { GeoModule } from './modules/geo/geo.module.js';
import { TimeModule } from './modules/time/time.module.js';
import { SyncModule } from './modules/sync/sync.module.js';
import { QueueModule } from './queue/queue.module.js';
import { ClockModule } from './common/services/clock.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { TasksModule } from './modules/tasks/tasks.module.js';
import { LeaveModule } from './modules/leave/leave.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { ChatModule } from './modules/chat/chat.module.js';
import { MaterialsModule } from './modules/materials/materials.module.js';
import { DocumentsModule } from './modules/documents/documents.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [
        resolve(process.cwd(), '../.env.local'),
        resolve(process.cwd(), '.env'),
        resolve(process.cwd(), '.env.local'),
      ],
    }),
    ClockModule,
    DatabaseModule,
    HealthModule,
    AuthModule,
    AdminModule,
    ActivityModule,
    ExportModule,
    GeoModule,
    TimeModule,
    SyncModule,
    QueueModule,
    NotificationsModule,
    TasksModule,
    LeaveModule,
    MediaModule,
    ChatModule,
    MaterialsModule,
    DocumentsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_INTERCEPTOR, useClass: RequestContextInterceptor },
  ],
})
export class AppModule {}
