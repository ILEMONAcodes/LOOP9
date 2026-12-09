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
import { TimeController } from '../src/modules/time/time.controller.js';
import { TimeService } from '../src/modules/time/time.service.js';

const JWT_SECRET = 'rbac-e2e-only-secret-with-more-than-32-characters';
const USER_ID = 'c73d52c1-768b-4e68-86ad-6e8b7f3766df';

describe('RBAC E2E permission matrix', () => {
  let app: NestFastifyApplication;
  let jwt: JwtService;

  const adminService = {
    updateCompanySettings: vi.fn().mockResolvedValue({ updated: true }),
    createUser: vi.fn().mockResolvedValue({ id: USER_ID }),
    updateUser: vi.fn().mockResolvedValue({ id: USER_ID }),
  };
  const timeService = {
    getState: vi.fn().mockResolvedValue({ currentState: 'idle' }),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({})],
      controllers: [AdminController, TimeController],
      providers: [
        JwtStrategy,
        JwtAuthGuard,
        RolesGuard,
        { provide: ConfigService, useValue: { get: () => JWT_SECRET } },
        { provide: AdminService, useValue: adminService },
        { provide: TimeService, useValue: timeService },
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

  async function bearer(role: 'owner' | 'manager' | 'technician'): Promise<string> {
    return jwt.sign(
      { sub: USER_ID, sid: 'rbac-test-session', role, org: '11111111-1111-4111-8111-111111111111' },
      { secret: JWT_SECRET, expiresIn: '5m', algorithm: 'HS256' },
    );
  }

  it('denies a technician access to owner-only settings and manager user creation', async () => {
    const token = await bearer('technician');

    const settings = await app.inject({
      method: 'PATCH',
      url: '/api/v1/company/settings',
      headers: { authorization: `Bearer ${token}` },
      payload: { name: 'Restricted update' },
    });
    const createUser = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        email: 'new.user@example.test',
        password: 'valid-test-password',
        firstName: 'New',
        lastName: 'User',
        role: 'technician',
      },
    });

    expect(settings.statusCode).toBe(403);
    expect(createUser.statusCode).toBe(403);
    expect(adminService.updateCompanySettings).not.toHaveBeenCalled();
    expect(adminService.createUser).not.toHaveBeenCalled();
  });

  it('allows an owner through the same restricted routes', async () => {
    const token = await bearer('owner');
    const headers = { authorization: `Bearer ${token}` };

    const settings = await app.inject({
      method: 'PATCH',
      url: '/api/v1/company/settings',
      headers,
      payload: { name: 'Updated company' },
    });
    const createUser = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers,
      payload: {
        email: 'new.user@example.test',
        password: 'valid-test-password',
        firstName: 'New',
        lastName: 'User',
        role: 'technician',
      },
    });

    expect(settings.statusCode).toBe(200);
    expect(createUser.statusCode).toBe(201);
    expect(adminService.updateCompanySettings).toHaveBeenCalledOnce();
    expect(adminService.createUser).toHaveBeenCalledOnce();
  });

  it('returns 401 for missing or invalid bearer tokens on admin and time routes', async () => {
    const noToken = await app.inject({
      method: 'PATCH',
      url: '/api/v1/company/settings',
      payload: { name: 'No identity' },
    });
    const invalidAdminToken = await app.inject({
      method: 'POST',
      url: '/api/v1/users',
      headers: { authorization: 'Bearer not-a-valid-jwt' },
      payload: {},
    });
    const invalidTimeToken = await app.inject({
      method: 'GET',
      url: '/api/v1/time/state',
      headers: { authorization: 'Bearer not-a-valid-jwt' },
    });

    expect(noToken.statusCode).toBe(401);
    expect(invalidAdminToken.statusCode).toBe(401);
    expect(invalidTimeToken.statusCode).toBe(401);
  });

  it('allows a technician to access their protected time state', async () => {
    const token = await bearer('technician');
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/time/state',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(timeService.getState).toHaveBeenCalledWith(USER_ID);
  });
});
