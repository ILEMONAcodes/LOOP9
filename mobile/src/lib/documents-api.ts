import { apiUrl } from './config';
import * as FileSystem from 'expo-file-system/legacy';
import { chatApi, mediaApi } from './chat-api';

/**
 * Documents bindings.
 *
 * Existing backend (modules/documents):
 *   GET  /documents/folders           → flat folder list (parentId = null for root)
 *   GET  /documents?folderId=…         → ready documents in a folder (root when omitted)
 *   GET  /documents/:id/download-url   → { url } presigned for ~5 minutes
 *
 * New contracts (backend to implement):
 *   GET  /clients                      → customers the caller may send documents to
 *   POST /documents/:id/send-to-client → { clientId, message? } — backend delivers (e-mail…)
 */

export type DocumentFolder = {
  id: string;
  name: string;
  parentId: string | null;
  fileCount?: number;
};

export type DocumentItem = {
  id: string;
  folderId: string | null;
  name: string;
  contentType: string;
  sizeBytes: number | string;
  createdAt: string;
};

export type Customer = {
  id: string;
  name: string;
  /** Optional extras the backend may add (contact person, e-mail, project name). */
  contactName?: string | null;
  email?: string | null;
  projectName?: string | null;
};

async function request<T>(
  method: 'get' | 'post' | 'patch' | 'delete',
  url: string,
  data?: unknown,
  params?: Record<string, unknown>,
): Promise<T> {
  const { api } = await import('./api');
  const config = params ? { params } : undefined;
  // GET/DELETE take config as the 2nd argument; POST/PATCH take body first.
  const response =
    method === 'get' || method === 'delete'
      ? await (api as any)[method](url, config)
      : await (api as any)[method](url, data, config);
  return (response?.data ?? response) as T;
}

export const documentsApi = {
  folders: () => request<DocumentFolder[]>('get', apiUrl('/documents/folders')),
  list: (folderId?: string | null) =>
    request<DocumentItem[]>('get', apiUrl('/documents'), undefined, folderId ? { folderId } : undefined),
  downloadUrl: (id: string) => request<{ url: string }>('get', apiUrl(`/documents/${id}/download-url`)),
  customers: () => request<Customer[]>('get', apiUrl('/clients')),
  sendToCustomer: (documentId: string, payload: { clientId: string; message?: string }) =>
    request<unknown>('post', apiUrl(`/documents/${documentId}/send-to-client`), payload),

  createFolder: (name: string, parentId?: string | null) =>
    request<DocumentFolder>('post', apiUrl('/documents/folders'), { name, parentId }),

  renameFolder: (id: string, name: string) =>
    request<DocumentFolder>('patch', apiUrl(`/documents/folders/${id}`), { name }),

  deleteFolder: (id: string) =>
    request<{ success: boolean; id: string }>('delete', apiUrl(`/documents/folders/${id}`)),

  deleteDocument: (id: string) =>
    request<{ success: boolean; id: string }>('delete', apiUrl(`/documents/${id}`)),

  requestUploadUrl: (payload: { name: string; contentType: string; sizeBytes: number; folderId?: string | null }) =>
    request<{ document: DocumentItem; uploadUrl: string; storageKey: string }>('post', apiUrl('/documents/upload-url'), payload),

  confirmUpload: (documentId: string) =>
    request<DocumentItem>('post', apiUrl(`/documents/${documentId}/confirm`)),

  uploadDocument: async (
    fileUri: string,
    options: { name: string; contentType?: string; sizeBytes?: number; folderId?: string | null },
  ): Promise<DocumentItem> => {
    let sizeBytes = options.sizeBytes;
    let contentType = options.contentType;

    const respRaw = await fetch(fileUri);
    const blob = await respRaw.blob();
    if (!sizeBytes) sizeBytes = blob.size;
    if (!contentType || contentType === 'application/octet-stream') {
      contentType = blob.type && blob.type !== 'application/octet-stream' ? blob.type : 'application/octet-stream';
    }

    if (!contentType || contentType === 'application/octet-stream') {
      const ext = options.name.split('.').pop()?.toLowerCase();
      if (ext === 'pdf') contentType = 'application/pdf';
      else if (ext === 'jpg' || ext === 'jpeg') contentType = 'image/jpeg';
      else if (ext === 'png') contentType = 'image/png';
      else if (ext === 'webp') contentType = 'image/webp';
      else if (ext === 'docx') contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      else if (ext === 'xlsx') contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      else contentType = 'application/octet-stream';
    }

    const presigned = await request<{
      document: DocumentItem;
      uploadUrl: string;
      storageKey: string;
    }>('post', apiUrl('/documents/upload-url'), {
      name: options.name,
      contentType,
      sizeBytes: sizeBytes || blob.size || 1,
      folderId: options.folderId || null,
    });

    const put = await fetch(presigned.uploadUrl, {
      method: 'PUT',
      body: blob,
      headers: { 'Content-Type': contentType },
    });
    if (!put.ok) {
      throw Object.assign(new Error(`Upload failed (${put.status})`), { code: 'DOCUMENT_UPLOAD_FAILED' });
    }

    return request<DocumentItem>('post', apiUrl(`/documents/${presigned.document.id}/confirm`));
  },
};

/* ---------- Helpers ---------- */

const safeFileName = (name: string) => name.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'document';

/** Downloads the document into the cache directory and returns the local file URI. */
export async function downloadDocumentToCache(doc: Pick<DocumentItem, 'id' | 'name'>): Promise<string> {
  if (!FileSystem.cacheDirectory) throw new Error('File storage is unavailable');
  const { url } = await documentsApi.downloadUrl(doc.id);
  const destination = `${FileSystem.cacheDirectory}doc-${doc.id}-${safeFileName(doc.name)}`;
  const info = await FileSystem.getInfoAsync(destination);
  if (info.exists) return destination;
  const result = await FileSystem.downloadAsync(url, destination);
  return result.uri;
}

/**
 * Sends a document into a chat room. Works with today's backend: the file is
 * re-uploaded as a chat attachment (scope 'chat') and posted with the message.
 */
export async function sendDocumentToRoom(
  roomId: string,
  doc: Pick<DocumentItem, 'id' | 'name' | 'contentType'>,
  localUri: string,
  message?: string,
) {
  const attachment = await mediaApi.uploadChatAttachment(roomId, localUri, doc.contentType || 'application/octet-stream');
  const body = message?.trim() ? `${message.trim()}\n📄 ${doc.name}` : `📄 ${doc.name}`;
  return chatApi.send(roomId, body, [attachment.id]);
}

/* ---------- Formatting ---------- */

export type FileKind = 'pdf' | 'image' | 'doc' | 'sheet' | 'slides' | 'video' | 'archive' | 'other';

export function fileKindOf(contentType?: string | null, name?: string | null): FileKind {
  const type = (contentType ?? '').toLowerCase();
  const ext = (name ?? '').split('.').pop()?.toLowerCase() ?? '';
  if (type === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic'].includes(ext)) return 'image';
  if (type.startsWith('video/') || ['mp4', 'mov'].includes(ext)) return 'video';
  if (type.includes('spreadsheet') || type.includes('excel') || ['xls', 'xlsx', 'csv'].includes(ext)) return 'sheet';
  if (type.includes('presentation') || type.includes('powerpoint') || ['ppt', 'pptx'].includes(ext)) return 'slides';
  if (type.includes('word') || type.startsWith('text/') || ['doc', 'docx', 'txt', 'rtf', 'odt'].includes(ext)) return 'doc';
  if (type.includes('zip') || type.includes('compressed') || ['zip', 'rar', '7z'].includes(ext)) return 'archive';
  return 'other';
}

export function formatBytes(value: number | string | null | undefined): string {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size >= 10 || unit === 0 ? Math.round(size) : size.toFixed(1)} ${units[unit]}`;
}

export function formatDocDate(value?: string | null): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}
