import type { INestApplication } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';

export class RedisIoAdapter extends IoAdapter {
  private readonly pubClient: Redis;
  private readonly subClient: Redis;
  private closing?: Promise<void>;

  constructor(app: INestApplication, redisUrl: string) {
    super(app);
    this.pubClient = new Redis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: false });
    this.subClient = this.pubClient.duplicate();
    this.pubClient.on('error', () => this.logger.error('Socket.IO Redis publisher connection error'));
    this.subClient.on('error', () => this.logger.error('Socket.IO Redis subscriber connection error'));
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, options);
    // Nest gives gateways a Namespace, so install the Redis adapter on the root Server here.
    server.adapter(createAdapter(this.pubClient, this.subClient));
    return server;
  }

  override async close(server: Server): Promise<void> {
    try {
      await super.close(server);
    } finally {
      this.closing ??= Promise.resolve().then(() => {
        this.pubClient.disconnect();
        this.subClient.disconnect();
      });
    }
    await this.closing;
  }
}
