import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  TextInput,
  Animated,
  Easing,
  Image,
  Linking,
  Alert,
  ActivityIndicator,
  Modal,
  useWindowDimensions,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets, SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { io, type Socket } from 'socket.io-client';
import {
  KeyboardChatScrollView,
  KeyboardStickyView,
  KeyboardChatScrollViewRef,
} from 'react-native-keyboard-controller';
import { useLocalization } from '../../localization';
import { errorTextFor } from '../../lib/format-error';
import { chatApi, mediaApi, type ChatMessage, type ChatRoom } from '../../lib/chat-api';
import { apiUrl } from '../../lib/config';
import { tokenStore } from '../../lib/token-store';
import { UserAvatar } from '../../components/UserAvatar';
import { PeopleIcon } from '../../components/ChatKindAvatar';
import { EmptyState } from '../../components/EmptyState';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as MediaLibrary from 'expo-media-library/legacy';
import * as Sharing from 'expo-sharing';

interface Message {
  id: string;
  text: string;
  isSender: boolean;
  senderId?: string;
  senderName?: string;
  seq: number;
  createdAt?: string;
  attachments?: ChatMessage['attachments'];
  /** Local-only state for optimistic messages. Undefined once the server has confirmed it. */
  status?: 'sending' | 'failed';
}

/* ---------- Room cache (in memory, bounded) ----------
 * Keeps the last good response per room so re-opening a chat paints instantly while a
 * fresh sync runs. Bounded on purpose: at most MAX_CACHED_ROOMS rooms (least recently
 * saved is evicted) and MAX_CACHED_MESSAGES newest messages per room, so memory stays flat
 * no matter how long the app is open. */

const MAX_CACHED_ROOMS = 15;
const MAX_CACHED_MESSAGES = 60;

interface RoomCache {
  messages: Message[];
  recipientName: string | null;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  isGroup?: boolean;
  memberCount?: number;
}

const roomCache = new Map<string, RoomCache>();
let cachedUserId: string | null = null;

const saveRoomCache = (roomId: string, data: RoomCache) => {
  roomCache.delete(roomId); // re-insert so the most recently used room sits last
  roomCache.set(roomId, { ...data, messages: data.messages.slice(-MAX_CACHED_MESSAGES) });
  while (roomCache.size > MAX_CACHED_ROOMS) {
    const oldest = roomCache.keys().next().value;
    if (oldest === undefined) break;
    roomCache.delete(oldest);
  }
};

/** Call on logout so the next account never sees the previous account's chats. */
export const clearChatRoomCache = () => {
  roomCache.clear();
  cachedUserId = null;
};

/* ---------- Helpers ---------- */

const PENDING_SEQ = Number.MAX_SAFE_INTEGER;

const byOrder = (a: Message, b: Message) =>
  a.seq - b.seq || (a.createdAt ?? '').localeCompare(b.createdAt ?? '');

const mapMessage = (
  m: ChatMessage,
  currentUserId: string | null,
  members?: ChatRoom['members'],
): Message => {
  const isSender = m.sender_id === currentUserId;
  let senderName: string | undefined = undefined;
  if (!isSender && members && members.length > 0) {
    const found = members.find((x) => x.user_id === m.sender_id);
    if (found) {
      senderName =
        [found.first_name, found.last_name].filter(Boolean).join(' ') || found.first_name || undefined;
    }
  }
  if (!isSender && !senderName) {
    const fn = (m as any).first_name || (m as any).sender_first_name;
    const ln = (m as any).last_name || (m as any).sender_last_name;
    if (fn || ln) {
      senderName = [fn, ln].filter(Boolean).join(' ') || fn;
    }
  }
  return {
    id: m.id,
    text: m.body,
    isSender,
    senderId: m.sender_id,
    senderName,
    seq: Number(m.seq),
    // Timestamp field name differs between APIs; read whichever exists.
    createdAt: (m as any).created_at ?? (m as any).createdAt ?? undefined,
    attachments: m.attachments,
  };
};

const parseDate = (value?: string) => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

const dayKey = (value?: string) => {
  const d = parseDate(value);
  return d ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` : null;
};

const formatTime = (value?: string) => {
  const d = parseDate(value);
  return d ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
};

const formatDayLabel = (value?: string) => {
  const d = parseDate(value);
  if (!d) return '';
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dayKey(value) === dayKey(now.toISOString())) return 'Today';
  if (dayKey(value) === dayKey(yesterday.toISOString())) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
};

/* ---------- Icons ---------- */

const PaperclipIcon = ({ color = '#4D6076', size = 22 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

const ImageIcon = ({ color = '#E85D26', size = 22 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="3" y="3" width="18" height="18" rx="4" stroke={color} strokeWidth="2" />
    <Circle cx="8.5" cy="8.5" r="1.5" stroke={color} strokeWidth="2" />
    <Path d="M21 15l-5-5L5 21" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const SendIcon = ({ color = '#0D2438', size = 22 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const PlayIcon = ({ color = '#FFFFFF', size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M8 5v14l11-7z" fill={color} />
  </Svg>
);

const FileIcon = ({ color = '#FFFFFF', size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" stroke={color} strokeWidth="2" strokeLinejoin="round" />
    <Path d="M14 2v6h6" stroke={color} strokeWidth="2" strokeLinejoin="round" />
  </Svg>
);

const ClockIcon = ({ color = 'rgba(255,255,255,0.75)', size = 12 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="9" stroke={color} strokeWidth="2.2" />
    <Path d="M12 7v5l3 2" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const AlertIcon = ({ color = '#FFB4A6', size = 13 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="10" stroke={color} strokeWidth="2.2" />
    <Path d="M12 7v6M12 16.5v.5" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
  </Svg>
);

const CloseIcon = ({ color = '#FFFFFF', size = 24 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M6 6l12 12M18 6L6 18" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
  </Svg>
);

const DownloadIcon = ({ color = '#FFFFFF', size = 22 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M12 3v12m0 0l-5-5m5 5l5-5M5 21h14" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const ShareIcon = ({ color = '#FFFFFF', size = 22 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="18" cy="5" r="2.5" stroke={color} strokeWidth="2" />
    <Circle cx="6" cy="12" r="2.5" stroke={color} strokeWidth="2" />
    <Circle cx="18" cy="19" r="2.5" stroke={color} strokeWidth="2" />
    <Path d="M8.2 10.8l7.6-4.5M8.2 13.2l7.6 4.5" stroke={color} strokeWidth="2" />
  </Svg>
);

/* ---------- Thin progress bar (shown while a sync is in flight) ---------- */

function TopProgressBar({ active }: { active: boolean }) {
  const { width } = useWindowDimensions();
  const [slide] = useState(() => new Animated.Value(0));
  const [opacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    Animated.timing(opacity, { toValue: active ? 1 : 0, duration: 220, useNativeDriver: true }).start();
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

/* ---------- Skeleton (only when the room has never been loaded) ---------- */

const SKELETON = [
  { mine: false, w: '58%' },
  { mine: false, w: '36%' },
  { mine: true, w: '48%' },
  { mine: false, w: '64%' },
  { mine: true, w: '30%' },
] as const;

function SkeletonBubbles() {
  return (
    <>
      {SKELETON.map((s, i) => (
        <View key={i} style={[styles.skeletonRow, s.mine ? styles.senderBubbleWrapper : styles.receiverBubbleWrapper]}>
          <View style={[styles.skeletonBubble, { width: s.w }, s.mine && styles.skeletonBubbleMine]} />
        </View>
      ))}
    </>
  );
}

/* ---------- Message row (memoized so typing never re-renders the list) ---------- */

interface RowProps {
  item: Message;
  isFirstInGroup: boolean;
  isLastInGroup: boolean;
  showDate: boolean;
  isGroupChat: boolean;
  onRetry: (item: Message) => void;
  onOpenImage: (url: string, contentType?: string) => void;
}

const MessageRow = React.memo(function MessageRow({
  item,
  isFirstInGroup,
  isLastInGroup,
  showDate,
  isGroupChat,
  onRetry,
  onOpenImage,
}: RowProps) {
  const time = formatTime(item.createdAt);
  const hasText = item.text.trim().length > 0;
  const hasAttachments = !!item.attachments?.length;
  const onlyImage =
    hasAttachments && !hasText && item.attachments!.every((a) => a.url && a.content_type?.startsWith('image/'));
  const failed = item.status === 'failed';
  const sending = item.status === 'sending';
  const showMeta = failed || sending || (time && (isLastInGroup || hasText || hasAttachments));

  return (
    <>
      {showDate ? (
        <View style={styles.dateRow}>
          <View style={styles.datePill}>
            <Text style={styles.dateText}>{formatDayLabel(item.createdAt)}</Text>
          </View>
        </View>
      ) : null}

      <View
        style={[
          styles.messageBubbleWrapper,
          item.isSender ? styles.senderBubbleWrapper : styles.receiverBubbleWrapper,
          { marginTop: isFirstInGroup ? 10 : 2 },
        ]}
      >
        <Pressable
          disabled={!failed}
          onPress={() => onRetry(item)}
          style={[
            styles.bubble,
            item.isSender ? styles.senderBubble : styles.receiverBubble,
            isFirstInGroup && (item.isSender ? styles.senderBubbleFirst : styles.receiverBubbleFirst),
            onlyImage && styles.bubbleImageOnly,
          ]}
        >
          {isFirstInGroup ? (
            <View style={[styles.tail, item.isSender ? styles.tailSender : styles.tailReceiver]} />
          ) : null}

          {isGroupChat && !item.isSender && isFirstInGroup && item.senderName ? (
            <Text style={styles.senderNameLabel} numberOfLines={1}>
              {item.senderName}
            </Text>
          ) : null}

          {item.attachments?.map((attachment) => {
            const isImage = !!attachment.url && attachment.content_type?.startsWith('image/');
            const isVideo = attachment.content_type?.startsWith('video/');
            return (
              <TouchableOpacity
                key={attachment.id}
                activeOpacity={0.85}
                style={[styles.attachmentCard, !isImage && styles.attachmentFileCard]}
                onPress={() => {
                  if (!attachment.url) return;
                  if (isImage) onOpenImage(attachment.url, attachment.content_type);
                  else Linking.openURL(attachment.url);
                }}
                disabled={!attachment.url}
              >
                {isImage ? (
                  <Image source={{ uri: attachment.url }} style={[styles.attachmentImage, sending && styles.attachmentSending]} />
                ) : (
                  <>
                    <View style={[styles.fileBadge, !item.isSender && styles.fileBadgeReceiver]}>
                      {isVideo ? <PlayIcon /> : <FileIcon />}
                    </View>
                    <Text
                      style={[styles.fileLabel, item.isSender ? styles.senderMessageText : styles.receiverMessageText]}
                    >
                      {isVideo ? 'Video' : 'File'}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            );
          })}

          {hasText ? (
            <Text style={[styles.messageText, item.isSender ? styles.senderMessageText : styles.receiverMessageText]}>
              {item.text}
            </Text>
          ) : null}

          {showMeta ? (
            <View style={[styles.metaRow, onlyImage && styles.metaRowOnImage]}>
              {failed ? (
                <>
                  <AlertIcon />
                  <Text style={[styles.timeText, styles.failedText]}>Tap to retry</Text>
                </>
              ) : (
                <>
                  {time ? (
                    <Text
                      style={[
                        styles.timeText,
                        item.isSender ? styles.senderTime : styles.receiverTime,
                        onlyImage && styles.timeOnImage,
                      ]}
                    >
                      {time}
                    </Text>
                  ) : null}
                  {sending ? <ClockIcon /> : null}
                </>
              )}
            </View>
          ) : null}
        </Pressable>
      </View>
    </>
  );
});

interface ViewerImage {
  url: string;
  contentType?: string;
}

const fileExtensionFor = (contentType?: string) => {
  const extension = contentType?.split('/')[1]?.split(';')[0]?.toLowerCase();
  return extension === 'jpeg' ? 'jpg' : extension || 'jpg';
};

export default function ChatDetailPage() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useLocalization();
  const params = useLocalSearchParams<{ roomId?: string; recipientName?: string }>();
  const roomId = typeof params.roomId === 'string' ? params.roomId : null;
  const initialRecipientName = typeof params.recipientName === 'string' && params.recipientName.trim()
    ? params.recipientName.trim()
    : null;

  // Seed everything from the cache so the first frame already has content.
  const cached = roomId ? roomCache.get(roomId) : undefined;

  const scrollViewRef = useRef<KeyboardChatScrollViewRef>(null);
  const socketRef = useRef<Socket | null>(null);
  const socketConnectedRef = useRef(false);
  const currentUserIdRef = useRef<string | null>(cachedUserId);
  const sendQueueRef = useRef<Promise<void>>(Promise.resolve());
  const localCounterRef = useRef(0);
  const lastMarkedSeqRef = useRef(0);

  const [inputMessage, setInputMessage] = useState('');
  const [messages, setMessages] = useState<Message[]>(cached?.messages ?? []);
  const [recipientName, setRecipientName] = useState<string | null>(cached?.recipientName ?? initialRecipientName);
  const [recipientFirstName, setRecipientFirstName] = useState(
    cached?.firstName ?? initialRecipientName?.split(' ')[0] ?? '',
  );
  const [recipientLastName, setRecipientLastName] = useState(
    cached?.lastName ?? initialRecipientName?.split(' ').slice(1).join(' ') ?? '',
  );
  const [recipientAvatarUrl, setRecipientAvatarUrl] = useState<string | null>(cached?.avatarUrl ?? null);
  const [isGroup, setIsGroup] = useState<boolean>(cached?.isGroup ?? false);
  const [memberCount, setMemberCount] = useState<number>(cached?.memberCount ?? 0);
  const roomMembersRef = useRef<ChatRoom['members']>([]);
  const [hasLoaded, setHasLoaded] = useState(!!cached);
  const [syncing, setSyncing] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [viewerImage, setViewerImage] = useState<ViewerImage | null>(null);
  const [imageAction, setImageAction] = useState<'download' | 'share' | null>(null);

  const scrollSoon = useCallback(() => {
    setTimeout(() => scrollViewRef.current?.scrollToEnd({ animated: true }), 80);
  }, []);

  const loadMessages = useCallback(async () => {
    if (!roomId) return;
    setSyncing(true);
    setLoadError(null);
    try {
      const { authApi } = await import('../../lib/api');
      // Run all three requests in parallel
      const [me, page, room] = await Promise.all([
        authApi.me().catch(() => null),
        chatApi.messages(roomId),
        chatApi.room(roomId).catch(() => null),
      ]);
      const userId = me?.id ?? cachedUserId ?? null;
      cachedUserId = userId;
      currentUserIdRef.current = userId;

      const membersList = room?.members ?? [];
      roomMembersRef.current = membersList;
      const isGrp = room?.type === 'group';
      setIsGroup(isGrp);
      if (room?.member_count || membersList.length) {
        setMemberCount(room?.member_count ?? membersList.length);
      }

      const fresh = page.data.map((m) => mapMessage(m, userId, membersList));
      setMessages((prev) => {
        // Keep unsent / failed local messages across a refresh.
        const ids = new Set(fresh.map((m) => m.id));
        const locals = prev.filter((m) => m.status && !ids.has(m.id));
        return [...fresh, ...locals].sort(byOrder);
      });

      if (room) {
        if (isGrp) {
          const groupTitle = room.name || room.project_name || initialRecipientName || 'Group Chat';
          setRecipientName(groupTitle);
          setRecipientFirstName('');
          setRecipientLastName('');
          setRecipientAvatarUrl(null);
        } else {
          const other =
            membersList.find((m) => m.user_id !== userId && (m.first_name || m.last_name)) ||
            membersList.find((m) => m.user_id !== userId) ||
            membersList[0];
          if (other) {
            const fullName = `${other.first_name ?? ''} ${other.last_name ?? ''}`.trim();
            if (fullName) {
              setRecipientName(fullName);
              setRecipientFirstName(other.first_name ?? '');
              setRecipientLastName(other.last_name ?? '');
            }
            setRecipientAvatarUrl(other.avatar_url || null);
          } else if (initialRecipientName) {
            setRecipientName(initialRecipientName);
          }
        }
      } else {
        setRecipientAvatarUrl(null);
      }
      setHasLoaded(true);
    } catch (e) {
      setLoadError(errorTextFor(e, t));
    } finally {
      setSyncing(false);
    }
  }, [roomId, initialRecipientName, t]);

  useFocusEffect(
    React.useCallback(() => {
      loadMessages();
    }, [loadMessages]),
  );

  // Persist the confirmed state to the cache (never optimistic or failed messages).
  useEffect(() => {
    if (!roomId || !hasLoaded) return;
    saveRoomCache(roomId, {
      messages: messages.filter((m) => !m.status),
      recipientName,
      firstName: recipientFirstName,
      lastName: recipientLastName,
      avatarUrl: recipientAvatarUrl,
      isGroup,
      memberCount,
    });
  }, [roomId, hasLoaded, messages, recipientName, recipientFirstName, recipientLastName, recipientAvatarUrl, isGroup, memberCount]);

  // Socket: live updates for this room, with the JWT handshake the gateway expects.
  useEffect(() => {
    let cancelled = false;
    let socket: Socket | null = null;
    (async () => {
      try {
        const tokens = await tokenStore.load();
        if (!tokens?.accessToken || cancelled) return;
        socket = io(`${apiUrl('').replace(/\/api\/v1$/, '')}/chat`, {
          auth: { token: tokens.accessToken },
          transports: ['websocket'],
        });
        socketRef.current = socket;

        socket.on('connect_error', () => {
          socketConnectedRef.current = false; // HTTP polling fallback takes over
        });
        socket.on('disconnect', () => {
          socketConnectedRef.current = false;
        });
        socket.on('connect', () => {
          socketConnectedRef.current = true;
          socket?.emit('room:join', { roomId });
        });
        socket.emit('room:join', { roomId });

        socket.on('message:new', (m: ChatMessage) => {
          if (m.room_id !== roomId) return;
          setMessages((prev) => {
            if (prev.some((x) => x.id === m.id)) return prev;
            const mapped = mapMessage(m, currentUserIdRef.current, roomMembersRef.current);
            let base = prev;
            if (mapped.isSender && mapped.text) {
              // Our own message echoed back before the send call resolved: swap out the pending copy.
              const idx = prev.findIndex((x) => x.status === 'sending' && x.text === mapped.text);
              if (idx >= 0) base = prev.filter((_, i) => i !== idx);
            }
            return [...base, mapped].sort(byOrder);
          });
          scrollSoon();
        });
      } catch {
        // Fallback to focus-refresh only.
      }
    })();
    return () => {
      cancelled = true;
      socket?.disconnect();
      socketRef.current = null;
      socketConnectedRef.current = false;
    };
  }, [roomId, scrollSoon]);

  // Fallback: while the socket is down, poll the HTTP endpoint for new messages.
  useEffect(() => {
    if (!roomId) return;
    let busy = false;
    const id = setInterval(async () => {
      if (socketConnectedRef.current || busy) return;
      busy = true;
      try {
        const page = await chatApi.messages(roomId);
        const userId = currentUserIdRef.current;
        const fresh = page.data.map((m) => mapMessage(m, userId, roomMembersRef.current));
        setMessages((prev) => {
          const ids = new Set(prev.map((m) => m.id));
          const added = fresh.filter((m) => !ids.has(m.id));
          if (!added.length) return prev;
          return [...prev, ...added].sort(byOrder);
        });
      } catch {
        // keep trying on the next tick
      } finally {
        busy = false;
      }
    }, 4000);
    return () => clearInterval(id);
  }, [roomId]);

  // Mark read only when a newer confirmed message appears, not on every state change.
  const maxServerSeq = useMemo(
    () => messages.reduce((max, m) => (m.status ? max : Math.max(max, m.seq)), 0),
    [messages],
  );
  useFocusEffect(
    React.useCallback(() => {
      if (!roomId || !maxServerSeq || maxServerSeq <= lastMarkedSeqRef.current) return;
      lastMarkedSeqRef.current = maxServerSeq;
      chatApi.markRead(roomId, maxServerSeq).catch(() => {
        // unread bookkeeping only — never block the conversation
        lastMarkedSeqRef.current = 0;
      });
    }, [roomId, maxServerSeq]),
  );

  /* ---------- Optimistic sending ---------- */

  const enqueue = useCallback((task: () => Promise<void>) => {
    // Sends run one after another so the server assigns sequence numbers in the order typed.
    sendQueueRef.current = sendQueueRef.current.then(task, task);
  }, []);

  const resolveLocal = useCallback((localId: string, sent: ChatMessage) => {
    setMessages((prev) => {
      const local = prev.find((m) => m.id === localId);
      const without = prev.filter((m) => m.id !== localId);
      if (without.some((m) => m.id === sent.id)) return without; // socket echo already delivered it
      const real: Message = {
        ...mapMessage(sent, currentUserIdRef.current, roomMembersRef.current),
        isSender: true,
        createdAt: (sent as any).created_at ?? (sent as any).createdAt ?? local?.createdAt,
      };
      return [...without, real].sort(byOrder);
    });
  }, []);

  const setLocalStatus = useCallback((localId: string, status: Message['status']) => {
    setMessages((prev) => prev.map((m) => (m.id === localId ? { ...m, status } : m)));
  }, []);

  const removeLocal = useCallback((localId: string) => {
    setMessages((prev) => prev.filter((m) => m.id !== localId));
  }, []);

  const dispatchText = useCallback(
    (localId: string, text: string) => {
      if (!roomId) return;
      enqueue(async () => {
        try {
          const sent = await chatApi.send(roomId, text);
          resolveLocal(localId, sent);
        } catch {
          setLocalStatus(localId, 'failed');
        }
      });
    },
    [enqueue, resolveLocal, roomId, setLocalStatus],
  );

  const nextLocalId = () => `local-${Date.now()}-${localCounterRef.current++}`;

  const handleSendMessage = () => {
    const text = inputMessage.trim();
    if (!text || !roomId) return;
    const localId = nextLocalId();
    setInputMessage('');
    setMessages((prev) => [
      ...prev,
      { id: localId, text, isSender: true, seq: PENDING_SEQ, createdAt: new Date().toISOString(), status: 'sending' },
    ]);
    scrollSoon();
    dispatchText(localId, text);
  };

  const handleRetry = useCallback(
    (item: Message) => {
      Alert.alert('Message not sent', undefined, [
        {
          text: 'Retry',
          onPress: () => {
            setLocalStatus(item.id, 'sending');
            dispatchText(item.id, item.text);
          },
        },
        { text: 'Delete', style: 'destructive', onPress: () => removeLocal(item.id) },
        { text: 'Cancel', style: 'cancel' },
      ]);
    },
    [dispatchText, removeLocal, setLocalStatus],
  );

  const handlePickAttachment = async (kind: 'media' | 'file') => {
    if (!roomId) return;
    try {
      let uri: string | null = null;
      let contentType = 'application/octet-stream';
      if (kind === 'media') {
        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images', 'videos'] as any,
          allowsEditing: false,
          quality: 0.85,
        });
        if (result.canceled || !result.assets[0]) return;
        const asset = result.assets[0];
        uri = asset.uri;
        contentType = asset.mimeType ?? (asset.type === 'video' ? 'video/mp4' : 'image/jpeg');
      } else {
        const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, type: '*/*' });
        if (result.canceled || !result.assets[0]) return;
        uri = result.assets[0].uri;
        contentType = result.assets[0].mimeType ?? contentType;
      }
      if (!uri) return;

      // Show the attachment immediately from the local file while it uploads.
      const localId = nextLocalId();
      const localUri = uri;
      const localType = contentType;
      setMessages((prev) => [
        ...prev,
        {
          id: localId,
          text: '',
          isSender: true,
          seq: PENDING_SEQ,
          createdAt: new Date().toISOString(),
          status: 'sending',
          attachments: [{ id: `${localId}-a`, url: localUri, content_type: localType }] as any,
        },
      ]);
      scrollSoon();

      enqueue(async () => {
        try {
          const attachment = await mediaApi.uploadChatAttachment(roomId, localUri, localType);
          const sent = await chatApi.send(roomId, '', [attachment.id]);
          resolveLocal(localId, sent);
        } catch (e) {
          removeLocal(localId);
          Alert.alert(t('common.error'), errorTextFor(e, t));
        }
      });
    } catch (e) {
      Alert.alert(t('common.error'), errorTextFor(e, t));
    }
  };

  const getLocalImageUri = useCallback(async (image: ViewerImage) => {
    if (image.url.startsWith('file://')) return image.url;
    if (!FileSystem.cacheDirectory) throw new Error('Image storage is unavailable');
    const destination = `${FileSystem.cacheDirectory}chat-image-${Date.now()}.${fileExtensionFor(image.contentType)}`;
    const result = await FileSystem.downloadAsync(image.url, destination);
    return result.uri;
  }, []);

  const handleDownloadImage = useCallback(async () => {
    if (!viewerImage || imageAction) return;
    setImageAction('download');
    try {
      const localUri = await getLocalImageUri(viewerImage);
      const permission = await MediaLibrary.requestPermissionsAsync(true);
      if (!permission.granted) {
        Alert.alert(t('common.error'), 'Photo access is required to save this image.');
        return;
      }
      await MediaLibrary.saveToLibraryAsync(localUri);
      Alert.alert('Saved', 'Image saved to your photo library.');
    } catch (error) {
      Alert.alert(t('common.error'), errorTextFor(error, t));
    } finally {
      setImageAction(null);
    }
  }, [getLocalImageUri, imageAction, t, viewerImage]);

  const handleShareImage = useCallback(async () => {
    if (!viewerImage || imageAction) return;
    setImageAction('share');
    try {
      const localUri = await getLocalImageUri(viewerImage);
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert(t('common.error'), 'Sharing is not available on this device.');
        return;
      }
      await Sharing.shareAsync(localUri, { mimeType: viewerImage.contentType ?? 'image/jpeg' });
    } catch (error) {
      Alert.alert(t('common.error'), errorTextFor(error, t));
    } finally {
      setImageAction(null);
    }
  }, [getLocalImageUri, imageAction, t, viewerImage]);

  const handleOpenImage = useCallback((url: string, contentType?: string) => {
    setViewerImage({ url, contentType });
  }, []);

  /* ---------- Derived view data ---------- */

  const rows = useMemo(
    () =>
      messages.map((item, index) => {
        const prev = messages[index - 1];
        const next = messages[index + 1];
        const key = dayKey(item.createdAt);
        return {
          item,
          isFirstInGroup: !prev || prev.isSender !== item.isSender || dayKey(prev.createdAt) !== key,
          isLastInGroup: !next || next.isSender !== item.isSender || dayKey(next.createdAt) !== key,
          showDate: !!key && (!prev || dayKey(prev.createdAt) !== key),
        };
      }),
    [messages],
  );

  const displayName = isGroup
    ? recipientName || initialRecipientName || 'Group Chat'
    : [recipientFirstName, recipientLastName].filter(Boolean).join(' ') || recipientName || t('chat.firstName');
  const canSend = inputMessage.trim().length > 0;
  const showSkeleton = syncing && !hasLoaded && messages.length === 0;

  return (
    <View style={styles.container}>
      <StatusBar style="light" />

      {/* Header */}
      <SafeAreaView edges={['top']} style={styles.headerSafe}>
        <View style={styles.headerRow}>
          <TouchableOpacity
            style={styles.backButton}
            activeOpacity={0.6}
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
              <Path d="M15 19L8 12L15 5" stroke="#0D2438" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>

          {isGroup ? (
            <View style={styles.groupHeaderAvatar}>
              <PeopleIcon size={20} color="#FFFFFF" />
            </View>
          ) : (
            <UserAvatar uri={recipientAvatarUrl} size={42} borderRadius={21} />
          )}

          <View style={styles.recipientText}>
            <Text style={styles.recipientName} numberOfLines={1}>{displayName}</Text>
            <Text style={styles.recipientSubtitle} numberOfLines={1}>
              {isGroup
                ? `${memberCount > 0 ? `${memberCount} ` : ''}${t('chat.members')}`
                : t('chat.directMessages')}
            </Text>
          </View>
        </View>
      </SafeAreaView>

      <TopProgressBar active={syncing} />

      <KeyboardChatScrollView
        ref={scrollViewRef}
        style={styles.messagesContainer}
        contentContainerStyle={styles.messagesContent}
        keyboardDismissMode="interactive"
        keyboardLiftBehavior="always"
        showsVerticalScrollIndicator={false}
      >
        {loadError ? <Text style={styles.errorText}>{loadError}</Text> : null}
        {showSkeleton ? <SkeletonBubbles /> : null}
        {hasLoaded && !loadError && messages.length === 0 ? (
          <EmptyState
            icon="chat"
            title={t('chat.emptyMessages')}
            subtitle={t('chat.emptyMessagesSubtitle')}
            style={{ marginTop: 40 }}
          />
        ) : null}

        {rows.map((row) => (
          <MessageRow
            key={row.item.id}
            item={row.item}
            isFirstInGroup={row.isFirstInGroup}
            isLastInGroup={row.isLastInGroup}
            showDate={row.showDate}
            isGroupChat={isGroup}
            onRetry={handleRetry}
            onOpenImage={handleOpenImage}
          />
        ))}
      </KeyboardChatScrollView>

      <KeyboardStickyView offset={{ closed: 0, opened: 0 }}>
        <View
          style={[
            styles.inputComposerContainer,
            { paddingBottom: insets.bottom > 0 ? insets.bottom + 6 : 12 },
          ]}
        >
          <View style={styles.inputInnerCard}>
            <TextInput
              style={styles.textInput}
              placeholder={t('chat.inputPlaceholder')}
              placeholderTextColor="#8296AB"
              value={inputMessage}
              onChangeText={setInputMessage}
              multiline
              maxLength={500}
            />
            <TouchableOpacity
              style={styles.iconButton}
              activeOpacity={0.6}
              onPress={() => handlePickAttachment('file')}
              accessibilityRole="button"
              accessibilityLabel="Attach file"
            >
              <PaperclipIcon />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.iconButton}
              activeOpacity={0.6}
              onPress={() => handlePickAttachment('media')}
              accessibilityRole="button"
              accessibilityLabel="Attach photo or video"
            >
              <ImageIcon />
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={[styles.sendButton, !canSend && styles.sendButtonIdle]}
            activeOpacity={0.85}
            onPress={handleSendMessage}
            disabled={!canSend}
            accessibilityRole="button"
            accessibilityLabel="Send message"
          >
            <SendIcon />
          </TouchableOpacity>
        </View>
      </KeyboardStickyView>

      <Modal
        visible={!!viewerImage}
        transparent
        animationType="fade"
        onRequestClose={() => setViewerImage(null)}
        statusBarTranslucent
      >
        <View style={styles.viewerOverlay}>
          <SafeAreaView edges={['top', 'bottom']} style={styles.viewerSafeArea}>
            <TouchableOpacity
              style={styles.viewerCloseButton}
              onPress={() => setViewerImage(null)}
              accessibilityRole="button"
              accessibilityLabel={t('chat.close')}
            >
              <CloseIcon />
            </TouchableOpacity>

            {viewerImage ? <Image source={{ uri: viewerImage.url }} style={styles.viewerImage} resizeMode="contain" /> : null}

            <View style={styles.viewerActions}>
              <TouchableOpacity
                style={styles.viewerActionButton}
                onPress={handleDownloadImage}
                disabled={!!imageAction}
                accessibilityRole="button"
                accessibilityLabel="Download image"
              >
                {imageAction === 'download' ? <ActivityIndicator color="#FFFFFF" /> : <DownloadIcon />}
                <Text style={styles.viewerActionText}>Download</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.viewerActionButton}
                onPress={handleShareImage}
                disabled={!!imageAction}
                accessibilityRole="button"
                accessibilityLabel="Share image"
              >
                {imageAction === 'share' ? <ActivityIndicator color="#FFFFFF" /> : <ShareIcon />}
                <Text style={styles.viewerActionText}>Share</Text>
              </TouchableOpacity>
            </View>
          </SafeAreaView>
        </View>
      </Modal>
    </View>
  );
}

const TAIL = 8;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#081A2A',
  },

  /* Header: flat, WhatsApp-style app bar */
  headerSafe: {
    backgroundColor: '#FFF6E9',
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
    elevation: 5,
    zIndex: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 6,
    paddingRight: 16,
    paddingVertical: 8,
  },
  backButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 2,
  },
  recipientText: {
    marginLeft: 12,
    flex: 1,
  },
  recipientName: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 16,
    color: '#0D2438',
    letterSpacing: -0.2,
  },
  recipientSubtitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 11.5,
    lineHeight: 15,
    color: '#4D6076',
    marginTop: 0.5,
  },
  groupHeaderAvatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#E85D26',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(142, 207, 232, 0.4)',
  },
  senderNameLabel: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 12,
    lineHeight: 16,
    color: '#8ECFE8',
    marginBottom: 3,
    letterSpacing: 0.1,
  },

  /* Thin loading bar across the full screen width */
  progressTrack: {
    height: 2,
    width: '100%',
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.10)',
  },
  progressSegment: {
    height: 2,
    backgroundColor: '#E85D26',
    borderRadius: 1,
  },

  /* Messages */
  messagesContainer: {
    flex: 1,
  },
  messagesContent: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 16,
  },
  dateRow: {
    alignItems: 'center',
    marginTop: 14,
    marginBottom: 6,
  },
  datePill: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  dateText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 12,
    color: '#EAD9C2',
  },
  messageBubbleWrapper: {
    width: '100%',
    flexDirection: 'row',
    paddingHorizontal: TAIL,
  },
  senderBubbleWrapper: {
    justifyContent: 'flex-end',
  },
  receiverBubbleWrapper: {
    justifyContent: 'flex-start',
  },
  bubble: {
    maxWidth: '82%',
    minWidth: 64,
    paddingHorizontal: 14,
    paddingTop: 9,
    paddingBottom: 7,
    borderRadius: 22,
  },
  bubbleImageOnly: {
    padding: 3,
  },
  senderBubble: {
    backgroundColor: '#E85D26',
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.18,
    shadowRadius: 1.5,
    elevation: 1,
  },
  receiverBubble: {
    backgroundColor: '#FFF6E9',
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.12,
    shadowRadius: 1.5,
    elevation: 1,
  },
  senderBubbleFirst: {
    borderTopRightRadius: 0,
  },
  receiverBubbleFirst: {
    borderTopLeftRadius: 0,
  },

  /* Bubble tails (CSS-triangle trick) */
  tail: {
    position: 'absolute',
    top: 0,
    width: 0,
    height: 0,
    borderTopWidth: TAIL,
    borderStyle: 'solid',
  },
  tailSender: {
    right: -TAIL,
    borderTopColor: '#E85D26',
    borderRightWidth: TAIL,
    borderRightColor: 'transparent',
  },
  tailReceiver: {
    left: -TAIL,
    borderTopColor: '#FFF6E9',
    borderLeftWidth: TAIL,
    borderLeftColor: 'transparent',
  },

  messageText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 15,
    lineHeight: 21,
  },
  senderMessageText: {
    color: '#0D2438',
    fontFamily: 'Poppins_500Medium',
  },
  receiverMessageText: {
    color: '#0D2438',
  },
  metaRow: {
    alignSelf: 'flex-end',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 1,
  },
  metaRowOnImage: {
    position: 'absolute',
    right: 10,
    bottom: 8,
    backgroundColor: 'rgba(0,0,0,0.38)',
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  timeText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 10.5,
    lineHeight: 14,
  },
  senderTime: {
    color: 'rgba(13, 36, 56, 0.62)',
  },
  receiverTime: {
    color: '#8296AB',
  },
  timeOnImage: {
    color: '#FFF6E9',
  },
  failedText: {
    color: '#FFB4A6',
    fontFamily: 'Poppins_500Medium',
  },

  /* Attachments */
  attachmentCard: {
    marginBottom: 6,
    borderRadius: 9,
    overflow: 'hidden',
  },
  attachmentFileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 4,
    paddingRight: 8,
    minWidth: 140,
  },
  attachmentImage: {
    width: 220,
    height: 170,
    borderRadius: 9,
  },
  attachmentSending: {
    opacity: 0.65,
  },
  viewerOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.98)',
  },
  viewerSafeArea: {
    flex: 1,
    alignItems: 'center',
  },
  viewerCloseButton: {
    alignSelf: 'flex-end',
    width: 48,
    height: 48,
    marginRight: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerImage: {
    flex: 1,
    width: '100%',
  },
  viewerActions: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 8,
  },
  viewerActionButton: {
    minWidth: 125,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 18,
    borderRadius: 28,
    backgroundColor: '#E85D26',
  },
  viewerActionText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    color: '#FFF6E9',
  },
  fileBadge: {
    width: 38,
    height: 38,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fileBadgeReceiver: {
    backgroundColor: '#E85D26',
  },
  fileLabel: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
  },
  errorText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    color: '#93A7BA',
    textAlign: 'center',
    marginVertical: 12,
  },

  /* Skeleton */
  skeletonRow: {
    width: '100%',
    flexDirection: 'row',
    paddingHorizontal: TAIL,
    marginTop: 10,
  },
  skeletonBubble: {
    height: 38,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  skeletonBubbleMine: {
    backgroundColor: 'rgba(232, 93, 38, 0.22)',
  },

  /* Composer: input pill + round send button */
  inputComposerContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 10,
    paddingTop: 8,
    backgroundColor: 'transparent',
  },
  inputInnerCard: {
    flex: 1,
    backgroundColor: '#FFF6E9',
    borderRadius: 28,
    paddingLeft: 18,
    paddingRight: 6,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.15,
    shadowRadius: 3,
    elevation: 2,
  },
  textInput: {
    flex: 1,
    fontFamily: 'Poppins_400Regular',
    fontSize: 15,
    color: '#0D2438',
    maxHeight: 110,
    paddingTop: 10,
    paddingBottom: 10,
    paddingRight: 6,
  },
  iconButton: {
    width: 38,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButton: {
    width: 48,
    height: 48,
    borderRadius: 28,
    backgroundColor: '#E85D26',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#E85D26',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.4,
    shadowRadius: 6,
    elevation: 4,
  },
  sendButtonIdle: {
    opacity: 0.55,
  },
});
