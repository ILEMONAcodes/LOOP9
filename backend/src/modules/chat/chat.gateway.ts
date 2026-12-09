import {
  Inject,
  Injectable,
  Logger,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import type { Pool } from 'pg';
import { RequestContextStorage } from '../../common/context/request-context.storage.js';
import { DATABASE_POOL } from '../../database/database.constants.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { ChatService } from './chat.service.js';
import type { SendMessageDto } from './dto/send-message.dto.js';

@Injectable()
@WebSocketGateway({ namespace: '/chat' })
export class ChatGateway
  implements OnGatewayInit<Namespace>, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(ChatGateway.name);

  @WebSocketServer()
  private server!: Namespace;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    @Inject(forwardRef(() => ChatService)) private readonly chatService: InstanceType<typeof ChatService>,
    @Optional() private readonly contexts?: RequestContextStorage,
  ) {}

  private asOrganization<T>(user: AuthenticatedUser, work: () => T): T {
    if (!this.contexts) return work();
    return this.contexts.run(
      { userId: user.sub, role: user.role, organizationId: user.org },
      work,
    );
  }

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
      if (
        !user.sub || !user.sid || !user.org
        || !['owner', 'manager', 'technician'].includes(user.role)
      ) {
        throw new Error('Invalid claims');
      }
      socket.data.user = user;
      await socket.join(`user:${user.sub}`);

      // Auto-join active chat rooms
      const { rows } = await this.asOrganization(user, () => this.pool.query<{ room_id: string }>(
        `SELECT cm.room_id FROM chat_members cm JOIN chat_rooms cr ON cr.id=cm.room_id
         WHERE cm.user_id = $1 AND cm.left_at IS NULL AND cr.deleted_at IS NULL
           AND (cr.project_id IS NULL OR EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id=cr.project_id AND pm.user_id=$1 AND pm.ended_at IS NULL))
           AND (cr.room_kind <> 'admin' OR $2 IN ('owner','manager'))`,
        [user.sub, user.role],
      ));
      for (const row of rows) {
        await socket.join(`room:${row.room_id}`);
      }
    } catch {
      socket.disconnect(true);
    }
  }

  handleDisconnect(_socket: Socket): void {
    // Socket.IO automatically cleans up room memberships on disconnect.
  }

  @SubscribeMessage('message:send')
  async handleSendMessage(
    @ConnectedSocket() socket: Socket,
    @MessageBody() data: { roomId: string } & SendMessageDto,
  ) {
    const user = socket.data.user as AuthenticatedUser;
    if (!user) return { error: 'UNAUTHORIZED' };
    try {
      const message = await this.asOrganization(user, () => this.chatService.sendMessage(user.sub, data.roomId, data));
      return { status: 'ok', data: message };
    } catch (err: unknown) {
      const errorObj = err as { getResponse?: () => unknown; message?: string };
      return {
        status: 'error',
        error: errorObj.getResponse ? errorObj.getResponse() : errorObj.message,
      };
    }
  }

  @SubscribeMessage('message:read')
  async handleMarkRead(
    @ConnectedSocket() socket: Socket,
    @MessageBody() data: { roomId: string; upToSeq: number },
  ) {
    const user = socket.data.user as AuthenticatedUser;
    if (!user) return { error: 'UNAUTHORIZED' };
    try {
      const result = await this.asOrganization(user, () => this.chatService.markRead(user.sub, data.roomId, data.upToSeq));
      return { status: 'ok', data: result };
    } catch (err: unknown) {
      const errorObj = err as { getResponse?: () => unknown; message?: string };
      return {
        status: 'error',
        error: errorObj.getResponse ? errorObj.getResponse() : errorObj.message,
      };
    }
  }

  @SubscribeMessage('room:sync')
  async handleRoomSync(
    @ConnectedSocket() socket: Socket,
    @MessageBody() data: { roomId: string; afterSeq: number },
  ) {
    const user = socket.data.user as AuthenticatedUser;
    if (!user) return { error: 'UNAUTHORIZED' };
    try {
      const messages = await this.asOrganization(user, () => this.chatService.listMessagesAfterSeq(
        user.sub,
        data.roomId,
        data.afterSeq,
      ));
      return { status: 'ok', data: messages };
    } catch (err: unknown) {
      const errorObj = err as { getResponse?: () => unknown; message?: string };
      return {
        status: 'error',
        error: errorObj.getResponse ? errorObj.getResponse() : errorObj.message,
      };
    }
  }

  @SubscribeMessage('room:join')
  async handleRoomJoin(
    @ConnectedSocket() socket: Socket,
    @MessageBody() data: { roomId: string },
  ) {
    const user = socket.data.user as AuthenticatedUser;
    if (!user || !data?.roomId || !(await this.asOrganization(user, () => this.chatService.canAccessRoom(user.sub, data.roomId)))) return;
    await socket.join(`room:${data.roomId}`);
    return { status: 'ok', roomId: data.roomId };
  }

  @SubscribeMessage('typing:start')
  async handleTypingStart(
    @ConnectedSocket() socket: Socket,
    @MessageBody() data: { roomId: string },
  ) {
    const user = socket.data.user as AuthenticatedUser;
    if (!user || !data?.roomId || !(await this.asOrganization(user, () => this.chatService.canAccessRoom(user.sub, data.roomId)))) return;
    socket.to(`room:${data.roomId}`).emit('typing:start', {
      roomId: data.roomId,
      userId: user.sub,
    });
  }

  @SubscribeMessage('typing:stop')
  async handleTypingStop(
    @ConnectedSocket() socket: Socket,
    @MessageBody() data: { roomId: string },
  ) {
    const user = socket.data.user as AuthenticatedUser;
    if (!user || !data?.roomId || !(await this.asOrganization(user, () => this.chatService.canAccessRoom(user.sub, data.roomId)))) return;
    socket.to(`room:${data.roomId}`).emit('typing:stop', {
      roomId: data.roomId,
      userId: user.sub,
    });
  }

  // --- Gateway Broadcast Methods ---

  broadcastNewMessage(roomId: string, message: unknown): void {
    if (!this.server) return;
    this.server.to(`room:${roomId}`).emit('message:new', message);
  }

  broadcastReadReceipt(roomId: string, userId: string, lastReadSeq: number): void {
    if (!this.server) return;
    this.server.to(`room:${roomId}`).emit('message:read', {
      roomId,
      userId,
      lastReadSeq,
    });
  }

  broadcastDeletedMessage(roomId: string, messageId: string): void {
    if (!this.server) return;
    this.server.to(`room:${roomId}`).emit('message:deleted', {
      roomId,
      messageId,
    });
  }

  broadcastMemberAdded(roomId: string, member: unknown): void {
    if (!this.server) return;
    this.server.to(`room:${roomId}`).emit('member:added', {
      roomId,
      member,
    });
  }

  broadcastMemberRemoved(roomId: string, userId: string): void {
    if (!this.server) return;
    this.server.to(`room:${roomId}`).emit('member:removed', {
      roomId,
      userId,
    });
  }

  async joinSocketRoom(userId: string, roomId: string): Promise<void> {
    await this.boundedRoomSync(async () => {
      if (!this.server) return;
      const sockets = await this.server.in(`user:${userId}`).fetchSockets();
      for (const socket of sockets) {
        socket.join(`room:${roomId}`);
      }
    });
  }

  async leaveSocketRoom(userId: string, roomId: string): Promise<void> {
    await this.boundedRoomSync(async () => {
      if (!this.server) return;
      const sockets = await this.server.in(`user:${userId}`).fetchSockets();
      for (const socket of sockets) {
        socket.leave(`room:${roomId}`);
      }
    });
  }

  async syncProjectRooms(userId: string, projectId: string): Promise<void> {
    await this.boundedRoomSync(async () => {
      if (!this.server) return;
      const { rows } = await this.pool.query<{ room_id: string; is_member: boolean }>(
        `SELECT cr.id AS room_id, COALESCE(cm.left_at IS NULL AND pm.ended_at IS NULL, false) AS is_member
         FROM chat_rooms cr
         LEFT JOIN chat_members cm ON cm.room_id=cr.id AND cm.user_id=$2
         LEFT JOIN project_memberships pm ON pm.project_id=cr.project_id AND pm.user_id=$2
         WHERE cr.project_id=$1 AND cr.deleted_at IS NULL`, [projectId,userId],
      );
      const sockets = await this.server.in(`user:${userId}`).fetchSockets();
      for (const row of rows) {
        for (const socket of sockets) {
          if (row.is_member) await socket.join(`room:${row.room_id}`);
          else await socket.leave(`room:${row.room_id}`);
        }
      }
    });
  }

  /**
   * Room-membership sync is best-effort: `chat_members` / `project_memberships`
   * are the source of truth and clients re-join every room on connect
   * (handleConnection) and via `room:sync`. With the Socket.IO Redis adapter,
   * `fetchSockets()` waits on a Redis pub/sub round-trip that never resolves
   * when Redis is unreachable — and REST flows await these methods *inside an
   * open DB transaction* (e.g.createProject→createProjectRoom), where an
   * unbounded wait stalls the request until the client times out. So every
   * room sync is time-bounded and error-swallowed instead.
   */
  private static readonly ROOM_SYNC_TIMEOUT_MS = 3_000;

  private async boundedRoomSync(op: () => Promise<void>): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        op(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`did not settle within ${ChatGateway.ROOM_SYNC_TIMEOUT_MS}ms`)),
            ChatGateway.ROOM_SYNC_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (e) {
      this.logger.warn(
        `Socket room sync skipped: ${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
