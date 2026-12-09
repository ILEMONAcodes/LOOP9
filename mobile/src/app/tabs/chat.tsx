import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  Animated,
  Easing,
  Alert,
  TouchableOpacity,
  TextInput,
  Modal,
  useWindowDimensions,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { useLocalization } from '../../localization';
import { errorTextFor } from '../../lib/format-error';
import { useTabBadges } from '../../context/TabBadgeContext';
import { chatApi, type ChatRoom, type DirectoryEntry } from '../../lib/chat-api';
import { ChatKindAvatar } from '../../components/ChatKindAvatar';
import { UserAvatar } from '../../components/UserAvatar';
import { EmptyState } from '../../components/EmptyState';
import { FolderGlyph } from '../../components/FileTypeIcon';
import { authApi } from '../../lib/api';
import { QRScannerModal } from '../../components/QRScannerModal';

/**
 * ChatScreen:
 * - Unified Chat List: fetches and renders all available chats (group chats and direct messages).
 * - Real-time activity sorting & unread badges.
 * - Compose / New Chat button to start a conversation with any colleague.
 * - Quick access to Documents & Folders from the top bar.
 */

interface CachedChatState {
  rooms: ChatRoom[];
  myId: string | null;
}

let cachedChatState: CachedChatState | null = null;

export const clearChatListCache = () => {
  cachedChatState = null;
};

/* ---------- Helpers ---------- */

const fullNameOf = (first?: string | null, last?: string | null, fallback = 'Colleague') =>
  [first, last].filter(Boolean).join(' ') || fallback;

const lastActivityOf = (value?: string | null): string => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 86400000;
  if (d.getTime() >= startOfToday) {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  if (d.getTime() >= startOfToday - dayMs) {
    return 'Yesterday';
  }
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
};

/* ---------- Icons ---------- */

const ComposeIcon = ({ size = 19, color = '#FFFFFF' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

const SearchIcon = ({ size = 18, color = '#94A3B8' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="11" cy="11" r="8" stroke={color} strokeWidth="2" />
    <Path d="M21 21l-4.35-4.35" stroke={color} strokeWidth="2" strokeLinecap="round" />
  </Svg>
);

const CloseIcon = ({ size = 20, color = '#94A3B8' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M18 6L6 18M6 6l12 12" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const QrScanIcon = ({ size = 20, color = '#FFFFFF' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Rect x="7" y="7" width="3" height="3" fill={color} />
    <Rect x="14" y="7" width="3" height="3" fill={color} />
    <Rect x="7" y="14" width="3" height="3" fill={color} />
    <Path d="M14 14h3v3h-3z" fill={color} />
  </Svg>
);

/* ---------- Thin Progress Bar ---------- */

function TopProgressBar({ active }: { active: boolean }) {
  const { width } = useWindowDimensions();
  const [slide] = useState(() => new Animated.Value(0));
  const [opacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    Animated.timing(opacity, {
      toValue: active ? 1 : 0,
      duration: 220,
      useNativeDriver: true,
    }).start();

    if (!active) return;
    slide.setValue(0);
    const loop = Animated.loop(
      Animated.timing(slide, {
        toValue: 1,
        duration: 1100,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [active, opacity, slide]);

  const segment = width * 0.38;
  const translateX = slide.interpolate({ inputRange: [0, 1], outputRange: [-segment, width] });

  return (
    <Animated.View style={[styles.progressTrack, { opacity }]} pointerEvents="none">
      <Animated.View style={[styles.progressSegment, { width: segment, transform: [{ translateX }] }]} />
    </Animated.View>
  );
}

/* ---------- Skeleton Loader ---------- */

function SkeletonRows() {
  return (
    <View style={styles.skeletonContainer}>
      {Array.from({ length: 6 }).map((_, i) => (
        <View key={`chat-skel-${i}`} style={styles.row}>
          <View style={styles.skeletonAvatar} />
          <View style={styles.rowContent}>
            <View style={styles.rowTop}>
              <View style={[styles.skeletonBar, { width: `${40 + ((i * 11) % 30)}%` }]} />
              <View style={[styles.skeletonBar, styles.skeletonBarSmall, { width: 45 }]} />
            </View>
            <View style={styles.rowBottom}>
              <View style={[styles.skeletonBar, styles.skeletonBarSmall, { width: `${60 + ((i * 7) % 25)}%` }]} />
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

export default function ChatScreen() {
  const router = useRouter();
  const { t } = useLocalization();
  const { setBadge } = useTabBadges();

  const [rooms, setRooms] = useState<ChatRoom[]>(cachedChatState?.rooms ?? []);
  const [myId, setMyId] = useState<string | null>(cachedChatState?.myId ?? null);
  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [hasLoaded, setHasLoaded] = useState(cachedChatState !== null);
  const [syncing, setSyncing] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [composeSearchQuery, setComposeSearchQuery] = useState('');
  const [composeVisible, setComposeVisible] = useState(false);
  const [startingUserId, setStartingUserId] = useState<string | null>(null);
  const [qrScannerVisible, setQrScannerVisible] = useState(false);

  const load = useCallback(async () => {
    setSyncing(true);
    setLoadError(null);
    try {
      const [roomsList, me, dirList] = await Promise.all([
        chatApi.rooms().catch(() => [] as ChatRoom[]),
        authApi.me().catch(() => null),
        chatApi.directory().catch(() => [] as DirectoryEntry[]),
      ]);

      const currentUserId = me?.id ?? null;
      const safeRooms = Array.isArray(roomsList) ? roomsList : [];
      const safeDirectory = Array.isArray(dirList) ? dirList : [];

      // Sort rooms by most recent activity (latest message or creation time)
      // Group chats (company/project/admin-created) first, then DMs; each by recency.
      const sorted = [...safeRooms].sort((a, b) => {
        const aGroup = a.type === 'group' ? 0 : 1;
        const bGroup = b.type === 'group' ? 0 : 1;
        if (aGroup !== bGroup) return aGroup - bGroup;
        const aTime = a.last_message?.created_at
          ? new Date(a.last_message.created_at).getTime()
          : new Date(a.created_at).getTime();
        const bTime = b.last_message?.created_at
          ? new Date(b.last_message.created_at).getTime()
          : new Date(b.created_at).getTime();
        return bTime - aTime;
      });

      cachedChatState = { rooms: sorted, myId: currentUserId };
      setRooms(sorted);
      setMyId(currentUserId);
      setDirectory(safeDirectory);
      setHasLoaded(true);

      // Compute total unread count for bottom tab badge
      const totalUnread = sorted.reduce((acc, r) => acc + (r.unread_count ?? 0), 0);
      setBadge('chat', totalUnread > 0 ? totalUnread : undefined);
    } catch (e) {
      console.error('[ChatScreen] Error loading chats:', e);
      setLoadError(errorTextFor(e, t));
    } finally {
      setSyncing(false);
    }
  }, [setBadge, t]);

  useFocusEffect(
    useCallback(() => {
      load();
      // Fallback refresh: the list has no socket, so keep it fresh while focused.
      const id = setInterval(() => {
        load();
      }, 20000);
      return () => clearInterval(id);
    }, [load]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  // Open existing chat room
  const openRoom = useCallback(
    (room: ChatRoom, displayTitle: string) => {
      router.push({
        pathname: '/pages/chat-detail',
        params: { roomId: room.id, recipientName: displayTitle },
      });
    },
    [router],
  );

  // Start or open a direct message with a colleague
  const startDm = useCallback(
    async (targetEmployee: DirectoryEntry) => {
      if (startingUserId) return;
      setStartingUserId(targetEmployee.id);
      try {
        // If room already exists locally, open it directly
        const existingRoom = rooms.find(
          (r) =>
            (r.type === 'direct' || r.type === 'dm') &&
            r.members?.some((m) => m.user_id === targetEmployee.id),
        );
        if (existingRoom) {
          setComposeVisible(false);
          openRoom(existingRoom, fullNameOf(targetEmployee.firstName, targetEmployee.lastName));
          return;
        }

        const projectId = targetEmployee.projectIds?.[0];
        const room = await chatApi.createDm(targetEmployee.id, projectId);
        const name = fullNameOf(targetEmployee.firstName, targetEmployee.lastName);
        setComposeVisible(false);
        router.push({
          pathname: '/pages/chat-detail',
          params: { roomId: room.id, recipientName: name },
        });
      } catch (e) {
        Alert.alert(t('common.error'), errorTextFor(e, t));
      } finally {
        setStartingUserId(null);
      }
    },
    [openRoom, rooms, router, startingUserId, t],
  );

  // Filtered rooms based on search query
  const filteredRooms = useMemo(() => {
    if (!searchQuery.trim()) return rooms;
    const q = searchQuery.toLowerCase().trim();
    return rooms.filter((r) => {
      const isGroup = r.type === 'group';
      if (isGroup) {
        const title = r.name || r.project_name || '';
        return title.toLowerCase().includes(q) || (r.last_message?.body ?? '').toLowerCase().includes(q);
      }
      const other = r.members?.find((m) => m.user_id !== myId) || r.members?.[0];
      const fullName = `${other?.first_name ?? ''} ${other?.last_name ?? ''}`.toLowerCase();
      return (
        fullName.includes(q) ||
        (r.name ?? '').toLowerCase().includes(q) ||
        (r.last_message?.body ?? '').toLowerCase().includes(q)
      );
    });
  }, [rooms, searchQuery, myId]);

  // Colleagues with no DM yet, shown after the existing chats
  const otherColleagues = useMemo(() => {
    const hasDm = (id: string) =>
      rooms.some(
        (r) => (r.type === 'direct' || r.type === 'dm') && r.members?.some((m) => m.user_id === id),
      );
    const q = searchQuery.toLowerCase().trim();
    return directory
      .filter((d) => d.id !== myId && !d.roomId && !hasDm(d.id))
      .filter((d) => !q || `${d.firstName} ${d.lastName} ${d.role ?? ''}`.toLowerCase().includes(q))
      .sort((a, b) => fullNameOf(a.firstName, a.lastName).localeCompare(fullNameOf(b.firstName, b.lastName)));
  }, [directory, rooms, myId, searchQuery]);

  // Colleagues filtered for new chat modal
  const filteredDirectory = useMemo(() => {
    const list = directory.filter((d) => d.id !== myId);
    if (!composeSearchQuery.trim()) return list;
    const q = composeSearchQuery.toLowerCase().trim();
    return list.filter((e) => {
      const fullName = `${e.firstName} ${e.lastName}`.toLowerCase();
      const role = (e.role ?? '').toLowerCase();
      return fullName.includes(q) || role.includes(q);
    });
  }, [directory, myId, composeSearchQuery]);

  const showSkeleton = syncing && !hasLoaded && rooms.length === 0;

  // Title formatter for a room
  const getRoomTitle = (room: ChatRoom): string => {
    const isGroup = room.type === 'group';
    if (isGroup) {
      if (room.name) return room.name;
      if (room.project_name) return room.project_name;
      if (room.kind === 'company' || room.room_kind === 'all_employees') return t('chat.companyGroup');
      if (room.kind === 'project' || room.room_kind === 'project_group') return t('chat.projectGroup');
      if (room.kind === 'admin' || room.room_kind === 'admin') return t('chat.adminChat');
      return 'Group Chat';
    }
    const other = room.members?.find((m) => m.user_id !== myId) || room.members?.[0];
    if (other) {
      return fullNameOf(other.first_name, other.last_name, t('chat.firstName'));
    }
    return room.name || 'Direct Message';
  };

  // Subtitle preview for a room
  const getRoomSubtitle = (room: ChatRoom): string => {
    if (room.last_message?.body) {
      const isFromMe = room.last_message.sender_id === myId;
      if (isFromMe) {
        return `${t('chat.you')}: ${room.last_message.body}`;
      }
      if (room.type === 'group') {
        const sender = room.members?.find((m) => m.user_id === room.last_message?.sender_id);
        const senderName =
          sender?.first_name || (room.last_message as any).sender_first_name || '';
        if (senderName) {
          return `${senderName}: ${room.last_message.body}`;
        }
      }
      return room.last_message.body;
    }

    if (room.type === 'group') {
      const count = room.member_count ?? room.members?.length ?? 0;
      return count > 0 ? `${count} ${t('chat.members')}` : 'Group channel';
    }

    const other = room.members?.find((m) => m.user_id !== myId);
    if (other) {
      return (other as any).role ? (other as any).role : t('chat.directMessages');
    }
    return t('chat.emptyMessages');
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar style="light" />

      {/* Top Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.title}>{t('chat.title')}</Text>
          <Text style={styles.headerSubtitle}>{t('chat.subtitle')}</Text>
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity
            style={styles.qrHeaderButton}
            activeOpacity={0.8}
            onPress={() => setQrScannerVisible(true)}
            accessibilityRole="button"
            accessibilityLabel={t('chat.scanQr')}
          >
            <QrScanIcon size={20} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      <TopProgressBar active={syncing} />

      {/* Search Bar */}
      <View style={styles.searchContainer}>
        <View style={styles.searchBox}>
          <SearchIcon size={17} color="#94A3B8" />
          <TextInput
            style={styles.searchInput}
            placeholder={t('chat.searchPlaceholder')}
            placeholderTextColor="#94A3B8"
            value={searchQuery}
            onChangeText={setSearchQuery}
            clearButtonMode="while-editing"
            autoCorrect={false}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <CloseIcon size={16} color="#94A3B8" />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#FFFFFF"
            progressBackgroundColor="#283544"
            colors={['#FFFFFF']}
          />
        }
      >
        {loadError ? <Text style={styles.loadError}>{loadError}</Text> : null}

        {showSkeleton ? <SkeletonRows /> : null}

        {/* Empty state */}
        {hasLoaded && !loadError && filteredRooms.length === 0 && otherColleagues.length === 0 ? (
          <View style={styles.emptyContainer}>
            <EmptyState
              icon="chat"
              title={searchQuery ? 'No chats found' : t('chat.empty')}
              subtitle={searchQuery ? 'Try a different search keyword.' : t('chat.emptySubtitle')}
            />
            {!searchQuery && (
              <TouchableOpacity
                style={styles.startChatButton}
                activeOpacity={0.85}
                onPress={() => setComposeVisible(true)}
              >
                <ComposeIcon size={17} color="#FFFFFF" />
                <Text style={styles.startChatButtonText}>{t('chat.newChat')}</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : null}

        {/* Unified Chat List */}
        {filteredRooms.map((room) => {
          const isGroup = room.type === 'group';
          const unread = room.unread_count ?? 0;
          const hasUnread = unread > 0;
          const title = getRoomTitle(room);
          const subtitle = getRoomSubtitle(room);
          const time = lastActivityOf(room.last_message?.created_at || room.created_at);
          const otherMember = isGroup ? null : room.members?.find((m) => m.user_id !== myId) || room.members?.[0];

          return (
            <Pressable
              key={room.id}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
              onPress={() => openRoom(room, title)}
              accessibilityRole="button"
              accessibilityLabel={title}
            >
              {isGroup ? (
                room.kind === 'company' || room.room_kind === 'all_employees' ? (
                  <ChatKindAvatar kind="company" size={50} />
                ) : room.kind === 'admin' || room.room_kind === 'admin' ? (
                  <ChatKindAvatar kind="admin" size={50} />
                ) : (
                  <ChatKindAvatar kind="project" size={50} />
                )
              ) : (
                <UserAvatar uri={otherMember?.avatar_url ?? null} size={50} borderRadius={25} />
              )}

              <View style={styles.rowContent}>
                <View style={styles.rowTop}>
                  <View style={styles.nameContainer}>
                    <Text
                      style={[styles.nameText, hasUnread && styles.nameTextUnread]}
                      numberOfLines={1}
                    >
                      {title}
                    </Text>
                    {isGroup && (
                      <View style={styles.groupBadge}>
                        <Text style={styles.groupBadgeText}>Group</Text>
                      </View>
                    )}
                  </View>

                  {time ? (
                    <Text style={[styles.timeText, hasUnread && styles.timeTextUnread]}>{time}</Text>
                  ) : null}
                </View>

                <View style={styles.rowBottom}>
                  <Text
                    style={[
                      styles.previewText,
                      hasUnread && styles.previewTextUnread,
                      !room.last_message && styles.previewMuted,
                    ]}
                    numberOfLines={1}
                  >
                    {subtitle}
                  </Text>
                  {hasUnread ? (
                    <View style={styles.unreadBadge}>
                      <Text style={styles.unreadBadgeText}>{unread > 99 ? '99+' : unread}</Text>
                    </View>
                  ) : null}
                </View>
              </View>
            </Pressable>
          );
        })}

        {/* Colleagues without a conversation yet */}
        {otherColleagues.map((employee) => {
          const name = fullNameOf(employee.firstName, employee.lastName);
          const isStarting = startingUserId === employee.id;
          return (
            <Pressable
              key={`colleague-${employee.id}`}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
              onPress={() => startDm(employee)}
              accessibilityRole="button"
              accessibilityLabel={name}
            >
              <UserAvatar uri={employee.avatarUrl ?? null} size={50} borderRadius={25} />
              <View style={styles.rowContent}>
                <Text style={styles.nameText} numberOfLines={1}>{name}</Text>
                <Text style={[styles.previewText, styles.previewMuted]} numberOfLines={1}>
                  {employee.role || 'Colleague'}
                </Text>
              </View>
              {isStarting && <ActivityIndicator size="small" color="#4361EE" style={{ marginRight: 16 }} />}
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Modal to Start New Chat / Pick Colleague */}
      <Modal
        visible={composeVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setComposeVisible(false)}
      >
        <SafeAreaView style={styles.modalContainer} edges={['top', 'bottom', 'left', 'right']}>
          <View style={styles.modalHeader}>
            <View>
              <Text style={styles.modalTitle}>{t('chat.pickContact')}</Text>
              <Text style={styles.modalSubtitle}>Select a colleague to start chatting</Text>
            </View>
            <TouchableOpacity
              style={styles.modalCloseButton}
              activeOpacity={0.7}
              onPress={() => setComposeVisible(false)}
              accessibilityLabel={t('chat.close')}
            >
              <CloseIcon size={20} color="#FFFFFF" />
            </TouchableOpacity>
          </View>

          <View style={styles.modalSearchContainer}>
            <View style={styles.searchBox}>
              <SearchIcon size={17} color="#94A3B8" />
              <TextInput
                style={styles.searchInput}
                placeholder={t('chat.searchPlaceholder')}
                placeholderTextColor="#94A3B8"
                value={composeSearchQuery}
                onChangeText={setComposeSearchQuery}
                clearButtonMode="while-editing"
                autoCorrect={false}
                autoFocus
              />
              {composeSearchQuery.length > 0 && (
                <TouchableOpacity onPress={() => setComposeSearchQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <CloseIcon size={16} color="#94A3B8" />
                </TouchableOpacity>
              )}
            </View>
          </View>

          <ScrollView contentContainerStyle={styles.modalListContent}>
            {filteredDirectory.length === 0 ? (
              <View style={styles.emptyContainer}>
                <EmptyState
                  icon="chat"
                  title={t('chat.noColleagues')}
                  subtitle="No other colleagues found in your project or directory."
                />
              </View>
            ) : null}

            {filteredDirectory.map((employee) => {
              const isStarting = startingUserId === employee.id;
              const name = fullNameOf(employee.firstName, employee.lastName);
              return (
                <Pressable
                  key={employee.id}
                  style={({ pressed }) => [styles.modalRow, pressed && styles.rowPressed]}
                  onPress={() => startDm(employee)}
                  accessibilityRole="button"
                  accessibilityLabel={name}
                >
                  <UserAvatar uri={employee.avatarUrl ?? null} size={46} borderRadius={23} />
                  <View style={styles.modalRowContent}>
                    <Text style={styles.nameText} numberOfLines={1}>
                      {name}
                    </Text>
                    <Text style={[styles.previewText, styles.roleText]} numberOfLines={1}>
                      {employee.role || 'Colleague'}
                    </Text>
                  </View>
                  {isStarting && <ActivityIndicator size="small" color="#4361EE" />}
                </Pressable>
              );
            })}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <QRScannerModal
        visible={qrScannerVisible}
        onClose={() => setQrScannerVisible(false)}
      />
    </SafeAreaView>
  );
}

const AVATAR = 50;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#283544',
  },

  /* Header */
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 12,
  },
  headerLeft: {
    flex: 1,
    marginRight: 8,
  },
  title: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 26,
    lineHeight: 32,
    color: '#FFFFFF',
    letterSpacing: -0.4,
  },
  headerSubtitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  composeHeaderButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#4361EE',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#4361EE',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 4,
    elevation: 3,
  },
  qrHeaderButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(67, 97, 238, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(143, 168, 255, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  documentsHeaderButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(67, 97, 238, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(143, 168, 255, 0.35)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
  },
  documentsButtonText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 12,
    color: '#FFFFFF',
    letterSpacing: -0.1,
  },

  /* Progress Bar */
  progressTrack: {
    height: 2,
    width: '100%',
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  progressSegment: {
    height: 2,
    backgroundColor: '#4361EE',
    borderRadius: 1,
  },

  /* Search Bar */
  searchContainer: {
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 10,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontFamily: 'Poppins_400Regular',
    fontSize: 13.5,
    color: '#FFFFFF',
    padding: 0,
  },

  contentContainer: {
    paddingTop: 4,
    paddingBottom: 40,
  },

  /* Chat Row */
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
  },
  rowPressed: {
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
  },
  rowContent: {
    flex: 1,
    marginLeft: 14,
    paddingRight: 16,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
    gap: 3,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  nameContainer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  nameText: {
    flexShrink: 1,
    fontFamily: 'Poppins_500Medium',
    fontSize: 15.5,
    lineHeight: 21,
    color: '#FFFFFF',
    letterSpacing: -0.2,
  },
  nameTextUnread: {
    fontFamily: 'Poppins_600SemiBold',
    color: '#FFFFFF',
  },
  groupBadge: {
    backgroundColor: 'rgba(67, 97, 238, 0.22)',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(143, 168, 255, 0.4)',
  },
  groupBadgeText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 9.5,
    color: '#A9BBFF',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  timeText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 11.5,
    color: '#94A3B8',
  },
  timeTextUnread: {
    fontFamily: 'Poppins_500Medium',
    color: '#8FA8FF',
  },
  rowBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  previewText: {
    flex: 1,
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    lineHeight: 18,
    color: '#94A3B8',
  },
  previewTextUnread: {
    color: '#E2E8F0',
    fontFamily: 'Poppins_500Medium',
  },
  previewMuted: {
    fontStyle: 'italic',
    color: '#64748B',
  },
  roleText: {
    textTransform: 'capitalize',
  },
  unreadBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#4361EE',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  unreadBadgeText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 11,
    lineHeight: 15,
    color: '#FFFFFF',
  },

  loadError: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    color: '#FFD9D9',
    textAlign: 'center',
    marginVertical: 10,
    paddingHorizontal: 20,
  },
  emptyContainer: {
    paddingVertical: 36,
    paddingHorizontal: 20,
    alignItems: 'center',
  },
  startChatButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#4361EE',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 22,
    marginTop: 20,
    shadowColor: '#4361EE',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 5,
    elevation: 4,
  },
  startChatButtonText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13.5,
    color: '#FFFFFF',
  },

  /* Skeleton */
  skeletonContainer: {
    paddingTop: 8,
  },
  skeletonAvatar: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: AVATAR / 2,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  skeletonBar: {
    height: 12,
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.08)',
    marginVertical: 4,
  },
  skeletonBarSmall: {
    height: 10,
  },

  /* Modal New Chat */
  modalContainer: {
    flex: 1,
    backgroundColor: '#283544',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
  },
  modalTitle: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 20,
    color: '#FFFFFF',
  },
  modalSubtitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 1,
  },
  modalCloseButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSearchContainer: {
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  modalListContent: {
    paddingBottom: 40,
  },
  modalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
  },
  modalRowContent: {
    flex: 1,
    marginLeft: 14,
    gap: 2,
  },
});