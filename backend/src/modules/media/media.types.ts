export type MediaStatus = 'pending' | 'ready' | 'rejected' | 'deleted';

export type MediaScope = 'chat' | 'task' | 'profile';

export interface MediaAttachmentRecord {
  id: string;
  uploader_id: string;
  message_id: string | null;
  room_id: string | null;
  task_id: string | null;
  scope: MediaScope;
  storage_key: string;
  bucket: string;
  content_type: string;
  size_bytes: string | number;
  sha256: string | null;
  status: MediaStatus;
  width: number | null;
  height: number | null;
  expires_pending_at: Date;
  created_at: Date;
  url?: string;
}

export interface UploadUrlResponse {
  id: string;
  uploadUrl: string;
  storageKey: string;
  publicUrl: string;
  expiresInSeconds: number;
}
