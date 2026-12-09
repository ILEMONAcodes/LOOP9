import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { AdminController } from '../src/modules/admin/admin.controller.js';
import { AdminService } from '../src/modules/admin/admin.service.js';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../src/modules/auth/guards/roles.guard.js';
import { JwtStrategy } from '../src/modules/auth/strategies/jwt.strategy.js';

const JWT_SECRET = 'admin-chat-e2e-only-secret-with-over-32-characters';
const OWNER_ID = 'c73d52c1-768b-4e68-86ad-6e8b7f3766df';
const MANAGER_ID = '7b7d3f86-f8da-4797-a6ac-7f23eb7bdf8e';
const EMPLOYEE_ID = '0e5b7514-9fdd-4c90-ae65-5fe1e9d615ac';
const OTHER_EMPLOYEE_ID = '8bc9a29d-095c-428c-a95e-79da15e69335';

type RoomInput = { name: string; projectId?: string; memberIds?: string[] };
type UserRecord = {
  id: string;
  email: string;
  role: 'owner' | 'manager' | 'technician';
  firstName: string;
  lastName: string;
};

describe('Admin and chat room E2E workflows', () => {
  let app: NestFastifyApplication;
  let jwt: JwtService;

  const companySettings: Record<string, unknown> = {
    id: 1,
    name: 'Counted Tech',
    timezone: 'Africa/Lagos',
    holidayRegion: 'NG',
    settings: { geofenceEnabled: true },
  };
  const users = new Map<string, UserRecord>([
    [EMPLOYEE_ID, {
      id: EMPLOYEE_ID,
      email: 'tech.one@example.test',
      role: 'technician',
      firstName: 'Tech',
      lastName: 'One',
    }],
    [OTHER_EMPLOYEE_ID, {
      id: OTHER_EMPLOYEE_ID,
      email: 'tech.two@example.test',
      role: 'technician',
      firstName: 'Tech',
      lastName: 'Two',
    }],
  ]);
  const rooms: Array<Record<string, unknown>> = [];

  const adminService = {
    getCompanySettings: vi.fn(async () => structuredClone(companySettings)),
    updateCompanySettings: vi.fn(async (changes: Partial<typeof companySettings>) => {
      const { geofenceEnabled, ...columns } = changes;
      Object.assign(companySettings, columns);
      if (geofenceEnabled !== undefined) {
        const settings = companySettings.settings as Record<string, unknown>;
        companySettings.settings = { ...settings, geofenceEnabled };
      }
      return structuredClone(companySettings);
    }),
    listUsers: vi.fn(async () => [...users.values()].map((user) => structuredClone(user))),
    updateUser: vi.fn(async (id: string, changes: Partial<UserRecord>) => {
      const current = users.get(id);
      if (!current) throw new Error('Unexpected missing test user');
      const updated = { ...current, ...changes };
      users.set(id, updated);
      return structuredClone(updated);
    }),
    createGroupRoom: vi.fn(async (input: RoomInput) => {
      const memberIds = [...new Set([MANAGER_ID, ...(input.memberIds ?? [])])];
      const room = {
        id: `room-${rooms.length + 1}`,
        type: 'group',
        name: input.name,
        project_id: input.projectId ?? null,
        created_by: MANAGER_ID,
        memberIds,
      };
      rooms.push(room);
      return structuredClone(room);
    }),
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

  async function token(userId: string, role: 'owner' | 'manager'): Promise<string> {
    return jwt.sign(
      { sub: userId, sid: `session-${userId}`, role, org: '11111111-1111-4111-8111-111111111111' },
      { secret: JWT_SECRET, expiresIn: '5m', algorithm: 'HS256' },
    );
  }

  it('reads company settings for owners and managers', async () => {
    for (const [userId, role] of [[OWNER_ID, 'owner'], [MANAGER_ID, 'manager']] as const) {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/company/settings',
        headers: { authorization: `Bearer ${await token(userId, role)}` },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        name: 'Counted Tech',
        timezone: 'Africa/Lagos',
        holidayRegion: 'NG',
        settings: { geofenceEnabled: true },
      });
    }
  });

  it('updates settings and returns the persisted configuration on a subsequent read', async () => {
    const authorization = `Bearer ${await token(OWNER_ID, 'owner')}`;
    const update = await app.inject({
      method: 'PATCH',
      url: '/api/v1/company/settings',
      headers: { authorization },
      payload: {
        name: 'Counted Tech Services',
        timezone: 'Europe/Berlin',
        holidayRegion: 'DE',
        geofenceEnabled: false,
      },
    });

    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({
      name: 'Counted Tech Services',
      timezone: 'Europe/Berlin',
      holidayRegion: 'DE',
      settings: { geofenceEnabled: false },
    });

    const readBack = await app.inject({
      method: 'GET',
      url: '/api/v1/company/settings',
      headers: { authorization },
    });
    expect(readBack.statusCode).toBe(200);
    expect(readBack.json()).toMatchObject({
      name: 'Counted Tech Services',
      timezone: 'Europe/Berlin',
      holidayRegion: 'DE',
      settings: { geofenceEnabled: false },
    });
  });

  it('lists users and lets an owner update a technician profile', async () => {
    const authorization = `Bearer ${await token(OWNER_ID, 'owner')}`;
    const list = await app.inject({
      method: 'GET',
      url: '/api/v1/users',
      headers: { authorization },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: EMPLOYEE_ID, role: 'technician' }),
    ]));

    const update = await app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${EMPLOYEE_ID}`,
      headers: { authorization },
      payload: { firstName: 'Updated Tech' },
    });
    expect(update.statusCode).toBe(200);
    expect(update.json()).toMatchObject({ id: EMPLOYEE_ID, firstName: 'Updated Tech' });
  });

  it('returns validation errors for malformed employee IDs and invalid update payloads', async () => {
    const authorization = `Bearer ${await token(OWNER_ID, 'owner')}`;
    const badId = await app.inject({
      method: 'PATCH',
      url: '/api/v1/users/not-a-uuid',
      headers: { authorization },
      payload: { firstName: 'Should not persist' },
    });
    const badPayload = await app.inject({
      method: 'PATCH',
      url: `/api/v1/users/${EMPLOYEE_ID}`,
      headers: { authorization },
      payload: { email: 'not-an-email', unexpected: true },
    });

    expect(badId.statusCode).toBe(400);
    expect(badPayload.statusCode).toBe(400);
  });

  it('creates a group room with technician members and returns the room membership', async () => {
    const managerToken = await token(MANAGER_ID, 'manager');
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/chat/rooms',
      headers: { authorization: `Bearer ${managerToken}` },
      payload: {
        name: 'Field team',
        memberIds: [EMPLOYEE_ID, OTHER_EMPLOYEE_ID],
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      type: 'group',
      name: 'Field team',
      created_by: MANAGER_ID,
      memberIds: [MANAGER_ID, EMPLOYEE_ID, OTHER_EMPLOYEE_ID],
    });
    expect(rooms).toHaveLength(1);
  });

  it('rejects a chat room request with an invalid member ID', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/chat/rooms',
      headers: { authorization: `Bearer ${await token(OWNER_ID, 'owner')}` },
      payload: { name: 'Invalid group', memberIds: ['not-a-uuid'] },
    });

    expect(response.statusCode).toBe(400);
    expect(rooms).toHaveLength(1);
  });
});
