"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/context/I18nContext";
import { errorMessage } from "@/lib/api/errors";
import type { NotificationRow, Page } from "@/lib/api/types";
import { fetchJson } from "@/lib/usePolling";
import { markAllNotificationsReadAction, markNotificationReadAction } from "@/lib/actions/notifications";
import { PageHeader, useToast } from "../components/ui";
import { useBadges, useLiveRefresh } from "../components/Providers";

const CATEGORY_STYLES = {
  leave: {
    bg: "bg-amber-50 text-amber-600 border border-amber-200/70",
    badge: "bg-amber-500",
    path: "M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z",
  },
  task: {
    bg: "bg-indigo-50 text-indigo-600 border border-indigo-200/70",
    badge: "bg-indigo-500",
    path: "M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2",
  },
  chat: {
    bg: "bg-blue-50 text-[#3c6ee6] border border-blue-200/70",
    badge: "bg-[#3c6ee6]",
    path: "M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z",
  },
  time: {
    bg: "bg-rose-50 text-rose-600 border border-rose-200/70",
    badge: "bg-rose-500",
    path: "M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z",
  },
  export: {
    bg: "bg-emerald-50 text-emerald-600 border border-emerald-200/70",
    badge: "bg-emerald-500",
    path: "M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5 5-5m-5 5V3",
  },
  employee: {
    bg: "bg-fuchsia-50 text-fuchsia-600 border border-fuchsia-200/70",
    badge: "bg-fuchsia-500",
    path: "M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z",
  },
  other: {
    bg: "bg-slate-100 text-slate-600 border border-slate-200/70",
    badge: "bg-slate-500",
    path: "M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z",
  },
} as const;

function groupOf(type: string): keyof typeof CATEGORY_STYLES {
  const prefix = type.split(".")[0];
  return prefix in CATEGORY_STYLES ? (prefix as keyof typeof CATEGORY_STYLES) : "other";
}

function hrefFor(type: string) {
  switch (groupOf(type)) {
    case "leave":
      return "/absences";
    case "chat":
      return "/messages";
    case "time":
      return "/employees";
    case "export":
      return "/settings";
    case "employee":
      return "/employees?filter=approval";
    default:
      return "";
  }
}

export function NotificationsView({
  initial,
  variant = "page",
  onClose,
}: {
  initial: Page<NotificationRow>;
  variant?: "page" | "modal";
  onClose?: () => void;
}) {
  const embedded = variant === "modal";
  const { locale, dict } = useI18n();
  const router = useRouter();
  const t = dict.dashboard.notifications;
  const { toast, showError } = useToast();
  const { refreshBadges } = useBadges();

  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [hasMore, setHasMore] = useState(initial.hasMore);
  const [loadingMore, setLoadingMore] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [now] = useState(() => Date.now());

  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const minutesAgo = (iso: string) => Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  const ago = (m: number) =>
    m < 60
      ? rtf.format(-m, "minute")
      : m < 1440
        ? rtf.format(-Math.round(m / 60), "hour")
        : rtf.format(-Math.round(m / 1440), "day");

  const text = (n: NotificationRow) => {
    const known = (t.types as Record<string, { title: string; body: string } | undefined>)[n.type];
    return known ?? { title: n.title, body: n.body };
  };

  const markRead = async (id: string) => {
    setItems((prev) => prev.map((n) => (n.id === id && !n.read_at ? { ...n, read_at: new Date().toISOString() } : n)));
    const res = await markNotificationReadAction(id);
    if (!res.ok) showError(errorMessage(dict.errors, res.code));
    refreshBadges();
  };

  const markAll = async () => {
    const res = await markAllNotificationsReadAction();
    if (!res.ok) {
      showError(errorMessage(dict.errors, res.code));
      return;
    }
    const currentNow = new Date().toISOString();
    setItems((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? currentNow })));
    refreshBadges();
  };

  // Real-time synchronization: merge newest page in front.
  useLiveRefresh({
    badges: ["unreadNotifications"],
    onRefresh: async () => {
      try {
        const first = await fetchJson<Page<NotificationRow>>("/api/notifications");
        setItems((prev) => {
          const fresh = new Map(first.items.map((n) => [n.id, n]));
          return [...first.items, ...prev.filter((n) => !fresh.has(n.id))];
        });
      } catch {
        // Keep what is shown
      }
    },
  });

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const next = await fetchJson<Page<NotificationRow>>(`/api/notifications?cursor=${encodeURIComponent(cursor)}`);
      setItems((prev) => [...prev, ...next.items]);
      setCursor(next.nextCursor);
      setHasMore(next.hasMore);
    } catch (e) {
      showError(errorMessage(dict.errors, (e as { code?: string }).code ?? "UNKNOWN"));
    } finally {
      setLoadingMore(false);
    }
  };

  const unreadCount = items.filter((n) => !n.read_at).length;
  const visible = items.filter((n) => !unreadOnly || !n.read_at);
  const groups = [
    { label: t.today, items: visible.filter((n) => minutesAgo(n.created_at) < 1440) },
    { label: t.earlier, items: visible.filter((n) => minutesAgo(n.created_at) >= 1440) },
  ].filter((g) => g.items.length > 0);

  const headerControls = (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#3c6ee6]/10 text-[#3c6ee6] flex items-center justify-center shadow-inner shrink-0">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
            </svg>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-gray-900 tracking-tight leading-none">{t.title}</h2>
              {unreadCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#3c6ee6] text-white tabular-nums shadow-sm">
                  {unreadCount}
                </span>
              )}
            </div>
            <p className="text-xs text-gray-500 mt-1">{t.subtitle}</p>
          </div>
        </div>

        {unreadCount > 0 && (
          <button
            type="button"
            onClick={markAll}
            className="text-xs font-bold text-[#3c6ee6] hover:text-[#2d55b8] bg-[#3c6ee6]/10 hover:bg-[#3c6ee6]/15 active:scale-95 px-3 py-1.5 rounded-xl transition flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
            <span>{t.markAllRead}</span>
          </button>
        )}
      </div>

      {/* Segmented Filter Pills */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div className="inline-flex p-1 rounded-xl bg-gray-100 text-xs font-semibold text-gray-500 gap-1 border border-gray-200/40">
          <button
            type="button"
            onClick={() => setUnreadOnly(false)}
            className={`px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${
              !unreadOnly ? "bg-white text-gray-900 shadow-sm font-bold" : "hover:text-gray-900"
            }`}
          >
            <span>{t.all ?? "All"}</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded-full tabular-nums ${!unreadOnly ? "bg-gray-100 text-gray-700" : "bg-gray-200/80 text-gray-600"}`}>
              {items.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setUnreadOnly(true)}
            className={`px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${
              unreadOnly ? "bg-white text-gray-900 shadow-sm font-bold" : "hover:text-gray-900"
            }`}
          >
            <span>{t.unread ?? "Unread"}</span>
            {unreadCount > 0 && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full tabular-nums bg-[#3c6ee6] text-white font-bold">
                {unreadCount}
              </span>
            )}
          </button>
        </div>
        {unreadOnly && (
          <span className="text-xs text-gray-400 font-medium">
            {unreadCount === 0 ? (t.noUnread ?? "0 unread") : `${unreadCount} unread`}
          </span>
        )}
      </div>
    </div>
  );

  const notificationsList = (
    <div className="flex-1 overflow-y-auto no-scrollbar">
      {groups.length === 0 ? (
        <div className="py-16 sm:py-20 px-6 text-center flex flex-col items-center justify-center">
          {unreadOnly ? (
            <>
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-[#0ead69] flex items-center justify-center mb-3.5 ring-8 ring-emerald-50/50">
                <svg className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <h3 className="text-base font-bold text-gray-900">{t.allCaughtUp ?? "All caught up!"}</h3>
              <p className="text-xs sm:text-sm text-gray-500 mt-1 max-w-xs">{t.noUnread ?? "No unread notifications at the moment."}</p>
              <button
                type="button"
                onClick={() => setUnreadOnly(false)}
                className="mt-4 px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-xs font-bold text-gray-700 transition active:scale-95 cursor-pointer"
              >
                {t.viewAll ?? "View all notifications"}
              </button>
            </>
          ) : (
            <>
              <div className="w-14 h-14 rounded-2xl bg-blue-50 text-[#3c6ee6] flex items-center justify-center mb-3.5 ring-8 ring-blue-50/50">
                <svg className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
                </svg>
              </div>
              <h3 className="text-base font-bold text-gray-900">{t.allCaughtUp ?? t.empty}</h3>
              <p className="text-xs sm:text-sm text-gray-500 mt-1 max-w-xs">{t.upToDate ?? "No notifications yet."}</p>
            </>
          )}
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.label} className="relative">
            <div className="sticky top-0 z-10 px-5 sm:px-6 py-2 bg-gray-50/95 backdrop-blur-sm border-y border-gray-100 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">{group.label}</span>
              <span className="text-[11px] font-medium text-gray-400 tabular-nums">{group.items.length}</span>
            </div>
            <ul className="divide-y divide-gray-100">
              {group.items.map((n) => {
                const style = CATEGORY_STYLES[groupOf(n.type)];
                const read = !!n.read_at;
                const copy = text(n);
                const href = hrefFor(n.type);

                const handleClick = () => {
                  if (!read) void markRead(n.id);
                  if (href) {
                    onClose?.();
                    router.push(`/${locale}/dashboard${href}`);
                  }
                };

                return (
                  <li key={n.id} className="relative group">
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={handleClick}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleClick();
                        }
                      }}
                      className={`w-full flex items-start gap-3.5 px-5 sm:px-6 py-3.5 sm:py-4 text-left transition cursor-pointer ${
                        read
                          ? "bg-white hover:bg-gray-50/90 text-gray-700"
                          : "bg-[#3c6ee6]/[0.035] hover:bg-[#3c6ee6]/[0.07] border-l-[3.5px] border-[#3c6ee6] text-gray-900"
                      }`}
                    >
                      {/* Category Icon */}
                      <span className={`w-10 h-10 shrink-0 rounded-xl ${style.bg} flex items-center justify-center transition-transform group-hover:scale-105 shadow-sm`}>
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" d={style.path} />
                        </svg>
                      </span>

                      {/* Content */}
                      <div className="flex-1 min-w-0 pr-1">
                        <div className="flex items-start justify-between gap-2">
                          <h4 className={`text-sm leading-snug line-clamp-1 ${read ? "font-medium text-gray-800" : "font-bold text-gray-900 group-hover:text-[#3c6ee6] transition-colors"}`}>
                            {copy.title}
                          </h4>
                          {!read && (
                            <span className="relative flex w-2 h-2 shrink-0 mt-1" aria-hidden="true">
                              <span className="absolute inset-0 rounded-full animate-ping opacity-60 bg-[#3c6ee6]" />
                              <span className="relative w-2 h-2 rounded-full bg-[#3c6ee6]" />
                            </span>
                          )}
                        </div>
                        <p className="text-xs sm:text-[13px] text-gray-500 mt-0.5 line-clamp-2 leading-relaxed">
                          {copy.body}
                        </p>
                        <div className="flex items-center justify-between gap-2 mt-2">
                          <span className="text-[11px] font-medium text-gray-400 flex items-center gap-1.5">
                            <svg className="w-3 h-3 text-gray-400 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                              <circle cx="12" cy="12" r="10" />
                              <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6l4 2" />
                            </svg>
                            {ago(minutesAgo(n.created_at))}
                          </span>
                          {href && (
                            <span className="text-xs font-semibold text-[#3c6ee6] group-hover:translate-x-0.5 transition-transform flex items-center gap-0.5 opacity-0 group-hover:opacity-100">
                              {t.open ?? "Open"} →
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Quick mark as read checkmark button */}
                    {!read && (
                      <button
                        type="button"
                        title={t.markAllRead}
                        aria-label={t.markAllRead}
                        onClick={(e) => {
                          e.stopPropagation();
                          void markRead(n.id);
                        }}
                        className="absolute right-3.5 top-3.5 opacity-0 group-hover:opacity-100 p-1.5 rounded-lg bg-white/95 hover:bg-gray-100 text-gray-400 hover:text-[#3c6ee6] shadow-sm border border-gray-200/80 transition active:scale-90 cursor-pointer"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}

      {hasMore && (
        <div className="p-4 border-t border-gray-100 text-center bg-gray-50/50">
          <button
            type="button"
            disabled={loadingMore}
            onClick={loadMore}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-xl text-xs font-bold text-[#3c6ee6] hover:bg-[#3c6ee6]/10 transition active:scale-95 disabled:opacity-50 cursor-pointer"
          >
            {loadingMore ? (
              <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
              </svg>
            ) : null}
            <span>{t.loadMore}</span>
          </button>
        </div>
      )}
    </div>
  );

  if (embedded) {
    return (
      <div className="flex flex-col h-[min(88dvh,680px)] bg-white text-gray-900 rounded-2xl overflow-hidden">
        {/* Sticky Header with subtle backdrop blur */}
        <div className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-gray-100 px-5 sm:px-6 py-4 pr-14 sm:pr-16">
          {headerControls}
        </div>
        {notificationsList}
        {toast}
      </div>
    );
  }

  // Standalone page layout
  return (
    <div className="max-w-3xl space-y-6 animate-fade-in mx-auto">
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
      />
      <div className="bg-white rounded-2xl border border-gray-200/80 shadow-[0_6px_20px_rgba(0,0,0,0.06)] overflow-hidden flex flex-col">
        <div className="p-5 sm:p-6 border-b border-gray-100">
          {headerControls}
        </div>
        {notificationsList}
      </div>
      {toast}
    </div>
  );
}
