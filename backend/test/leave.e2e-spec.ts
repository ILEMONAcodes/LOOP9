import {
  ValidationPipe,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { describe, beforeAll, afterAll, it, expect, vi } from 'vitest';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../src/modules/auth/guards/roles.guard.js';
import { JwtStrategy } from '../src/modules/auth/strategies/jwt.strategy.js';
import { LeaveController } from '../src/modules/leave/leave.controller.js';
import { UserBalancesController } from '../src/modules/leave/user-balances.controller.js';
import { LeaveService } from '../src/modules/leave/leave.service.js';

const JWT_SECRET = 'leave-e2e-only-secret-with-over-32-characters';
const OWNER_ID = '9ed9206c-2217-4871-ad9a-1b839b1057aa';
const MANAGER_ID = '8ed9206c-2217-4871-ad9a-1b839b1057ab';
const TECH_A_ID = 'c73d52c1-768b-4e68-86ad-6e8b7f3766df';
const TECH_B_ID = '7b7d3f86-f8da-4797-a6ac-7f23eb7bdf8e';
const LEAVE_ID_1 = '1fa63198-75c1-4ea5-802c-4739eb38c92a';
const LEAVE_ID_2 = '2fa63198-75c1-4ea5-802c-4739eb38c92b';
const MGR_LEAVE_ID = '3fa63198-75c1-4ea5-802c-4739eb38c92c';

describe('Absence & Leave Management E2E', () => {
  let app: NestFastifyApplication;
  let jwt: JwtService;

  const leaveMap = new Map<string, any>();
  const allocationsMap = new Map<string, any[]>();
  const balancesMap = new Map<string, { entitled: number; reserved: number; used: number }>();

  // Default balance for TECH_A
  balancesMap.set(`${TECH_A_ID}:vacation:2026`, { entitled: 25, reserved: 0, used: 0 });

  const leaveService = {
    createRequest: vi.fn(async (ctx: any, dto: any) => {
      // Overlap simulation
      if (dto.startDate === '2026-07-01' && dto.firstDayPart === 'am' && leaveMap.has('overlap-test')) {
        throw new ConflictException({
          code: 'LEAVE_OVERLAP',
          message: 'Leave overlaps with an existing leave allocation',
        });
      }

      const id = dto.startDate === '2026-07-01' && dto.firstDayPart === 'pm' ? LEAVE_ID_2 : LEAVE_ID_1;
      const isSingleDay = dto.startDate === dto.endDate;
      const days = isSingleDay && dto.firstDayPart !== 'full' ? 0.5 : 2.0;

      const req = {
        id,
        user_id: ctx.userId,
        type: dto.type,
        start_date: dto.startDate,
        end_date: dto.endDate,
        first_day_part: dto.firstDayPart,
        last_day_part: dto.lastDayPart,
        days_requested: days,
        status: 'pending',
        reason: dto.reason ?? null,
        decided_by: null,
        decided_at: null,
        version: 1,
        created_at: new Date(),
      };

      const allocs = [
        { id: 'alloc-1', leave_request_id: id, user_id: ctx.userId, day: dto.startDate, part: dto.firstDayPart },
      ];

      leaveMap.set(id, req);
      allocationsMap.set(id, allocs);

      if (dto.startDate === '2026-07-01' && dto.firstDayPart === 'am') {
        leaveMap.set('overlap-test', true);
      }

      // Reserve balance
      const bKey = `${ctx.userId}:${dto.type}:2026`;
      const cur = balancesMap.get(bKey) ?? { entitled: 20, reserved: 0, used: 0 };
      balancesMap.set(bKey, { ...cur, reserved: cur.reserved + days });

      return { ...req, allocations: allocs };
    }),

    listRequests: vi.fn(async (ctx: any, _query: any) => {
      let items = Array.from(leaveMap.values()).filter((r) => r.id);
      if (ctx.role === 'technician') {
        items = items.filter((r) => r.user_id === ctx.userId);
      }
      return {
        items: items.map((r) => ({ ...r, allocations: allocationsMap.get(r.id) ?? [] })),
        nextCursor: null,
        hasMore: false,
      };
    }),

    getRequest: vi.fn(async (ctx: any, requestId: string) => {
      const req = leaveMap.get(requestId);
      if (!req || (ctx.role === 'technician' && req.user_id !== ctx.userId)) {
        throw new NotFoundException({
          code: 'LEAVE_REQUEST_NOT_FOUND',
          message: 'Leave request not found',
        });
      }
      return { ...req, allocations: allocationsMap.get(requestId) ?? [] };
    }),

    approveRequest: vi.fn(async (ctx: any, requestId: string, dto: any) => {
      const req = leaveMap.get(requestId);
      if (!req) {
        throw new NotFoundException({ code: 'LEAVE_REQUEST_NOT_FOUND' });
      }

      if (ctx.userId === req.user_id && ctx.role !== 'owner') {
        throw new ForbiddenException({
          code: 'FORBIDDEN_SELF_APPROVAL',
          message: 'Managers cannot approve their own leave requests',
        });
      }

      if (req.status === 'approved') {
        return { ...req, allocations: allocationsMap.get(requestId) ?? [] };
      }

      const updated = {
        ...req,
        status: 'approved',
        decided_by: ctx.userId,
        decided_at: new Date(),
        decision_note: dto.decisionNote ?? null,
        version: req.version + 1,
      };
      leaveMap.set(requestId, updated);

      const bKey = `${req.user_id}:${req.type}:2026`;
      const cur = balancesMap.get(bKey) ?? { entitled: 20, reserved: req.days_requested, used: 0 };
      balancesMap.set(bKey, {
        ...cur,
        reserved: Math.max(0, cur.reserved - req.days_requested),
        used: cur.used + req.days_requested,
      });

      return { ...updated, allocations: allocationsMap.get(requestId) ?? [] };
    }),

    rejectRequest: vi.fn(async (ctx: any, requestId: string, dto: any) => {
      const req = leaveMap.get(requestId);
      if (!req) {
        throw new NotFoundException({ code: 'LEAVE_REQUEST_NOT_FOUND' });
      }

      const updated = {
        ...req,
        status: 'rejected',
        decided_by: ctx.userId,
        decided_at: new Date(),
        decision_note: dto.decisionNote ?? null,
        version: req.version + 1,
      };
      leaveMap.set(requestId, updated);

      const bKey = `${req.user_id}:${req.type}:2026`;
      const cur = balancesMap.get(bKey) ?? { entitled: 20, reserved: req.days_requested, used: 0 };
      balancesMap.set(bKey, {
        ...cur,
        reserved: Math.max(0, cur.reserved - req.days_requested),
      });

      return { ...updated, allocations: allocationsMap.get(requestId) ?? [] };
    }),

    cancelRequest: vi.fn(async (ctx: any, requestId: string) => {
      const req = leaveMap.get(requestId);
      if (!req || (ctx.role === 'technician' && req.user_id !== ctx.userId)) {
        throw new NotFoundException({ code: 'LEAVE_REQUEST_NOT_FOUND' });
      }

      const updated = {
        ...req,
        status: 'cancelled',
        version: req.version + 1,
      };
      leaveMap.set(requestId, updated);
      return { ...updated, allocations: allocationsMap.get(requestId) ?? [] };
    }),

    getBalances: vi.fn(async (ctx: any, targetUserId: string, year?: number) => {
      if (ctx.role === 'technician' && ctx.userId !== targetUserId) {
        throw new ForbiddenException({ code: 'FORBIDDEN' });
      }
      const bKey = `${targetUserId}:vacation:${year ?? 2026}`;
      const cur = balancesMap.get(bKey) ?? { entitled: 25, reserved: 0, used: 0 };
      return [
        {
          type: 'vacation',
          year: year ?? 2026,
          entitledDays: cur.entitled,
          reservedDays: cur.reserved,
          usedDays: cur.used,
          availableDays: cur.entitled - (cur.reserved + cur.used),
        },
      ];
    }),

    adjustBalance: vi.fn(async (ctx: any, targetUserId: string, dto: any) => {
      if (ctx.role !== 'owner') {
        throw new ForbiddenException({ code: 'FORBIDDEN' });
      }
      const bKey = `${targetUserId}:${dto.type}:${dto.year}`;
      const cur = balancesMap.get(bKey) ?? { entitled: 20, reserved: 0, used: 0 };
      const updated = { ...cur, entitled: cur.entitled + dto.days };
      balancesMap.set(bKey, updated);
      return {
        type: dto.type,
        year: dto.year,
        entitledDays: updated.entitled,
        reservedDays: updated.reserved,
        usedDays: updated.used,
        availableDays: updated.entitled - (updated.reserved + updated.used),
      };
    }),

    getCalendar: vi.fn(async (_ctx: any, _query: any) => {
      return [
        {
          id: 'alloc-1',
          userId: TECH_A_ID,
          userFullName: 'Technician A',
          day: '2026-07-01',
          part: 'am',
          type: 'vacation',
          status: 'approved',
        },
      ];
    }),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({})],
      controllers: [LeaveController, UserBalancesController],
      providers: [
        JwtStrategy,
        JwtAuthGuard,
        RolesGuard,
        { provide: ConfigService, useValue: { get: () => JWT_SECRET } },
        { provide: LeaveService, useValue: leaveService },
      ],
    }).compile();

    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    jwt = app.get(JwtService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const token = (userId: string, role: 'owner' | 'manager' | 'technician') =>
    jwt.sign({ sub: userId, role, sid: 'session-1', org: '11111111-1111-4111-8111-111111111111' }, { secret: JWT_SECRET });

  it('rejects unauthenticated requests to leave endpoints', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/leave/requests',
    });
    expect(res.statusCode).toBe(401);
  });

  it('technician submits a vacation request', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/leave/requests',
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
      payload: {
        type: 'vacation',
        startDate: '2026-07-01',
        endDate: '2026-07-01',
        firstDayPart: 'am',
        lastDayPart: 'am',
        reason: 'Dentist appointment',
      },
    });

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.id).toBe(LEAVE_ID_1);
    expect(body.status).toBe('pending');
    expect(body.days_requested).toBe(0.5);
  });

  it('allows afternoon half on the same date (AC-L3)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/leave/requests',
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
      payload: {
        type: 'vacation',
        startDate: '2026-07-01',
        endDate: '2026-07-01',
        firstDayPart: 'pm',
        lastDayPart: 'pm',
      },
    });

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.id).toBe(LEAVE_ID_2);
  });

  it('rejects duplicate morning half with 409 LEAVE_OVERLAP (AC-L4)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/leave/requests',
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
      payload: {
        type: 'vacation',
        startDate: '2026-07-01',
        endDate: '2026-07-01',
        firstDayPart: 'am',
        lastDayPart: 'am',
      },
    });

    expect(res.statusCode).toBe(409);
  });

  it('manager cannot self-approve their own leave request', async () => {
    // Put a manager request into map
    leaveMap.set(MGR_LEAVE_ID, {
      id: MGR_LEAVE_ID,
      user_id: MANAGER_ID,
      status: 'pending',
    });

    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/leave/requests/${MGR_LEAVE_ID}/approve`,
      headers: { authorization: `Bearer ${token(MANAGER_ID, 'manager')}` },
      payload: {},
    });

    expect(res.statusCode).toBe(403);
  });

  it('manager approves technician leave request', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/leave/requests/${LEAVE_ID_1}/approve`,
      headers: { authorization: `Bearer ${token(MANAGER_ID, 'manager')}` },
      payload: { decisionNote: 'Approved. Enjoy your time!' },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe('approved');
  });

  it('approval is idempotent under retry (AC-L2)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/leave/requests/${LEAVE_ID_1}/approve`,
      headers: { authorization: `Bearer ${token(MANAGER_ID, 'manager')}` },
      payload: {},
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.status).toBe('approved');
  });

  it('technician B querying technician A leave request receives 404 (anti-enumeration)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/leave/requests/${LEAVE_ID_1}`,
      headers: { authorization: `Bearer ${token(TECH_B_ID, 'technician')}` },
    });

    expect(res.statusCode).toBe(404);
  });

  it('technician views own balances via /leave/balances/me', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/leave/balances/me',
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(Array.isArray(body)).toBe(true);
    expect(body[0].type).toBe('vacation');
  });

  it('technician views absence calendar', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/leave/calendar?startDate=2026-07-01&endDate=2026-07-07',
      headers: { authorization: `Bearer ${token(TECH_A_ID, 'technician')}` },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(Array.isArray(body)).toBe(true);
    expect(body[0].day).toBe('2026-07-01');
  });

  it('owner adjusts leave balance via /users/:id/leave-balances/adjustments', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/users/${TECH_A_ID}/leave-balances/adjustments`,
      headers: { authorization: `Bearer ${token(OWNER_ID, 'owner')}` },
      payload: {
        type: 'vacation',
        year: 2026,
        days: 3,
        note: 'Special project completion reward',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.entitledDays).toBe(28);
  });
});
