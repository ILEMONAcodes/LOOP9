import React, { createContext, useContext, useState, ReactNode } from 'react';

export type TabKey = 'start' | 'todo' | 'material' | 'chat' | 'profile';

export type BadgeConfig = {
  [key in TabKey]?: boolean | number | string;
};

interface TabBadgeContextType {
  badges: BadgeConfig;
  setBadge: (tab: TabKey, badge: boolean | number | string | undefined) => void;
  showBadge: (tab: TabKey) => void;
  hideBadge: (tab: TabKey) => void;
  toggleBadge: (tab: TabKey) => void;
}

const TabBadgeContext = createContext<TabBadgeContextType | null>(null);

export function TabBadgeProvider({
  children,
  initialBadges,
}: {
  children: ReactNode;
  initialBadges?: BadgeConfig;
}) {
  // Default shows no badges unless explicitly set (e.g. Chat unread counts)
  const [badges, setBadges] = useState<BadgeConfig>(
    initialBadges ?? {
      start: false,
      todo: false,
      material: false,
      chat: false,
      profile: false,
    }
  );

  const setBadge = (tab: TabKey, badge: boolean | number | string | undefined) => {
    setBadges((prev) => ({
      ...prev,
      [tab]: badge,
    }));
  };

  const showBadge = (tab: TabKey) => {
    setBadge(tab, true);
  };

  const hideBadge = (tab: TabKey) => {
    setBadge(tab, false);
  };

  const toggleBadge = (tab: TabKey) => {
    setBadges((prev) => ({
      ...prev,
      [tab]: !prev[tab],
    }));
  };

  return (
    <TabBadgeContext.Provider
      value={{
        badges,
        setBadge,
        showBadge,
        hideBadge,
        toggleBadge,
      }}
    >
      {children}
    </TabBadgeContext.Provider>
  );
}

export function useTabBadges() {
  const context = useContext(TabBadgeContext);
  if (!context) {
    throw new Error('useTabBadges must be used within a TabBadgeProvider');
  }
  return context;
}
