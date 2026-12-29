"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { ChatMessage, ChatRoom, DirectoryUser } from "@/lib/api/types";
import { fetchJson, usePolling } from "@/lib/usePolling";
import { Avatar, ConfirmDialog, ImageLightbox, icons, useToast } from "../components/ui";
import { useBadges, useMe, useRealtime, useRealtimeConnected } from "../components/Providers";

const LG_QUERY = "(min-width: 1024px)";
/** The API requires a non-empty body, so photo-only messages carry this marker. */
const PHOTO_BODY = "📷";
const ACCEPTED = "image/jpeg,image/png,image/webp,image/gif,image/heic";

interface PendingMessage {
  clientMessageId: string;
  body: string;
  previewUrl?: string;
}

function uuid() {
  return crypto.randomUUID();
}

export function MessagesView({
  variant = "page",
  focusRoomId,
}: {
  variant?: "page" | "modal";
  /** Modal variant only: conversation preselected on open (e.g. a project group room). */
  focusRoomId?: string | null;
} = {}) {
  const embedded = variant === "modal";
  const { locale, dict } = useI18n();
  const t = dict.dashboard.messages;
  const me = useMe();
  const { refreshBadges } = useBadges();
  const { toast, showError } = useToast();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // True when this page pushed the ?chat entry, so "back" can pop it instead of leaving the page.
  const pushedChatRef = useRef(false);
  // With the live stream up, polling is only a safety net (limits.md #13).
  const live = useRealtimeConnected();

  const { data: rooms, refresh: refreshRooms } = usePolling<ChatRoom[]>("/api/chat/rooms", live ? 30_000 : 6000);

  // The roster IS the chat list: every employee gets a row, whether or not a
  // private thread exists yet (tapping creates it on the spot).
  const { data: roster } = usePolling<DirectoryUser[]>("/api/chat/directory", 60_000);

  // Page variant: the open chat lives in the URL (?chat=id) so back gestures and links work.
  // Modal variant: local override wins (user's own pick), then the focus prop, then none.
  const [localRoomId, setLocalRoomId] = useState<string | null>(null);
  const stateRoomId = localRoomId ?? focusRoomId ?? null;
  const chatParam = searchParams.get("chat");
  const roomList = useMemo(() => rooms ?? [], [rooms]);
  const selectedRoomId = embedded
    ? stateRoomId && (roomList.length === 0 || roomList.some((r) => r.id === stateRoomId))
      ? stateRoomId
      : null
    : roomList.some((r) => r.id === chatParam)
      ? chatParam
      : null;
  const activeRoom = roomList.find((r) => r.id === selectedRoomId) ?? null;
  const isChatOpenOnMobile = !embedded && selectedRoomId !== null;

  const [query, setQuery] = useState("");
  const [inputValue, setInputValue] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [deletingMessage, setDeletingMessage] = useState<ChatMessage | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const markedRef = useRef<Record<string, number>>({});

  const { data: messagePage, refresh: refreshMessages } = usePolling<{ data: ChatMessage[] }>(
    selectedRoomId ? `/api/chat/rooms/${selectedRoomId}/messages?limit=50` : null,
    live ? 30_000 : 4000,
  );
  useRealtime((e) => {
    if (e.type !== "chat") return;
    void refreshRooms();
    if (!e.roomId || e.roomId === selectedRoomId) void refreshMessages();
  });
  const messages = useMemo(
    () => (messagePage && activeRoom && messagePage.data[0]?.room_id === activeRoom.id ? [...messagePage.data].reverse() : []),
    [messagePage, activeRoom],
  );

  const roomName = useCallback(
    (r: ChatRoom) => {
      if (r.type === "group") return r.name ?? "";
      const other = r.members?.find((m) => m.user_id !== me.id);
      return other ? `${other.first_name ?? ""} ${other.last_name ?? ""}`.trim() : (r.name ?? "");
    },
    [me.id],
  );

  /** Other participant's photo on the DM room. */
  const roomAvatar = useCallback(
    (r: ChatRoom) => {
      if (r.type === "group") return undefined;
      const other = r.members?.find((m) => m.user_id !== me.id);
      return other?.avatar_url ?? undefined;
    },
    [me.id],
  );

  const timeLabel = (iso: string) => {
    const d = new Date(iso);
    const sameDay = d.toDateString() === new Date().toDateString();
    return sameDay
      ? d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
      : d.toLocaleDateString(locale, { day: "2-digit", month: "short" });
  };

  // Keep the latest message in view when switching chats or when messages arrive.
  const messageCount = messages.length + pending.length;
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [selectedRoomId, messageCount]);

  // Mark the open conversation as read once new messages from others are visible.
  useEffect(() => {
    if (!activeRoom || messages.length === 0) return;
    const lastSeq = Number(messages[messages.length - 1].seq);
    if ((activeRoom.unread_count ?? 0) === 0 || markedRef.current[activeRoom.id] >= lastSeq) return;
    markedRef.current[activeRoom.id] = lastSeq;
    fetchJson(`/api/chat/rooms/${activeRoom.id}/read`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ upToSeq: lastSeq }),
    })
      .then(() => {
        void refreshRooms();
        refreshBadges();
      })
      .catch(() => undefined);
  }, [activeRoom, messages, refreshRooms, refreshBadges]);

  // The mobile chat is a full-screen overlay; stop the page behind it from scrolling.
  useEffect(() => {
    if (!isChatOpenOnMobile || window.matchMedia(LG_QUERY).matches) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [isChatOpenOnMobile]);

  useEffect(() => {
    return () => {
      if (filePreview) URL.revokeObjectURL(filePreview);
    };
  }, [filePreview]);

  const openRoom = useCallback(
    (id: string) => {
      if (embedded) {
        setLocalRoomId(id);
        return;
      }
      const url = `${pathname}?chat=${id}`;
      // Mobile: a new history entry per opened chat (back returns to the list). Desktop: just swap the URL.
      if (!selectedRoomId && !window.matchMedia(LG_QUERY).matches) {
        window.history.pushState(null, "", url);
        pushedChatRef.current = true;
      } else {
        window.history.replaceState(null, "", url);
      }
      // history.pushState/replaceState are observed by Next's router, so useSearchParams updates.
    },
    [embedded, selectedRoomId, pathname],
  );

  const closeChat = () => {
    if (embedded) {
      setLocalRoomId(null);
      return;
    }
    if (pushedChatRef.current) {
      pushedChatRef.current = false;
      window.history.back();
    } else {
      window.history.replaceState(null, "", pathname);
    }
  };

  const roomsByUser = useMemo(() => {
    const map = new Map<string, ChatRoom>();
    for (const r of roomList) {
      const other = r.members?.find((m) => m.user_id !== me.id);
      if (r.type === "direct" && other) map.set(other.user_id, r);
    }
    return map;
  }, [roomList, me.id]);

  const rosterRows = useMemo(() => {
    const rows = (roster ?? [])
      .filter((u) => u.id !== me.id)
      .map((u) => ({
        userId: u.id,
        name: `${u.firstName} ${u.lastName}`,
        avatarUrl: u.avatarUrl ?? undefined,
        role: u.role,
        room: roomsByUser.get(u.id) ?? null,
      }));
    // Threads whose counterpart has left the directory (deactivated) stay reachable — append them.
    for (const r of roomList) {
      if (r.type !== "direct") continue;
      const other = r.members?.find((m) => m.user_id !== me.id);
      if (!other) continue;
      if (!rows.some((row) => row.userId === other.user_id)) {
        rows.push({
          userId: other.user_id,
          name: roomName(r) || "—",
          avatarUrl: other.avatar_url ?? undefined,
          role: "technician" as DirectoryUser["role"],
          room: r,
        });
      }
    }
    return rows;
  }, [roster, roomsByUser, me.id, roomList, roomName]);

  const groupRooms = useMemo(() => roomList.filter((r) => r.type === "group"), [roomList]);

  const startDm = useCallback(
    async (userId: string) => {
      try {
        const room = await fetchJson<ChatRoom>("/api/chat/dm", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ targetUserId: userId }),
        });
        await refreshRooms();
        openRoom(room.id);
      } catch (e) {
        showError(errorMessage(dict.errors, (e as { code?: string }).code ?? "UNKNOWN"));
      }
    },
    [openRoom, refreshRooms, dict.errors, showError],
  );

  const openThread = useCallback(
    (userId: string) => {
      const existing = roomsByUser.get(userId);
      if (existing) return openRoom(existing.id);
      void startDm(userId);
    },
    [roomsByUser, openRoom, startDm],
  );

  const chatListItems = useMemo(() => {
    const groups = groupRooms.map((r) => ({
      key: `group-${r.id}`,
      id: r.id,
      roomId: r.id,
      name: roomName(r) || r.name || "—",
      avatarUrl: undefined,
      room: r,
      lastMessage: r.last_message,
      unreadCount: r.unread_count ?? 0,
      onClick: () => openRoom(r.id),
    }));

    const directs = rosterRows.map((row) => ({
      key: `user-${row.userId}`,
      id: row.room?.id ?? row.userId,
      roomId: row.room?.id ?? null,
      name: row.name,
      avatarUrl: row.avatarUrl,
      room: row.room,
      lastMessage: row.room?.last_message,
      unreadCount: row.room?.unread_count ?? 0,
      onClick: () => openThread(row.userId),
    }));

    return [...groups, ...directs];
  }, [groupRooms, rosterRows, roomName, openRoom, openThread]);

  const filteredItems = useMemo(
    () =>
      chatListItems
        .filter((item) => item.name.toLowerCase().includes(query.trim().toLowerCase()))
        .sort((a, b) => {
          const aTime = a.lastMessage ? new Date(a.lastMessage.created_at).getTime() : 0;
          const bTime = b.lastMessage ? new Date(b.lastMessage.created_at).getTime() : 0;
          if (aTime !== bTime) return bTime - aTime;
          return Number(!!b.lastMessage) - Number(!!a.lastMessage);
        }),
    [chatListItems, query],
  );

  const deleteMessage = async (msg: ChatMessage) => {
    setDeletingMessage(null);
    try {
      await fetchJson(`/api/chat/messages/${msg.id}`, { method: "DELETE" });
      await Promise.all([refreshMessages(), refreshRooms()]);
    } catch (e) {
      showError(errorMessage(dict.errors, (e as { code?: string }).code ?? "UNKNOWN"));
    }
  };

  const resizeTextarea = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  };

  const clearFile = () => {
    setFile(null);
    setFilePreview(null);
  };

  const sendMessage = async () => {
    if (!activeRoom || sending || (!inputValue.trim() && !file)) return;
    const body = inputValue.trim() || PHOTO_BODY;
    const clientMessageId = uuid();
    const toUpload = file;

    setSending(true);
    setPending((p) => [...p, { clientMessageId, body, previewUrl: filePreview ?? undefined }]);
    setInputValue("");
    setFile(null);
    requestAnimationFrame(resizeTextarea);

    try {
      let attachmentIds: string[] | undefined;
      if (toUpload) {
        const form = new FormData();
        form.set("file", toUpload);
        form.set("scope", "chat");
        form.set("roomId", activeRoom.id);
        const res = await fetch("/api/media/upload", { method: "POST", body: form });
        const media = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error("upload"), { code: media.code ?? "UNKNOWN" });
        attachmentIds = [media.id];
      }
      await fetchJson(`/api/chat/rooms/${activeRoom.id}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientMessageId, body, attachmentIds }),
      });
      await Promise.all([refreshMessages(), refreshRooms()]);
    } catch (e) {
      showError(errorMessage(dict.errors, (e as { code?: string }).code ?? "UNKNOWN"));
      setInputValue(body === PHOTO_BODY ? "" : body);
    } finally {
      setPending((p) => p.filter((m) => m.clientMessageId !== clientMessageId));
      setFilePreview(null);
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends, Shift+Enter inserts a newline (skip while an IME composition is active).
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void sendMessage();
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    if (!picked) return;
    setFile(picked);
    setFilePreview(URL.createObjectURL(picked));
    e.target.value = "";
  };

  const activeName = activeRoom ? roomName(activeRoom) : "";
  const lastPreview = (r: ChatRoom) => {
    const last = r.last_message;
    if (!last) return t.noMessages;
    const text = last.body === PHOTO_BODY ? `📷 ${t.photo}` : last.body;
    return last.sender_id === me.id ? `${t.you}: ${text}` : text;
  };

  return (
    <div
      className={
        embedded
          ? "flex flex-col h-full lg:grid lg:grid-cols-[minmax(280px,340px)_1fr] overflow-hidden"
          : "animate-fade-in lg:h-[calc(100dvh-4rem)] lg:grid lg:grid-cols-[minmax(280px,360px)_1fr] lg:bg-loop-cream lg:rounded-[32px] lg:overflow-hidden lg:ring-1 lg:ring-loop-cream-dim lg:shadow-[0_24px_56px_rgba(8,26,42,0.4)]"
      }
    >
      {/* ================= CHAT LIST ================= */}
      <aside className={`${embedded && selectedRoomId ? "hidden lg:flex" : "flex"} flex-col min-h-0 bg-loop-cream ${embedded ? "border-r-2 border-loop-cream-dim/70" : ""} lg:border-r-2 lg:border-loop-cream-dim/70`}>
        <div className="space-y-3 pb-4 lg:p-5 lg:pb-3">
          {!embedded && (
            <div>
              <h1 className="loop-display text-4xl sm:text-5xl text-loop-cream lg:text-loop-navy">{t.title}</h1>
              <p className="text-[15px] font-bold text-loop-cream/70 lg:text-loop-ink-soft mt-2 mb-2">{t.subtitle}</p>
            </div>
          )}
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.searchPlaceholder}
            aria-label={t.searchPlaceholder}
            className="w-full min-h-11 px-5 py-2.5 rounded-full bg-loop-cream lg:bg-white text-sm font-semibold text-loop-navy placeholder-loop-ink-soft/60 border-2 border-transparent lg:border-loop-cream-dim focus:outline-none focus:border-loop-orange focus:ring-4 focus:ring-loop-orange/20"
          />
        </div>

        <ul className="flex-1 min-h-0 overflow-y-auto no-scrollbar bg-loop-cream rounded-[28px] lg:rounded-none p-2 space-y-1">
          {roster === null ? (
            <li className="px-4 py-10 text-center text-sm text-loop-ink-soft">{dict.common.loading}</li>
          ) : (
            <>
              {filteredItems.map((item) => {
                const isSelected = item.roomId === selectedRoomId;
                const unread = item.unreadCount > 0;
                return (
                  <li key={item.key}>
                    <button
                      type="button"
                      onClick={item.onClick}
                      aria-current={isSelected ? "true" : undefined}
                      className={`admin-focus w-full flex items-center gap-3 px-3.5 py-3 rounded-3xl text-left transition cursor-pointer hover:bg-white/80 ${isSelected ? "lg:bg-loop-sky/50 lg:ring-1 lg:ring-loop-sky" : ""}`}
                    >
                      <Avatar name={item.name} src={item.avatarUrl} size={48} />
                      <span className="flex-1 min-w-0">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-[15px] font-extrabold text-loop-navy">{item.name}</span>
                          {item.lastMessage && (
                            <span className={`shrink-0 text-[11px] font-bold ${unread ? "text-loop-orange-deep" : "text-loop-ink-soft/70"}`}>
                              {timeLabel(item.lastMessage.created_at)}
                            </span>
                          )}
                        </span>
                        <span className="flex items-center justify-between gap-2 mt-0.5">
                          <span className={`truncate text-[13px] ${unread ? "text-loop-navy font-bold" : "text-loop-ink-soft font-medium"}`}>
                            {item.room ? lastPreview(item.room) : t.noMessages}
                          </span>
                          {unread && (
                            <span className="shrink-0 min-w-6 h-6 px-1.5 rounded-full bg-loop-coral text-white text-[11px] font-black flex items-center justify-center shadow">
                              {item.unreadCount}
                            </span>
                          )}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
              {filteredItems.length === 0 && (
                <li className="px-4 py-10 text-center text-sm text-loop-ink-soft">{t.noChats}</li>
              )}
            </>
          )}
        </ul>
      </aside>

      {/* ================= CONVERSATION ================= */}
      {/* Page mode: below lg it is a full-screen overlay; on lg it is the right pane.
          Modal mode: it simply swaps places with the list inside the dialog. */}
      {activeRoom ? (
        <section
          aria-label={activeName}
          className={`${
            embedded
              ? selectedRoomId
                ? "flex"
                : "hidden lg:flex"
              : isChatOpenOnMobile
                ? "fixed inset-0 z-[55] flex"
                : "hidden"
          } lg:static lg:z-auto lg:flex flex-col min-h-0 bg-[#f7ecd9]`}
        >
          <header className="flex items-center gap-3 px-3 sm:px-5 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] bg-loop-cream border-b-2 border-loop-cream-dim/70 shrink-0">
            <button
              type="button"
              onClick={closeChat}
              aria-label={t.back}
              className="admin-focus lg:hidden w-11 h-11 -ml-1 rounded-full bg-loop-cream-dim hover:bg-loop-sky text-loop-navy flex items-center justify-center cursor-pointer"
            >
              <svg className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <Avatar name={activeName} src={roomAvatar(activeRoom)} size={42} />
            <div className="min-w-0 flex-1">
              <p className="loop-display truncate text-xl text-loop-navy">{activeName}</p>
            </div>
          </header>

          <div
            ref={scrollRef}
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain no-scrollbar px-3 sm:px-6 py-4"
            style={{ backgroundImage: "radial-gradient(rgba(13,36,56,0.08) 1.5px, transparent 1.5px)", backgroundSize: "20px 20px" }}
          >
            {messages.length === 0 && pending.length === 0 ? (
              <p className="h-full flex items-center justify-center text-sm font-bold text-loop-ink-soft">{t.noMessages}</p>
            ) : (
              <>
                {messages.map((msg, idx) => {
                  const mine = msg.sender_id === me.id;
                  const startsGroup = idx === 0 || messages[idx - 1].sender_id !== msg.sender_id;
                  const images = msg.attachments?.filter((a) => a.content_type.startsWith("image/")) ?? [];
                  const hideBody = images.length > 0 && msg.body === PHOTO_BODY;
                  return (
                    <div key={msg.id} className={`group/msg flex items-center gap-1 ${mine ? "justify-end" : "justify-start"} ${startsGroup ? "mt-3" : "mt-1"}`}>
                      {mine && <DeleteMessageButton label={t.deleteMessage} onClick={() => setDeletingMessage(msg)} />}
                      <div
                        className={`relative max-w-[85%] sm:max-w-[70%] rounded-[24px] shadow-[0_8px_20px_rgba(8,26,42,0.14)] ${images.length ? "p-1.5" : "px-4 py-2.5"} ${
                          mine ? "bg-loop-orange text-loop-navy" : "bg-white text-loop-navy ring-1 ring-loop-cream-dim"
                        }                         ${startsGroup ? (mine ? "rounded-tr-md" : "rounded-tl-md") : ""}`}
                      >
                        {images.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => setLightboxImage(a.url ?? null)}
                            aria-label={t.photo}
                            className="block relative w-60 sm:w-72 aspect-[4/3] rounded-xl overflow-hidden bg-loop-cream-dim/60 cursor-zoom-in"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img decoding="async" src={a.url} alt={t.photo} className="absolute inset-0 w-full h-full object-cover" loading="lazy" />
                          </button>
                        ))}
                        {!hideBody && (
                          <p className={`text-[14.5px] leading-snug whitespace-pre-wrap break-words ${images.length ? "px-2.5 pt-1.5 pb-1" : ""}`}>
                            {msg.body}
                            <span className="inline-block w-14" aria-hidden />
                          </p>
                        )}
                        <span
                          className={`absolute bottom-1 right-3 flex items-center gap-0.5 text-[10.5px] font-bold ${mine ? "text-loop-navy/60" : "text-loop-ink-soft/70"} ${
                            hideBody ? "bottom-2 right-3 px-1.5 rounded bg-black/40 text-white" : ""
                          }`}
                        >
                          {timeLabel(msg.created_at)}
                        </span>
                      </div>
                      {!mine && <DeleteMessageButton label={t.deleteMessage} onClick={() => setDeletingMessage(msg)} />}
                    </div>
                  );
                })}
                {pending.map((p) => (
                  <div key={p.clientMessageId} className="flex justify-end mt-1 opacity-70">
                    <div className="max-w-[85%] sm:max-w-[70%] rounded-[24px] px-4 py-2.5 bg-loop-orange text-loop-navy text-[14.5px] font-medium">
                      {p.previewUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img decoding="async" src={p.previewUrl} alt={t.photo} className="w-40 rounded-lg mb-1" />
                      )}
                      {p.body !== PHOTO_BODY && <p className="whitespace-pre-wrap break-words">{p.body}</p>}
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>

          {/* Composer */}
          <div className="shrink-0 px-2 sm:px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-[#f7ecd9]">
            {filePreview && (
              <div className="mb-2 ml-1 inline-flex items-center gap-2 p-1.5 pr-2 bg-white rounded-3xl shadow animate-fade-in">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img decoding="async" src={filePreview} alt={t.photo} className="w-14 h-14 rounded-lg object-cover" />
                <button
                  type="button"
                  onClick={clearFile}
                  aria-label={t.removeAttachment}
                  className="w-7 h-7 rounded-full hover:bg-loop-cream-dim/60 text-loop-ink-soft flex items-center justify-center cursor-pointer"
                >
                  ✕
                </button>
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage();
              }}
              className="flex items-end gap-2"
            >
              <div className="flex-1 flex items-end gap-1 bg-white rounded-[28px] px-2 py-1.5 shadow-[0_10px_26px_rgba(8,26,42,0.14)] ring-1 ring-loop-cream-dim">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label={t.attachImage}
                  title={t.attachImage}
                  className="admin-focus w-11 h-11 shrink-0 rounded-full text-loop-ink-soft hover:text-loop-navy hover:bg-loop-sky flex items-center justify-center transition cursor-pointer"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                  </svg>
                </button>
                <textarea
                  ref={textareaRef}
                  rows={1}
                  maxLength={4000}
                  value={inputValue}
                  onChange={(e) => {
                    setInputValue(e.target.value);
                    resizeTextarea();
                  }}
                  onKeyDown={handleKeyDown}
                  placeholder={t.inputPlaceholder}
                  aria-label={t.typeMessage}
                  className="flex-1 resize-none bg-transparent px-2 py-2.5 text-[15px] font-medium text-loop-navy placeholder-loop-ink-soft/60 focus:outline-none max-h-32 no-scrollbar"
                />
                <input type="file" ref={fileInputRef} onChange={handleFileChange} accept={ACCEPTED} className="hidden" />
              </div>
              <button
                type="submit"
                disabled={sending || (!inputValue.trim() && !file)}
                aria-label={t.send}
                title={t.send}
                className="admin-focus w-12 h-12 shrink-0 rounded-full bg-loop-orange hover:bg-loop-mustard text-loop-navy flex items-center justify-center shadow-[0_10px_24px_rgba(232,93,38,0.4)] transition hover:-translate-y-0.5 active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <svg className="w-5 h-5 translate-x-0.5" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
                  <path d="M3.4 20.4l17.45-7.48a1 1 0 000-1.84L3.4 3.6a.993.993 0 00-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z" />
                </svg>
              </button>
            </form>
          </div>
        </section>
      ) : (
        <section className="hidden lg:flex items-center justify-center bg-[#f7ecd9] text-sm text-loop-ink-soft">
          <div className="text-center max-w-xs px-6">
            <div className="mx-auto mb-4 w-16 h-16 rounded-[24px] bg-loop-sky text-loop-navy flex items-center justify-center shadow">
              <svg className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /></svg>
            </div>
            <p className="loop-display text-xl text-loop-navy">{t.selectChat}</p>
          </div>
        </section>
      )}

      <ImageLightbox
        src={lightboxImage}
        alt={t.photo}
        onClose={() => setLightboxImage(null)}
        closeLabel={dict.dashboard.ui.close}
      />

      <ConfirmDialog
        open={deletingMessage !== null}
        title={t.confirmDeleteMessage}
        body={t.deleteMessageHint}
        confirmLabel={dict.dashboard.ui.delete}
        cancelLabel={dict.dashboard.ui.cancel}
        onCancel={() => setDeletingMessage(null)}
        onConfirm={() => deletingMessage && deleteMessage(deletingMessage)}
      />
      {toast}
    </div>
  );
}

/** Owners/managers may delete any message (the backend also allows senders and room moderators). */
function DeleteMessageButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="admin-focus shrink-0 opacity-0 group-hover/msg:opacity-100 focus:opacity-100 w-9 h-9 rounded-full text-loop-ink-soft/70 hover:text-white hover:bg-loop-coral flex items-center justify-center transition cursor-pointer [&_svg]:w-4 [&_svg]:h-4"
    >
      {icons.trash}
    </button>
  );
}
