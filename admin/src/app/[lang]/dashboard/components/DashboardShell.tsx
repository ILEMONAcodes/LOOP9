"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LoopWordmark } from "@/components/LoopMark";
import { SettingsModal } from "./SettingsModal";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { MessagesView } from "../messages/MessagesView";
import { NotificationsModalContent } from "../notifications/NotificationsModalContent";
import { useI18n } from "@/context/I18nContext";
import { Modal } from "./ui";
import { useBadges, useOverviewHeader } from "./Providers";

/** Burnt-orange pill behind the overview CTAs inside the top bar. */
const barCta =
  "admin-focus inline-flex items-center justify-center gap-1.5 min-h-11 px-3.5 lg:px-5 py-2 rounded-full bg-loop-orange hover:bg-loop-mustard text-loop-navy text-xs lg:text-sm font-extrabold shadow-[0_8px_20px_rgba(232,93,38,0.35)] transition hover:-translate-y-0.5 active:scale-95 cursor-pointer shrink-0";

/**
 * Shell: one sticky top bar on every screen size, LOOP9 wordmark at the
 * left. On desktop (md+) the
 * overview page hosts its CTAs and project search right beside the logout-free
 * account cluster (notifications, language, settings-modal trigger); below md
 * those stay inside the page itself, so phones lose nothing. Every CTA opens a
 * cancelable modal — there is no navigation from this bar.
 */
export function DashboardShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const { locale, dict } = useI18n();
  const { unreadNotifications: unread, unreadMessages } = useBadges();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const pathname = usePathname();
  const { query, setQuery, setJobTitlesOpen, setNewProjectOpen, chatOpen, chatFocusRoomId, openChat, setChatOpen } = useOverviewHeader();

  const isOverview = pathname === `/${locale}/dashboard`;

  return (
    <div className="min-h-screen bg-loop-navy-deep text-loop-cream flex flex-col">
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 px-4 md:px-6 py-3 pt-[max(1.25rem,env(safe-area-inset-top))] border-b border-white/10 bg-loop-navy-deep/95 backdrop-blur">
        <div className="flex items-center gap-4 min-w-0">
          <Link
            href={`/${locale}/dashboard`}
            aria-label="LOOP9"
            className="admin-focus shrink-0 rounded-full"
          >
            <LoopWordmark size={32} tone="cream" />
          </Link>
          {/* Overview actions, desktop only — the mobile layout keeps them in the page content. */}
          {isOverview && (
            <div className="hidden md:flex items-center gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setJobTitlesOpen(true)}
                aria-label={dict.dashboard.jobTitles.cta}
                className={barCta}
              >
                <svg className="w-4 h-4 lg:w-5 lg:h-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <circle cx="8.5" cy="11" r="2.2" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6.4 17c.9-1.3 2.1-1.6 2.6-1.6s1.4.3 2.3 1.6M14 9.5h4M14 13.5h4" />
                </svg>
                <span className="hidden lg:inline">{dict.dashboard.jobTitles.cta}</span>
              </button>
              <button
                type="button"
                onClick={() => setNewProjectOpen(true)}
                aria-label={dict.dashboard.sidebar.addProject}
                className={barCta}
              >
                <svg className="w-4 h-4 lg:w-5 lg:h-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                  <path strokeLinecap="round" d="M12 11.5v5M9.5 14h5" />
                </svg>
                <span className="hidden lg:inline">{dict.dashboard.sidebar.addProject}</span>
              </button>
              <button
                type="button"
                onClick={() => openChat()}
                aria-label={dict.dashboard.sidebar.messages}
                className={`relative ${barCta}`}
              >
                <svg className="w-4 h-4 lg:w-5 lg:h-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                </svg>
                <span className="hidden lg:inline">{dict.dashboard.sidebar.messages}</span>
                {unreadMessages > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-loop-coral text-[10px] font-extrabold flex items-center justify-center">
                    {unreadMessages}
                  </span>
                )}
              </button>

              {/* Shares the project search text with the overview page's own input. */}
              <div className="relative ml-3 min-w-0 w-44 lg:w-64 xl:w-80">
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={dict.dashboard.searchPlaceholder}
                  aria-label={dict.dashboard.searchPlaceholder}
                  className="w-full min-h-11 px-4 py-2 rounded-full bg-white/10 text-sm font-semibold text-loop-cream placeholder-loop-cream/45 border border-white/10 focus:outline-none focus:ring-4 focus:ring-loop-orange/30 focus:border-loop-orange"
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setNotificationsOpen(true)}
            aria-label={dict.dashboard.sidebar.notifications}
            className="admin-focus relative w-11 h-11 rounded-full bg-white/10 hover:bg-loop-orange hover:text-loop-navy text-loop-cream flex items-center justify-center transition active:scale-95 cursor-pointer"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
            </svg>
            {unread > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-loop-coral text-[10px] font-extrabold flex items-center justify-center">
                {unread}
              </span>
            )}
          </button>
          <LanguageSwitcher compact />
          {/* Replaces the logout button: settings (incl. sign-out) in a cancelable modal. */}
          <button
            type="button"
            onClick={() => setIsSettingsOpen(true)}
            aria-label={dict.dashboard.sidebar.settings}
            className="admin-focus w-11 h-11 rounded-full bg-white/10 hover:bg-loop-orange hover:text-loop-navy text-loop-cream flex items-center justify-center transition active:scale-95 cursor-pointer"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </button>
        </div>
      </header>

      {/* Page content */}
      <main className="flex-1 min-w-0 p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-6 lg:p-8 dashboard-main-padding">
        <div className="admin-content">{children}</div>
      </main>

      {/* Full chat in a cancelable modal — the whole chat experience, no dedicated page visit. */}
      <Modal
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        closeLabel={dict.dashboard.ui.close}
        title={dict.dashboard.messages.title}
        maxWidth="max-w-5xl"
        variant="bare"
      >
        <div className="bg-loop-cream rounded-t-[28px] sm:rounded-[28px] overflow-hidden h-[min(85dvh,760px)]">
          <MessagesView variant="modal" focusRoomId={chatFocusRoomId} />
        </div>
      </Modal>

      {/* Notifications in a cancelable modal — the top-bar bell never navigates. */}
      <Modal
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        closeLabel={dict.dashboard.ui.close}
        maxWidth="max-w-2xl"
        padding={false}
      >
        {notificationsOpen && <NotificationsModalContent onClose={() => setNotificationsOpen(false)} />}
      </Modal>

      <SettingsModal open={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
    </div>
  );
}
