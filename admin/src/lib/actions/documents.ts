"use server";

import { apiFetch } from "@/lib/api/server";
import { actionError, type ActionResult } from "@/lib/api/errors";

export interface FolderRow {
  id: string;
  name: string;
  parentId: string | null;
}

export interface DocumentRow {
  id: string;
  folderId: string | null;
  name: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

export async function listFoldersAction(): Promise<ActionResult<FolderRow[]>> {
  try {
    const folders = await apiFetch<FolderRow[]>("/documents/folders");
    return { ok: true, data: folders };
  } catch (e) {
    return actionError(e);
  }
}

export async function listDocumentsAction(folderId?: string | null): Promise<ActionResult<DocumentRow[]>> {
  try {
    const query = folderId ? { folderId } : undefined;
    const documents = await apiFetch<DocumentRow[]>("/documents", { query });
    return { ok: true, data: documents };
  } catch (e) {
    return actionError(e);
  }
}

export async function createFolderAction(name: string, parentId?: string | null): Promise<ActionResult<FolderRow>> {
  try {
    const folder = await apiFetch<FolderRow>("/documents/folders", {
      method: "POST",
      body: { name: name.trim(), parentId: parentId || null },
    });
    return { ok: true, data: folder };
  } catch (e) {
    return actionError(e);
  }
}

export async function renameFolderAction(id: string, name: string): Promise<ActionResult<FolderRow>> {
  try {
    const folder = await apiFetch<FolderRow>(`/documents/folders/${id}`, {
      method: "PATCH",
      body: { name: name.trim() },
    });
    return { ok: true, data: folder };
  } catch (e) {
    return actionError(e);
  }
}

export async function deleteFolderAction(id: string): Promise<ActionResult<void>> {
  try {
    await apiFetch(`/documents/folders/${id}`, { method: "DELETE" });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}

export async function deleteDocumentAction(id: string): Promise<ActionResult<void>> {
  try {
    await apiFetch(`/documents/${id}`, { method: "DELETE" });
    return { ok: true, data: undefined };
  } catch (e) {
    return actionError(e);
  }
}

export async function sendDocumentToClientAction(
  documentId: string,
  clientId: string,
  message?: string,
): Promise<ActionResult<{ success: boolean; shareId: string; sharedAt: string }>> {
  try {
    const res = await apiFetch<{ success: boolean; shareId: string; sharedAt: string }>(
      `/documents/${documentId}/send-to-client`,
      {
        method: "POST",
        body: { clientId, ...(message?.trim() ? { message: message.trim() } : {}) },
      },
    );
    return { ok: true, data: res };
  } catch (e) {
    return actionError(e);
  }
}
