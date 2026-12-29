import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  LayoutChangeEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { LeaveRequest, leaveApi } from '../../lib/domain-api';
import { extractErrorCode } from '../../lib/api';
import { ERROR_ALERT_TITLE_KEY, errorMessageForCode, errorTextFor } from '../../lib/format-error';
import { useLocalization } from '../../localization';

type RequestKind = 'absence' | 'vacation';

/* ---------- Design tokens (palette unchanged, white swapped for navy surfaces) ---------- */
const COLORS = {
  bg: '#081A2A',
  surface: '#16334D',
  surfaceDeep: '#081A2A',
  border: 'rgba(255,255,255,0.08)',
  accent: '#E85D26',
  accentSoft: 'rgba(232, 93, 38, 0.24)',
  text: '#FFF6E9',
  textMuted: '#B9C9D8',
  textFaint: '#8296AB',
  disabled: 'rgba(255,255,255,0.22)',
};

const TAB_PADDING = 4;

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const ymd = (date: Date) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const fromYmd = (value: string) => {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return new Date(year, month - 1, day);
};

const compareDays = (a: string, b: string) => a.localeCompare(b);

const prettyDate = (value: unknown) => {
  if (typeof value !== 'string') return 'Date unavailable';
  const date = fromYmd(value);
  const month = MONTHS[date.getMonth()];
  if (Number.isNaN(date.getTime()) || !month) return 'Date unavailable';
  return `${date.getDate()} ${month.slice(0, 3)} ${date.getFullYear()}`;
};

const dayCount = (start: string, end: string) => {
  const diff = Math.round((fromYmd(end).getTime() - fromYmd(start).getTime()) / 86400000) + 1;
  return Number.isFinite(diff) && diff > 0 ? diff : 1;
};

const requestStatusColor = (status: LeaveRequest['status']) => {
  if (status === 'approved') return '#1D9E5F';
  if (status === 'rejected') return '#C93B3B';
  if (status === 'cancelled') return '#93A7BA';
  return '#E9B44C';
};

export default function LeavePage() {
  const router = useRouter();
  const { t } = useLocalization();
  const today = useMemo(() => ymd(new Date()), []);
  const [kind, setKind] = useState<RequestKind>('absence');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [awaitingEnd, setAwaitingEnd] = useState(false);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await leaveApi.list({ year: new Date().getFullYear(), limit: 100 });
      setRequests(page.items.filter((request) => request.type === 'sick' || request.type === 'vacation'));
    } catch (cause) {
      setError(errorTextFor(cause, t));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const currentMonthStart = useMemo(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1), []);
  const canGoBack = month.getTime() > currentMonthStart.getTime();

  const monthDays = useMemo(() => {
    const year = month.getFullYear();
    const monthIndex = month.getMonth();
    const leadingEmpty = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
    const days = new Date(year, monthIndex + 1, 0).getDate();
    return [
      ...Array.from({ length: leadingEmpty }, () => null),
      ...Array.from({ length: days }, (_, index) => ymd(new Date(year, monthIndex, index + 1))),
    ];
  }, [month]);

  const selectDay = (value: string) => {
    if (compareDays(value, today) < 0) return;
    if (awaitingEnd) {
      if (compareDays(value, startDate) < 0) {
        setStartDate(value);
        setEndDate(value);
      } else {
        setEndDate(value);
        setAwaitingEnd(false);
      }
      return;
    }
    setStartDate(value);
    setEndDate(value);
    setAwaitingEnd(true);
  };

  const selectKind = (next: RequestKind) => {
    setKind(next);
    setAwaitingEnd(false);
  };

  const submit = async () => {
    setSaving(true);
    try {
      await leaveApi.create({
        type: kind === 'absence' ? 'sick' : 'vacation',
        startDate,
        endDate,
        firstDayPart: 'full',
        lastDayPart: 'full',
      });
      await load();
      Alert.alert('Request sent', kind === 'absence' ? 'Your absence request has been submitted.' : 'Your vacation request has been submitted.');
    } catch (cause) {
      const info = extractErrorCode(cause);
      Alert.alert(t(ERROR_ALERT_TITLE_KEY), errorMessageForCode(info.code, t) ?? info.message ?? String(cause));
    } finally {
      setSaving(false);
    }
  };

  const isRange = startDate !== endDate;
  const rangeLabel = isRange ? `${prettyDate(startDate)} – ${prettyDate(endDate)}` : prettyDate(startDate);
  const totalDays = dayCount(startDate, endDate);

  const hint = awaitingEnd
    ? `Now tap the last day of your ${kind === 'absence' ? 'absence' : 'vacation'}.`
    : 'Tap the first day, then the last day.';

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right', 'bottom']}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => router.back()}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Chevron direction="left" />
        </TouchableOpacity>
        <View>
          <Text style={styles.title}>Request leave</Text>
          <Text style={styles.subtitle}>Pick a type, then choose your dates</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <KindTabs kind={kind} onChange={selectKind} />

        {/* Hero: the one bold element on the screen */}
        <View style={styles.hero}>
          {/* <View style={styles.heroOrbLarge} pointerEvents="none" />
          <View style={styles.heroOrbSmall} pointerEvents="none" /> */}
          <View style={styles.heroTop}>
            <View style={styles.heroTextWrap}>
              <Text style={styles.heroLabel}>{totalDays === 1 ? 'Selected day' : 'Selected dates'}</Text>
              <Text style={styles.heroValue} numberOfLines={1} adjustsFontSizeToFit>{rangeLabel}</Text>
            </View>
            <View style={styles.dayChip}>
              <Text style={styles.dayChipNumber}>{totalDays}</Text>
              <Text style={styles.dayChipLabel}>{totalDays === 1 ? 'day' : 'days'}</Text>
            </View>
          </View>
          <View style={styles.heroHintRow}>
            <View style={styles.heroHintDot} />
            <Text style={styles.heroHint}>{hint}</Text>
          </View>
        </View>

        <View style={styles.calendarCard}>
          <View style={styles.monthHeader}>
            <TouchableOpacity
              style={[styles.monthButton, !canGoBack && styles.monthButtonDisabled]}
              disabled={!canGoBack}
              onPress={() => setMonth((current) => new Date(current.getFullYear(), current.getMonth() - 1, 1))}
              accessibilityRole="button"
              accessibilityLabel="Previous month"
            >
              <Chevron direction="left" small />
            </TouchableOpacity>
            <Text style={styles.monthTitle}>{MONTHS[month.getMonth()]} {month.getFullYear()}</Text>
            <TouchableOpacity
              style={styles.monthButton}
              onPress={() => setMonth((current) => new Date(current.getFullYear(), current.getMonth() + 1, 1))}
              accessibilityRole="button"
              accessibilityLabel="Next month"
            >
              <Chevron direction="right" small />
            </TouchableOpacity>
          </View>

          <View style={styles.weekRow}>
            {WEEKDAYS.map((day, index) => <Text key={`${day}-${index}`} style={styles.weekday}>{day}</Text>)}
          </View>

          <View style={styles.daysGrid}>
            {monthDays.map((value, index) => {
              if (!value) return <View key={`empty-${index}`} style={styles.dayCell} />;
              const disabled = compareDays(value, today) < 0;
              const isStart = value === startDate;
              const isEnd = value === endDate;
              const selected = isStart || isEnd;
              const inRange = isRange && compareDays(value, startDate) > 0 && compareDays(value, endDate) < 0;
              const isToday = value === today;
              return (
                <Pressable
                  key={value}
                  disabled={disabled}
                  onPress={() => selectDay(value)}
                  style={styles.dayCell}
                  accessibilityRole="button"
                  accessibilityLabel={prettyDate(value)}
                  accessibilityState={{ disabled, selected }}
                >
                  {({ pressed }) => (
                    <>
                      {inRange ? <View style={[styles.band, styles.bandFull]} /> : null}
                      {isRange && isStart ? <View style={[styles.band, styles.bandStart]} /> : null}
                      {isRange && isEnd ? <View style={[styles.band, styles.bandEnd]} /> : null}
                      <View
                        style={[
                          styles.dayNumber,
                          isToday && !selected && styles.dayNumberToday,
                          selected && styles.dayNumberSelected,
                          pressed && !disabled && !selected && styles.dayNumberPressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.dayText,
                            disabled && styles.dayTextDisabled,
                            inRange && styles.dayTextInRange,
                            isToday && !selected && styles.dayTextToday,
                            selected && styles.dayTextSelected,
                          ]}
                        >
                          {fromYmd(value).getDate()}
                        </Text>
                      </View>
                    </>
                  )}
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.historyHeader}>
          <Text style={styles.historyTitle}>Your requests</Text>
          {requests.length > 0 ? (
            <View style={styles.historyCountWrap}>
              <Text style={styles.historyCount}>{requests.length}</Text>
            </View>
          ) : null}
        </View>

        {loading ? <ActivityIndicator color="#FFFFFF" style={styles.loader} /> : null}

        {error ? (
          <View style={styles.errorWrap}>
            <Text style={styles.error}>{error}</Text>
            <TouchableOpacity onPress={load} style={styles.retryButton} accessibilityRole="button">
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {!loading && !error && requests.length === 0 ? (
          <View style={styles.emptyWrap}>
            <View style={styles.emptyIcon}>
              <CalendarIcon color={COLORS.textMuted} size={22} />
            </View>
            <Text style={styles.emptyTitle}>No requests yet</Text>
            <Text style={styles.empty}>Pick your dates above and send a request. It will show up here.</Text>
          </View>
        ) : null}

        {requests.map((request) => {
          const statusColor = requestStatusColor(request.status);
          const isVacation = request.type !== 'sick';
          const days = dayCount(request.start_date, request.end_date);
          return (
            <View key={request.id} style={styles.requestRow}>
              <View style={[styles.requestIcon, isVacation && styles.requestIconVacation]}>
                {isVacation
                  ? <SunIcon color="#8ECFE8" size={20} />
                  : <CalendarIcon color="#8ECFE8" size={20} />}
              </View>
              <View style={styles.requestMain}>
                <Text style={styles.requestType}>{isVacation ? 'Vacation' : 'Absence'}</Text>
                <Text style={styles.requestDate}>
                  {request.start_date === request.end_date
                    ? prettyDate(request.start_date)
                    : `${prettyDate(request.start_date)} – ${prettyDate(request.end_date)}`}
                </Text>
                <Text style={styles.requestDays}>{days} {days === 1 ? 'day' : 'days'}</Text>
              </View>
              <View style={[styles.status, { backgroundColor: `${statusColor}26` }]}>
                <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
                <Text style={[styles.statusText, { color: statusColor }]}>{request.status}</Text>
              </View>
            </View>
          );
        })}
      </ScrollView>

      <View style={styles.footer}>
        <TouchableOpacity
          style={[styles.submitButton, saving && styles.submitButtonBusy]}
          disabled={saving}
          onPress={submit}
          activeOpacity={0.85}
          accessibilityRole="button"
        >
          {saving
            ? <ActivityIndicator color="#0D2438" />
            : <Text style={styles.submitText}>Send {kind === 'absence' ? 'absence' : 'vacation'} request</Text>}
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const KIND_TABS: { key: RequestKind; label: string }[] = [
  { key: 'absence', label: 'Absence' },
  { key: 'vacation', label: 'Vacation' },
];

function KindTabs({ kind, onChange }: { kind: RequestKind; onChange: (next: RequestKind) => void }) {
  const [trackWidth, setTrackWidth] = useState(0);
  const position = useRef(new Animated.Value(kind === 'absence' ? 0 : 1)).current;
  const tabWidth = Math.max(0, (trackWidth - TAB_PADDING * 2) / KIND_TABS.length);

  useEffect(() => {
    Animated.timing(position, {
      toValue: kind === 'absence' ? 0 : 1,
      duration: 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [kind, position]);

  const onLayout = (event: LayoutChangeEvent) => setTrackWidth(event.nativeEvent.layout.width);

  return (
    <View style={styles.tabTrack} onLayout={onLayout} accessibilityRole="tablist">
      {tabWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.tabIndicator,
            {
              width: tabWidth,
              transform: [{ translateX: position.interpolate({ inputRange: [0, 1], outputRange: [0, tabWidth] }) }],
            },
          ]}
        />
      ) : null}
      {KIND_TABS.map((tab) => {
        const active = tab.key === kind;
        return (
          <Pressable
            key={tab.key}
            onPress={() => onChange(tab.key)}
            style={styles.tab}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
          >
            {tab.key === 'absence'
              ? <CalendarIcon color={active ? '#FFFFFF' : COLORS.textFaint} size={16} />
              : <SunIcon color={active ? '#FFFFFF' : COLORS.textFaint} size={16} />}
            <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{tab.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function Chevron({ direction, small = false }: { direction: 'left' | 'right'; small?: boolean }) {
  return (
    <Svg width={small ? 18 : 22} height={small ? 18 : 22} viewBox="0 0 24 24">
      <Path
        d={direction === 'left' ? 'M15 19L8 12L15 5' : 'M9 5L16 12L9 19'}
        stroke="#FFFFFF"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </Svg>
  );
}

function CalendarIcon({ color, size = 20 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="3" y="4" width="18" height="18" rx="4" stroke={color} strokeWidth="2" />
      <Path d="M16 2v4M8 2v4M3 10h18" stroke={color} strokeWidth="2" strokeLinecap="round" />
    </Svg>
  );
}

function SunIcon({ color, size = 20 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="12" cy="12" r="4" stroke={color} strokeWidth="2" />
      <Path
        d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },

  header: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 18 },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 18,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontFamily: 'Poppins_900Black', fontSize: 24, lineHeight: 30, color: COLORS.text },
  subtitle: { fontFamily: 'Poppins_400Regular', fontSize: 13, color: COLORS.textMuted, marginTop: -2 },
  content: { paddingHorizontal: 16, paddingBottom: 28 },

  /* Tabs */
  tabTrack: { flexDirection: 'row', backgroundColor: COLORS.surfaceDeep, borderRadius: 999, padding: TAB_PADDING, marginBottom: 16 },
  tabIndicator: {
    position: 'absolute',
    top: TAB_PADDING,
    bottom: TAB_PADDING,
    left: TAB_PADDING,
    backgroundColor: COLORS.accent,
    borderRadius: 999,
    shadowColor: COLORS.accent,
    shadowOpacity: 0.45,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  tab: { flex: 1, height: 44, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  tabLabel: { fontFamily: 'Poppins_800ExtraBold', fontSize: 15, color: COLORS.textFaint },
  tabLabelActive: { color: '#0D2438' },

  /* Hero selection card */
  hero: {
    backgroundColor: COLORS.accent,
    borderRadius: 28,
    padding: 20,
    marginBottom: 16,
    overflow: 'hidden',
    shadowColor: '#0D2438',
    shadowOpacity: 0.25,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 6,
  },
  heroOrbLarge: { position: 'absolute', width: 190, height: 190, borderRadius: 95, right: -60, top: -80, backgroundColor: 'rgba(255,255,255,0.10)' },
  heroOrbSmall: { position: 'absolute', width: 90, height: 90, borderRadius: 45, right: 50, bottom: -48, backgroundColor: 'rgba(255,255,255,0.07)' },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  heroTextWrap: { flex: 1 },
  heroLabel: { fontFamily: 'Poppins_800ExtraBold', fontSize: 12, letterSpacing: 1.2, textTransform: 'uppercase', color: 'rgba(13, 36, 56, 0.72)' },
  heroValue: { fontFamily: 'Poppins_900Black', fontSize: 27, lineHeight: 36, color: '#0D2438', marginTop: 2 },
  dayChip: {
    minWidth: 60,
    alignItems: 'center',
    backgroundColor: 'rgba(13, 36, 56, 0.16)',
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  dayChipNumber: { fontFamily: 'Poppins_900Black', fontSize: 22, lineHeight: 28, color: '#0D2438' },
  dayChipLabel: { fontFamily: 'Poppins_800ExtraBold', fontSize: 11, lineHeight: 14, color: 'rgba(13, 36, 56, 0.75)' },
  heroHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(13, 36, 56, 0.28)',
  },
  heroHintDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#0D2438' },
  heroHint: { flex: 1, fontFamily: 'Poppins_500Medium', fontSize: 13, color: 'rgba(13, 36, 56, 0.88)' },

  /* Calendar */
  calendarCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 28,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  monthHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  monthButton: { width: 40, height: 40, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.07)', alignItems: 'center', justifyContent: 'center' },
  monthButtonDisabled: { opacity: 0.3 },
  monthTitle: { fontFamily: 'Poppins_900Black', fontSize: 18, color: COLORS.text },
  weekRow: { flexDirection: 'row', marginBottom: 6 },
  weekday: { width: '14.2857%', textAlign: 'center', fontFamily: 'Poppins_600SemiBold', fontSize: 12, color: COLORS.textFaint },
  daysGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  dayCell: { width: '14.2857%', height: 44, alignItems: 'center', justifyContent: 'center' },
  band: { position: 'absolute', top: 4, bottom: 4, backgroundColor: COLORS.accentSoft },
  bandFull: { left: 0, right: 0 },
  bandStart: { left: '50%', right: 0 },
  bandEnd: { left: 0, right: '50%' },
  dayNumber: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  dayNumberToday: { borderWidth: 1.5, borderColor: COLORS.accent },
  dayNumberSelected: {
    backgroundColor: COLORS.accent,
    shadowColor: COLORS.accent,
    shadowOpacity: 0.5,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  dayNumberPressed: { backgroundColor: 'rgba(255,255,255,0.10)' },
  dayText: { fontFamily: 'Poppins_500Medium', fontSize: 14, color: COLORS.text },
  dayTextDisabled: { color: COLORS.disabled },
  dayTextInRange: { color: '#D9EEF7' },
  dayTextToday: { fontFamily: 'Poppins_600SemiBold', color: '#8ECFE8' },
  dayTextSelected: { fontFamily: 'Poppins_800ExtraBold', color: '#0D2438' },

  /* History */
  historyHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 28, marginBottom: 12 },
  historyTitle: { fontFamily: 'Poppins_900Black', fontSize: 19, color: COLORS.text },
  historyCountWrap: { minWidth: 24, height: 24, borderRadius: 16, backgroundColor: COLORS.accentSoft, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 7 },
  historyCount: { fontFamily: 'Poppins_800ExtraBold', fontSize: 12, lineHeight: 16, color: '#F5A97F' },
  loader: { marginVertical: 18 },
  errorWrap: { alignItems: 'center', gap: 10, paddingVertical: 12 },
  error: { fontFamily: 'Poppins_500Medium', color: COLORS.text, textAlign: 'center' },
  retryButton: { paddingHorizontal: 18, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.28)' },
  retryText: { fontFamily: 'Poppins_600SemiBold', fontSize: 13, color: COLORS.text },
  emptyWrap: {
    alignItems: 'center',
    paddingVertical: 24,
    paddingHorizontal: 24,
    borderRadius: 24,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(255,255,255,0.20)',
    backgroundColor: 'rgba(255,255,255,0.03)',
  },
  emptyIcon: { width: 46, height: 46, borderRadius: 23, backgroundColor: 'rgba(255,255,255,0.07)', alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  emptyTitle: { fontFamily: 'Poppins_600SemiBold', fontSize: 15, color: COLORS.text, marginBottom: 4 },
  empty: { fontFamily: 'Poppins_400Regular', fontSize: 13, lineHeight: 19, color: COLORS.textMuted, textAlign: 'center' },

  requestRow: {
    backgroundColor: COLORS.surface,
    borderRadius: 22,
    padding: 14,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  requestIcon: { width: 42, height: 42, borderRadius: 13, backgroundColor: COLORS.accentSoft, alignItems: 'center', justifyContent: 'center' },
  requestIconVacation: { backgroundColor: 'rgba(232, 93, 38, 0.34)' },
  requestMain: { flex: 1 },
  requestType: { fontFamily: 'Poppins_600SemiBold', fontSize: 15, color: COLORS.text },
  requestDate: { fontFamily: 'Poppins_400Regular', fontSize: 12.5, color: COLORS.textMuted, marginTop: 1 },
  requestDays: { fontFamily: 'Poppins_500Medium', fontSize: 11.5, color: COLORS.textFaint, marginTop: 1 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { fontFamily: 'Poppins_600SemiBold', fontSize: 12, textTransform: 'capitalize' },

  /* Footer */
  footer: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
    backgroundColor: COLORS.bg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.14)',
  },
  submitButton: {
    height: 58,
    backgroundColor: COLORS.accent,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: COLORS.accent,
    shadowOpacity: 0.45,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 5,
  },
  submitButtonBusy: { opacity: 0.7 },
  submitText: { fontFamily: 'Poppins_800ExtraBold', fontSize: 16, color: '#0D2438' },
});