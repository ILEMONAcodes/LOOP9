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
      <div className="flex flex-col h-[520px] bg-loop-cream animate-pulse">
        {/* Header skeleton */}
        <div className="px-6 py-4 border-b border-loop-cream-dim flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-loop-cream-dim" />
            <div className="space-y-1.5">
              <div className="h-4.5 w-32 bg-loop-cream-dim rounded" />
              <div className="h-3 w-48 bg-loop-cream-dim/60 rounded" />
            </div>
          </div>
          <div className="h-11 w-28 bg-loop-cream-dim/60 rounded-full mr-12" />
        </div>
        {/* Rows skeleton */}
        <div className="p-4 sm:p-5 space-y-3 flex-1 overflow-hidden">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex items-start gap-3.5 p-4 rounded-3xl bg-white/60 ring-1 ring-loop-cream-dim">
              <div className="w-11 h-11 rounded-2xl bg-loop-cream-dim shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-44 bg-loop-cream-dim rounded" />
                <div className="h-3 w-64 bg-loop-cream-dim/60 rounded" />
                <div className="h-2.5 w-20 bg-loop-cream-dim/60 rounded mt-1.5" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (failed || !page) {
    return (
      <div className="py-20 px-6 text-center flex flex-col items-center justify-center bg-loop-cream min-h-[360px]">
        <div className="w-16 h-16 rounded-[24px] bg-loop-coral text-white flex items-center justify-center mb-4 shadow-[0_12px_28px_rgba(201,59,59,0.35)]">
          <svg className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
          </svg>
        </div>
        <p className="loop-display text-2xl text-loop-navy">Failed to load notifications</p>
        <p className="text-sm font-semibold text-loop-ink-soft mt-2 max-w-sm">Please check your connection and try again.</p>
        <button
          type="button"
          onClick={retry}
          className="admin-focus mt-6 min-h-11 px-6 rounded-full bg-loop-orange hover:bg-loop-mustard text-loop-navy text-sm font-extrabold shadow transition active:scale-95 cursor-pointer"
        >
          Try again
        </button>
      </div>
    );
  }

  return <NotificationsView initial={page} variant="modal" onClose={onClose} />;
}
