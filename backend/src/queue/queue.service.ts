import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker, type JobsOptions, type Processor, type WorkerOptions } from 'bullmq';
import { Redis } from 'ioredis';

@Injectable()
export class QueueService implements OnApplicationShutdown {
  private readonly logger = new Logger(QueueService.name);
  private readonly connection: Redis;
  private readonly queues = new Map<string, Queue>();
  private readonly workers = new Set<Worker>();

  constructor(config: ConfigService) {
    const redisUrl = config.get<string>('REDIS_URL');
    if (!redisUrl) throw new Error('REDIS_URL is required to start the worker queue module');
    // BullMQ blocking commands need a dedicated connection with these settings.
    this.connection = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
    this.connection.on('error', () => this.logger.error('Redis queue connection error'));
  }

  queue(name: string, defaultJobOptions?: JobsOptions): Queue {
    const existing = this.queues.get(name);
    if (existing) return existing;
    const queue = new Queue(name, {
      connection: this.connection,
      defaultJobOptions: defaultJobOptions ?? {
        attempts: 5,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: { age: 86_400, count: 10_000 },
      },
    });
    queue.on('error', () => this.logger.error(`BullMQ queue ${name} error`));
    this.queues.set(name, queue);
    return queue;
  }

  worker<Data = unknown, Result = unknown>(
    name: string,
    processor: Processor<Data, Result>,
    options: Omit<WorkerOptions, 'connection'> = {},
  ): Worker<Data, Result> {
    const worker = new Worker<Data, Result>(name, processor, {
      ...options,
      connection: this.connection,
    });
    worker.on('error', () => this.logger.error(`BullMQ worker ${name} error`));
    this.workers.add(worker);
    worker.on('closed', () => this.workers.delete(worker));
    return worker;
  }

  async closeWorker(worker: Worker): Promise<void> {
    this.workers.delete(worker);
    await worker.close();
  }

  async onApplicationShutdown(): Promise<void> {
    try {
      await Promise.all([
        ...[...this.workers].map((worker) => worker.close()),
        ...[...this.queues.values()].map((queue) => queue.close()),
      ]);
    } finally {
      // quit() waits for a Redis handshake; disconnect also releases clients when Redis is unreachable.
      this.connection.disconnect();
    }
  }
}
