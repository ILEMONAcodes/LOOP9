import {
  BadRequestException,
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
import { MediaController } from '../src/modules/media/media.controller.js';
import { MediaService } from '../src/modules/media/media.service.js';

const JWT_SECRET = 'media-e2e-only-secret-with-more-than-32-chars';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const NON_MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const ROOM_ID = '33333333-3333-4333-8333-333333333333';
const ATTACHMENT_ID = '44444444-4444-4444-8444-444444444444';

describe('MediaModule E2E', () => {
  let app: NestFastifyApplication;
  let jwt: JwtService;

  const mediaService = {
    // Controller now passes a { userId, role } context object (scoped media).
    requestUploadUrl: vi.fn(async (ctx: { userId: string; role: string }, dto: any) => {
      if (ctx.userId === NON_MEMBER_ID) {
        throw new ForbiddenException({ code: 'CHAT_NOT_MEMBER' });
      }
      return {
        id: ATTACHMENT_ID,
        uploadUrl: 'https://r2.test/upload-presigned-url',
        storageKey: `chat/${dto.roomId}/${ATTACHMENT_ID}`,
        publicUrl: `https://pub.test/chat/${dto.roomId}/${ATTACHMENT_ID}`,
        expiresInSeconds: 900,
      };
    }),

    confirmUpload: vi.fn(async (ctx: { userId: string; role: string }, attachmentId: string) => {
      if (attachmentId !== ATTACHMENT_ID) {
        throw new NotFoundException({ code: 'MEDIA_NOT_FOUND' });
      }
      return {
        id: attachmentId,
        uploader_id: ctx.userId,
        room_id: ROOM_ID,
        storage_key: `chat/${ROOM_ID}/${attachmentId}`,
        bucket: 'timetracking',
        content_type: 'image/png',
        size_bytes: 1024,
        status: 'ready',
        url: `https://pub.test/chat/${ROOM_ID}/${attachmentId}`,
      };
    }),

    getMedia: vi.fn(async (ctx: { userId: string; role: string }, attachmentId: string) => {
      if (ctx.userId === NON_MEMBER_ID || attachmentId !== ATTACHMENT_ID) {
        throw new NotFoundException({ code: 'MEDIA_NOT_FOUND' });
      }
      return {
        id: attachmentId,
        uploader_id: USER_ID,
        room_id: ROOM_ID,
        storage_key: `chat/${ROOM_ID}/${attachmentId}`,
        bucket: 'timetracking',
        content_type: 'image/png',
        size_bytes: 1024,
        status: 'ready',
        url: `https://pub.test/chat/${ROOM_ID}/${attachmentId}`,
      };
    }),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({})],
      controllers: [MediaController],
      providers: [
        JwtStrategy,
        JwtAuthGuard,
        RolesGuard,
        { provide: ConfigService, useValue: { get: () => JWT_SECRET } },
        { provide: MediaService, useValue: mediaService },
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

  function token(userId: string, role = 'technician'): string {
    return jwt.sign(
      { sub: userId, sid: `session-${userId}`, role, org: '11111111-1111-4111-8111-111111111111' },
      { secret: JWT_SECRET, expiresIn: '15m', algorithm: 'HS256' },
    );
  }

  it('rejects requesting upload URL for non-member with 403', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/media/upload-url',
      headers: { authorization: `Bearer ${token(NON_MEMBER_ID)}` },
      payload: {
        roomId: ROOM_ID,
        contentType: 'image/png',
        sizeBytes: 1024,
      },
    });
    expect(res.statusCode).toBe(403);
  });

  it('rejects requesting upload URL with invalid MIME type with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/media/upload-url',
      headers: { authorization: `Bearer ${token(USER_ID)}` },
      payload: {
        roomId: ROOM_ID,
        contentType: 'application/x-executable',
        sizeBytes: 1024,
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it('rejects requesting upload URL exceeding 25MB with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/media/upload-url',
      headers: { authorization: `Bearer ${token(USER_ID)}` },
      payload: {
        roomId: ROOM_ID,
        contentType: 'image/png',
        sizeBytes: 30 * 1024 * 1024, // 30MB
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it('allows active member to request upload URL and receives presigned PUT URL and public URL', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/media/upload-url',
      headers: { authorization: `Bearer ${token(USER_ID)}` },
      payload: {
        roomId: ROOM_ID,
        contentType: 'image/png',
        sizeBytes: 2048,
      },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.id).toBe(ATTACHMENT_ID);
    expect(body.uploadUrl).toBe('https://r2.test/upload-presigned-url');
    expect(body.publicUrl).toBe(`https://pub.test/chat/${ROOM_ID}/${ATTACHMENT_ID}`);
    expect(body.expiresInSeconds).toBe(900);
  });

  it('confirms upload and returns status ready', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/media/${ATTACHMENT_ID}/confirm`,
      headers: { authorization: `Bearer ${token(USER_ID)}` },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.status).toBe('ready');
    expect(body.url).toContain('https://pub.test/');
  });

  it('retrieves media details by room member', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/media/${ATTACHMENT_ID}`,
      headers: { authorization: `Bearer ${token(USER_ID)}` },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.id).toBe(ATTACHMENT_ID);
    expect(body.url).toBe(`https://pub.test/chat/${ROOM_ID}/${ATTACHMENT_ID}`);
  });

  it('returns 404 when non-member requests media (anti-enumeration)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/media/${ATTACHMENT_ID}`,
      headers: { authorization: `Bearer ${token(NON_MEMBER_ID)}` },
    });
    expect(res.statusCode).toBe(404);
  });
});
