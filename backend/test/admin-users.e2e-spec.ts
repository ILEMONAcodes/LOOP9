import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AdminController } from '../src/modules/admin/admin.controller.js';
import { AdminService } from '../src/modules/admin/admin.service.js';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../src/modules/auth/guards/roles.guard.js';
import { JwtStrategy } from '../src/modules/auth/strategies/jwt.strategy.js';

const JWT_SECRET = 'admin-users-secret-with-more-than-32-chars';
const USER_ID = 'c73d52c1-768b-4e68-86ad-6e8b7f3766df';

describe('Admin Users API (Phone validation & endpoints)', () => {
  let app: NestFastifyApplication;
  let jwt: JwtService;

  const adminService = {
    createUser: vi.fn().mockImplementation((dto) => Promise.resolve({ id: USER_ID, ...dto })),
    updateUser: vi.fn().mockImplementation((id, dto) => Promise.resolve({ id, ...dto })),
    listUsers: vi.fn().mockResolvedValue([{ id: USER_ID, phone: '+491701234567' }]),
    getUser: vi.fn().mockResolvedValue({ id: USER_ID, phone: '+491701234567' }),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({})],
      controllers: [AdminController],
      providers: [
        JwtStrategy,
        JwtAuthGuard,
        RolesGuard,
        { provide: ConfigService, useValue: { get: () => JWT_SECRET } },
        { provide: AdminService, useValue: adminService },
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
    await app?.close();
  });

  async function bearer(role: 'owner' | 'manager' = 'owner'): Promise<string> {
    return jwt.sign(
      { sub: USER_ID, sid: 'admin-users-test-session', role, org: '11111111-1111-4111-8111-111111111111' },
      { secret: JWT_SECRET, algorithm: 'HS256' },
    );
  }

  it('accepts valid E.164 phone on POST /api/v1/users', async () => {
    const token = await bearer();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        email: 'technician@example.com',
        password: 'secure-password-1234',
        firstName: 'Hans',
        lastName: 'Müller',
        role: 'technician',
        phone: '+49 170 1234567',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(adminService.createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        phone: '+491701234567',
      }),
    );
  });

  it('rejects invalid phone format on POST /api/v1/users with 400', async () => {
    const token = await bearer();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        email: 'invalid-phone@example.com',
        password: 'secure-password-1234',
        firstName: 'Hans',
        lastName: 'Müller',
        role: 'technician',
        phone: '01701234567', // Not E.164 (missing +)
      },
    });

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.message.some((msg: string) => msg.includes('phone'))).toBe(true);
  });

  it('accepts phone on PATCH /api/v1/users/:id', async () => {
    const token = await bearer();
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${USER_ID}`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        phone: '+491709999999',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(adminService.updateUser).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({
        phone: '+491709999999',
      }),
    );
  });

  it('allows nulling phone on PATCH /api/v1/users/:id', async () => {
    const token = await bearer();
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${USER_ID}`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        phone: null,
      },
    });

    expect(res.statusCode).toBe(200);
    expect(adminService.updateUser).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({
        phone: null,
      }),
    );
  });

  /* ── §7: address editing ── */

  it('accepts an address on PATCH /api/v1/users/:id', async () => {
    const token = await bearer();
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${USER_ID}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { address: 'Hauptstraße 12, 10115 Berlin' },
    });
    expect(res.statusCode).toBe(200);
    expect(adminService.updateUser).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ address: 'Hauptstraße 12, 10115 Berlin' }),
    );
  });

  it('rejects an address that is too long on PATCH /api/v1/users/:id', async () => {
    const token = await bearer();
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${USER_ID}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { address: 'x'.repeat(501) },
    });
    expect(res.statusCode).toBe(400);
  });

  /* ── §2: role/status query filters ── */

  it('forwards valid role/status filters to listUsers', async () => {
    const token = await bearer();
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/users?role=technician&status=active',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    expect(adminService.listUsers).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'technician', status: 'active' }),
    );
  });

  it.each([
    ['?role=technician'],
    ['?status=deactivated'],
    ['?status=pending_approval'],
  ])('accepts single filter %s', async (filter) => {
    const token = await bearer();
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/users${filter}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
  });

  it('rejects an unknown status filter value with 400', async () => {
    const token = await bearer();
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/users?status=inactive',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(400);
  });

  it('rejects an unknown role filter value with 400', async () => {
    const token = await bearer();
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/users?role=driver',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(400);
  });
});
