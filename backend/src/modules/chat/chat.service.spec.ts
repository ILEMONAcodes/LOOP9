import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { ChatService } from './chat.service.js';
import type { ChatGateway } from './chat.gateway.js';
import type { R2StorageService } from '../media/r2-storage.service.js';

describe('ChatService', () => {
  let service: ChatService;
  let mockPool: { query: ReturnType<typeof vi.fn>; connect: ReturnType<typeof vi.fn> };
  let mockClient: { query: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
  let mockGateway: {
    broadcastNewMessage: ReturnType<typeof vi.fn>;
    broadcastReadReceipt: ReturnType<typeof vi.fn>;
    broadcastDeletedMessage: ReturnType<typeof vi.fn>;
    broadcastMemberAdded: ReturnType<typeof vi.fn>;
    broadcastMemberRemoved: ReturnType<typeof vi.fn>;
    joinSocketRoom: ReturnType<typeof vi.fn>;
    leaveSocketRoom: ReturnType<typeof vi.fn>;
  };
  let mockR2: {
    getPublicUrl: ReturnType<typeof vi.fn>;
  };

  const OWNER_ID = '11111111-1111-4111-8111-111111111111';
  const TECH_ID = '22222222-2222-4222-8222-222222222222';
  const OTHER_TECH_ID = '33333333-3333-4333-8333-333333333333';
  const ROOM_ID = '44444444-4444-4444-8444-444444444444';
  const MESSAGE_ID = '55555555-5555-4555-8555-555555555555';
  const CLIENT_MSG_ID = '66666666-6666-4666-8666-666666666666';

  beforeEach(() => {
    mockClient = {
      query: vi.fn(async (sql: string) => {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    mockPool = {
      query: vi.fn(),
      connect: vi.fn(async () => mockClient as unknown as PoolClient),
    };

    mockGateway = {
      broadcastNewMessage: vi.fn(),
      broadcastReadReceipt: vi.fn(),
      broadcastDeletedMessage: vi.fn(),
      broadcastMemberAdded: vi.fn(),
      broadcastMemberRemoved: vi.fn(),
      joinSocketRoom: vi.fn(),
      leaveSocketRoom: vi.fn(),
    };

    mockR2 = {
      getPublicUrl: vi.fn((key: string) => `https://pub.test/${key}`),
    };

    service = new ChatService(
      mockPool as unknown as Pool,
      mockGateway as unknown as ChatGateway,
      mockR2 as unknown as R2StorageService,
    );
  });

  describe('createGroupRoom', () => {
    it('rejects technician attempting to create a group room', async () => {
      await expect(
        service.createGroupRoom(
          { userId: TECH_ID, role: 'technician' },
          { name: 'General', memberIds: [TECH_ID] },
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('creates group room and sets creator as moderator', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ id: OWNER_ID }, { id: TECH_ID }] }); // active user check
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({
          rows: [{ id: ROOM_ID, type: 'group', name: 'General', created_by: OWNER_ID }],
        }) // insert chat_rooms
        .mockResolvedValueOnce({ rows: [] }) // insert chat_members
        .mockResolvedValueOnce({ rows: [] }) // insert audit_log
        .mockResolvedValueOnce({
          rows: [
            { room_id: ROOM_ID, user_id: OWNER_ID, role: 'moderator' },
            { room_id: ROOM_ID, user_id: TECH_ID, role: 'member' },
          ],
        }) // select chat_members
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const result = await service.createGroupRoom(
        { userId: OWNER_ID, role: 'owner' },
        { name: 'General', memberIds: [TECH_ID] },
      );

      expect(result.id).toBe(ROOM_ID);
      expect(result.members?.length).toBe(2);
      expect(mockClient.query).toHaveBeenCalledWith('COMMIT');
    });
  });

  describe('findProjectRoom', () => {
    it('rejects technician attempting the lookup', async () => {
      await expect(
        service.findProjectRoom({ userId: TECH_ID, role: 'technician' }, ROOM_ID),
      ).rejects.toThrow(ForbiddenException);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('throws PROJECT_ROOM_NOT_FOUND when the project has no group room', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      try {
        await service.findProjectRoom({ userId: OWNER_ID, role: 'owner' }, ROOM_ID);
        throw new Error('expected NotFoundException');
      } catch (err) {
        expect(err).toBeInstanceOf(NotFoundException);
        expect((err as { response: { code?: string } }).response?.code).toBe('PROJECT_ROOM_NOT_FOUND');
      }
    });

    it('returns the existing group room without creating anything', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ id: ROOM_ID }] });
      const result = await service.findProjectRoom(
        { userId: OWNER_ID, role: 'owner' },
        ROOM_ID,
      );
      expect(result).toEqual({ id: ROOM_ID });
    });
  });

  describe('scanJoinProjectRoom', () => {
    it('throws PROJECT_NOT_FOUND when project does not exist', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] }); // projects check
      try {
        await service.scanJoinProjectRoom({ userId: TECH_ID }, 'proj-123');
        throw new Error('expected NotFoundException');
      } catch (err) {
        expect(err).toBeInstanceOf(NotFoundException);
        expect((err as { response: { code?: string } }).response?.code).toBe('PROJECT_NOT_FOUND');
      }
    });

    it('throws PROJECT_ROOM_NOT_FOUND when the project has no group room', async () => {
      mockPool.query
        .mockResolvedValueOnce({ rows: [{ id: 'proj-123', name: 'Alpha Site' }] }) // project exists
        .mockResolvedValueOnce({ rows: [] }); // no chat_rooms
      try {
        await service.scanJoinProjectRoom({ userId: TECH_ID }, 'proj-123');
        throw new Error('expected NotFoundException');
      } catch (err) {
        expect(err).toBeInstanceOf(NotFoundException);
        expect((err as { response: { code?: string } }).response?.code).toBe('PROJECT_ROOM_NOT_FOUND');
      }
    });

    it('successfully joins the employee to membership, room and socket', async () => {
      mockPool.query
        .mockResolvedValueOnce({ rows: [{ id: 'proj-123', name: 'Alpha Site' }] }) // project
        .mockResolvedValueOnce({ rows: [{ id: ROOM_ID }] }) // room
        .mockResolvedValueOnce({ rows: [] }); // audit_log insert
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // upsert project_memberships
        .mockResolvedValueOnce({ rows: [] }) // upsert chat_members
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const result = await service.scanJoinProjectRoom({ userId: TECH_ID }, 'proj-123');
      expect(result).toEqual({ roomId: ROOM_ID, projectName: 'Alpha Site' });
      expect(mockGateway.joinSocketRoom).toHaveBeenCalledWith(TECH_ID, ROOM_ID);
    });
  });

  describe('createProjectRoom', () => {
    it('rejects technician attempting room creation', async () => {
      await expect(
        service.createProjectRoom({ userId: TECH_ID, role: 'technician' }, ROOM_ID),
      ).rejects.toThrow(ForbiddenException);
      expect(mockPool.query).not.toHaveBeenCalled();
    });

    it('throws PROJECT_NOT_FOUND when project does not exist', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      await expect(
        service.createProjectRoom({ userId: OWNER_ID, role: 'owner' }, ROOM_ID),
      ).rejects.toThrow(NotFoundException);
    });

    it('returns existing room and ensures membership if room already exists', async () => {
      mockPool.query
        .mockResolvedValueOnce({ rows: [{ id: ROOM_ID, name: 'Alpha Project' }] }) // project exists
        .mockResolvedValueOnce({ rows: [{ id: ROOM_ID }] }); // room exists
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // project_memberships insert
        .mockResolvedValueOnce({ rows: [] }) // chat_members insert
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const result = await service.createProjectRoom(
        { userId: OWNER_ID, role: 'owner' },
        ROOM_ID,
      );
      expect(result).toEqual({ id: ROOM_ID });
      expect(mockGateway.joinSocketRoom).toHaveBeenCalledWith(OWNER_ID, ROOM_ID);
    });

    it('creates new project group room, memberships, and audit log', async () => {
      mockPool.query
        .mockResolvedValueOnce({ rows: [{ id: ROOM_ID, name: 'Alpha Project' }] }) // project
        .mockResolvedValueOnce({ rows: [] }); // no existing room
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [{ id: 'new-room-id' }] }) // chat_rooms insert
        .mockResolvedValueOnce({ rows: [] }) // project_memberships creator
        .mockResolvedValueOnce({ rows: [] }) // project_memberships assignments sync
        .mockResolvedValueOnce({ rows: [] }) // chat_members creator
        .mockResolvedValueOnce({ rows: [{ user_id: TECH_ID }] }) // chat_members other members
        .mockResolvedValueOnce({ rows: [] }) // audit_log
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const result = await service.createProjectRoom(
        { userId: OWNER_ID, role: 'owner' },
        ROOM_ID,
      );
      expect(result).toEqual({ id: 'new-room-id' });
      expect(mockGateway.joinSocketRoom).toHaveBeenCalledWith(OWNER_ID, 'new-room-id');
      expect(mockGateway.joinSocketRoom).toHaveBeenCalledWith(TECH_ID, 'new-room-id');
    });
  });

  describe('createOrGetDm', () => {
    it('rejects DM creation with oneself', async () => {
      await expect(service.createOrGetDm(TECH_ID, TECH_ID)).rejects.toThrow(BadRequestException);
    });

    it('management fallback: creates a plain DM keyed by the sorted user pair', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [{ caller_role: 'owner', target_active: true, caller_member: false, target_member: false }],
      });
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({
          rows: [{ id: ROOM_ID, type: 'direct', dm_key: `${OWNER_ID}:${TECH_ID}`, room_kind: 'direct' }],
        }) // insert room
        .mockResolvedValueOnce({ rows: [] }) // insert members
        .mockResolvedValueOnce({
          rows: [
            { room_id: ROOM_ID, user_id: OWNER_ID, role: 'member' },
            { room_id: ROOM_ID, user_id: TECH_ID, role: 'member' },
          ],
        }); // select members

      const result = await service.createOrGetDm(OWNER_ID, TECH_ID);
      expect(result.id).toBe(ROOM_ID);
      expect(result.type).toBe('direct');
      const [sql, params] = mockClient.query.mock.calls[1];
      expect(sql).toContain('ON CONFLICT (dm_key_v2)');
      expect(params).toEqual([`${OWNER_ID}:${TECH_ID}`, null, 'direct', OWNER_ID]);
      expect(mockClient.query).toHaveBeenCalledWith('COMMIT');
    });

    it('creates a project-scoped DM when both users sit on the project roster', async () => {
      const PROJECT_ID = '77777777-7777-4777-8777-777777777777';
      mockPool.query
        .mockResolvedValueOnce({
          rows: [{ caller_role: 'owner', target_active: true, caller_member: true, target_member: true }],
        })
        .mockResolvedValueOnce({ rows: [{ id: PROJECT_ID }] }); // project exists
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({
          rows: [{ id: ROOM_ID, type: 'direct', room_kind: 'project_direct' }],
        }) // insert room
        .mockResolvedValueOnce({ rows: [] }) // insert members
        .mockResolvedValueOnce({ rows: [] }); // select members

      const result = await service.createOrGetDm(OWNER_ID, TECH_ID, PROJECT_ID);
      expect(result.room_kind).toBe('project_direct');
      const dmKey = `${PROJECT_ID}:${[OWNER_ID, TECH_ID].sort().join(':')}`;
      const [, params] = mockClient.query.mock.calls[1];
      expect(params).toEqual([dmKey, PROJECT_ID, 'project_direct', OWNER_ID]);
    });

    it('allows a technician DM without shared project membership', async () => {
      mockPool.query
        .mockResolvedValueOnce({
          rows: [{ caller_role: 'technician', target_active: true, caller_member: false, target_member: false }],
        });
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [{ id: ROOM_ID, type: 'direct', room_kind: 'direct' }] }) // insert room
        .mockResolvedValueOnce({ rows: [] }) // insert members
        .mockResolvedValueOnce({ rows: [] }); // select members

      const result = await service.createOrGetDm(TECH_ID, OTHER_TECH_ID);
      expect(result.id).toBe(ROOM_ID);
      expect(result.type).toBe('direct');
      const dmKey = [TECH_ID, OTHER_TECH_ID].sort().join(':');
      const [, params] = mockClient.query.mock.calls[1];
      expect(params).toEqual([dmKey, null, 'direct', TECH_ID]);
    });
  });

  describe('sendMessage', () => {
    it('throws ForbiddenException if sender is not an active room member', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] }); // membership check

      await expect(
        service.sendMessage(TECH_ID, ROOM_ID, {
          clientMessageId: CLIENT_MSG_ID,
          body: 'Hello',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('returns existing message without re-allocating seq on duplicate client_message_id', async () => {
      const existing = {
        id: MESSAGE_ID,
        room_id: ROOM_ID,
        sender_id: TECH_ID,
        client_message_id: CLIENT_MSG_ID,
        body: 'Hello',
        seq: '1',
      };
      mockPool.query
        .mockResolvedValueOnce({ rows: [{ 1: 1 }] }) // membership check
        .mockResolvedValueOnce({ rows: [existing] }) // idempotency check
        .mockResolvedValueOnce({ rows: [] }) // attachments
        .mockResolvedValueOnce({ rows: [] }); // members read state

      const result = await service.sendMessage(TECH_ID, ROOM_ID, {
        clientMessageId: CLIENT_MSG_ID,
        body: 'Hello',
      });

      expect(result.id).toBe(MESSAGE_ID);
      expect(mockPool.connect).not.toHaveBeenCalled();
    });

    it('allocates strictly monotonic seq, updates last_read_seq, emits outbox, and broadcasts', async () => {
      const newMsg = {
        id: MESSAGE_ID,
        room_id: ROOM_ID,
        sender_id: TECH_ID,
        client_message_id: CLIENT_MSG_ID,
        body: 'Hello team',
        seq: '5',
      };
      mockPool.query
        .mockResolvedValueOnce({ rows: [{ 1: 1 }] }) // membership check
        .mockResolvedValueOnce({ rows: [] }) // idempotency check
        .mockResolvedValueOnce({ rows: [] }) // attachments
        .mockResolvedValueOnce({
          rows: [
            { user_id: TECH_ID, last_read_seq: '5' },
            { user_id: OTHER_TECH_ID, last_read_seq: '4' },
          ],
        }); // members read state

      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [{ last_seq: '5' }] }) // update chat_rooms seq
        .mockResolvedValueOnce({ rows: [newMsg] }) // insert chat_messages
        .mockResolvedValueOnce({ rows: [] }) // update sender read pointer
        .mockResolvedValueOnce({ rows: [] }) // insert outbox_events
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const result = await service.sendMessage(TECH_ID, ROOM_ID, {
        clientMessageId: CLIENT_MSG_ID,
        body: 'Hello team',
      });

      expect(result.id).toBe(MESSAGE_ID);
      expect(result.seq).toBe('5');
      expect(mockGateway.broadcastNewMessage).toHaveBeenCalledWith(
        ROOM_ID,
        expect.objectContaining({ id: MESSAGE_ID }),
      );
    });
  });

  describe('markRead', () => {
    it('updates last_read_seq monotonically and broadcasts message:read', async () => {
      mockPool.query
        .mockResolvedValueOnce({ rows: [{ 1: 1 }] }) // membership check
        .mockResolvedValueOnce({ rows: [{ last_read_seq: '10' }] }); // update chat_members

      const result = await service.markRead(TECH_ID, ROOM_ID, 10);
      expect(result.lastReadSeq).toBe(10);
      expect(mockGateway.broadcastReadReceipt).toHaveBeenCalledWith(ROOM_ID, TECH_ID, 10);
    });
  });

  describe('deleteMessage', () => {
    it('allows sender to delete their own message', async () => {
      mockPool.query
        .mockResolvedValueOnce({
          rows: [
            {
              id: MESSAGE_ID,
              room_id: ROOM_ID,
              sender_id: TECH_ID,
              caller_role: 'member',
            },
          ],
        }) // check message & role
        .mockResolvedValueOnce({ rows: [] }); // update deleted_at

      const result = await service.deleteMessage(
        { userId: TECH_ID, role: 'technician' },
        MESSAGE_ID,
      );
      expect(result.deleted).toBe(true);
      expect(mockGateway.broadcastDeletedMessage).toHaveBeenCalledWith(ROOM_ID, MESSAGE_ID);
    });

    it('rejects regular member deleting another member message', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [
          {
            id: MESSAGE_ID,
            room_id: ROOM_ID,
            sender_id: OTHER_TECH_ID,
            caller_role: 'member',
          },
        ],
      });

      await expect(
        service.deleteMessage({ userId: TECH_ID, role: 'technician' }, MESSAGE_ID),
      ).rejects.toThrow(ForbiddenException);
    });

    it('allows manager or moderator to delete any message', async () => {
      mockPool.query
        .mockResolvedValueOnce({
          rows: [
            {
              id: MESSAGE_ID,
              room_id: ROOM_ID,
              sender_id: OTHER_TECH_ID,
              caller_role: 'member',
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [] });

      const result = await service.deleteMessage(
        { userId: OWNER_ID, role: 'manager' },
        MESSAGE_ID,
      );
      expect(result.deleted).toBe(true);
    });
  });

  describe('listDirectory (plan.md decisions 5/8)', () => {
    it('returns active users only, with no emails or statuses', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [
          {
            id: 'u-1',
            firstName: 'Ada',
            lastName: 'Tech',
            role: 'technician',
            avatarId: 'm-1',
            avatar_storage_key: 'profile/u-1/m-1',
          },
          { id: 'u-2', firstName: 'Bob', lastName: 'Owner', role: 'owner', avatarId: null, avatar_storage_key: null },
        ],
      });
      const dir = await service.listDirectory(TECH_ID);
      expect(dir).toHaveLength(2);
      expect(dir[0]).toEqual({
        id: 'u-1',
        firstName: 'Ada',
        lastName: 'Tech',
        role: 'technician',
        avatarId: 'm-1',
        avatarUrl: 'https://pub.test/profile/u-1/m-1',
      });
      const sql = mockPool.query.mock.calls[0][0] as string;
      expect(sql).toContain("status = 'active'");
      expect(sql).toContain('deleted_at IS NULL');
      // Directory must never leak emails or account status.
      expect(sql).not.toMatch(/SELECT id, first_name.*email/);
      expect(Object.keys(dir[0])).toEqual(['id', 'firstName', 'lastName', 'role', 'avatarId', 'avatarUrl']);
    });
  });
});
