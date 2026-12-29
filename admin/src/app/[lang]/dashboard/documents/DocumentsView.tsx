"use client";

import React, { useMemo, useState, useRef, useEffect } from "react";
import { useI18n } from "@/context/I18nContext";
import type { ClientRow } from "@/lib/api/types";
import {
  type FolderRow,
  type DocumentRow,
  createFolderAction,
  renameFolderAction,
  deleteFolderAction,
  deleteDocumentAction,
  sendDocumentToClientAction,
  listDocumentsAction,
} from "@/lib/actions/documents";
import { Modal, buttonClass, inputClass, useToast, Spinner } from "../components/ui";

function formatBytes(bytes: number): string {
  if (!bytes || bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatDate(iso: string, locale: string): string {
  try {
    const d = new Date(iso);
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(d);
  } catch {
    return iso;
  }
}

export function DocumentsView({
  initialFolders,
  initialDocuments,
  clients = [],
}: {
  initialFolders: FolderRow[];
  initialDocuments: DocumentRow[];
  clients?: ClientRow[];
}) {
  const { locale, dict } = useI18n();
  const ui = dict.dashboard.ui;
  const { showSuccess, showError, toast } = useToast();

  const isDe = locale === "de";
  const isZh = locale === "zh";

  // Data state
  const [folders, setFolders] = useState<FolderRow[]>(initialFolders);
  const [documents, setDocuments] = useState<DocumentRow[]>(initialDocuments);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // Modals state
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [submittingFolder, setSubmittingFolder] = useState(false);

  const [renameFolderTarget, setRenameFolderTarget] = useState<FolderRow | null>(null);
  const [renameFolderName, setRenameFolderName] = useState("");
  const [submittingRename, setSubmittingRename] = useState(false);

  const [deleteFolderTarget, setDeleteFolderTarget] = useState<FolderRow | null>(null);
  const [deletingFolder, setDeletingFolder] = useState(false);

  const [deleteDocTarget, setDeleteDocTarget] = useState<DocumentRow | null>(null);
  const [deletingDoc, setDeletingDoc] = useState(false);

  const [sendTarget, setSendTarget] = useState<DocumentRow | null>(null);
  const [sendClientId, setSendClientId] = useState("");
  const [sendMessage, setSendMessage] = useState("");
  const [sendingToClient, setSendingToClient] = useState(false);

  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Sync state if props change
  const [prevInitialFolders, setPrevInitialFolders] = useState(initialFolders);
  if (initialFolders !== prevInitialFolders) {
    setPrevInitialFolders(initialFolders);
    setFolders(initialFolders);
  }

  // Fetch documents when navigating to a folder
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled) setLoadingDocs(true);
    }, 0);

    listDocumentsAction(currentFolderId)
      .then((res) => {
        if (cancelled) return;
        if (res.ok) {
          // Merge or replace documents for this folder
          setDocuments((prev) => {
            const others = prev.filter((d) => d.folderId !== currentFolderId);
            return [...others, ...res.data];
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDocs(false);
      });

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [currentFolderId]);

  // Current folder and breadcrumb hierarchy
  const currentFolder = useMemo(() => {
    if (!currentFolderId) return null;
    return folders.find((f) => f.id === currentFolderId) ?? null;
  }, [currentFolderId, folders]);

  const breadcrumbs = useMemo(() => {
    const crumbs: FolderRow[] = [];
    let curr = currentFolder;
    while (curr) {
      crumbs.unshift(curr);
      curr = curr.parentId ? folders.find((f) => f.id === curr?.parentId) ?? null : null;
    }
    return crumbs;
  }, [currentFolder, folders]);

  // Filter folders and documents in current view
  const visibleFolders = useMemo(() => {
    return folders.filter((f) => {
      const inCurrentFolder = f.parentId === currentFolderId;
      if (!inCurrentFolder) return false;
      if (!searchQuery.trim()) return true;
      return f.name.toLowerCase().includes(searchQuery.trim().toLowerCase());
    });
  }, [folders, currentFolderId, searchQuery]);

  const visibleDocuments = useMemo(() => {
    return documents.filter((d) => {
      const inCurrentFolder = d.folderId === currentFolderId;
      if (!inCurrentFolder) return false;
      if (!searchQuery.trim()) return true;
      return d.name.toLowerCase().includes(searchQuery.trim().toLowerCase());
    });
  }, [documents, currentFolderId, searchQuery]);

  // Actions
  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim() || submittingFolder) return;
    setSubmittingFolder(true);
    const res = await createFolderAction(newFolderName.trim(), currentFolderId);
    setSubmittingFolder(false);
    if (res.ok) {
      setFolders((prev) => [...prev, res.data]);
      setNewFolderName("");
      setCreateFolderOpen(false);
      showSuccess(isDe ? "Ordner erstellt" : isZh ? "文件夹已创建" : "Folder created");
    } else {
      showError(res.message || dict.errors.UNKNOWN);
    }
  };

  const handleRenameFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameFolderTarget || !renameFolderName.trim() || submittingRename) return;
    setSubmittingRename(true);
    const res = await renameFolderAction(renameFolderTarget.id, renameFolderName.trim());
    setSubmittingRename(false);
    if (res.ok) {
      setFolders((prev) => prev.map((f) => (f.id === renameFolderTarget.id ? res.data : f)));
      setRenameFolderTarget(null);
      setRenameFolderName("");
      showSuccess(isDe ? "Ordner umbenannt" : isZh ? "文件夹已重命名" : "Folder renamed");
    } else {
      showError(res.message || dict.errors.UNKNOWN);
    }
  };

  const handleDeleteFolder = async () => {
    if (!deleteFolderTarget || deletingFolder) return;
    setDeletingFolder(true);
    const res = await deleteFolderAction(deleteFolderTarget.id);
    setDeletingFolder(false);
    if (res.ok) {
      const deletedId = deleteFolderTarget.id;
      setFolders((prev) => prev.filter((f) => f.id !== deletedId && f.parentId !== deletedId));
      setDocuments((prev) => prev.filter((d) => d.folderId !== deletedId));
      setDeleteFolderTarget(null);
      showSuccess(isDe ? "Ordner gelöscht" : isZh ? "文件夹已删除" : "Folder deleted");
    } else {
      showError(res.message || dict.errors.UNKNOWN);
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const file = files[0];
    setUploading(true);

    try {
      const formData = new FormData();
      formData.append("file", file);
      if (currentFolderId) {
        formData.append("folderId", currentFolderId);
      }

      const res = await fetch("/api/documents/upload", {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || dict.errors.UNKNOWN);
      }

      const created = (await res.json()) as DocumentRow;
      setDocuments((prev) => [created, ...prev]);
      showSuccess(isDe ? "Dokument erfolgreich hochgeladen" : isZh ? "文档上传成功" : "Document uploaded successfully");
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : dict.errors.UNKNOWN);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDownload = async (doc: DocumentRow) => {
    try {
      const res = await fetch(`/api/documents/${doc.id}/download-url`);
      if (!res.ok) throw new Error("Failed to get download URL");
      const data = (await res.json()) as { url: string };
      window.open(data.url, "_blank", "noopener,noreferrer");
    } catch {
      showError(dict.errors.UNKNOWN);
    }
  };

  const handleDeleteDocument = async () => {
    if (!deleteDocTarget || deletingDoc) return;
    setDeletingDoc(true);
    const res = await deleteDocumentAction(deleteDocTarget.id);
    setDeletingDoc(false);
    if (res.ok) {
      setDocuments((prev) => prev.filter((d) => d.id !== deleteDocTarget.id));
      setDeleteDocTarget(null);
      showSuccess(isDe ? "Dokument gelöscht" : isZh ? "文档已删除" : "Document deleted");
    } else {
      showError(res.message || dict.errors.UNKNOWN);
    }
  };

  const handleSendToClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sendTarget || !sendClientId || sendingToClient) return;
    setSendingToClient(true);
    const res = await sendDocumentToClientAction(sendTarget.id, sendClientId, sendMessage);
    setSendingToClient(false);
    if (res.ok) {
      setSendTarget(null);
      setSendClientId("");
      setSendMessage("");
      showSuccess(
        isDe
          ? "Dokument an Kunden gesendet"
          : isZh
            ? "文档已发送给客户"
            : "Document sent to client",
      );
    } else {
      showError(res.message || dict.errors.UNKNOWN);
    }
  };

  return (
    <section className="space-y-6">
      {/* Header and Controls */}
      <div className="relative overflow-hidden rounded-[28px] sm:rounded-[32px] bg-loop-cream px-6 py-7 sm:px-9 sm:py-9 shadow-[0_18px_44px_rgba(8,26,42,0.35)] flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <span aria-hidden="true" className="pointer-events-none absolute -right-14 -top-20 h-56 w-56 rounded-full border-[22px] border-loop-sky/50" />
        <span aria-hidden="true" className="pointer-events-none absolute -right-2 -bottom-24 h-44 w-44 rounded-full border-[16px] border-dashed border-loop-mustard/60" />
        <div className="relative min-w-0">
          <h1 className="loop-display text-4xl sm:text-6xl text-loop-navy">
            {isDe ? "Dokumentenverwaltung" : isZh ? "文档管理" : "Documents"}
          </h1>
          <p className="text-[15px] font-bold text-loop-navy/75 mt-2.5 max-w-2xl leading-relaxed">
            {isDe
              ? "Verwalten Sie Ordner und Dokumente für Ihre Projekte und Mitarbeiter."
              : isZh
                ? "管理项目与员工可见的文件夹及文档。"
                : "Manage folders and documents for projects and mobile employees."}
          </p>
        </div>

        <div className="relative flex flex-wrap items-center gap-2.5">
          {/* Hidden File Input */}
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleUploadFile}
            className="hidden"
          />

          {/* Upload Button */}
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="admin-focus min-h-11 px-6 rounded-full bg-loop-orange hover:bg-loop-mustard disabled:opacity-50 text-loop-navy font-extrabold text-sm flex items-center gap-2 shadow-[0_10px_24px_rgba(232,93,38,0.35)] transition hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer"
          >
            {uploading ? (
              <>
                <Spinner className="w-3.5 h-3.5" />
                <span>{isDe ? "Wird hochgeladen..." : "Uploading..."}</span>
              </>
            ) : (
              <>
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                </svg>
                <span>{isDe ? "+ Datei hochladen" : isZh ? "+ 上传文件" : "+ Upload File"}</span>
              </>
            )}
          </button>

          {/* New Folder Button */}
          <button
            type="button"
            onClick={() => {
              setNewFolderName("");
              setCreateFolderOpen(true);
            }}
            className="admin-focus min-h-11 px-6 rounded-full bg-loop-navy hover:bg-loop-navy-raised text-loop-cream font-extrabold text-sm flex items-center gap-2 shadow-[0_10px_24px_rgba(13,36,56,0.28)] transition hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
            </svg>
            <span>{isDe ? "Neuer Ordner" : isZh ? "新建文件夹" : "New Folder"}</span>
          </button>
        </div>
      </div>

      {/* Breadcrumb Navigation and Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-loop-navy-raised/70 border border-white/10 rounded-2xl p-3 sm:px-4 shadow-[0_14px_36px_rgba(8,26,42,0.3)]">
        {/* Breadcrumbs */}
        <nav className="flex items-center gap-1.5 text-sm font-bold text-loop-cream/85 overflow-x-auto no-scrollbar py-1">
          <button
            type="button"
            onClick={() => setCurrentFolderId(null)}
            className={`admin-focus flex min-h-11 items-center gap-1.5 px-4 rounded-full transition cursor-pointer ${
              currentFolderId === null ? "bg-loop-orange text-loop-navy font-extrabold" : "text-loop-cream/70 hover:bg-white/10 hover:text-loop-cream"
            }`}
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
            </svg>
            <span>{isDe ? "Hauptordner" : isZh ? "根目录" : "Root"}</span>
          </button>

          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <React.Fragment key={crumb.id}>
                <span className="text-white/30 text-xs select-none">/</span>
                <button
                  type="button"
                  onClick={() => setCurrentFolderId(crumb.id)}
                  className={`admin-focus min-h-11 px-4 rounded-full transition truncate max-w-44 cursor-pointer ${
                    isLast ? "bg-loop-orange text-loop-navy font-extrabold" : "text-loop-cream/70 hover:bg-white/10 hover:text-loop-cream"
                  }`}
                >
                  {crumb.name}
                </button>
              </React.Fragment>
            );
          })}
        </nav>

        {/* Search Input */}
        <div className="w-full sm:w-64">
          <input
            type="text"
            placeholder={isDe ? "Ordner oder Dateien suchen..." : "Search folders or files..."}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full min-h-11 px-5 rounded-full bg-loop-cream border-2 border-transparent text-sm font-semibold text-loop-navy placeholder-loop-ink-soft/60 focus:outline-none focus:border-loop-orange focus:ring-4 focus:ring-loop-orange/25"
          />
        </div>
      </div>

      {/* Folders Section */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="loop-display text-2xl text-loop-cream">
            {isDe ? "Ordner" : isZh ? "文件夹" : "Folders"} ({visibleFolders.length})
          </h2>
        </div>

        {visibleFolders.length === 0 ? (
          <p className="rounded-[28px] border-2 border-dashed border-white/15 bg-white/5 px-6 py-8 text-center text-sm font-bold text-loop-cream/60">
            {isDe ? "Keine Unterordner vorhanden." : "No subfolders in this location."}
          </p>
        ) : (
          <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visibleFolders.map((folder) => (
              <div
                key={folder.id}
                className="group relative rounded-[28px] ring-1 ring-loop-cream-dim bg-loop-cream hover:-translate-y-1 transition p-5 flex items-center justify-between gap-3 text-loop-navy shadow-[0_14px_36px_rgba(8,26,42,0.18)] hover:shadow-[0_22px_48px_rgba(8,26,42,0.3)]"
              >
                <button
                  type="button"
                  onClick={() => setCurrentFolderId(folder.id)}
                  className="admin-focus flex items-center gap-3.5 min-w-0 flex-1 text-left cursor-pointer rounded-3xl"
                >
                  <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-loop-mustard text-loop-navy shadow">
                    <svg className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />
                    </svg>
                  </span>
                  <div className="min-w-0">
                    <p className="loop-display text-lg truncate group-hover:text-loop-orange-deep transition">
                      {folder.name}
                    </p>
                    <span className="text-xs font-semibold text-loop-ink-soft">
                      {isDe ? "Klicken zum Öffnen" : "Click to open"}
                    </span>
                  </div>
                </button>

                {/* Folder Actions Menu */}
                <div className="flex items-center gap-1 shrink-0 opacity-80 group-hover:opacity-100">
                  <button
                    type="button"
                    title={isDe ? "Umbenennen" : "Rename"}
                    onClick={() => {
                      setRenameFolderTarget(folder);
                      setRenameFolderName(folder.name);
                    }}
                    className="admin-focus flex h-11 w-11 items-center justify-center rounded-full bg-loop-cream-dim text-loop-navy hover:bg-loop-sky transition cursor-pointer"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    title={isDe ? "Löschen" : "Delete"}
                    onClick={() => setDeleteFolderTarget(folder)}
                    className="admin-focus flex h-11 w-11 items-center justify-center rounded-full bg-loop-cream-dim text-loop-coral hover:bg-loop-coral hover:text-white transition cursor-pointer"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Files Section */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="loop-display text-2xl text-loop-cream">
            {isDe ? "Dateien" : isZh ? "文件" : "Files"} ({visibleDocuments.length})
          </h2>
          {loadingDocs && (
            <span className="text-xs font-bold text-loop-cream/60">
              {isDe ? "Lade Dateien..." : "Loading files..."}
            </span>
          )}
        </div>

        <div className="overflow-hidden rounded-[28px] ring-1 ring-loop-cream-dim bg-loop-cream text-loop-navy shadow-[0_14px_36px_rgba(8,26,42,0.18)]">
          {visibleDocuments.length === 0 ? (
            <div className="py-14 px-6 text-center">
              <span aria-hidden="true" className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-loop-sky text-loop-navy">
                <svg className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              </span>
              <p className="text-sm font-bold text-loop-ink-soft">
                {isDe ? "Keine Dateien in diesem Ordner." : "No files in this folder."}
              </p>
            </div>
          ) : (
            <div className="divide-y-2 divide-loop-cream-dim/60">
              {visibleDocuments.map((doc) => (
                <div
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-left hover:bg-white/70 transition"
                >
                  {/* File Info */}
                  <div className="flex items-center gap-3.5 min-w-0 flex-1">
                    <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-loop-sky text-loop-navy">
                      <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                      </svg>
                    </span>
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => void handleDownload(doc)}
                        className="admin-focus text-[15px] font-extrabold truncate hover:text-loop-orange-deep transition text-left cursor-pointer block rounded-lg"
                      >
                        {doc.name}
                      </button>
                      <div className="flex items-center gap-2 text-xs font-semibold text-loop-ink-soft mt-1">
                        <span>{formatBytes(doc.sizeBytes)}</span>
                        <span>•</span>
                        <span>{formatDate(doc.createdAt, locale)}</span>
                      </div>
                    </div>
                  </div>

                  {/* File Action Buttons */}
                  <div className="flex items-center gap-2 shrink-0">
                    {/* Open / Download */}
                    <button
                      type="button"
                      onClick={() => void handleDownload(doc)}
                      title={isDe ? "Öffnen / Herunterladen" : "Open / Download"}
                      className="admin-focus min-h-11 px-4 rounded-full bg-loop-navy hover:bg-loop-orange hover:text-loop-navy text-loop-cream text-sm font-extrabold flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                      </svg>
                      <span>{isDe ? "Öffnen" : "Open"}</span>
                    </button>

                    {/* Send to Client */}
                    <button
                      type="button"
                      onClick={() => {
                        setSendTarget(doc);
                        setSendClientId(clients[0]?.id ?? "");
                        setSendMessage("");
                      }}
                      title={isDe ? "An Kunden senden" : "Send to client"}
                      className="admin-focus min-h-11 px-4 rounded-full bg-loop-navy hover:bg-loop-orange hover:text-loop-navy text-loop-cream text-sm font-extrabold flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                      </svg>
                      <span>{isDe ? "Senden" : "Send"}</span>
                    </button>

                    {/* Delete File */}
                    <button
                      type="button"
                      onClick={() => setDeleteDocTarget(doc)}
                      title={isDe ? "Datei löschen" : "Delete file"}
                      className="admin-focus w-11 h-11 rounded-full bg-loop-cream-dim text-loop-coral hover:bg-loop-coral hover:text-white flex items-center justify-center transition cursor-pointer"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Modal: Create Folder */}
      {createFolderOpen && (
        <Modal
          open={createFolderOpen}
          onClose={() => setCreateFolderOpen(false)}
          closeLabel={ui.close}
          title={isDe ? "Neuen Ordner erstellen" : isZh ? "新建文件夹" : "Create New Folder"}
          maxWidth="max-w-md"
        >
          <form onSubmit={handleCreateFolder} className="space-y-4">
            <div>
              <label className="block text-xs font-extrabold text-loop-navy/70 uppercase tracking-[0.08em] mb-2">
                {isDe ? "Ordnername" : isZh ? "文件夹名称" : "Folder Name"}
              </label>
              <input
                type="text"
                required
                autoFocus
                placeholder={isDe ? "z.B. Baupläne, Abnahmeprotokolle" : "e.g. Blueprints, Inspection Reports"}
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                className={inputClass}
              />
            </div>
            <div className="flex gap-2 justify-end pt-2">
              <button
                type="button"
                onClick={() => setCreateFolderOpen(false)}
                className={`${buttonClass.quiet} flex-1`}
              >
                {ui.cancel}
              </button>
              <button
                type="submit"
                disabled={!newFolderName.trim() || submittingFolder}
                className={`${buttonClass.primary} flex-1`}
              >
                {submittingFolder ? (
                  <Spinner className="w-3.5 h-3.5" />
                ) : (
                  isDe ? "Erstellen" : isZh ? "创建" : "Create"
                )}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Modal: Rename Folder */}
      {renameFolderTarget && (
        <Modal
          open={Boolean(renameFolderTarget)}
          onClose={() => setRenameFolderTarget(null)}
          closeLabel={ui.close}
          title={isDe ? "Ordner umbenennen" : isZh ? "重命名文件夹" : "Rename Folder"}
          maxWidth="max-w-md"
        >
          <form onSubmit={handleRenameFolder} className="space-y-4">
            <div>
              <label className="block text-xs font-extrabold text-loop-navy/70 uppercase tracking-[0.08em] mb-2">
                {isDe ? "Neuer Name" : isZh ? "新名称" : "New Name"}
              </label>
              <input
                type="text"
                required
                autoFocus
                value={renameFolderName}
                onChange={(e) => setRenameFolderName(e.target.value)}
                className={inputClass}
              />
            </div>
            <div className="flex gap-2 justify-end pt-2">
              <button
                type="button"
                onClick={() => setRenameFolderTarget(null)}
                className={`${buttonClass.quiet} flex-1`}
              >
                {ui.cancel}
              </button>
              <button
                type="submit"
                disabled={!renameFolderName.trim() || submittingRename}
                className={`${buttonClass.primary} flex-1`}
              >
                {submittingRename ? (
                  <Spinner className="w-3.5 h-3.5" />
                ) : (
                  isDe ? "Speichern" : isZh ? "保存" : "Save"
                )}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Modal: Delete Folder Confirmation */}
      {deleteFolderTarget && (
        <Modal
          open={Boolean(deleteFolderTarget)}
          onClose={() => setDeleteFolderTarget(null)}
          closeLabel={ui.close}
          title={isDe ? "Ordner löschen?" : isZh ? "删除文件夹？" : "Delete Folder?"}
          maxWidth="max-w-sm"
        >
          <div className="space-y-4 text-center">
            <div className="w-16 h-16 mx-auto rounded-full bg-loop-coral text-white flex items-center justify-center shadow-[0_12px_28px_rgba(201,59,59,0.35)]">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </div>
            <p className="text-sm text-loop-ink-soft">
              {isDe ? (
                <>Möchten Sie den Ordner <strong className="text-loop-navy font-bold">&quot;{deleteFolderTarget.name}&quot;</strong> wirklich löschen?</>
              ) : (
                <>Are you sure you want to delete folder <strong className="text-loop-navy font-bold">&quot;{deleteFolderTarget.name}&quot;</strong>?</>
              )}
            </p>
            <div className="flex gap-2 justify-end pt-2">
              <button
                type="button"
                onClick={() => setDeleteFolderTarget(null)}
                className={`${buttonClass.quiet} flex-1`}
              >
                {ui.cancel}
              </button>
              <button
                type="button"
                disabled={deletingFolder}
                onClick={handleDeleteFolder}
                className={`${buttonClass.danger} flex-1`}
              >
                {deletingFolder ? (
                  <Spinner className="w-3.5 h-3.5" />
                ) : (
                  isDe ? "Löschen" : isZh ? "删除" : "Delete"
                )}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal: Delete Document Confirmation */}
      {deleteDocTarget && (
        <Modal
          open={Boolean(deleteDocTarget)}
          onClose={() => setDeleteDocTarget(null)}
          closeLabel={ui.close}
          title={isDe ? "Dokument löschen?" : isZh ? "删除文档？" : "Delete Document?"}
          maxWidth="max-w-sm"
        >
          <div className="space-y-4 text-center">
            <div className="w-16 h-16 mx-auto rounded-full bg-loop-coral text-white flex items-center justify-center shadow-[0_12px_28px_rgba(201,59,59,0.35)]">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </div>
            <p className="text-sm text-loop-ink-soft">
              {isDe ? (
                <>Möchten Sie die Datei <strong className="text-loop-navy font-bold">&quot;{deleteDocTarget.name}&quot;</strong> wirklich löschen?</>
              ) : (
                <>Are you sure you want to delete <strong className="text-loop-navy font-bold">&quot;{deleteDocTarget.name}&quot;</strong>?</>
              )}
            </p>
            <div className="flex gap-2 justify-end pt-2">
              <button
                type="button"
                onClick={() => setDeleteDocTarget(null)}
                className={`${buttonClass.quiet} flex-1`}
              >
                {ui.cancel}
              </button>
              <button
                type="button"
                disabled={deletingDoc}
                onClick={handleDeleteDocument}
                className={`${buttonClass.danger} flex-1`}
              >
                {deletingDoc ? (
                  <Spinner className="w-3.5 h-3.5" />
                ) : (
                  isDe ? "Löschen" : isZh ? "删除" : "Delete"
                )}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Modal: Send Document To Client */}
      {sendTarget && (
        <Modal
          open={Boolean(sendTarget)}
          onClose={() => setSendTarget(null)}
          closeLabel={ui.close}
          title={isDe ? "Dokument an Kunden senden" : isZh ? "向客户发送文档" : "Send Document to Client"}
          maxWidth="max-w-md"
        >
          <form onSubmit={handleSendToClient} className="space-y-4">
            <div className="bg-white/70 ring-1 ring-loop-cream-dim rounded-3xl p-4 flex items-center gap-3">
              <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-loop-sky text-loop-navy">
                <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              </span>
              <div className="min-w-0">
                <p className="text-[15px] font-extrabold text-loop-navy truncate">{sendTarget.name}</p>
                <span className="text-xs font-semibold text-loop-ink-soft">{formatBytes(sendTarget.sizeBytes)}</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-extrabold text-loop-navy/70 uppercase tracking-[0.08em] mb-2">
                {isDe ? "Kunde auswählen" : isZh ? "选择客户" : "Select Client"}
              </label>
              {clients.length === 0 ? (
                <p className="rounded-2xl bg-loop-coral/10 px-4 py-3 text-sm font-bold text-loop-coral">
                  {isDe ? "Keine Kunden vorhanden." : "No clients available."}
                </p>
              ) : (
                <select
                  required
                  value={sendClientId}
                  onChange={(e) => setSendClientId(e.target.value)}
                  className={inputClass}
                >
                  <option value="">{isDe ? "Kunde wählen..." : "Choose client..."}</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.external_ref ? `(${c.external_ref})` : ""}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs font-extrabold text-loop-navy/70 uppercase tracking-[0.08em] mb-2">
                {isDe ? "Optionale Nachricht" : isZh ? "附加消息（可选）" : "Optional Message"}
              </label>
              <textarea
                rows={3}
                placeholder={isDe ? "Begleitnachricht für den Kunden..." : "Message for the client..."}
                value={sendMessage}
                onChange={(e) => setSendMessage(e.target.value)}
                className="w-full p-4 rounded-3xl border-2 border-loop-cream-dim bg-white text-sm font-medium text-loop-navy placeholder-loop-ink-soft/60 focus:outline-none focus:border-loop-orange focus:ring-4 focus:ring-loop-orange/20"
              />
            </div>

            <div className="flex gap-2 justify-end pt-2">
              <button
                type="button"
                onClick={() => setSendTarget(null)}
                className={`${buttonClass.quiet} flex-1`}
              >
                {ui.cancel}
              </button>
              <button
                type="submit"
                disabled={!sendClientId || sendingToClient}
                className={`${buttonClass.primary} flex-1`}
              >
                {sendingToClient ? (
                  <Spinner className="w-3.5 h-3.5" />
                ) : (
                  isDe ? "Senden" : isZh ? "发送" : "Send"
                )}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {toast}
    </section>
  );
}
