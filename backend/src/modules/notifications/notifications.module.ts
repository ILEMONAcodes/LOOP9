import { Module } from '@nestjs/common';
import { QueueModule } from '../../queue/queue.module.js';
import { DevicesController } from './controllers/devices.controller.js';
import { NotificationsController } from './controllers/notifications.controller.js';
import {
  DefaultExpoClient,
  EXPO_CLIENT_TOKEN,
} from './services/expo-client.provider.js';
import { DevicesService } from './services/devices.service.js';
import { NotificationTemplatesService } from './services/notification-templates.service.js';
import { NotificationsService } from './services/notifications.service.js';
import { PushDispatcherWorker } from './workers/push-dispatcher.worker.js';
import { NotificationPolicyConsumer } from './consumers/notification-policy.consumer.js';
import { ProjectReminderService } from '../projects/project-reminder.service.js';

@Module({
  imports: [QueueModule],
  controllers: [DevicesController, NotificationsController],
  providers: [
    DefaultExpoClient,
    { provide: EXPO_CLIENT_TOKEN, useExisting: DefaultExpoClient },
    DevicesService,
    NotificationsService,
    NotificationTemplatesService,
    PushDispatcherWorker,
    NotificationPolicyConsumer,
    ProjectReminderService,
  ],
  exports: [
    NotificationsService,
    DevicesService,
    NotificationTemplatesService,
    EXPO_CLIENT_TOKEN,
    ProjectReminderService,
  ],
})
export class NotificationsModule {}
