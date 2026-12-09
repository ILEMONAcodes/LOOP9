"use client";

import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Me } from "@/lib/api/types";
import { usePolling } from "@/lib/usePolling";
import { useEventStream, type RealtimeListener } from "@/lib/realtime";

interface BadgeData {
  unreadNotifications: number;
  pendingAbsences: number;
  unreadMessages: number;
  pendingApprovals: number;
}

interface DashboardContextValue {
  me: Me;
  badges: BadgeData;
  badgesLoaded: boolean;
  refreshBadges: () => void;
  realtimeConnected: boolean;
  subscribe: (listener: RealtimeListener) => () => void;
}

const empty: BadgeData = { unreadNotifications: 0, pendingAbsences: 0, unreadMessages: 0, pendingApprovals: 0 };
const DashboardContext = createContext<DashboardContextValue | null>(null);

/** Badge counts have no push source for absences/notifications/approvals, so they poll. */
const BADGE_POLL_MS = 15_000;

export function DashboardProvider({ me, children }: { me: Me; children: React.ReactNode }) {
  const { data, refresh } = usePolling<BadgeData>("/api/badges", BADGE_POLL_MS);
  const { connected, subscribe } = useEventStream("/api/events");

  // Unread chat counts follow chat events right away.
  useEffect(() => subscribe((e) => e.type === "chat" && void refresh()), [subscribe, refresh]);

  const value = useMemo(
    () => ({
      me,
      badges: data ?? empty,
      badgesLoaded: data !== null,
      refreshBadges: () => void refresh(),
      realtimeConnected: connected,
      subscribe,
    }),
    [me, data, refresh, connected, subscribe],
  );
  return <DashboardContext value={value}>{children}</DashboardContext>;
}

function useDashboard() {
  const ctx = useContext(DashboardContext);
  if (!ctx) throw new Error("Dashboard hooks must be used inside <DashboardProvider>");
  return ctx;
}

export const useMe = () => useDashboard().me;
export const useBadges = () => {
  const { badges, refreshBadges } = useDashboard();
  return { ...badges, refreshBadges };
};

export const useRealtimeConnected = () => useDashboard().realtimeConnected;

/** Live chat/presence signals from /api/events, plus whether the stream is up. */
export function useRealtime(listener: RealtimeListener) {
  const { subscribe, realtimeConnected } = useDashboard();
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  useEffect(() => subscribe((e) => latest.current(e)), [subscribe]);
  return realtimeConnected;
}

const STALE_AFTER_HIDDEN_MS = 60_000;

/**
 * Keeps a server-rendered page current (limits.md #15): reloads it on presence events,
 * when one of the given badge counts changes (someone requested leave, registered, …) and
 * when the tab comes back after a while. Reloads are debounced.
 */
export function useLiveRefresh({
  presence = false,
  badges = [],
  onRefresh,
}: {
  presence?: boolean;
  badges?: (keyof BadgeData)[];
  onRefresh?: () => void;
}) {
  const router = useRouter();
  const { badges: counts, badgesLoaded } = useDashboard();
  const timer = useRef<number | undefined>(undefined);
  const refreshRef = useRef(onRefresh ?? (() => router.refresh()));
  useEffect(() => {
    refreshRef.current = onRefresh ?? (() => router.refresh());
  });

  const schedule = useRef(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => refreshRef.current(), 1000);
  });
  useEffect(() => () => window.clearTimeout(timer.current), []);

  useRealtime((e) => {
    if (presence && e.type === "presence") schedule.current();
  });

  const watched = badges.map((k) => counts[k]).join(",");
  const previous = useRef<string | null>(null);
  useEffect(() => {
    if (!badgesLoaded) return;
    if (previous.current !== null && previous.current !== watched) schedule.current();
    previous.current = watched;
  }, [watched, badgesLoaded]);

  useEffect(() => {
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > STALE_AFTER_HIDDEN_MS) schedule.current();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);
}

/** Shared project-search state of the overview page, plus its job-titles modal open flag. */
interface OverviewHeaderValue {
  /** Live project search text; the shell search and the in-page search share it. */
  query: string;
  setQuery: (q: string) => void;
  /** open state of the overview's job-titles modal; the shell CTA and the page share it. */
  jobTitlesOpen: boolean;
  setJobTitlesOpen: (open: boolean) => void;
  /** open state of the overview's new-project modal; the shell CTA and the page share it. */
  newProjectOpen: boolean;
  setNewProjectOpen: (open: boolean) => void;
  /** open state of the chat modal, shared by the shell and the overview page CTAs.
   * `chatFocusRoomId` selects a conversation on open (e.g. a project group room). */
  chatOpen: boolean;
  chatFocusRoomId: string | null;
  openChat: (focusRoomId?: string) => void;
  setChatOpen: (open: boolean) => void;
}

const OverviewHeaderContext = createContext<OverviewHeaderValue | null>(null);

export function OverviewHeaderProvider({ children }: { children: React.ReactNode }) {
  const [query, setQuery] = useState("");
  const [jobTitlesOpen, setJobTitlesOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatFocusRoomId, setChatFocusRoomId] = useState<string | null>(null);
  const value = useMemo(
    () => ({
      query,
      setQuery,
      jobTitlesOpen,
      setJobTitlesOpen,
      newProjectOpen,
      setNewProjectOpen,
      chatOpen,
      chatFocusRoomId,
      openChat: (focusRoomId?: string) => {
        setChatFocusRoomId(focusRoomId ?? null);
        setChatOpen(true);
      },
      setChatOpen: (open: boolean) => {
        setChatOpen(open);
        if (!open) setChatFocusRoomId(null);
      },
    }),
    [query, jobTitlesOpen, newProjectOpen, chatOpen, chatFocusRoomId],
  );
  return <OverviewHeaderContext value={value}>{children}</OverviewHeaderContext>;
}

export function useOverviewHeader() {
  const ctx = useContext(OverviewHeaderContext);
  if (!ctx) throw new Error("Overview header hooks must be used inside <OverviewHeaderProvider>");
  return ctx;
}
