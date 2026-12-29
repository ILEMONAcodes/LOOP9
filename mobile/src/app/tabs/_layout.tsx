import React from 'react';
import { Tabs } from 'expo-router';
import { StyleSheet, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalization } from '../../localization';
import {
  ClockIcon,
  FileIcon,
  FlaskIcon,
  ChatIcon,
  ProfileIcon,
} from '../../components/TabSvgIcons';
import { TabIconWithBadge } from '../../components/TabIconWithBadge';
import { TabBadgeProvider, useTabBadges } from '../../context/TabBadgeContext';

function TabLayoutContent() {
  const { t } = useLocalization();
  const insets = useSafeAreaInsets();
  const { badges } = useTabBadges();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: '#E85D26',
        tabBarInactiveTintColor: '#93A7BA',
        tabBarStyle: [
          styles.tabBar,
          {
            paddingBottom: insets.bottom > 0 ? insets.bottom : 8,
            height: (Platform.OS === 'android' ? 62 : 56) + (insets.bottom > 0 ? insets.bottom : 8),
          },
        ],
        tabBarLabelStyle: styles.tabBarLabel,
        tabBarItemStyle: styles.tabBarItem,
      }}
    >
      <Tabs.Screen
        name="start"
        options={{
          title: t('tabs.start'),
          tabBarIcon: ({ color }) => (
            <TabIconWithBadge
              icon={<ClockIcon color={color} size={24} />}
              showBadge={badges.start}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="todo"
        options={{
          title: t('tabs.todo'),
          tabBarIcon: ({ color }) => (
            <TabIconWithBadge
              icon={<FileIcon color={color} size={24} />}
              showBadge={badges.todo}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="material"
        options={{
          title: t('tabs.material'),
          tabBarIcon: ({ color }) => (
            <TabIconWithBadge
              icon={<FlaskIcon color={color} size={24} />}
              showBadge={badges.material}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          title: t('tabs.chat'),
          tabBarIcon: ({ color }) => (
            <TabIconWithBadge
              icon={<ChatIcon color={color} size={24} />}
              showBadge={badges.chat}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t('tabs.profile'),
          tabBarIcon: ({ color }) => (
            <TabIconWithBadge
              icon={<ProfileIcon color={color} size={22} />}
              showBadge={badges.profile}
            />
          ),
        }}
      />
    </Tabs>
  );
}

export default function TabsLayout() {
  return (
    <TabBadgeProvider>
      <TabLayoutContent />
    </TabBadgeProvider>
  );
}

const styles = StyleSheet.create({
  tabBar: {
    backgroundColor: '#0D2438',
    borderTopWidth: 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 8,
    ...Platform.select({
      ios: {
        shadowColor: '#0D2438',
        shadowOffset: { width: 0, height: -2 },
        shadowOpacity: 0.05,
        shadowRadius: 6,
      },
      android: {
        elevation: 8,
      },
      web: {
        boxShadow: '0 -2px 6px rgba(0, 0, 0, 0.05)',
      },
    }),
  },
  tabBarItem: {
    paddingVertical: 2,
  },
  tabBarLabel: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 11,
    marginTop: 2,
    letterSpacing: -0.2,
  },
});
