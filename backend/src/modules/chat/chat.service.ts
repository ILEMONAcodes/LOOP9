import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { DATABASE_POOL } from '../../database/database.constants.js';
import { ChatGateway } from './chat.gateway.js';
import { R2StorageService } from '../media/r2-storage.service.js';
import type { CreateGroupRoomDto } from './dto/create-group-room.dto.js';
import type { SendMessageDto } from './dto/send-message.dto.js';
import type {
  ChatMemberRecord,
  ChatMessageRecord,
  ChatRoomRecord,
} from './chat.types.js';
import type { MediaAttachmentRecord } from '../media/media.types.js';

@Injectable()
export class ChatService {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    @Inject(forwardRef(() => ChatGateway)) private readonly gateway: ChatGateway,
    private readonly r2: R2StorageService,
  ) {}

  private async transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Map avatar storage keys to public URLs after a member query. Rows must have
   * selected `avatar_storage_key` from media_attachments (scope 'profile', ready).
   */
  private withAvatarUrls<
    T extends ChatMemberRecord & { avatar_storage_key?: string | null },
  >(rows: T[]): ChatMemberRecord[] {
    return rows.map(({ avatar_storage_key, ...rest }) => ({
      ...rest,
      avatar_id: rest.avatar_id ?? null,
      avatar_url: avatar_storage_key ? this.r2.getPublicUrl(avatar_storage_key) : null,
    }));
  }

  async canAccessRoom(userId: string, roomId: string): Promise<boolean> {
    const { rows } = await this.pool.query(
      `SELECT 1 FROM chat_rooms cr JOIN chat_members cm ON cm.room_id=cr.id
       JOIN users u ON u.id=$1
       WHERE cr.id=$2 AND cr.deleted_at IS NULL AND cm.user_id=$1 AND cm.left_at IS NULL
         AND (cr.project_id IS NULL OR EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id=cr.project_id AND pm.user_id=$1 AND pm.ended_at IS NULL))
         AND (cr.room_kind <> 'admin' OR u.role IN ('owner','manager'))`, [userId, roomId],
    );
    return rows.length > 0;
  }

  /**
   * Lookup-only: returns the project's group room if it exists, 404 otherwise.
   * Unlike POST /chat/rooms with projectId this never creates anything, so the
   * admin can surface a "no active group chat" empty state instead.
   */
  async findProjectRoom(ctx: { userId: string; role: string }, projectId: string) {
    if (ctx.role !== 'owner' && ctx.role !== 'manager') throw new ForbiddenException({ code: 'FORBIDDEN_PROJECT_MEMBERSHIP' });
    const { rows: rooms } = await this.pool.query<{ id: string }>(
      `SELECT cr.id FROM chat_rooms cr
       WHERE cr.project_id=$1 AND cr.room_kind='project_group' AND cr.deleted_at IS NULL
       ORDER BY cr.created_at ASC LIMIT 1`, [projectId],
    );
    if (!rooms.length) throw new NotFoundException({ code: 'PROJECT_ROOM_NOT_FOUND' });
    return { id: rooms[0].id };
  }

  /**
   * QR-scan join endpoint for employees:
   * Finds the project group chat for the given project.
   * If found, auto-joins the employee to project_memberships and chat_members,
   * adds them to the socket room, and returns the room ID and project name.
   * If the project group room does not exist, throws 404 PROJECT_ROOM_NOT_FOUND (no auto-create).
   */
  async scanJoinProjectRoom(ctx: { userId: string }, projectId: string) {
    const { rows: projects } = await this.pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM projects WHERE id = $1 AND deleted_at IS NULL`,
      [projectId],
    );
    if (!projects.length) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND' });
    const project = projects[0];

    const { rows: rooms } = await this.pool.query<{ id: string }>(
      `SELECT cr.id FROM chat_rooms cr
       WHERE cr.project_id=$1 AND cr.room_kind='project_group' AND cr.deleted_at IS NULL
       ORDER BY cr.created_at ASC LIMIT 1`, [projectId],
    );
    if (!rooms.length) throw new NotFoundException({ code: 'PROJECT_ROOM_NOT_FOUND' });
    const roomId = rooms[0].id;

    await this.transaction(async (client) => {
      await client.query(
        `INSERT INTO project_memberships (project_id, user_id, manually_added)
         VALUES ($1, $2, true)
         ON CONFLICT (project_id, user_id)
         DO UPDATE SET ended_at = NULL, manually_added = true`,
        [projectId, ctx.userId],
      );
      await client.query(
        `INSERT INTO chat_members (room_id, user_id, role)
         VALUES ($1, $2, 'member')
         ON CONFLICT (room_id, user_id)
         DO UPDATE SET left_at = NULL, joined_at = now()`,
        [roomId, ctx.userId],
      );
    });

    await this.pool.query(
      `INSERT INTO audit_log (actor_id, action, entity_type, entity_id, after)
       VALUES ($1, 'chat.project_member_added', 'chat_room', $2, $3::jsonb)`,
      [ctx.userId, roomId, JSON.stringify({ projectId, userId: ctx.userId, scanJoin: true })],
    );

    await this.gateway.joinSocketRoom(ctx.userId, roomId);
    return { roomId, projectName: project.name };
  }

  /**
   * Creates a project group chat for the given project if it does not already exist.
   * If one already exists, ensures the caller is added and returns its id idempotently.
   */
  async createProjectRoom(ctx: { userId: string; role: string }, projectId: string) {
    if (ctx.role !== 'owner' && ctx.role !== 'manager') throw new ForbiddenException({ code: 'FORBIDDEN_PROJECT_MEMBERSHIP' });
    const { rows: projects } = await this.pool.query<{ id: string; name: string }>(
      `SELECT id, name FROM projects WHERE id = $1 AND deleted_at IS NULL`,
      [projectId],
    );
    if (!projects.length) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND' });
    const project = projects[0];

    const { rows: existingRooms } = await this.pool.query<{ id: string }>(
      `SELECT cr.id FROM chat_rooms cr
       WHERE cr.project_id=$1 AND cr.room_kind='project_group' AND cr.deleted_at IS NULL
       ORDER BY cr.created_at ASC LIMIT 1`,
      [projectId],
    );
    if (existingRooms.length > 0) {
      const roomId = existingRooms[0].id;
      await this.transaction(async (client) => {
        await client.query(
          `INSERT INTO project_memberships (project_id, user_id, manually_added)
           VALUES ($1, $2, true)
           ON CONFLICT (project_id, user_id)
           DO UPDATE SET ended_at = NULL, manually_added = true`,
          [projectId, ctx.userId],
        );
        await client.query(
          `INSERT INTO chat_members (room_id, user_id, role)
           VALUES ($1, $2, 'moderator')
           ON CONFLICT (room_id, user_id)
           DO UPDATE SET left_at = NULL, joined_at = now()`,
          [roomId, ctx.userId],
        );
      });
      await this.gateway.joinSocketRoom(ctx.userId, roomId);
      return { id: roomId };
    }

    const { roomId, memberIds } = await this.transaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO chat_rooms (type, name, project_id, created_by, room_kind)
         VALUES ('group', $1, $2, $3, 'project_group')
         RETURNING id`,
        [project.name, projectId, ctx.userId],
      );
      const newRoomId = rows[0].id;

      await client.query(
        `INSERT INTO project_memberships (project_id, user_id, manually_added)
         VALUES ($1, $2, true)
         ON CONFLICT (project_id, user_id)
         DO UPDATE SET ended_at = NULL, manually_added = true`,
        [projectId, ctx.userId],
      );

      await client.query(
        `INSERT INTO project_memberships (project_id, user_id)
         SELECT a.project_id, a.user_id
         FROM project_assignments a
         WHERE a.project_id = $1 AND a.status = 'active' AND (a.to_date IS NULL OR a.to_date >= CURRENT_DATE)
         ON CONFLICT (project_id, user_id) DO UPDATE SET ended_at = NULL`,
        [projectId],
      );

      await client.query(
        `INSERT INTO chat_members (room_id, user_id, role)
         VALUES ($1, $2, 'moderator')
         ON CONFLICT (room_id, user_id)
         DO UPDATE SET left_at = NULL, joined_at = now()`,
        [newRoomId, ctx.userId],
      );

      const { rows: members } = await client.query<{ user_id: string }>(
        `INSERT INTO chat_members (room_id, user_id, role)
         SELECT $1, pm.user_id, 'member'
         FROM project_memberships pm
         WHERE pm.project_id = $2 AND pm.ended_at IS NULL AND pm.user_id <> $3
         ON CONFLICT (room_id, user_id)
         DO UPDATE SET left_at = NULL, joined_at = now()
         RETURNING user_id`,
        [newRoomId, projectId, ctx.userId],
      );

      const allMemberIds = [ctx.userId, ...members.map((m) => m.user_id)];

      await client.query(
        `INSERT INTO audit_log (actor_id, action, entity_type, entity_id, after)
         VALUES ($1, 'chat.group_created', 'chat_room', $2, $3::jsonb)`,
        [ctx.userId, newRoomId, JSON.stringify({ name: project.name, projectId, roomKind: 'project_group', memberIds: allMemberIds })],
      );

      return { roomId: newRoomId, memberIds: allMemberIds };
    });

    for (const memberId of memberIds) {
      await this.gateway.joinSocketRoom(memberId, roomId);
    }

    return { id: roomId };
  }

  async setProjectMember(ctx: { userId: string; role: string }, projectId: string, targetUserId: string, active: boolean) {
    if (ctx.role !== 'owner' && ctx.role !== 'manager') throw new ForbiddenException({ code: 'FORBIDDEN_PROJECT_MEMBERSHIP' });
    const { rows: projects } = await this.pool.query(`SELECT id FROM projects WHERE id=$1 AND deleted_at IS NULL`, [projectId]);
    if (!projects.length) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND' });
    if (active) {
      const { rows: users } = await this.pool.query(`SELECT id FROM users WHERE id=$1 AND status='active' AND deleted_at IS NULL`, [targetUserId]);
      if (!users.length) throw new NotFoundException({ code: 'USER_NOT_FOUND' });
      const rooms = await this.transaction(async (client) => {
        await client.query(
          `INSERT INTO project_memberships(project_id,user_id,manually_added) VALUES($1,$2,true)
           ON CONFLICT(project_id,user_id) DO UPDATE SET ended_at=NULL, manually_added=true`, [projectId,targetUserId],
        );
        await client.query(
          `INSERT INTO chat_members(room_id,user_id,role)
           SELECT cr.id,$2,'member' FROM chat_rooms cr
           WHERE cr.project_id=$1 AND cr.room_kind='project_group' AND cr.deleted_at IS NULL
           ON CONFLICT(room_id,user_id) DO UPDATE SET left_at=NULL,joined_at=now()
           WHERE chat_members.left_at IS NOT NULL`, [projectId,targetUserId],
        );
        const { rows } = await client.query<{ room_id: string }>(
          `UPDATE chat_members cm SET left_at=NULL,joined_at=now()
           FROM chat_rooms cr WHERE cm.room_id=cr.id AND cr.project_id=$1
             AND cm.user_id=$2 AND cr.deleted_at IS NULL AND cm.left_at IS NOT NULL
           RETURNING cm.room_id`, [projectId,targetUserId],
        );
        const { rows: activeRooms } = await client.query<{ room_id: string }>(
          `SELECT cm.room_id FROM chat_members cm JOIN chat_rooms cr ON cr.id=cm.room_id
           WHERE cr.project_id=$1 AND cr.deleted_at IS NULL AND cm.user_id=$2 AND cm.left_at IS NULL`,
          [projectId,targetUserId],
        );
        return [...new Map([...rows, ...activeRooms].map((room) => [room.room_id, room])).values()];
      });
      await this.pool.query(
        `INSERT INTO audit_log (actor_id, action, entity_type, entity_id, after)
         VALUES ($1, 'chat.project_member_added', 'chat_room', $2, $3::jsonb)`,
        [ctx.userId, projectId, JSON.stringify({ projectId, userId: targetUserId, active: true })],
      );
      for (const room of rooms) await this.gateway.joinSocketRoom(targetUserId, room.room_id);
      return { projectId, userId: targetUserId, active: true };
    }
    await this.transaction(async (client) => {
      await client.query(
        `UPDATE project_memberships SET manually_added=false,
           ended_at=CASE WHEN task_assignment_count > 0 THEN NULL ELSE COALESCE(ended_at,now()) END
         WHERE project_id=$1 AND user_id=$2`, [projectId,targetUserId],
      );
      const { rows: membership } = await client.query<{ ended_at: Date | null }>(
        `SELECT ended_at FROM project_memberships WHERE project_id=$1 AND user_id=$2`, [projectId,targetUserId],
      );
      if (!membership[0] || membership[0].ended_at !== null) {
        const { rows } = await client.query<{ id: string }>(`SELECT id FROM chat_rooms WHERE project_id=$1`, [projectId]);
        await client.query(`UPDATE chat_members SET left_at=now() WHERE user_id=$1 AND room_id=ANY($2::uuid[]) AND left_at IS NULL`, [targetUserId, rows.map((r) => r.id)]);
        for (const room of rows) await this.gateway.leaveSocketRoom(targetUserId, room.id);
      }
      await client.query(
        `INSERT INTO audit_log (actor_id, action, entity_type, entity_id, after)
         VALUES ($1, 'chat.project_member_removed', 'chat_room', $2, $3::jsonb)`,
        [ctx.userId, projectId, JSON.stringify({ projectId, userId: targetUserId, active: false })],
      );
    });
    const { rows: membership } = await this.pool.query<{ ended_at: Date | null }>(
      `SELECT ended_at FROM project_memberships WHERE project_id=$1 AND user_id=$2`, [projectId,targetUserId],
    );
    return { projectId, userId: targetUserId, active: membership.length > 0 && membership[0].ended_at === null };
  }

  async listRooms(userId: string): Promise<ChatRoomRecord[]> {
    const { rows: rooms } = await this.pool.query<ChatRoomRecord>(
      `SELECT cr.id, cr.type, cr.name, cr.project_id, cr.dm_key, cr.last_seq,
              cr.room_kind, cr.system_key, cr.sort_order,
              cr.created_by, cr.created_at, cr.deleted_at,
              cm.last_read_seq,
              GREATEST(0, cr.last_seq - cm.last_read_seq)::int AS unread_count
       FROM chat_rooms cr
       JOIN chat_members cm ON cm.room_id = cr.id
       WHERE cm.user_id = $1 AND cm.left_at IS NULL AND cr.deleted_at IS NULL
         AND (cr.project_id IS NULL OR EXISTS (
           SELECT 1 FROM project_memberships pm WHERE pm.project_id = cr.project_id
             AND pm.user_id = $1 AND pm.ended_at IS NULL))
         AND (cr.room_kind <> 'admin' OR EXISTS (SELECT 1 FROM users u WHERE u.id = $1 AND u.role IN ('owner','manager')))
       ORDER BY cr.sort_order ASC, cr.created_at DESC`,
      [userId],
    );

    if (rooms.length === 0) return [];
    const roomIds = rooms.map((r) => r.id);

    // Get members
    const { rows: memberRowsRaw } = await this.pool.query<
      ChatMemberRecord & { avatar_storage_key?: string | null }
    >(
      `SELECT cm.room_id, cm.user_id, cm.role, cm.joined_at, cm.left_at,
              cm.last_read_seq, cm.last_read_at,
              u.first_name, u.last_name, u.email,
              u.avatar_media_id AS avatar_id, ma.storage_key AS avatar_storage_key
       FROM chat_members cm
       JOIN users u ON u.id = cm.user_id
       LEFT JOIN media_attachments ma
         ON ma.id = u.avatar_media_id AND ma.scope = 'profile' AND ma.status = 'ready'
       WHERE cm.room_id = ANY($1::uuid[]) AND cm.left_at IS NULL`,
      [roomIds],
    );
    const members = this.withAvatarUrls(memberRowsRaw);

    // Get latest message per room
    const { rows: latestMessages } = await this.pool.query<
      ChatMessageRecord & { sender_first_name?: string; sender_last_name?: string }
    >(
      `SELECT DISTINCT ON (m.room_id) m.id, m.room_id, m.sender_id, m.client_message_id,
              m.body, m.seq, m.created_at, m.deleted_at,
              u.first_name AS sender_first_name, u.last_name AS sender_last_name
       FROM chat_messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.room_id = ANY($1::uuid[]) AND m.deleted_at IS NULL
       ORDER BY m.room_id, m.seq DESC`,
      [roomIds],
    );

    const membersByRoom = new Map<string, ChatMemberRecord[]>();
    for (const m of members) {
      const arr = membersByRoom.get(m.room_id) ?? [];
      arr.push(m);
      membersByRoom.set(m.room_id, arr);
    }

    const messageByRoom = new Map<string, ChatMessageRecord>();
    for (const msg of latestMessages) {
      messageByRoom.set(msg.room_id, msg);
    }

    const projectIds = [...new Set(rooms.map((r) => r.project_id).filter(Boolean))] as string[];
    const projectNames = new Map<string, string>();
    if (projectIds.length) {
      const { rows: projectRows } = await this.pool.query<{ id: string; name: string }>(
        `SELECT id, name FROM projects WHERE id = ANY($1::uuid[])`,
        [projectIds],
      );
      for (const p of projectRows) projectNames.set(p.id, p.name);
    }
    const kindOf = (roomKind: string | undefined): 'project' | 'company' | 'admin' | 'direct' =>
      roomKind === 'project_group' ? 'project'
        : roomKind === 'all_employees' ? 'company'
          : roomKind === 'admin' ? 'admin'
            : 'direct';

    const result = rooms.map((r) => ({
      ...r,
      kind: kindOf(r.room_kind),
      project_name: r.project_id ? projectNames.get(r.project_id) ?? null : null,
      member_count: (membersByRoom.get(r.id) ?? []).length,
      is_pinned: (r.sort_order ?? 100) < 10,
      members: membersByRoom.get(r.id) ?? [],
      last_message: messageByRoom.get(r.id) ?? null,
    }));

    return result.sort((a, b) => {
      const aTime = a.last_message?.created_at
        ? new Date(a.last_message.created_at).getTime()
        : new Date(a.created_at).getTime();
      const bTime = b.last_message?.created_at
        ? new Date(b.last_message.created_at).getTime()
        : new Date(b.created_at).getTime();
      return bTime - aTime;
    });
  }

  async createGroupRoom(
    ctx: { userId: string; role: string },
    dto: CreateGroupRoomDto,
  ): Promise<ChatRoomRecord> {
    if (ctx.role !== 'owner' && ctx.role !== 'manager') {
      throw new ForbiddenException({ code: 'FORBIDDEN_GROUP_CREATE' });
    }

    let members = [...new Set([ctx.userId, ...(dto.memberIds ?? [])])];
    if (dto.projectId) {
      const { rows: projectRows } = await this.pool.query(
        `SELECT id FROM projects WHERE id = $1 AND deleted_at IS NULL`, [dto.projectId],
      );
      if (!projectRows.length) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND' });
      const { rows: projectMembers } = await this.pool.query<{ user_id: string }>(
        `SELECT user_id FROM project_memberships WHERE project_id = $1 AND ended_at IS NULL`,
        [dto.projectId],
      );
      const projectMemberIds = new Set(projectMembers.map((member) => member.user_id));
      if (members.some((memberId) => !projectMemberIds.has(memberId))) {
        throw new ForbiddenException({ code: 'PROJECT_MEMBER_REQUIRED' });
      }
      // Project groups start with the whole project roster. Task assignment
      // triggers keep later assignments and removals in sync as well.
      members = [...projectMemberIds];
    }
    const { rows: activeUsers } = await this.pool.query(
      `SELECT id FROM users WHERE id = ANY($1::uuid[]) AND status = 'active' AND deleted_at IS NULL`,
      [members],
    );
    if (activeUsers.length !== members.length) {
      throw new NotFoundException({ code: 'MEMBER_NOT_FOUND' });
    }

    return this.transaction(async (client) => {
      const { rows } = await client.query<ChatRoomRecord>(
        `INSERT INTO chat_rooms (type, name, project_id, created_by, room_kind)
         VALUES ('group', $1, $2, $3, CASE WHEN $2::uuid IS NULL THEN 'group' ELSE 'project_group' END)
         RETURNING *`,
        [dto.name, dto.projectId ?? null, ctx.userId],
      );
      const room = rows[0];

      await client.query(
        `INSERT INTO chat_members (room_id, user_id, role)
         SELECT $1, member_id, CASE WHEN member_id = $2 THEN 'moderator' ELSE 'member' END
         FROM unnest($3::uuid[]) AS member_id`,
        [room.id, ctx.userId, members],
      );

      // Audit event
      await client.query(
        `INSERT INTO audit_log (actor_id, action, entity_type, entity_id, after)
         VALUES ($1, 'chat.group_created', 'chat_room', $2, $3::jsonb)`,
        [ctx.userId, room.id, JSON.stringify({ name: dto.name, members })],
      );

      const { rows: memberRowsRaw } = await client.query<
        ChatMemberRecord & { avatar_storage_key?: string | null }
      >(
        `SELECT cm.room_id, cm.user_id, cm.role, cm.joined_at, cm.left_at,
                cm.last_read_seq, cm.last_read_at,
                u.first_name, u.last_name, u.email,
                u.avatar_media_id AS avatar_id, ma.storage_key AS avatar_storage_key
         FROM chat_members cm
         JOIN users u ON u.id = cm.user_id
         LEFT JOIN media_attachments ma
           ON ma.id = u.avatar_media_id AND ma.scope = 'profile' AND ma.status = 'ready'
         WHERE cm.room_id = $1 AND cm.left_at IS NULL`,
        [room.id],
      );

      return {
        ...room,
        members: this.withAvatarUrls(memberRowsRaw),
      };
    });
  }

  /**
   * DM creation supports two shapes:
   * - Project-scoped (projectId given and both users are active members of
   *   it): a `project_direct` room keyed by `${projectId}:${sorted users}`.
   * - Legacy/direct (no projectId, or a manager/owner who is not on the
   *   project roster): a plain `direct` room keyed by the sorted user pair —
   *   this keeps the admin messages view and the mobile app working, and is
   *   restricted to management for everyone else to preserve the alignment rule
   *   that employee DMs live at project scope.
   */
  async createOrGetDm(userId: string, targetUserId: string, projectId?: string): Promise<ChatRoomRecord> {
    if (userId === targetUserId) {
      throw new BadRequestException({
        code: 'INVALID_DM_TARGET',
        message: 'Cannot create a direct message room with yourself',
      });
    }

    const { rows: contextRows } = await this.pool.query<{
      caller_role: string;
      target_active: boolean;
      caller_member: boolean;
      target_member: boolean;
    }>(
      `SELECT caller.role AS caller_role,
              (target.status = 'active' AND target.deleted_at IS NULL) AS target_active,
              EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id = $3 AND pm.user_id = caller.id AND pm.ended_at IS NULL) AS caller_member,
              EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id = $3 AND pm.user_id = target.id AND pm.ended_at IS NULL) AS target_member
       FROM users caller, users target
       WHERE caller.id = $2 AND target.id = $1`,
      [targetUserId, userId, projectId ?? null],
    );
    if (contextRows.length === 0) {
      throw new NotFoundException({ code: 'USER_NOT_FOUND' });
    }
    const rel = contextRows[0];
    if (!rel.target_active) {
      throw new NotFoundException({ code: 'USER_NOT_FOUND' });
    }

    const isManagement = rel.caller_role === 'owner' || rel.caller_role === 'manager';
    let scoped = false;
    if (projectId !== undefined) {
      const { rows: projects } = await this.pool.query(
        `SELECT id FROM projects WHERE id = $1 AND deleted_at IS NULL`, [projectId],
      );
      if (!projects.length) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND' });
      scoped = rel.caller_member && rel.target_member;
    }

    const dmKey = (scoped && projectId ? `${projectId}:` : '') + [userId, targetUserId].sort().join(':');

    const createdRoom = await this.transaction(async (client) => {
      const { rows: roomRows } = await client.query<ChatRoomRecord>(
        `INSERT INTO chat_rooms (type, dm_key, dm_key_v2, project_id, room_kind, created_by)
         VALUES ('direct', $1, $1, $2, $3, $4)
         ON CONFLICT (dm_key_v2) WHERE dm_key_v2 IS NOT NULL DO UPDATE SET deleted_at = NULL
         RETURNING *`,
        [dmKey, scoped ? projectId : null, scoped ? 'project_direct' : 'direct', userId],
      );
      const room = roomRows[0];

      await client.query(
        `INSERT INTO chat_members (room_id, user_id, role)
         VALUES ($1, $2, 'member'), ($1, $3, 'member')
         ON CONFLICT (room_id, user_id) DO UPDATE SET left_at = NULL`,
        [room.id, userId, targetUserId],
      );

      const { rows: memberRowsRaw } = await client.query<
        ChatMemberRecord & { avatar_storage_key?: string | null }
      >(
        `SELECT cm.room_id, cm.user_id, cm.role, cm.joined_at, cm.left_at,
                cm.last_read_seq, cm.last_read_at,
                u.first_name, u.last_name, u.email,
                u.avatar_media_id AS avatar_id, ma.storage_key AS avatar_storage_key
         FROM chat_members cm
         JOIN users u ON u.id = cm.user_id
         LEFT JOIN media_attachments ma
           ON ma.id = u.avatar_media_id AND ma.scope = 'profile' AND ma.status = 'ready'
         WHERE cm.room_id = $1 AND cm.left_at IS NULL`,
        [room.id],
      );

      return {
        ...room,
        members: this.withAvatarUrls(memberRowsRaw),
      };
    });

    if (this.gateway) {
      // Fire-and-forget: fetchSockets can be slow (cross-node adapter) and must not delay the response.
      void Promise.all([
        this.gateway.joinSocketRoom(userId, createdRoom.id),
        this.gateway.joinSocketRoom(targetUserId, createdRoom.id),
      ]).catch(() => undefined);
    }

    return createdRoom;
  }

  async getRoomDetails(userId: string, roomId: string): Promise<ChatRoomRecord> {
    const { rows: roomRows } = await this.pool.query<ChatRoomRecord & { project_name?: string | null }>(
      `SELECT cr.*, p.name AS project_name, (cr.sort_order < 10) AS is_pinned, cm.last_read_seq,
              GREATEST(0, cr.last_seq - cm.last_read_seq)::int AS unread_count
       FROM chat_rooms cr
       LEFT JOIN projects p ON p.id = cr.project_id
       JOIN chat_members cm ON cm.room_id = cr.id
       WHERE cr.id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL AND cr.deleted_at IS NULL
         AND (cr.project_id IS NULL OR EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id=cr.project_id AND pm.user_id=$2 AND pm.ended_at IS NULL))
         AND (cr.room_kind <> 'admin' OR EXISTS (SELECT 1 FROM users u WHERE u.id=$2 AND u.role IN ('owner','manager')))`,
      [roomId, userId],
    );

    if (roomRows.length === 0) {
      throw new NotFoundException({ code: 'CHAT_ROOM_NOT_FOUND' });
    }

    const room = roomRows[0];
    const { rows: memberRowsRaw } = await this.pool.query<
      ChatMemberRecord & { avatar_storage_key?: string | null }
    >(
      `SELECT cm.room_id, cm.user_id, cm.role, cm.joined_at, cm.left_at,
              cm.last_read_seq, cm.last_read_at,
              u.first_name, u.last_name, u.email,
              u.avatar_media_id AS avatar_id, ma.storage_key AS avatar_storage_key
       FROM chat_members cm
       JOIN users u ON u.id = cm.user_id
       LEFT JOIN media_attachments ma
         ON ma.id = u.avatar_media_id AND ma.scope = 'profile' AND ma.status = 'ready'
       WHERE cm.room_id = $1 AND cm.left_at IS NULL`,
      [roomId],
    );

    const kindOf = (roomKind: string | undefined): 'project' | 'company' | 'admin' | 'direct' =>
      roomKind === 'project_group' ? 'project'
        : roomKind === 'all_employees' ? 'company'
          : roomKind === 'admin' ? 'admin'
            : 'direct';

    return {
      ...room,
      kind: kindOf(room.room_kind),
      project_name: room.project_name ?? null,
      member_count: memberRowsRaw.length,
      members: this.withAvatarUrls(memberRowsRaw),
    };
  }

  async addMember(
    ctx: { userId: string; role: string },
    roomId: string,
    targetUserId: string,
  ): Promise<ChatMemberRecord> {
    const { rows: roomRows } = await this.pool.query<ChatRoomRecord>(
      `SELECT * FROM chat_rooms WHERE id = $1 AND deleted_at IS NULL`,
      [roomId],
    );
    if (roomRows.length === 0) {
      throw new NotFoundException({ code: 'CHAT_ROOM_NOT_FOUND' });
    }
    const room = roomRows[0];
    if (room.type === 'direct') {
      throw new BadRequestException({ code: 'CANNOT_ADD_TO_DM' });
    }
    if (room.room_kind === 'all_employees' || room.room_kind === 'admin') {
      throw new ForbiddenException({ code: 'SYSTEM_ROOM_MEMBERSHIP_MANAGED' });
    }

    const { rows: callerMemberRows } = await this.pool.query<{ role: string }>(
      `SELECT role FROM chat_members WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL`,
      [roomId, ctx.userId],
    );
    const isModerator = callerMemberRows.length > 0 && callerMemberRows[0].role === 'moderator';
    const isManagement = ctx.role === 'owner' || ctx.role === 'manager';

    if (!isModerator && !isManagement) {
      throw new ForbiddenException({ code: 'FORBIDDEN_MANAGE_MEMBERS' });
    }

    const { rows: targetUserRows } = await this.pool.query(
      `SELECT id FROM users WHERE id = $1 AND status = 'active' AND deleted_at IS NULL`,
      [targetUserId],
    );
    if (targetUserRows.length === 0) {
      throw new NotFoundException({ code: 'USER_NOT_FOUND' });
    }
    if (room.project_id) {
      const { rows: projectMemberRows } = await this.pool.query(
        `SELECT 1 FROM project_memberships WHERE project_id=$1 AND user_id=$2 AND ended_at IS NULL`,
        [room.project_id, targetUserId],
      );
      if (!projectMemberRows.length) throw new ForbiddenException({ code: 'PROJECT_MEMBER_REQUIRED' });
    }

    const { rows: insertedRows } = await this.pool.query<ChatMemberRecord>(
      `INSERT INTO chat_members (room_id, user_id, role, joined_at, left_at)
       VALUES ($1, $2, 'member', now(), NULL)
       ON CONFLICT (room_id, user_id)
       DO UPDATE SET left_at = NULL, joined_at = now()
       RETURNING *`,
      [roomId, targetUserId],
    );

    const { rows: userRows } = await this.pool.query<
      { first_name: string | null; last_name: string | null; email: string | null; avatar_storage_key: string | null } & { avatar_id?: string | null }
    >(
      `SELECT u.first_name, u.last_name, u.email,
              u.avatar_media_id AS avatar_id, ma.storage_key AS avatar_storage_key
       FROM users u
       LEFT JOIN media_attachments ma
         ON ma.id = u.avatar_media_id AND ma.scope = 'profile' AND ma.status = 'ready'
       WHERE u.id = $1`,
      [targetUserId],
    );
    const member: ChatMemberRecord = {
      ...insertedRows[0],
      first_name: userRows[0]?.first_name,
      last_name: userRows[0]?.last_name,
      email: userRows[0]?.email,
      avatar_id: userRows[0]?.avatar_id ?? null,
      avatar_url: userRows[0]?.avatar_storage_key
        ? this.r2.getPublicUrl(userRows[0].avatar_storage_key)
        : null,
    };

    await this.gateway.joinSocketRoom(targetUserId, roomId);
    this.gateway.broadcastMemberAdded(roomId, member);

    return member;
  }

  async removeMember(
    ctx: { userId: string; role: string },
    roomId: string,
    targetUserId: string,
  ): Promise<{ status: string }> {
    const { rows: roomRows } = await this.pool.query<ChatRoomRecord>(
      `SELECT * FROM chat_rooms WHERE id = $1 AND deleted_at IS NULL`,
      [roomId],
    );
    if (roomRows.length === 0) {
      throw new NotFoundException({ code: 'CHAT_ROOM_NOT_FOUND' });
    }
    const room = roomRows[0];
    if (room.type === 'direct') {
      throw new BadRequestException({ code: 'CANNOT_REMOVE_FROM_DM' });
    }
    if (room.room_kind === 'all_employees' || room.room_kind === 'admin') {
      throw new ForbiddenException({ code: 'SYSTEM_ROOM_MEMBERSHIP_MANAGED' });
    }

    const isSelf = ctx.userId === targetUserId;
    if (!isSelf) {
      const { rows: callerMemberRows } = await this.pool.query<{ role: string }>(
        `SELECT role FROM chat_members WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL`,
        [roomId, ctx.userId],
      );
      const isModerator = callerMemberRows.length > 0 && callerMemberRows[0].role === 'moderator';
      const isManagement = ctx.role === 'owner' || ctx.role === 'manager';
      if (!isModerator && !isManagement) {
        throw new ForbiddenException({ code: 'FORBIDDEN_MANAGE_MEMBERS' });
      }
    }

    const { rowCount } = await this.pool.query(
      `UPDATE chat_members SET left_at = now() WHERE room_id = $1 AND user_id = $2 AND left_at IS NULL`,
      [roomId, targetUserId],
    );
    if (rowCount === 0) {
      throw new NotFoundException({ code: 'MEMBER_NOT_FOUND' });
    }

    await this.gateway.leaveSocketRoom(targetUserId, roomId);
    this.gateway.broadcastMemberRemoved(roomId, targetUserId);

    return { status: 'ok' };
  }

  async sendMessage(
    userId: string,
    roomId: string,
    dto: SendMessageDto,
    // ARCHITECTURE.md §5/§7: the sync handler passes source='sync' with
    // causation_id = op_id; REST/socket callers stay 'api'.
    opts?: { source?: 'api' | 'sync'; causationId?: string | null },
  ): Promise<ChatMessageRecord> {
    if (!dto.body?.trim() && (!dto.attachmentIds || dto.attachmentIds.length === 0)) {
      throw new BadRequestException({ code: 'CHAT_MESSAGE_EMPTY' });
    }
    const { rows: memberRows } = await this.pool.query(
      `SELECT 1 FROM chat_members cm JOIN chat_rooms cr ON cr.id=cm.room_id
       WHERE cm.room_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL AND cr.deleted_at IS NULL
         AND (cr.project_id IS NULL OR EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id=cr.project_id AND pm.user_id=$2 AND pm.ended_at IS NULL))
         AND (cr.room_kind <> 'admin' OR EXISTS (SELECT 1 FROM users u WHERE u.id=$2 AND u.role IN ('owner','manager')))`,
      [roomId, userId],
    );
    if (memberRows.length === 0) {
      throw new ForbiddenException({ code: 'CHAT_NOT_MEMBER' });
    }

    // Idempotency check: (room_id, sender_id, client_message_id)
    const { rows: existingRows } = await this.pool.query<ChatMessageRecord>(
      `SELECT * FROM chat_messages
       WHERE room_id = $1 AND sender_id = $2 AND client_message_id = $3`,
      [roomId, userId, dto.clientMessageId],
    );
    if (existingRows.length > 0) {
      return this.enrichMessage(existingRows[0]);
    }

    const message = await this.transaction(async (client) => {
      // Allocate next seq monotonically per room
      const { rows: roomRows } = await client.query<{ last_seq: string }>(
        `UPDATE chat_rooms
         SET last_seq = last_seq + 1
         WHERE id = $1
         RETURNING last_seq`,
        [roomId],
      );
      const nextSeq = Number(roomRows[0].last_seq);

      const { rows: msgRows } = await client.query<ChatMessageRecord>(
        `INSERT INTO chat_messages (room_id, sender_id, client_message_id, body, seq)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [roomId, userId, dto.clientMessageId, dto.body?.trim() ?? '', nextSeq],
      );
      const inserted = msgRows[0];

      // Link attachments if provided
      if (dto.attachmentIds && dto.attachmentIds.length > 0) {
        await client.query(
          `UPDATE media_attachments
           SET message_id = $1
           WHERE id = ANY($2::uuid[]) AND room_id = $3 AND uploader_id = $4`,
          [inserted.id, dto.attachmentIds, roomId, userId],
        );
      }

      // Update sender's read pointer
      await client.query(
        `UPDATE chat_members
         SET last_read_seq = GREATEST(last_read_seq, $1), last_read_at = now()
         WHERE room_id = $2 AND user_id = $3`,
        [nextSeq, roomId, userId],
      );

      // Emit domain outbox event for offline notifications
      const eventSource = opts?.source ?? 'api';
      const causationId = opts?.source === 'sync' ? (opts.causationId ?? null) : null;
      await client.query(
        `INSERT INTO outbox_events (
           event_type, aggregate_type, aggregate_id, aggregate_seq, payload, actor_id, actor_role, source, causation_id
         ) VALUES (
           'chat.message.created', 'chat_message', $1, $2, $3, $4, 'member', $5, $6::uuid
         )`,
        [
          inserted.id,
          nextSeq,
          JSON.stringify({
            messageId: inserted.id,
            roomId,
            seq: nextSeq,
            senderId: userId,
            body: inserted.body,
          }),
          userId,
          eventSource,
          causationId,
        ],
      );

      return inserted;
    });

    const fullMessage = await this.enrichMessage(message);
    this.gateway.broadcastNewMessage(roomId, fullMessage);
    return fullMessage;
  }

  async markRead(
    userId: string,
    roomId: string,
    upToSeq: number,
  ): Promise<{ roomId: string; userId: string; lastReadSeq: number }> {
    const { rows: memberRows } = await this.pool.query(
      `SELECT 1 FROM chat_members cm JOIN chat_rooms cr ON cr.id=cm.room_id
       WHERE cm.room_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL AND cr.deleted_at IS NULL
         AND (cr.project_id IS NULL OR EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id=cr.project_id AND pm.user_id=$2 AND pm.ended_at IS NULL))
         AND (cr.room_kind <> 'admin' OR EXISTS (SELECT 1 FROM users u WHERE u.id=$2 AND u.role IN ('owner','manager')))`,
      [roomId, userId],
    );
    if (memberRows.length === 0) {
      throw new ForbiddenException({ code: 'CHAT_NOT_MEMBER' });
    }

    const { rows: updatedRows } = await this.pool.query<{ last_read_seq: string }>(
      `UPDATE chat_members
       SET last_read_seq = GREATEST(last_read_seq, $1), last_read_at = now()
       WHERE room_id = $2 AND user_id = $3 AND $1 <= (SELECT last_seq FROM chat_rooms WHERE id = $2)
       RETURNING last_read_seq`,
      [upToSeq, roomId, userId],
    );

    let finalSeq = upToSeq;
    if (updatedRows.length > 0) {
      finalSeq = Number(updatedRows[0].last_read_seq);
    }

    this.gateway.broadcastReadReceipt(roomId, userId, finalSeq);
    return {
      roomId,
      userId,
      lastReadSeq: finalSeq,
    };
  }

  async listMessages(
    userId: string,
    roomId: string,
    beforeSeq?: number,
    limit = 50,
  ): Promise<{ data: ChatMessageRecord[]; nextCursor?: number }> {
    const { rows: memberRows } = await this.pool.query(
      `SELECT 1 FROM chat_members cm JOIN chat_rooms cr ON cr.id=cm.room_id
       WHERE cm.room_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL AND cr.deleted_at IS NULL
         AND (cr.project_id IS NULL OR EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id=cr.project_id AND pm.user_id=$2 AND pm.ended_at IS NULL))
         AND (cr.room_kind <> 'admin' OR EXISTS (SELECT 1 FROM users u WHERE u.id=$2 AND u.role IN ('owner','manager')))`,
      [roomId, userId],
    );
    if (memberRows.length === 0) {
      throw new ForbiddenException({ code: 'CHAT_NOT_MEMBER' });
    }

    const { rows: messages } = await this.pool.query<ChatMessageRecord>(
      `SELECT m.*, u.first_name, u.last_name, u.email
       FROM chat_messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.room_id = $1
         AND ($2::bigint IS NULL OR m.seq < $2::bigint)
         AND m.deleted_at IS NULL
       ORDER BY m.seq DESC
       LIMIT $3`,
      [roomId, beforeSeq ?? null, limit],
    );

    const enriched = await this.enrichMessagesList(roomId, messages);
    const nextCursor =
      enriched.length === limit ? Number(enriched[enriched.length - 1].seq) : undefined;

    return {
      data: enriched,
      nextCursor,
    };
  }

  async listMessagesAfterSeq(
    userId: string,
    roomId: string,
    afterSeq: number,
  ): Promise<ChatMessageRecord[]> {
    const { rows: memberRows } = await this.pool.query(
      `SELECT 1 FROM chat_members cm JOIN chat_rooms cr ON cr.id=cm.room_id
       WHERE cm.room_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL AND cr.deleted_at IS NULL
         AND (cr.project_id IS NULL OR EXISTS (SELECT 1 FROM project_memberships pm WHERE pm.project_id=cr.project_id AND pm.user_id=$2 AND pm.ended_at IS NULL))
         AND (cr.room_kind <> 'admin' OR EXISTS (SELECT 1 FROM users u WHERE u.id=$2 AND u.role IN ('owner','manager')))`,
      [roomId, userId],
    );
    if (memberRows.length === 0) {
      throw new ForbiddenException({ code: 'CHAT_NOT_MEMBER' });
    }

    const { rows: messages } = await this.pool.query<ChatMessageRecord>(
      `SELECT m.*, u.first_name, u.last_name, u.email
       FROM chat_messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.room_id = $1
         AND m.seq > $2
         AND m.deleted_at IS NULL
       ORDER BY m.seq ASC`,
      [roomId, afterSeq],
    );

    return this.enrichMessagesList(roomId, messages);
  }

  /**
   * plan.md decisions 5/8 — technician-accessible user directory for DM discovery.
   * Active users only; returns the minimum PII set ({id, firstName, lastName, role})
   * plus the avatar URL (public R2 object, no PII beyond the image itself);
   * never emails, statuses or other profile fields.
   */
  async listDirectory(userId: string): Promise<
    {
      id: string;
      firstName: string;
      lastName: string;
      role: string;
      avatarId: string | null;
      avatarUrl: string | null;
      roomId: string | null;
      projectIds: string[];
      lastMessage: string | null;
      lastMessageAt: Date | null;
      unreadCount: number;
    }[]
  > {
    const { rows } = await this.pool.query<{
      id: string;
      firstName: string;
      lastName: string;
      role: string;
      avatarId: string | null;
      avatar_storage_key: string | null;
      roomId: string | null;
      projectIds: string[];
      lastMessage: string | null;
      lastMessageAt: Date | null;
      unreadCount: number;
    }>(
      `SELECT u.id, u.first_name AS "firstName", u.last_name AS "lastName", u.role,
              u.avatar_media_id AS "avatarId", ma.storage_key AS avatar_storage_key,
              latest.room_id AS "roomId", latest.body AS "lastMessage",
              latest.created_at AS "lastMessageAt",
              COALESCE(GREATEST(0, latest.last_seq - latest.last_read_seq), 0)::int AS "unreadCount",
              shared.project_ids AS "projectIds"
       FROM users u
       LEFT JOIN media_attachments ma
         ON ma.id = u.avatar_media_id AND ma.scope = 'profile' AND ma.status = 'ready'
       LEFT JOIN LATERAL (
         SELECT cr.id AS room_id, msg.body, msg.created_at,
                cr.last_seq, mine.last_read_seq
         FROM chat_rooms cr
         JOIN chat_members mine ON mine.room_id = cr.id AND mine.user_id = $1 AND mine.left_at IS NULL
         JOIN chat_members other ON other.room_id = cr.id AND other.user_id = u.id AND other.left_at IS NULL
         LEFT JOIN LATERAL (
           SELECT body, created_at
           FROM chat_messages
           WHERE room_id = cr.id AND deleted_at IS NULL
           ORDER BY seq DESC
           LIMIT 1
         ) msg ON true
         WHERE cr.type = 'direct' AND cr.deleted_at IS NULL
         ORDER BY msg.created_at DESC NULLS LAST
         LIMIT 1
       ) latest ON true
       LEFT JOIN LATERAL (
         SELECT array_agg(mine.project_id) AS project_ids
         FROM project_memberships mine JOIN project_memberships theirs USING(project_id)
         WHERE mine.user_id=$1 AND mine.ended_at IS NULL AND theirs.user_id=u.id AND theirs.ended_at IS NULL
       ) shared ON true
       WHERE u.status = 'active' AND u.deleted_at IS NULL AND u.id <> $1
       ORDER BY latest.created_at DESC NULLS LAST, u.first_name ASC, u.last_name ASC`,
      [userId],
    );
    return rows.map(({ avatar_storage_key, ...rest }) => ({
      ...rest,
      avatarUrl: avatar_storage_key ? this.r2.getPublicUrl(avatar_storage_key) : null,
    }));
  }


  async deleteMessage(
    ctx: { userId: string; role: string },
    messageId: string,
  ): Promise<{ id: string; deleted: boolean }> {
    const { rows: msgRows } = await this.pool.query<
      ChatMessageRecord & { caller_role: string }
    >(
      `SELECT m.*, cm.role AS caller_role
       FROM chat_messages m
       JOIN chat_members cm ON cm.room_id = m.room_id AND cm.user_id = $1
       WHERE m.id = $2 AND m.deleted_at IS NULL`,
      [ctx.userId, messageId],
    );
    if (msgRows.length === 0) {
      throw new NotFoundException({ code: 'CHAT_MESSAGE_NOT_FOUND' });
    }

    const message = msgRows[0];
    const isSender = message.sender_id === ctx.userId;
    const isModerator = message.caller_role === 'moderator';
    const isManagement = ctx.role === 'owner' || ctx.role === 'manager';

    if (!isSender && !isModerator && !isManagement) {
      throw new ForbiddenException({ code: 'FORBIDDEN_MODERATION' });
    }

    await this.pool.query(
      `UPDATE chat_messages SET deleted_at = now() WHERE id = $1`,
      [messageId],
    );

    this.gateway.broadcastDeletedMessage(message.room_id, messageId);
    return { id: messageId, deleted: true };
  }

  private async enrichMessage(msg: ChatMessageRecord): Promise<ChatMessageRecord> {
    const list = await this.enrichMessagesList(msg.room_id, [msg]);
    return list[0];
  }

  private async enrichMessagesList(
    roomId: string,
    messages: ChatMessageRecord[],
  ): Promise<ChatMessageRecord[]> {
    if (messages.length === 0) return [];
    const messageIds = messages.map((m) => m.id);

    // Fetch attachments
    const { rows: attachments } = await this.pool.query<MediaAttachmentRecord>(
      `SELECT * FROM media_attachments WHERE message_id = ANY($1::uuid[])`,
      [messageIds],
    );

    const attachmentsByMsg = new Map<string, MediaAttachmentRecord[]>();
    for (const att of attachments) {
      const arr = attachmentsByMsg.get(att.message_id!) ?? [];
      arr.push({
        ...att,
        url: this.r2.getPublicUrl(att.storage_key),
      });
      attachmentsByMsg.set(att.message_id!, arr);
    }

    // Fetch members read state for this room
    const { rows: members } = await this.pool.query<{ user_id: string; last_read_seq: string }>(
      `SELECT user_id, last_read_seq FROM chat_members WHERE room_id = $1 AND left_at IS NULL`,
      [roomId],
    );

    return messages.map((m) => {
      const msgSeq = Number(m.seq);
      const readBy = members
        .filter((member) => Number(member.last_read_seq) >= msgSeq && member.user_id !== m.sender_id)
        .map((member) => member.user_id);

      return {
        ...m,
        attachments: attachmentsByMsg.get(m.id) ?? [],
        read_by: readBy,
      };
    });
  }
}
