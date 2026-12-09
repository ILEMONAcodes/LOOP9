import { ConflictException } from '@nestjs/common';
import { AdminService } from './admin.service.js';

describe('AdminService phone handling', () => {
  let service: AdminService;
  let pool: { query: any };
  let client: { query: any };
  let transactions: { executeTransaction: any };
  let contextStorage: { get: any };
  let auth: { hashPassword: any };

  beforeEach(() => {
    client = {
      query: vi.fn(),
    };
    pool = {
      query: vi.fn(),
    };
    transactions = {
      executeTransaction: vi.fn().mockImplementation((fn) => fn(client)),
    };
    contextStorage = {
      get: vi.fn().mockReturnValue({ userId: 'u-1', role: 'owner' }),
    };
    auth = {
      hashPassword: vi.fn().mockResolvedValue('hashed-pw'),
    };

    service = new AdminService(
      pool as any,
      transactions as any,
      contextStorage as any,
      auth as any,
      { getPublicUrl: vi.fn() } as any,
      { info: vi.fn(), error: vi.fn() } as any,
    );
  });

  it('inserts phone when creating user and returns it', async () => {
    client.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'new-user-1',
            email: 'tech@example.com',
            phone: '+491701234567',
            role: 'technician',
            first_name: 'Max',
            last_name: 'Mustermann',
            status: 'active',
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] }); // audit

    const res = await service.createUser({
      email: 'tech@example.com',
      phone: '+491701234567',
      password: 'longpassword123',
      firstName: 'Max',
      lastName: 'Mustermann',
      role: 'technician',
    });

    expect(res.phone).toBe('+491701234567');
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO users'),
      expect.arrayContaining(['+491701234567']),
    );
  });

  it('updates phone on updateUser', async () => {
    client.query
      // userRow
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'user-1',
            email: 'tech@example.com',
            phone: '+491701111111',
            role: 'technician',
            first_name: 'Max',
            last_name: 'Mustermann',
            version: 1,
          },
        ],
      })
      // update
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'user-1',
            email: 'tech@example.com',
            phone: '+491702222222',
            role: 'technician',
            first_name: 'Max',
            last_name: 'Mustermann',
            version: 2,
          },
        ],
      })
      // audit
      .mockResolvedValueOnce({ rows: [] })
      // re-read after update (includes avatar columns)
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'user-1',
            email: 'tech@example.com',
            phone: '+491702222222',
            role: 'technician',
            first_name: 'Max',
            last_name: 'Mustermann',
            version: 2,
            avatarId: null,
            avatarKey: null,
          },
        ],
      });

    const res = await service.updateUser('user-1', {
      phone: '+491702222222',
    });

    expect(res.phone).toBe('+491702222222');
  });

  it('maps ux_users_phone unique violation to AUTH_PHONE_IN_USE conflict', async () => {
    transactions.executeTransaction.mockRejectedValueOnce({
      code: '23505',
      constraint: 'ux_users_phone',
      detail: 'Key (phone)=(+491701234567) already exists.',
    });

    await expect(
      service.createUser({
        email: 'tech2@example.com',
        phone: '+491701234567',
        password: 'longpassword123',
        firstName: 'Hans',
        lastName: 'Meier',
        role: 'technician',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'AUTH_PHONE_IN_USE',
        message: 'Phone number is already in use',
      },
    });
  });
});
