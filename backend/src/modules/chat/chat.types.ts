import type { MediaAttachmentRecord } from '../media/media.types.js';

export type ChatRoomType = 'direct' | 'group';
export type ChatRoomKind = ChatRoomType | 'project_direct' | 'project_group' | 'all_employees' | 'admin';
export type ChatMemberRole = 'member' | 'moderator';

export interface ChatMemberRecord {
  room_id: string;
  user_id: string;
  role: ChatMemberRole;
  joined_at: Date;
  left_at: Date | null;
  last_read_seq: string | number;
  last_read_at: Date | null;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  avatar_id?: string | null;
  avatar_url?: string | null;
}

export interface ChatMessageRecord {
  id: string;
  room_id: string;
  sender_id: string;
  client_message_id: string;
  body: string;
  seq: string | number;
  created_at: Date;
  deleted_at: Date | null;
  sender_name?: string;
  attachments?: MediaAttachmentRecord[];
  read_by?: string[];
}

export interface ChatRoomRecord {
  id: string;
  type: ChatRoomType;
  name: string | null;
  project_id: string | null;
  dm_key: string | null;
  room_kind?: ChatRoomKind;
  system_key?: string | null;
  sort_order?: number;
  is_pinned?: boolean;
  kind?: 'project' | 'company' | 'admin' | 'direct';
  project_name?: string | null;
  member_count?: number;
  last_seq: string | number;
  created_by: string;
  created_at: Date;
  deleted_at: Date | null;
  last_read_seq?: string | number;
  unread_count?: number;
  members?: ChatMemberRecord[];
  last_message?: ChatMessageRecord | null;
}
