import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import type { AuthenticatedUser } from '../auth/auth.types.js';

@Injectable()
@WebSocketGateway({ namespace: '/presence' })
export class TimeGateway implements OnGatewayInit<Namespace>, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  private server!: Namespace;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  afterInit(server: Namespace): void {
    this.server = server;
  }

  async handleConnection(socket: Socket): Promise<void> {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string') throw new Error('Missing token');
      const user = await this.jwt.verifyAsync<AuthenticatedUser>(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        algorithms: ['HS256'],
      });
      if (!user.sub || !user.sid || !user.org || !['owner', 'manager', 'technician'].includes(user.role)) {
        throw new Error('Invalid claims');
      }
      socket.data.user = user;
      await socket.join(`user:${user.sub}`);
      if (user.role === 'owner' || user.role === 'manager') {
        await socket.join('managers');
      }
    } catch {
      socket.disconnect(true);
    }
  }

  handleDisconnect(_socket: Socket): void {
    // Socket.IO removes room membership when the client disconnects.
  }

  publishPresence(entry: unknown): void {
    this.server
      .to('managers')
      .emit('presence:update', entry);
  }
}
