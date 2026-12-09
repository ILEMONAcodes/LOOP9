import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ActivityModule } from '../modules/activity/activity.module.js';
import { TimeModule } from '../modules/time/time.module.js';
import { EventConsumerService } from './event-consumer.service.js';
import { OutboxPublisher } from './outbox.publisher.js';
import { QueueService } from './queue.service.js';

@Global()
@Module({
  imports: [ConfigModule, ActivityModule, TimeModule],
  providers: [QueueService, OutboxPublisher, EventConsumerService],
  exports: [QueueService, OutboxPublisher],
})
export class QueueModule {}
