import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { io, type Socket } from 'socket.io-client';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { ChatGateway } from '../src/modules/chat/chat.gateway.js';
import { ChatService } from '../src/modules/chat/chat.service.js';
import { DATABASE_POOL } from '../src/database/database.constants.js';

const JWT_SECRET = 'gateway-e2e-only-secret-with-over-32-chars';
const USER_A_ID = '11111111-1111-4111-8111-111111111111';
const USER_B_ID = '22222222-2222-4222-8222-222222222222';
const ROOM_ID = '33333333-3333-4333-8333-333333333333';

describe('ChatGateway E2E', () => {
  let gateway: ChatGateway;
  let jwt: JwtService;
  let ioServer: Server;
  let httpServer: ReturnType<typeof createServer>;
  let port: number;

  const mockPool = {
    query: vi.fn(async (sql: string, _params?: any[]) => {
      if (sql.includes('FROM chat_members')) {
        return { rows: [{ room_id: ROOM_ID }] };
      }
      return { rows: [] };
    }),
  };

  const mockChatService = {
    sendMessage: vi.fn(async (userId: string, roomId: string, dto: any) => {
      const msg = {
        id: 'msg-123',
        room_id: roomId,
        sender_id: userId,
        client_message_id: dto.clientMessageId,
        body: dto.body,
        seq: 1,
        created_at: new Date().toISOString(),
      };
      gateway.broadcastNewMessage(roomId, msg);
      return msg;
    }),

    markRead: vi.fn(async (userId: string, roomId: string, upToSeq: number) => {
      gateway.broadcastReadReceipt(roomId, userId, upToSeq);
      return { roomId, userId, lastReadSeq: upToSeq };
    }),

    listMessagesAfterSeq: vi.fn(async (_userId: string, _roomId: string, _afterSeq: number) => {
      return [
        {
          id: 'msg-missed',
          room_id: ROOM_ID,
          sender_id: USER_A_ID,
          body: 'Catch up message',
          seq: 2,
        },
      ];
    }),
  };

  beforeAll(async () => {
    httpServer = createServer();
    ioServer = new Server(httpServer, { cors: { origin: '*' } });

    const moduleRef = await Test.createTestingModule({
      imports: [JwtModule.register({})],
      providers: [
        ChatGateway,
        { provide: ConfigService, useValue: { getOrThrow: () => JWT_SECRET } },
        { provide: DATABASE_POOL, useValue: mockPool },
        { provide: ChatService, useValue: mockChatService },
      ],
    }).compile();

    jwt = moduleRef.get(JwtService);
    gateway = moduleRef.get(ChatGateway);

    const chatNamespace = ioServer.of('/chat');
    gateway.afterInit(chatNamespace);
    chatNamespace.on('connection', (socket) => {
      void gateway.handleConnection(socket);

      socket.on('message:send', async (data, ack) => {
        const res = await gateway.handleSendMessage(socket, data);
        if (typeof ack === 'function') ack(res);
      });

      socket.on('message:read', async (data, ack) => {
        const res = await gateway.handleMarkRead(socket, data);
        if (typeof ack === 'function') ack(res);
      });

      socket.on('room:sync', async (data, ack) => {
        const res = await gateway.handleRoomSync(socket, data);
        if (typeof ack === 'function') ack(res);
      });

      socket.on('typing:start', async (data) => {
        await gateway.handleTypingStart(socket, data);
      });

      socket.on('typing:stop', async (data) => {
        await gateway.handleTypingStop(socket, data);
      });

      socket.on('disconnect', () => {
        gateway.handleDisconnect(socket);
      });
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, () => {
        port = (httpServer.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await ioServer.close();
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
  });

  function token(userId: string): string {
    return jwt.sign(
      { sub: userId, sid: `session-${userId}`, role: 'technician', org: '11111111-1111-4111-8111-111111111111' },
      { secret: JWT_SECRET, expiresIn: '15m', algorithm: 'HS256' },
    );
  }

  function createClient(authToken: string): Socket {
    return io(`http://localhost:${port}/chat`, {
      auth: { token: authToken },
      transports: ['websocket'],
      forceNew: true,
    });
  }

  it('authenticates and auto-joins room channels on connection', async () => {
    const client = createClient(token(USER_A_ID));
    await new Promise<void>((resolve) => client.on('connect', () => resolve()));
    expect(client.connected).toBe(true);
    client.disconnect();
  });

  it('disconnects unauthenticated socket missing token', async () => {
    const client = io(`http://localhost:${port}/chat`, {
      auth: {},
      transports: ['websocket'],
      forceNew: true,
    });
    await new Promise<void>((resolve) => client.on('disconnect', () => resolve()));
    expect(client.connected).toBe(false);
  });

  it('broadcasts message:new to room members when a message is sent', async () => {
    const clientA = createClient(token(USER_A_ID));
    const clientB = createClient(token(USER_B_ID));

    await Promise.all([
      new Promise<void>((resolve) => clientA.on('connect', () => resolve())),
      new Promise<void>((resolve) => clientB.on('connect', () => resolve())),
    ]);

    const receivedPromise = new Promise<any>((resolve) => {
      clientB.on('message:new', (msg) => resolve(msg));
    });

    const ackPromise = new Promise<any>((resolve) => {
      clientA.emit(
        'message:send',
        {
          roomId: ROOM_ID,
          clientMessageId: 'c123',
          body: 'Realtime hello',
        },
        (ack: any) => resolve(ack),
      );
    });

    const [ack, received] = await Promise.all([ackPromise, receivedPromise]);
    expect(ack.status).toBe('ok');
    expect(received.body).toBe('Realtime hello');
    expect(received.sender_id).toBe(USER_A_ID);

    clientA.disconnect();
    clientB.disconnect();
  });

  it('broadcasts message:read when user marks messages as read', async () => {
    const clientA = createClient(token(USER_A_ID));
    const clientB = createClient(token(USER_B_ID));

    await Promise.all([
      new Promise<void>((resolve) => clientA.on('connect', () => resolve())),
      new Promise<void>((resolve) => clientB.on('connect', () => resolve())),
    ]);

    const readPromise = new Promise<any>((resolve) => {
      clientA.on('message:read', (data) => resolve(data));
    });

    clientB.emit('message:read', { roomId: ROOM_ID, upToSeq: 5 });
    const readEvent = await readPromise;

    expect(readEvent.roomId).toBe(ROOM_ID);
    expect(readEvent.userId).toBe(USER_B_ID);
    expect(readEvent.lastReadSeq).toBe(5);

    clientA.disconnect();
    clientB.disconnect();
  });

  it('supports reconnection catch-up via room:sync', async () => {
    const clientA = createClient(token(USER_A_ID));
    await new Promise<void>((resolve) => clientA.on('connect', () => resolve()));

    const syncPromise = new Promise<any>((resolve) => {
      clientA.emit('room:sync', { roomId: ROOM_ID, afterSeq: 1 }, (res: any) => resolve(res));
    });

    const res = await syncPromise;
    expect(res.status).toBe('ok');
    expect(res.data.length).toBe(1);
    expect(res.data[0].body).toBe('Catch up message');

    clientA.disconnect();
  });
});
