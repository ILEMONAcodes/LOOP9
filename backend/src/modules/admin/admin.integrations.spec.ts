import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { AdminService, validateScheduleRow } from './admin.service.js';

describe('AdminService admin integrations (§2/§6/§7)', () => {
  let service: AdminService;
  let pool: { query: any };
  let client: { query: any };
  let transactions: { executeTransaction: any };
  let contextStorage: { get: any };
  let auth: { hashPassword: any };

  beforeEach(() => {
    client = { query: vi.fn() };
    pool = { query: vi.fn() };
    transactions = {
      executeTransaction: vi.fn().mockImplementation((fn) => fn(client)),
    };
    contextStorage = {
      get: vi.fn().mockReturnValue({ userId: 'u-1', role: 'owner' }),
    };
    auth = { hashPassword: vi.fn().mockResolvedValue('hashed-pw') };

    service = new AdminService(
      pool as any,
      transactions as any,
      contextStorage as any,
      auth as any,
      { getPublicUrl: vi.fn() } as any,
      { info: vi.fn(), error: vi.fn() } as any,
    );
  });

  /* ── §2: server-side role/status filtering ─────────────────────────── */

  it('listUsers without filters sends no role/status conditions', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    await service.listUsers();
    const [sql] = pool.query.mock.calls[0];
    expect(sql).toContain('u.deleted_at IS NULL');
    expect(sql).not.toContain('u.role = $');
    expect(sql).not.toContain('u.status = $');
  });

  it('listUsers filters by role and status in the SQL WHERE clause', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    await service.listUsers({ role: 'technician', status: 'active' });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toContain('u.role = $1');
    expect(sql).toContain('u.status = $2');
    expect(params).toEqual(['technician', 'active']);
  });

  it('listUsers filters deactivated only (combined filters)', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });
    await service.listUsers({ status: 'deactivated' });
    const [sql, params] = pool.query.mock.calls[0];
    expect(sql).toContain('u.status = $1');
    expect(params).toEqual(['deactivated']);
  });

  /* ── §7: address on users ──────────────────────────────────────────── */

  it('PATCH /users/:id updates only the address and keeps other fields', async () => {
    client.query
      // userRow (before)
      .mockResolvedValueOnce({
        rows: [{ id: 'user-1', email: 'tech@example.com', role: 'technician', status: 'active', version: 1 }],
      })
      // update
      .mockResolvedValueOnce({ rows: [{ id: 'user-1' }] })
      // audit
      .mockResolvedValueOnce({ rows: [] })
      // re-read
      .mockResolvedValueOnce({
        rows: [{ id: 'user-1', role: 'technician', status: 'active', version: 2, address: 'Hauptstraße 1', avatarKey: null }],
      });

    const res = await service.updateUser('user-1', { address: 'Hauptstraße 1' });

    const updateCall = client.query.mock.calls.find(([sql]: [string]) => sql.startsWith('UPDATE users'));
    expect(updateCall[0]).toContain('address = $2');
    expect(updateCall[0]).not.toContain('first_name');
    expect(updateCall[1]).toEqual(['user-1', 'Hauptstraße 1']);
    expect(res.address).toBe('Hauptstraße 1');
  });

  it('PATCH /users/:id updates driverLicense and returns it', async () => {
    client.query
      .mockResolvedValueOnce({
        rows: [{ id: 'user-1', email: 'tech@example.com', role: 'technician', status: 'active', version: 1 }],
      })
      .mockResolvedValueOnce({ rows: [{ id: 'user-1' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: 'user-1', role: 'technician', status: 'active', version: 2, driver_license: true, avatarKey: null }],
      });

    const res = await service.updateUser('user-1', { driverLicense: true });

    const updateCall = client.query.mock.calls.find(([sql]: [string]) => sql.startsWith('UPDATE users') && sql.includes('driver_license'));
    expect(updateCall[0]).toContain('driver_license = $2');
    expect(updateCall[1]).toEqual(['user-1', true]);
    expect(res.driver_license).toBe(true);
  });

  /* ── §6: project fields + schedule persistence ─────────────────────── */

  const projectColumns = {
    id: 'p-1', client_id: null, name: 'Projekt', code: 'AB1234', status: 'active',
    work_type: 'wdvs', unit: 'm²', price_per: '12.50', eur_per_hour: '45.00',
    start_date: '2026-10-01', end_date: '2026-12-31', reminder_date: null, version: 1,
  };

  it('createProject persists work type, pricing and dates', async () => {
    client.query
      .mockResolvedValueOnce({ rows: [{ id: 'p-1' }] }) // insert
      .mockResolvedValueOnce({ rows: [{ id: 'room-1' }] }) // §4: insert project chat room
      .mockResolvedValueOnce({ rows: [] }) // §4: insert project_memberships (creator)
      .mockResolvedValueOnce({ rows: [] }) // §4: insert chat_members (creator)
      .mockResolvedValueOnce({ rows: [] }) // §4: audit chat.group_created
      .mockResolvedValueOnce({ rows: [] }) // attachSchedule lookup
      .mockResolvedValueOnce({ rows: [] }); // audit helper

    await service.createProject({
      name: 'Projekt', code: 'AB1234', latitude: 52.5, longitude: 13.4, geofenceRadiusM: 100,
      workType: 'wdvs', unit: 'm²', pricePer: 12.5, eurPerHour: 45,
      startDate: '2026-10-01', endDate: '2026-12-31',
    });

    const insertCall = client.query.mock.calls.find(([sql]: [string]) => sql.startsWith('INSERT INTO projects'));
    const [sql, params] = insertCall;
    expect(sql).toContain('work_type, unit, price_per, eur_per_hour, start_date, end_date, reminder_date');
    expect(params).toEqual(expect.arrayContaining(['wdvs', 'm²', 12.5, 45, '2026-10-01', '2026-12-31', null]));
  });

  it('§4: createProject also creates the project-group chat room and seats the creator', async () => {
    client.query
      .mockResolvedValueOnce({ rows: [{ id: 'p-1' }] }) // insert
      .mockResolvedValueOnce({ rows: [{ id: 'room-1' }] }) // insert chat_rooms
      .mockResolvedValueOnce({ rows: [] }) // insert project_memberships
      .mockResolvedValueOnce({ rows: [] }) // insert chat_members
      .mockResolvedValueOnce({ rows: [] }) // audit chat.group_created
      .mockResolvedValueOnce({ rows: [] }) // attachSchedule lookup
      .mockResolvedValueOnce({ rows: [] }); // audit helper

    await service.createProject({
      name: 'Projekt', code: 'AB1234', latitude: 52.5, longitude: 13.4, geofenceRadiusM: 100,
    });

    const roomInsert = client.query.mock.calls.find(([sql]: [string]) => sql.includes("VALUES ('group', $1, $2, $3, 'project_group')"));
    expect(roomInsert).toBeTruthy();
    expect(roomInsert![1]).toEqual(['Projekt', 'p-1', 'u-1']);

    const membershipInsert = client.query.mock.calls.find(([sql]: [string]) => sql.includes('INSERT INTO project_memberships'));
    expect(membershipInsert![1]).toEqual(['p-1', 'u-1']);
    expect(membershipInsert![0]).toContain('manually_added');

    const memberInsert = client.query.mock.calls.find(([sql]: [string]) => sql.includes("INSERT INTO chat_members (room_id, user_id, role)"));
    expect(memberInsert![1]).toEqual(['room-1', 'u-1']);
    expect(memberInsert![0]).toContain("'moderator'");

    const roomAudit = client.query.mock.calls.find(([sql, params]: [string, unknown[]]) => sql.includes('audit_log') && params[2] === 'chat.group_created');
    expect(roomAudit).toBeTruthy();
  });

  it('createProject rejects start_date after end_date', async () => {
    await expect(
      service.createProject({
        name: 'Projekt', code: 'AB1234', latitude: 0, longitude: 0, geofenceRadiusM: 100,
        startDate: '2026-12-31', endDate: '2026-10-01',
      }),
    ).rejects.toStrictEqual(expect.any(BadRequestException));
    expect(pool.query).not.toHaveBeenCalled();
  });

  it('updateProject persists schedule rows with replace-all semantics', async () => {
    client.query
      .mockResolvedValueOnce({ rows: [{ ...projectColumns }] }) // before (projectRow → attachSchedule)
      .mockResolvedValueOnce({ rows: [] }) // attachSchedule lookup
      .mockResolvedValueOnce({ rows: [{ id: 'p-1' }] }) // schedule exists
      .mockResolvedValueOnce({ rows: [{ id: 'sched-1' }] }) // UPDATE project_schedule
      .mockResolvedValueOnce({ rows: [] }) // DELETE rows
      .mockResolvedValueOnce({ rows: [] }) // INSERT rows
      .mockResolvedValueOnce({ rows: [{ ...projectColumns }] }) // projectRow re-read
      .mockResolvedValueOnce({ rows: [] } as never) // attachSchedule for re-read
      .mockResolvedValueOnce({ rows: [] }); // audit

    const res = await service.updateProject('p-1', {
      schedule: [
        { kind: 'window', day: 1, start: '07:00', end: '15:00' },
        { kind: 'break', day: 1, start: '12:00', end: '12:30' },
      ],
      timecalculation: true,
    });

    const insertRows = client.query.mock.calls.find(([sql]: [string]) => sql.includes('INSERT INTO project_schedule_rows'));
    expect(insertRows).toBeTruthy();
    expect(insertRows![1]).toEqual(['p-1', 'window', 1, '07:00', '15:00', 0, 'p-1', 'break', 1, '12:00', '12:30', 1]);
    const updateSchedule = client.query.mock.calls.find(([sql]: [string]) => sql.includes('UPDATE project_schedule SET timecalculation'));
    expect(updateSchedule![1][1]).toBe(true);
  });

  it('updateProject validates schedule row times', async () => {
    client.query
      .mockResolvedValueOnce({ rows: [{ ...projectColumns }] }) // before
      .mockResolvedValueOnce({ rows: [] }); // attachSchedule lookup

    await expect(
      service.updateProject('p-1', {
        schedule: [{ kind: 'window', day: 1, start: '15:00', end: '07:00' }],
      }),
    ).rejects.toStrictEqual(expect.any(BadRequestException));
  });

  it('an empty schedule with timecalculation=false clears the schedule', async () => {
    client.query
      .mockResolvedValueOnce({ rows: [{ ...projectColumns }] }) // before
      .mockResolvedValueOnce({ rows: [] }) // attachSchedule lookup
      .mockResolvedValueOnce({ rows: [{ id: 'sched-1' }] }) // existing schedule
      .mockResolvedValueOnce({ rows: [] }) // DELETE schedule (rows cascade)
      .mockResolvedValueOnce({ rows: [{ ...projectColumns }] }) // re-read
      .mockResolvedValueOnce({ rows: [] }) // attachSchedule re-read
      .mockResolvedValueOnce({ rows: [] }); // audit

    await service.updateProject('p-1', { schedule: [], timecalculation: false });
    const deleteCall = client.query.mock.calls.find(([sql]: [string]) => sql.startsWith('DELETE FROM project_schedule WHERE'));
    expect(deleteCall).toBeTruthy();
  });

  /* ── §6E: project assignments ──────────────────────────────────────── */

  it('createProjectAssignment is rejected when end date is before start date', async () => {
    await expect(
      service.createProjectAssignment('p-1', { userId: 'u-9', from: '2026-10-01', to: '2026-09-01' }),
    ).rejects.toStrictEqual(expect.any(BadRequestException));
  });

  it('listProjectAssignments requires elevated role', async () => {
    contextStorage.get.mockReturnValueOnce({ userId: 'u-2', role: 'technician' });
    await expect(service.listProjectAssignments('p-1')).rejects.toStrictEqual(expect.any(ForbiddenException));
  });

  it('assignment overlap (exclusion constraint) maps to DATE_RANGE_CONFLICT', async () => {
    transactions.executeTransaction.mockRejectedValueOnce({ code: '23P01', constraint: 'uq_project_assignments_period' });
    client.query
      .mockResolvedValueOnce({ rows: [{ id: 'p-1' }] }) // project exists
      .mockResolvedValueOnce({ rows: [{ id: 'u-9', status: 'active' }] }) // user exists
      .mockRejectedValueOnce({ code: '23P01', constraint: 'uq_project_assignments_period' });

    await expect(
      service.createProjectAssignment('p-1', { userId: 'u-9', from: '2026-10-01' }),
    ).rejects.toStrictEqual(expect.any(ConflictException));
  });

  it('validateScheduleRow accepts forward windows and rejects reversed/midnight-crossing ones', () => {
    expect(validateScheduleRow('07:00', '15:00')).toBe(true);
    expect(validateScheduleRow('22:00', '06:00')).toBe(false);
    expect(validateScheduleRow('12:00', '12:00')).toBe(false);
    expect(validateScheduleRow('nonsense', '12:00')).toBe(false);
  });
});
