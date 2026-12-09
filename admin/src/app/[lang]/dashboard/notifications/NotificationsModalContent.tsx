"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { Page, NotificationRow } from "@/lib/api/types";
import { fetchJson } from "@/lib/usePolling";
import { NotificationsView } from "./NotificationsView";

/**
 * Notifications as a cancelable modal (top-bar bell, next to the language
 * switcher): lazily loads the first page through the same /api/notifications
 * route handler the view's live refresh uses, then reuses the NotificationsView
 * with modern modal styling.
 */
export function NotificationsModalContent({ onClose }: { onClose?: () => void }) {
  const [page, setPage] = useState<Page<NotificationRow> | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    fetchJson<Page<NotificationRow>>("/api/notifications")
      .then((data) => {
        setPage(data);
      })
      .catch(() => {
        setFailed(true);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  /** Event handler (not an effect): may reset the state synchronously. */
  const retry = useCallback(() => {
    setLoading(true);
    setFailed(false);
    load();
  }, [load]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !page) {
    return (
      <div className="flex flex-col h-[520px] bg-white animate-pulse">
        {/* Header skeleton */}
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gray-100" />
            <div className="space-y-1.5">
              <div className="h-4.5 w-32 bg-gray-200 rounded" />
              <div className="h-3 w-48 bg-gray-100 rounded" />
            </div>
          </div>
          <div className="h-8 w-24 bg-gray-100 rounded-xl mr-12" />
        </div>
        {/* Rows skeleton */}
        <div className="p-4 sm:p-5 space-y-3 flex-1 overflow-hidden">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex items-start gap-3.5 p-3.5 rounded-2xl bg-gray-50/70 border border-gray-100/80">
              <div className="w-10 h-10 rounded-xl bg-gray-200/80 shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-44 bg-gray-200/80 rounded" />
                <div className="h-3 w-64 bg-gray-100 rounded" />
                <div className="h-2.5 w-20 bg-gray-100 rounded mt-1.5" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (failed || !page) {
    return (
      <div className="py-20 px-6 text-center flex flex-col items-center justify-center bg-white min-h-[360px]">
        <div className="w-14 h-14 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center mb-4 ring-8 ring-red-50/50">
          <svg className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
          </svg>
        </div>
        <p className="text-base font-bold text-gray-900">Failed to load notifications</p>
        <p className="text-sm text-gray-500 mt-1 max-w-sm">Please check your connection and try again.</p>
        <button
          type="button"
          onClick={retry}
          className="mt-5 px-5 py-2.5 rounded-xl bg-[#3c6ee6] hover:bg-[#4d7ef2] text-white text-sm font-bold shadow-md transition active:scale-95 cursor-pointer"
        >
          Try again
        </button>
      </div>
    );
  }

  return <NotificationsView initial={page} variant="modal" onClose={onClose} />;
}
