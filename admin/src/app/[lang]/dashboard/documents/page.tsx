import { apiFetchOrLogin } from "@/lib/api/server";
import type { ClientRow } from "@/lib/api/types";
import type { FolderRow, DocumentRow } from "@/lib/actions/documents";
import { DocumentsView } from "./DocumentsView";

export default async function DocumentsPage() {
  const [folders, documents, clients] = await Promise.all([
    apiFetchOrLogin<FolderRow[]>("/documents/folders").catch(() => []),
    apiFetchOrLogin<DocumentRow[]>("/documents").catch(() => []),
    apiFetchOrLogin<ClientRow[]>("/clients").catch(() => []),
  ]);
  return <DocumentsView initialFolders={folders} initialDocuments={documents} clients={clients} />;
}
