import { apiUrl } from './config';
import { getOrCreateDeviceId } from './token-store';
import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Notifications from 'expo-notifications';

/**
 * P3 domain bindings (plan.md decisions 5, 7, 9 + T6/T7).
 * Chat: rooms/dm/messages use the plain HTTP contract; the socket transport is
 * layered on top in chat-detail (namespace /chat, JWT handshake auth).
 * Media upload flow: presigned PUT from POST /media/upload-url, then confirm.
 */

/**
 * Pinned-chat contract (backend to implement): every user is auto-joined to
 * - 'project' → group room of the project they are assigned to
 * - 'company' → group room with all employees
 * - 'admin'   → direct room with the company admin
 * Rooms without `kind` are normal chats. When `kind` is missing the mobile UI
 * falls back to heuristics (see lib/chat-pinned.ts).
 */
export type ChatRoomKind = 'project' | 'company' | 'admin' | 'direct';

export type ChatRoom = {
  id: string;
  /** Backend stores 'direct'; older mobile code used 'dm'. */
  type: 'dm' | 'direct' | 'group';
  kind?: ChatRoomKind | null;
  room_kind?: string | null;
  project_id?: string | null;
  project_name?: string | null;
  member_count?: number;
  name: string | null;
  unread_count: number;
  last_message: { id: string; body: string; sender_id: string; created_at: string } | null;
  members: {
    user_id: string;
    first_name: string | null;
    last_name: string | null;
    avatar_url?: string | null;
  }[];
  created_at: string;
};

export type DirectoryEntry = {
  id: string;
  firstName: string;
  lastName: string;
  role: string;
  avatarId?: string | null;
  avatarUrl?: string | null;
  roomId?: string | null;
  projectIds?: string[];
  lastMessage?: string | null;
  lastMessageAt?: string | null;
  unreadCount?: number;
};

export type ChatMessage = {
  id: string;
  room_id: string;
  sender_id: string;
  body: string;
  seq: number;
  created_at: string;
  attachments?: { id: string; url?: string; content_type?: string; size_bytes?: number }[];
};

export type MediaAttachment = {
  id: string;
  scope: 'chat' | 'task' | 'profile';
  status: string;
  url?: string;
  content_type: string;
  created_at: string;
};

async function request<T>(
  method: 'get' | 'post' | 'patch' | 'delete',
  url: string,
  data?: unknown,
  params?: Record<string, unknown>,
): Promise<T> {
  // Routes through the authed axios instance (refresh queue lives there).
  const { api } = await import('./api');
  const config = params ? { params } : undefined;
  try {
    const res = await (api as any)[method](url, data, config);
    const result = (res?.data ?? res) as T;
    console.log(`[chatApi ${method.toUpperCase()} ${url}] success:`, JSON.stringify(result));
    return result;
  } catch (err: any) {
    console.error(`[chatApi ${method.toUpperCase()} ${url}] error:`, err?.response?.data ?? err?.message ?? err);
    throw err;
  }
}

export const chatApi = {
  rooms: () => request<ChatRoom[]>('get', apiUrl('/chat/rooms')),
  room: (id: string) => request<ChatRoom>('get', apiUrl(`/chat/rooms/${id}`)),
  directory: () => request<DirectoryEntry[]>('get', apiUrl('/chat/directory')),
  createDm: (targetUserId: string, projectId?: string) =>
    request<ChatRoom>('post', apiUrl('/chat/dm'), { targetUserId, ...(projectId ? { projectId } : {}) }),
  scanJoinProject: (projectId: string) =>
    request<{ roomId: string; projectName: string }>(
      'post',
      apiUrl(`/chat/projects/${projectId}/scan-join`),
    ),
  messages: (roomId: string, beforeSeq?: number, limit = 50) =>
    request<{ data: ChatMessage[]; nextCursor?: number }>(
      'get',
      apiUrl(`/chat/rooms/${roomId}/messages`),
      undefined,
      beforeSeq ? { beforeSeq, limit } : { limit },
    ),
  send: (roomId: string, body: string, attachmentIds: string[] = []) => {
    const uuid =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
            const r = (Math.random() * 16) | 0;
            const v = c === 'x' ? r : (r & 0x3) | 0x8;
            return v.toString(16);
          });
    return request<ChatMessage>('post', apiUrl(`/chat/rooms/${roomId}/messages`), {
      clientMessageId: uuid,
      body,
      ...(attachmentIds.length ? { attachmentIds } : {}),
    });
  },
  markRead: (roomId: string, upToSeq: number) =>
    request<unknown>('post', apiUrl(`/chat/rooms/${roomId}/read`), { upToSeq }),
};

export const mediaApi = {
  uploadChatAttachment: async (roomId: string, fileUri: string, contentType: string) => {
    const response = await fetch(fileUri);
    const blob = await response.blob();
    const presigned = await request<{ id: string; uploadUrl: string }>('post', apiUrl('/media/upload-url'), {
      scope: 'chat',
      roomId,
      contentType,
      sizeBytes: blob.size,
    });
    const upload = await fetch(presigned.uploadUrl, {
      method: 'PUT',
      body: blob,
      headers: { 'Content-Type': contentType },
    });
    if (!upload.ok) throw Object.assign(new Error('Attachment upload failed'), { code: 'MEDIA_UPLOAD_FAILED' });
    return request<MediaAttachment>('post', apiUrl(`/media/${presigned.id}/confirm`));
  },
  taskAttachments: (taskId: string) =>
    request<MediaAttachment[]>('get', apiUrl(`/media/task/${taskId}`)),
  /** Full mobile task-photo flow: presigned URL → PUT bytes → confirm. */
  uploadTaskPhoto: async (
    taskId: string,
    fileUri: string,
    opts?: { width?: number; height?: number },
  ): Promise<MediaAttachment> => {
    // Expo converts to blobs internally; XHR-free upload via html5-compliant fetch.
    const respRaw = await fetch(fileUri);
    const blob = await respRaw.blob();
    const contentType = blob.type && blob.type !== 'application/octet-stream' ? blob.type : 'image/jpeg';

    const presigned = await request<{
      id: string;
      uploadUrl: string;
      storageKey: string;
      publicUrl: string;
    }>('post', apiUrl('/media/upload-url'), {
      scope: 'task',
      taskId,
      contentType,
      sizeBytes: blob.size,
      width: opts?.width,
      height: opts?.height,
    });

    const put = await fetch(presigned.uploadUrl, {
      method: 'PUT',
      body: blob,
      headers: { 'Content-Type': contentType },
    });
    if (!put.ok) {
      throw Object.assign(new Error(`Upload failed (${put.status})`), { code: 'MEDIA_UPLOAD_FAILED' });
    }

    return request<MediaAttachment>('post', apiUrl(`/media/${presigned.id}/confirm`));
  },

  /**
   * Full avatar upload flow: presigned URL (scope 'profile') → PUT bytes →
   * confirm. Attach the returned attachment id via authApi.updateMe
   * ({ avatarId }) to make it the caller's profile picture.
   */
  uploadProfileAvatar: async (
    fileUri: string,
    opts?: { width?: number; height?: number },
  ): Promise<MediaAttachment> => {
    const respRaw = await fetch(fileUri);
    const blob = await respRaw.blob();
    const contentType =
      blob.type && blob.type !== 'application/octet-stream' ? blob.type : 'image/jpeg';

    const presigned = await request<{
      id: string;
      uploadUrl: string;
      storageKey: string;
      publicUrl: string;
    }>('post', apiUrl('/media/upload-url'), {
      scope: 'profile',
      contentType,
      sizeBytes: blob.size,
      width: opts?.width,
      height: opts?.height,
    });

    const put = await fetch(presigned.uploadUrl, {
      method: 'PUT',
      body: blob,
      headers: { 'Content-Type': contentType },
    });
    if (!put.ok) {
      throw Object.assign(new Error(`Upload failed (${put.status})`), { code: 'MEDIA_UPLOAD_FAILED' });
    }

    return request<MediaAttachment>('post', apiUrl(`/media/${presigned.id}/confirm`));
  },
  registerDevice: async (deviceId: string, appVersion?: string) => {
    try {
      const isExpoGo =
        Constants?.appOwnership === 'expo' ||
        Constants?.executionEnvironment === ExecutionEnvironment.StoreClient;
      if (isExpoGo) {
        return null;
      }
      const expoToken = await Notifications.getExpoPushTokenAsync().catch(() => null);
      if (!expoToken?.data) return null;
      return request<unknown>('post', apiUrl('/devices'), {
        deviceId,
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
        expoPushToken: expoToken.data,
        appVersion,
      });
    } catch {
      return null;
    }
  },
  deviceSession: async () => {
    const deviceId = await getOrCreateDeviceId();
    return mediaApi.registerDevice(deviceId);
  },
};
