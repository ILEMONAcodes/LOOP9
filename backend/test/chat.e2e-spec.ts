import {
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../src/modules/auth/guards/roles.guard.js';
import { JwtStrategy } from '../src/modules/auth/strategies/jwt.strategy.js';
import { ChatController } from '../src/modules/chat/chat.controller.js';
import { ChatService } from '../src/modules/chat/chat.service.js';

const JWT_SECRET = 'chat-e2e-only-secret-with-more-than-32-chars';
const MANAGER_ID = '22222222-2222-4222-8222-222222222222';
const TECH_A_ID = '33333333-3333-4333-8333-333333333333';
const TECH_B_ID = '44444444-4444-4444-8444-444444444444';
const NON_MEMBER_ID = '99999999-9999-4999-8999-999999999999';
const ROOM_ID = '55555555-5555-4555-8555-555555555555';
const PROJECT_ID = '88888888-8888-4888-8888-888888888888';
const MESSAGE_ID = '66666666-6666-4666-8666-666666666666';
const CLIENT_MSG_ID = '77777777-7777-4777-8777-777777777777';

describe('ChatModule E2E', () => {
  let app: NestFastifyApplication;
  let jwt: JwtService;

  const roomsMap = new Map<string, any>();
  const messagesList: any[] = [];
  const readStateMap = new Map<string, number>();

  const chatService = {
    listRooms: vi.fn(async (_userId: string) => Array.from(roomsMap.values())),

    createOrGetDm: vi.fn(async (userId: string, targetUserId: string) => {
      const dmKey = [userId, targetUserId].sort().join(':');
      let room = Array.from(roomsMap.values()).find((r) => r.dm_key === dmKey);
      if (!room) {
        room = {
          id: ROOM_ID,
          type: 'direct',
          dm_key: dmKey,
          created_by: userId,
          last_seq: 0,
          members: [
            { user_id: userId, role: 'member' },
            { user_id: targetUserId, role: 'member' },
          ],
        };
        roomsMap.set(ROOM_ID, room);
      }
      return room;
    }),

    getRoomDetails: vi.fn(async (userId: string, roomId: string) => {
      const room = roomsMap.get(roomId);
      const isMember = room?.members?.some((m: any) => m.user_id === userId);
      if (!room || !isMember) {
        throw new NotFoundException({ code: 'CHAT_ROOM_NOT_FOUND' });
      }
      return room;
    }),

    addMember: vi.fn(async (ctx: any, roomId: string, targetUserId: string) => {
      const room = roomsMap.get(roomId);
      if (!room) throw new NotFoundException({ code: 'CHAT_ROOM_NOT_FOUND' });
      const caller = room.members.find((m: any) => m.user_id === ctx.userId);
      if (ctx.role !== 'owner' && ctx.role !== 'manager' && caller?.role !== 'moderator') {
        throw new ForbiddenException({ code: 'FORBIDDEN_MANAGE_MEMBERS' });
      }
      const member = { room_id: roomId, user_id: targetUserId, role: 'member' };
      room.members.push(member);
      return member;
    }),

    removeMember: vi.fn(async (ctx: any, roomId: string, targetUserId: string) => {
      const room = roomsMap.get(roomId);
      if (!room) throw new NotFoundException({ code: 'CHAT_ROOM_NOT_FOUND' });
      const caller = room.members.find((m: any) => m.user_id === ctx.userId);
      if (
        ctx.userId !== targetUserId &&
        ctx.role !== 'owner' &&
        ctx.role !== 'manager' &&
        caller?.role !== 'moderator'
      ) {
        throw new ForbiddenException({ code: 'FORBIDDEN_MANAGE_MEMBERS' });
      }
      room.members = room.members.filter((m: any) => m.user_id !== targetUserId);
      return { status: 'ok' };
    }),

    sendMessage: vi.fn(async (userId: string, roomId: string, dto: any) => {
      const room = roomsMap.get(roomId);
      const isMember = room?.members?.some((m: any) => m.user_id === userId);
      if (!isMember) throw new ForbiddenException({ code: 'CHAT_NOT_MEMBER' });

      // Deduplication check
      const existing = messagesList.find(
        (m) =>
          m.room_id === roomId &&
          m.sender_id === userId &&
          m.client_message_id === dto.clientMessageId,
      );
      if (existing) return existing;

      room.last_seq = (room.last_seq || 0) + 1;
      const msg = {
        id: MESSAGE_ID,
        room_id: roomId,
        sender_id: userId,
        client_message_id: dto.clientMessageId,
        body: dto.body,
        seq: room.last_seq,
        created_at: new Date(),
        attachments: [],
        read_by: [],
      };
      messagesList.push(msg);
      readStateMap.set(userId, room.last_seq);
      return msg;
    }),

    markRead: vi.fn(async (userId: string, roomId: string, upToSeq: number) => {
      const room = roomsMap.get(roomId);
      const isMember = room?.members?.some((m: any) => m.user_id === userId);
      if (!isMember) throw new ForbiddenException({ code: 'CHAT_NOT_MEMBER' });

      const prev = readStateMap.get(userId) || 0;
      const finalSeq = Math.max(prev, upToSeq);
      readStateMap.set(userId, finalSeq);
      return { roomId, userId, lastReadSeq: finalSeq };
    }),

    listMessages: vi.fn(async (userId: string, roomId: string, beforeSeq?: number) => {
      const room = roomsMap.get(roomId);
      const isMember = room?.members?.some((m: any) => m.user_id === userId);
      if (!isMember) throw new ForbiddenException({ code: 'CHAT_NOT_MEMBER' });

      let list = messagesList.filter((m) => m.room_id === roomId);
      if (beforeSeq) {
        list = list.filter((m) => m.seq < beforeSeq);
      }
      return { data: list, nextCursor: undefined };
    }),

    deleteMessage: vi.fn(async (ctx: any, messageId: string) => {
      const msg = messagesList.find((m) => m.id === messageId);
      if (!msg) throw new NotFoundException({ code: 'CHAT_MESSAGE_NOT_FOUND' });

      if (
        msg.sender_id !== ctx.userId &&
        ctx.role !== 'owner' &&
        ctx.role !== 'manager'
      ) {
        throw new ForbiddenException({ code: 'FORBIDDEN_MODERATION' });
      }

      msg.deleted_at = new Date();
      return { id: messageId, deleted: true };
    }),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({})],
      controllers: [ChatController],
      providers: [
        JwtStrategy,
        JwtAuthGuard,
        RolesGuard,
        { provide: ConfigService, useValue: { get: () => JWT_SECRET } },
        { provide: ChatService, useValue: chatService },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    jwt = app.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
  });

  function token(userId: string, role: string): string {
    return jwt.sign(
      { sub: userId, sid: `session-${userId}`, role, org: '11111111-1111-4111-8111-111111111111' },
      { secret: JWT_SECRET, expiresIn: '15m', algorithm: 'HS256' },
    );
  }

  it('creates or retrieves direct message room between two employees idempotently', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/chat/dm',
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
      payload: { targetUserId: TECH_B_ID, projectId: PROJECT_ID },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.type).toBe('direct');
  });

  it('lists chat rooms for member', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/chat/rooms',
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.length).toBeGreaterThan(0);
  });

  it('gets room details for active member', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/chat/rooms/${ROOM_ID}`,
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.id).toBe(ROOM_ID);
  });

  it('returns 404 when non-member requests room details (anti-enumeration)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/chat/rooms/${ROOM_ID}`,
      headers: { authorization: `Bearer ${token(NON_MEMBER_ID, 'technician')}` },
    });
    expect(res.statusCode).toBe(404);
  });

  it('rejects sending message from a non-member with 403', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/chat/rooms/${ROOM_ID}/messages`,
      headers: { authorization: `Bearer ${token(NON_MEMBER_ID, 'technician')}` },
      payload: {
        clientMessageId: CLIENT_MSG_ID,
        body: 'Unauthorized ping',
      },
    });
    expect(res.statusCode).toBe(403);
  });

  it('allows active room member to send message and assigns sequential seq', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/chat/rooms/${ROOM_ID}/messages`,
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
      payload: {
        clientMessageId: CLIENT_MSG_ID,
        body: 'Hello everyone!',
      },
    });
    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.payload);
    expect(body.id).toBe(MESSAGE_ID);
    expect(body.seq).toBe(1);
  });

  it('deduplicates sending message with duplicate clientMessageId', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/chat/rooms/${ROOM_ID}/messages`,
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
      payload: {
        clientMessageId: CLIENT_MSG_ID,
        body: 'Hello everyone!',
      },
    });
    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.payload);
    expect(body.id).toBe(MESSAGE_ID);
    expect(body.seq).toBe(1);
  });

  it('advances read state monotonically via POST /chat/rooms/:id/read', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/chat/rooms/${ROOM_ID}/read`,
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
      payload: { upToSeq: 1 },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.lastReadSeq).toBe(1);
  });

  it('lists messages for active member', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/chat/rooms/${ROOM_ID}/messages`,
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.data.length).toBeGreaterThan(0);
  });

  it('rejects deleting someone else message by normal technician with 403', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/v1/chat/messages/${MESSAGE_ID}`,
      headers: { authorization: `Bearer ${token(TECH_B_ID, 'technician')}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it('allows manager to moderate/delete message with 200', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/v1/chat/messages/${MESSAGE_ID}`,
      headers: { authorization: `Bearer ${token(MANAGER_ID, 'manager')}` },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.deleted).toBe(true);
  });
});
