import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  FlatList,
  useWindowDimensions,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import Svg, { Path, Rect, Circle } from 'react-native-svg';
import * as ImagePicker from 'expo-image-picker';
import { useLocalization } from '../../localization';
import { errorMessageForCode, errorTextFor, ERROR_ALERT_TITLE_KEY } from '../../lib/format-error';
import { TaskItem, taskApi } from '../../lib/domain-api';
import { mediaApi, type MediaAttachment } from '../../lib/chat-api';
import { extractErrorCode } from '../../lib/api';
import { EmptyState } from '../../components/EmptyState';

const MAX_PHOTOS = 3;

const COLORS = {
  bg: '#081A2A',
  surface: '#FFF6E9',
  surfaceMuted: '#FAF3E7',
  brand: '#E85D26',
  brandSoft: '#FDE9DD',
  ink: '#0D2438',
  inkMuted: '#4D6076',
  inkFaint: '#8296AB',
  line: '#EAD9C2',
  success: '#0E7C4A',
  successSoft: '#DCF0E4',
  onDark: '#FFF6E9',
  onDarkMuted: '#93A7BA',
};

const STATUS_COLORS: Record<string, string> = {
  open: '#8296AB',
  in_progress: '#E85D26',
  done: '#0E7C4A',
  cancelled: '#4D6076',
};

type Filter = 'all' | 'open' | 'in_progress' | 'done';
const FILTERS: Filter[] = ['all', 'open', 'in_progress', 'done'];

/**
 * plan.md decision 7: ≤3 photos per task; enforced server-side in confirmUpload.
 *
 * New localization keys used here (add to your locale files):
 *   todo.filter.all, todo.summary (e.g. "{done} of {total} done"),
 *   todo.due, todo.photos, todo.checklist, todo.noMatches
 * Existing keys: todo.status.*, todo.uploadPhoto, todo.photoLimit, todo.emptyTitle/Subtitle
 */
export default function TodoScreen() {
  const { t } = useLocalization();

  const [todos, setTodos] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<Record<string, MediaAttachment[]>>({});
  const [uploadingTask, setUploadingTask] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [viewer, setViewer] = useState<{ taskId: string; index: number } | null>(null);
  const hasLoaded = useRef(false);

  const load = useCallback(
    async (showSpinner: boolean) => {
      if (showSpinner) setLoading(true);
      setLoadError(null);
      try {
        const items = await taskApi.mine();
        setTodos(Array.isArray(items) ? [...items].sort(sortTasks) : []);
        hasLoaded.current = true;
      } catch (e) {
        setLoadError(errorTextFor(e, t));
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  // Only show the full spinner on the first load; later focus events refresh silently.
  useFocusEffect(
    useCallback(() => {
      load(!hasLoaded.current);
    }, [load]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await load(false);
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  const showError = (e: unknown) => {
    const info = extractErrorCode(e);
    Alert.alert(t(ERROR_ALERT_TITLE_KEY), errorMessageForCode(info.code, t) ?? info.message ?? String(e));
  };

  const mergeTask = (id: string, updated: Partial<TaskItem>) =>
    setTodos((prev) => prev.map((x) => (x.id === id ? ({ ...x, ...updated } as TaskItem) : x)));

  const changeStatus = async (item: TaskItem, toStatus: string) => {
    setBusyId(item.id);
    try {
      mergeTask(item.id, await taskApi.status(item.id, toStatus));
    } catch (e) {
      showError(e);
    } finally {
      setBusyId(null);
    }
  };

  const toggleItem = async (item: TaskItem, index: number) => {
    const entry = item.checklist?.[index];
    if (!entry || busyId === item.id) return;
    setBusyId(item.id);
    try {
      mergeTask(item.id, await taskApi.toggleChecklist(item.id, entry.id, !entry.is_done));
    } catch (e) {
      showError(e);
    } finally {
      setBusyId(null);
    }
  };

  const loadTaskPhotos = useCallback(async (taskId: string): Promise<MediaAttachment[]> => {
    try {
      const list = await mediaApi.taskAttachments(taskId);
      setAttachments((prev) => ({ ...prev, [taskId]: list }));
      return list;
    } catch {
      return [];
    }
  }, []);

  const toggleExpanded = (id: string) => {
    const next = expandedId === id ? null : id;
    setExpandedId(next);
    if (next && !attachments[id]) loadTaskPhotos(id);
  };

  const handlePickImage = useCallback(
    async (id: string) => {
      if (uploadingTask) return;
      setUploadingTask(id);
      try {
        // Count ready server rows first; the backend transaction is the final arbiter.
        const existing = (attachments[id] ?? (await loadTaskPhotos(id))).length;
        if (existing >= MAX_PHOTOS) {
          Alert.alert(t('todo.uploadPhoto'), t('todo.photoLimit'));
          return;
        }
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) {
          Alert.alert(t('todo.uploadPhoto'), t('auth.errors.validation'));
          return;
        }
        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          quality: 0.7,
        });
        if (result.canceled || !result.assets?.[0]) return;
        const asset = result.assets[0];

        await mediaApi.uploadTaskPhoto(id, asset.uri, {
          width: asset.width ?? undefined,
          height: asset.height ?? undefined,
        });
        await loadTaskPhotos(id);
      } catch (e) {
        const code = extractErrorCode(e);
        const isLimit = code.code === 'MEDIA_TASK_ATTACHMENT_LIMIT';
        Alert.alert(
          isLimit ? t('todo.uploadPhoto') : t(ERROR_ALERT_TITLE_KEY),
          isLimit ? t('todo.photoLimit') : errorMessageForCode(code.code, t) ?? code.message ?? String(e),
        );
      } finally {
        setUploadingTask(null);
      }
    },
    [attachments, loadTaskPhotos, t, uploadingTask],
  );

  const counts = useMemo(() => {
    const c = { all: todos.length, open: 0, in_progress: 0, done: 0 };
    todos.forEach((x) => {
      if (x.status === 'open' || x.status === 'in_progress' || x.status === 'done') c[x.status] += 1;
    });
    return c;
  }, [todos]);

  const visible = useMemo(
    () => (filter === 'all' ? todos : todos.filter((x) => x.status === filter)),
    [todos, filter],
  );

  const progress = counts.all ? counts.done / counts.all : 0;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar style="light" />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#FFFFFF"
            progressBackgroundColor="#081A2A"
            colors={['#FFFFFF']}
          />
        }
      >
        {/* Summary */}
        {counts.all > 0 ? (
          <View style={styles.summary}>
            <View style={styles.summaryTop}>
              <Text style={styles.summaryValue}>
                {counts.done}
                <Text style={styles.summaryTotal}> / {counts.all}</Text>
              </Text>
              <Text style={styles.summaryLabel}>{t('todo.status.done')}</Text>
            </View>
            <View style={styles.summaryTrack}>
              <View style={[styles.summaryFill, { width: `${Math.round(progress * 100)}%` }]} />
            </View>
          </View>
        ) : null}

        {/* Filters */}
        {counts.all > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0, flexShrink: 0 }}
            contentContainerStyle={styles.filters}
          >
            {FILTERS.map((f) => {
              const active = filter === f;
              return (
                <Pressable
                  key={f}
                  onPress={() => setFilter(f)}
                  style={[styles.chip, active && styles.chipActive]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {f === 'all' ? t('todo.filter.all') : labelFor(f, t)}
                  </Text>
                  <Text style={[styles.chipCount, active && styles.chipTextActive]}>{counts[f]}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {loading ? <ActivityIndicator size="small" color="#FFFFFF" style={styles.spinner} /> : null}
        {loadError ? (
          <Pressable onPress={() => load(true)} style={styles.errorBox}>
            <Text style={styles.errorText}>{loadError}</Text>
          </Pressable>
        ) : null}
        {!loading && !loadError && !todos.length ? (
          <EmptyState icon="todo" title={t('todo.emptyTitle')} subtitle={t('todo.emptySubtitle')} />
        ) : null}
        {!loading && todos.length > 0 && !visible.length ? (
          <Text style={styles.noMatches}>{t('todo.noMatches')}</Text>
        ) : null}

        {visible.map((item) => {
          const color = STATUS_COLORS[item.status] ?? COLORS.inkFaint;
          const photos = attachments[item.id] ?? [];
          const expanded = expandedId === item.id;
          const busy = busyId === item.id;
          const finished = item.status === 'done' || item.status === 'cancelled';
          const total = item.checklist?.length ?? 0;
          const doneCount = item.checklist?.filter((c) => c.is_done).length ?? 0;
          const next =
            item.status === 'open'
              ? { to: 'in_progress', label: t('todo.status.inProgress') }
              : item.status === 'in_progress'
                ? { to: 'done', label: t('todo.status.done') }
                : null;

          return (
            <View key={item.id} style={[styles.card, finished && styles.cardFinished]}>
              <View style={[styles.accent, { backgroundColor: color }]} />

              <View style={styles.cardBody}>
                {/* Header */}
                <View style={styles.titleRow}>
                  <Text style={[styles.title, item.status === 'done' && styles.titleDone]}>
                    {item.title}
                  </Text>
                  <View style={[styles.pill, { backgroundColor: color + '1F' }]}>
                    <View style={[styles.pillDot, { backgroundColor: color }]} />
                    <Text style={[styles.pillText, { color }]}>{labelFor(item.status, t)}</Text>
                  </View>
                </View>

                {item.due_date ? (
                  <View style={styles.dueRow}>
                    <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
                      <Rect x="3" y="5" width="18" height="16" rx="3" stroke={COLORS.inkMuted} strokeWidth="2" />
                      <Path d="M3 10H21M8 3V7M16 3V7" stroke={COLORS.inkMuted} strokeWidth="2" strokeLinecap="round" />
                    </Svg>
                    <Text style={styles.dueText}>
                      {t('todo.due')} {item.due_date}
                    </Text>
                  </View>
                ) : null}

                {/* Checklist */}
                {total > 0 ? (
                  <View style={styles.checklist}>
                    <View style={styles.checklistHeader}>
                      <Text style={styles.checklistTitle}>{t('todo.checklist')}</Text>
                      <Text style={styles.checklistCount}>
                        {doneCount}/{total}
                      </Text>
                    </View>
                    <View style={styles.track}>
                      <View style={[styles.fill, { width: `${(doneCount / total) * 100}%` }]} />
                    </View>

                    {item.checklist!.map((ci, idx) => (
                      <Pressable
                        key={ci.id}
                        style={({ pressed }) => [styles.checkRow, pressed && styles.checkRowPressed]}
                        onPress={() => toggleItem(item, idx)}
                        disabled={busy || item.status === 'cancelled'}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: !!ci.is_done }}
                        hitSlop={{ top: 4, bottom: 4 }}
                      >
                        <View style={[styles.checkbox, ci.is_done && styles.checkboxDone]}>
                          {ci.is_done ? (
                            <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
                              <Path
                                d="M5 13L9 17L19 7"
                                stroke="#FFFFFF"
                                strokeWidth="3"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </Svg>
                          ) : null}
                        </View>
                        <Text style={[styles.checkLabel, ci.is_done && styles.checkLabelDone]}>
                          {ci.label}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}

                {/* Actions */}
                <View style={styles.actions}>
                  {next ? (
                    <Pressable
                      style={({ pressed }) => [
                        styles.primaryBtn,
                        pressed && styles.pressed,
                        busy && styles.disabled,
                      ]}
                      disabled={busy}
                      onPress={() => changeStatus(item, next.to)}
                    >
                      {busy ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.primaryBtnText}>{next.label}</Text>
                      )}
                    </Pressable>
                  ) : (
                    <View style={{ flex: 1 }} />
                  )}

                  <Pressable
                    style={({ pressed }) => [
                      styles.photoBtn,
                      expanded && styles.photoBtnActive,
                      pressed && styles.pressed,
                    ]}
                    onPress={() => toggleExpanded(item.id)}
                    accessibilityLabel={t('todo.photos')}
                    accessibilityState={{ expanded }}
                  >
                    <CameraIcon color={COLORS.brand} />
                    <Text style={styles.photoBtnText}>
                      {photos.length}/{MAX_PHOTOS}
                    </Text>
                  </Pressable>
                </View>

                {/* Photo evidence: three fixed slots */}
                {expanded ? (
                  <View style={styles.photoStrip}>
                    {Array.from({ length: MAX_PHOTOS }).map((_, i) => {
                      const att = photos[i];
                      if (att) {
                        return (
                          <Pressable
                            key={att.id}
                            style={styles.photoSlot}
                            onPress={() => setViewer({ taskId: item.id, index: i })}
                            accessibilityRole="imagebutton"
                            accessibilityLabel={t('todo.photos')}
                          >
                            <Image
                              source={{ uri: att.url ?? undefined }}
                              style={StyleSheet.absoluteFill}
                              resizeMode="cover"
                            />
                          </Pressable>
                        );
                      }
                      const isAddSlot = i === photos.length && !finished;
                      return (
                        <Pressable
                          key={`empty-${i}`}
                          style={[styles.photoSlot, styles.photoEmpty, !isAddSlot && styles.photoEmptyDim]}
                          disabled={!isAddSlot || !!uploadingTask}
                          onPress={() => handlePickImage(item.id)}
                          accessibilityLabel={t('todo.uploadPhoto')}
                        >
                          {isAddSlot && uploadingTask === item.id ? (
                            <ActivityIndicator size="small" color={COLORS.brand} />
                          ) : isAddSlot ? (
                            <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
                              <Path d="M12 5V19M5 12H19" stroke={COLORS.brand} strokeWidth="2.4" strokeLinecap="round" />
                            </Svg>
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            </View>
          );
        })}
      </ScrollView>

      {viewer && (attachments[viewer.taskId]?.length ?? 0) > 0 ? (
        <PhotoViewer
          photos={attachments[viewer.taskId]}
          startIndex={viewer.index}
          onClose={() => setViewer(null)}
        />
      ) : null}
    </SafeAreaView>
  );
}

function CameraIcon({ color }: { color: string }) {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
      <Rect x="3" y="3" width="18" height="18" rx="4" stroke={color} strokeWidth="2" />
      <Circle cx="8.5" cy="8.5" r="1.5" fill={color} />
      <Path d="M21 15L16 10L5 21" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function PhotoViewer({
  photos,
  startIndex,
  onClose,
}: {
  photos: MediaAttachment[];
  startIndex: number;
  onClose: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(startIndex);

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={viewerStyles.backdrop}>
        <FlatList
          key={width}
          data={photos}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          keyExtractor={(p) => p.id}
          initialScrollIndex={startIndex}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          onMomentumScrollEnd={(e) =>
            setIndex(Math.round(e.nativeEvent.contentOffset.x / width))
          }
          renderItem={({ item }) => (
            <ScrollView
              style={{ width, height }}
              contentContainerStyle={{ width, height, alignItems: 'center', justifyContent: 'center' }}
              maximumZoomScale={4}
              minimumZoomScale={1}
              centerContent
              showsHorizontalScrollIndicator={false}
              showsVerticalScrollIndicator={false}
            >
              <Image
                source={{ uri: item.url ?? undefined }}
                style={{ width, height }}
                resizeMode="contain"
              />
            </ScrollView>
          )}
        />

        <View style={[viewerStyles.topBar, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
          <Text style={viewerStyles.counter}>
            {index + 1} / {photos.length}
          </Text>
          <Pressable
            onPress={onClose}
            style={viewerStyles.closeBtn}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
              <Path d="M6 6L18 18M18 6L6 18" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" />
            </Svg>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function sortTasks(a: TaskItem, b: TaskItem) {
  const rank: Record<string, number> = { in_progress: 0, open: 1, done: 2, cancelled: 3 };
  const diff = (rank[a.status] ?? 9) - (rank[b.status] ?? 9);
  if (diff !== 0) return diff;
  if (a.due_date && b.due_date && a.due_date !== b.due_date) {
    return a.due_date < b.due_date ? -1 : 1;
  }
  return 0;
}

function labelFor(status: string, t: (key: string) => string) {
  switch (status) {
    case 'open':
      return t('todo.status.open');
    case 'in_progress':
      return t('todo.status.inProgress');
    case 'done':
      return t('todo.status.done');
    case 'cancelled':
      return t('todo.status.cancelled');
    default:
      return status;
  }
}

const viewerStyles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.96)' },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  counter: { fontFamily: 'Poppins_500Medium', fontSize: 14, color: '#FFF6E9' },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  content: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 40 },

  // Summary
  summary: { marginBottom: 16 },
  summaryTop: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  summaryValue: { fontFamily: 'Poppins_900Black', fontSize: 38, color: COLORS.onDark, letterSpacing: -0.5 },
  summaryTotal: { fontFamily: 'Poppins_400Regular', fontSize: 20, color: COLORS.onDarkMuted },
  summaryLabel: { fontFamily: 'Poppins_500Medium', fontSize: 14, color: COLORS.onDarkMuted },
  summaryTrack: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.12)', marginTop: 8, overflow: 'hidden' },
  summaryFill: { height: '100%', borderRadius: 3, backgroundColor: '#E85D26' },

  // Filters
  filters: { gap: 8, paddingBottom: 18, alignItems: 'center' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  chipActive: { backgroundColor: COLORS.brand },
  chipText: { fontFamily: 'Poppins_800ExtraBold', fontSize: 13, color: COLORS.onDarkMuted },
  chipTextActive: { color: '#0D2438', fontFamily: 'Poppins_800ExtraBold' },
  chipCount: { fontFamily: 'Poppins_600SemiBold', fontSize: 12, color: COLORS.onDarkMuted },

  // Feedback states
  spinner: { marginVertical: 24 },
  errorBox: { backgroundColor: 'rgba(255, 138, 122, 0.14)', borderRadius: 16, padding: 14, marginBottom: 14 },
  errorText: { fontFamily: 'Poppins_500Medium', fontSize: 13, color: '#FFD9D2', textAlign: 'center' },
  noMatches: { fontFamily: 'Poppins_400Regular', fontSize: 14, color: COLORS.onDarkMuted, textAlign: 'center', marginTop: 32 },

  // Card
  card: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderRadius: 24,
    overflow: 'hidden',
    marginBottom: 14,
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.18,
    shadowRadius: 8,
    elevation: 4,
  },
  cardFinished: { opacity: 0.82 },
  accent: { width: 5 },
  cardBody: { flex: 1, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 14 },

  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  title: { flex: 1, fontFamily: 'Poppins_800ExtraBold', fontSize: 16, lineHeight: 22, color: COLORS.ink, letterSpacing: -0.2 },
  titleDone: { color: COLORS.inkMuted, textDecorationLine: 'line-through' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontFamily: 'Poppins_800ExtraBold', fontSize: 11 },

  dueRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  dueText: { fontFamily: 'Poppins_400Regular', fontSize: 12, color: COLORS.inkMuted },

  // Checklist
  checklist: { marginTop: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: COLORS.line },
  checklistHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  checklistTitle: { fontFamily: 'Poppins_500Medium', fontSize: 12, color: COLORS.inkMuted },
  checklistCount: { fontFamily: 'Poppins_600SemiBold', fontSize: 12, color: COLORS.inkMuted },
  track: { height: 4, borderRadius: 2, backgroundColor: COLORS.line, overflow: 'hidden', marginBottom: 6 },
  fill: { height: '100%', borderRadius: 2, backgroundColor: COLORS.success },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderRadius: 8 },
  checkRowPressed: { backgroundColor: COLORS.surfaceMuted },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: COLORS.inkFaint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxDone: { backgroundColor: COLORS.success, borderColor: COLORS.success },
  checkLabel: { flex: 1, fontFamily: 'Poppins_400Regular', fontSize: 14, color: COLORS.ink },
  checkLabelDone: { color: COLORS.inkFaint, textDecorationLine: 'line-through' },

  // Actions
  actions: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 },
  primaryBtn: {
    flex: 1,
    height: 44,
    borderRadius: 16,
    backgroundColor: COLORS.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { fontFamily: 'Poppins_600SemiBold', fontSize: 14, color: '#FFF6E9' },
  photoBtn: {
    height: 44,
    minWidth: 76,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: COLORS.brandSoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  photoBtnActive: { borderWidth: 1.5, borderColor: COLORS.brand },
  photoBtnText: { fontFamily: 'Poppins_600SemiBold', fontSize: 13, color: COLORS.brand },
  pressed: { opacity: 0.85 },
  disabled: { opacity: 0.6 },

  // Photos
  photoStrip: { flexDirection: 'row', gap: 10, marginTop: 12 },
  photoSlot: { flex: 1, aspectRatio: 1, borderRadius: 16, overflow: 'hidden', backgroundColor: COLORS.surfaceMuted },
  photoEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: COLORS.brand,
    backgroundColor: COLORS.brandSoft,
  },
  photoEmptyDim: { borderColor: COLORS.line, backgroundColor: COLORS.surfaceMuted },
});