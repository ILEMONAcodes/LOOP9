import type { ChatRoom, DirectoryEntry } from './chat-api';

/**
 * Resolves the three pinned chats (project group, all-employees group, admin DM)
 * from the plain room list + directory.
 *
 * Preferred source is `room.kind` (backend contract, see chat-api.ts). Until the
 * backend fills it, we fall back to:
 *   - project → first group room that has a project_id
 *   - company → first group room without a project_id
 *   - admin   → first directory entry with an admin/owner role
 * A pinned chat whose room doesn't exist yet is still returned (roomId = null)
 * so the UI can always render the three rows at the top.
 */

export type PinnedKind = 'project' | 'company' | 'admin';

export const PINNED_ORDER: PinnedKind[] = ['project', 'company', 'admin'];

export type PinnedChat = {
  kind: PinnedKind;
  /** Existing room. null → not provisioned yet (or admin DM not opened yet, see targetUserId). */
  roomId: string | null;
  /** Admin DM only: the user to open/create the DM with when roomId is null. */
  targetUserId: string | null;
  /** Server-provided name (project name, admin name…). The UI supplies a localized fallback. */
  name: string | null;
  avatarUrl: string | null;
  memberCount: number;
  memberIds: string[];
  lastMessage: string | null;
  lastMessageAt: string | null;
  /** First name of whoever sent the last message (groups only, null if it was me). */
  lastSenderName: string | null;
  lastFromMe: boolean;
  unreadCount: number;
};

export type PinnedResolution = {
  pinned: PinnedChat[];
  /** Member ids of the project group (excluding me). null → unknown, don't filter. */
  projectMemberIds: Set<string> | null;
  /** User id behind the pinned admin chat, so it isn't duplicated in the DM list. */
  adminUserId: string | null;
};

const ADMIN_ROLES = ['admin', 'owner'];

const isGroup = (room: ChatRoom) => room.type === 'group';

const fullName = (first?: string | null, last?: string | null) =>
  [first, last].filter(Boolean).join(' ').trim() || null;

function fromRoom(kind: PinnedKind, room: ChatRoom, meId: string | null): PinnedChat {
  const members = room.members ?? [];
  const last = room.last_message;
  const sender = last ? members.find((m) => m.user_id === last.sender_id) : undefined;
  const lastFromMe = !!last && !!meId && last.sender_id === meId;
  const other = kind === 'admin' ? members.find((m) => m.user_id !== meId) : undefined;

  return {
    kind,
    roomId: room.id,
    targetUserId: other?.user_id ?? null,
    name:
      kind === 'admin'
        ? fullName(other?.first_name, other?.last_name) ?? room.name
        : kind === 'project'
          ? room.project_name ?? room.name
          : room.name,
    avatarUrl: other?.avatar_url ?? null,
    memberCount: room.member_count ?? members.length,
    memberIds: members.map((m) => m.user_id),
    lastMessage: last?.body ?? null,
    lastMessageAt: last?.created_at ?? null,
    lastSenderName: !lastFromMe && kind !== 'admin' ? sender?.first_name ?? null : null,
    lastFromMe,
    unreadCount: room.unread_count ?? 0,
  };
}

function placeholder(kind: PinnedKind): PinnedChat {
  return {
    kind,
    roomId: null,
    targetUserId: null,
    name: null,
    avatarUrl: null,
    memberCount: 0,
    memberIds: [],
    lastMessage: null,
    lastMessageAt: null,
    lastSenderName: null,
    lastFromMe: false,
    unreadCount: 0,
  };
}

export function resolvePinned(
  rooms: ChatRoom[],
  directory: DirectoryEntry[],
  meId: string | null,
): PinnedResolution {
  const kindOf = (r: ChatRoom): PinnedKind | null => {
    if (r.kind === 'project' || r.kind === 'company' || r.kind === 'admin') return r.kind;
    const rk = r.room_kind;
    return rk === 'project_group' ? 'project' : rk === 'all_employees' ? 'company' : rk === 'admin' ? 'admin' : null;
  };
  const projectRoom =
    rooms.find((r) => kindOf(r) === 'project') ??
    rooms.find((r) => !r.kind && !r.room_kind && isGroup(r) && !!r.project_id);
  const companyRoom =
    rooms.find((r) => kindOf(r) === 'company') ??
    rooms.find((r) => !r.kind && !r.room_kind && isGroup(r) && !r.project_id && r.id !== projectRoom?.id);
  const adminRoom = rooms.find((r) => kindOf(r) === 'admin');

  const project = projectRoom ? fromRoom('project', projectRoom, meId) : placeholder('project');
  const company = companyRoom ? fromRoom('company', companyRoom, meId) : placeholder('company');

  let admin: PinnedChat;
  if (adminRoom) {
    admin = fromRoom('admin', adminRoom, meId);
  } else {
    // Fallback: the admin is whoever in the directory has an admin/owner role.
    const adminEntry =
      ADMIN_ROLES.map((role) => directory.find((e) => e.role?.toLowerCase() === role)).find(Boolean) ?? null;
    admin = adminEntry
      ? {
          ...placeholder('admin'),
          roomId: adminEntry.roomId ?? null,
          targetUserId: adminEntry.id,
          name: fullName(adminEntry.firstName, adminEntry.lastName),
          avatarUrl: adminEntry.avatarUrl ?? null,
          memberCount: 2,
          lastMessage: adminEntry.lastMessage ?? null,
          lastMessageAt: adminEntry.lastMessageAt ?? null,
          unreadCount: adminEntry.unreadCount ?? 0,
        }
      : placeholder('admin');
  }

  const projectMemberIds = projectRoom?.members?.length
    ? new Set(projectRoom.members.map((m) => m.user_id).filter((id) => id !== meId))
    : null;

  return {
    pinned: [project, company, admin],
    projectMemberIds,
    adminUserId: admin.targetUserId,
  };
}

/** Whether a pinned chat can be opened right now. */
export const isPinnedReady = (chat: PinnedChat) => !!chat.roomId || !!chat.targetUserId;
