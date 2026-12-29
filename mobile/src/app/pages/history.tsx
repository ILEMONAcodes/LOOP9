import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import Svg, { Path } from 'react-native-svg';
import { useLocalization } from '../../localization';
import { errorTextFor } from '../../lib/format-error';
import { leaveApi, timeApi, type LeaveRequest, type TimeEntry } from '../../lib/domain-api';

const COLORS = {
  blue: '#E85D26',
  blueSoft: '#FDE9DD',
  blueDark: '#0D2438',
  green: '#1D9E5F',
  greenSoft: '#DCF0E4',
  amber: '#E9B44C',
  amberSoft: '#FDF0D3',
  red: '#C93B3B',
  redSoft: '#FBE3E0',
  background: '#081A2A',
  surface: '#FFF6E9',
  surfaceSubtle: '#FFFAF1',
  modal: '#FFF6E9',
  muted: '#93A7BA',
  lightMuted: '#C9D6E2',
  border: '#EAD9C2',
  text: '#000000',
  secondaryText: '#4D6076',
};

type ViewMode = 'day' | 'week' | 'month' | 'custom';

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const endOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);

const startOfWeek = (date: Date) => {
  const d = startOfDay(date);
  const day = d.getDay();
  const diff = (day + 6) % 7; // Monday is 0
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - diff);
};

const endOfWeek = (date: Date) => {
  const start = startOfWeek(date);
  return new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
};

const startOfMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1);
const endOfMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth() + 1, 1);

function formatDuration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${pad(minutes)}m`;
}

function getISOWeekNumber(d: Date) {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

function calendarDays(month: Date) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const days: (Date | null)[] = Array(offset).fill(null);
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  for (let day = 1; day <= count; day += 1) days.push(new Date(month.getFullYear(), month.getMonth(), day));
  while (days.length % 7) days.push(null);
  return days;
}

export default function HistoryPage() {
  const router = useRouter();
  const { t, locale } = useLocalization();
  const today = useMemo(() => startOfDay(new Date()), []);

  const [mode, setMode] = useState<ViewMode>('day');
  const [referenceDate, setReferenceDate] = useState<Date>(today);
  const [customRange, setCustomRange] = useState<{ start: Date; end: Date }>({
    start: new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6),
    end: today,
  });

  const [calendarMonth, setCalendarMonth] = useState<Date>(today);
  const [calendarVisible, setCalendarVisible] = useState(false);

  // Modal pending custom range selection
  const [pendingStart, setPendingStart] = useState<Date | null>(null);
  const [pendingEnd, setPendingEnd] = useState<Date | null>(null);

  const [entries, setEntries] = useState<TimeEntry[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Compute active date boundaries for fetching
  const { fromDate, toDate } = useMemo(() => {
    if (mode === 'day') {
      return { fromDate: startOfDay(referenceDate), toDate: endOfDay(referenceDate) };
    }
    if (mode === 'week') {
      return { fromDate: startOfWeek(referenceDate), toDate: endOfWeek(referenceDate) };
    }
    if (mode === 'month') {
      return { fromDate: startOfMonth(referenceDate), toDate: endOfMonth(referenceDate) };
    }
    return {
      fromDate: startOfDay(customRange.start),
      toDate: endOfDay(customRange.end),
    };
  }, [mode, referenceDate, customRange]);

  const loadData = useCallback(async (from: Date, to: Date) => {
    setError(null);
    try {
      const years = Array.from(new Set([from.getFullYear(), to.getFullYear()]));
      const [entriesData, ...leavesDataList] = await Promise.all([
        timeApi.getEntries(from.toISOString(), to.toISOString(), 1000),
        ...years.map((y) => leaveApi.list({ year: y, limit: 100 })),
      ]);

      const allLeaves = leavesDataList.flatMap((res) => res.items);
      setEntries(entriesData);
      setLeaves(allLeaves);
    } catch (e) {
      setError(errorTextFor(e, t));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t]);

  useEffect(() => {
    setLoading(true);
    const task = setTimeout(() => {
      void loadData(fromDate, toDate);
    }, 0);
    return () => clearTimeout(task);
  }, [loadData, fromDate, toDate]);

  // Group entries and leaves by day
  const groupedData = useMemo(() => {
    const groups: { [dateStr: string]: { date: Date; entries: TimeEntry[] } } = {};

    for (const entry of entries) {
      const d = new Date(entry.startedAt);
      const dateStr = ymd(d);
      if (!groups[dateStr]) {
        groups[dateStr] = { date: startOfDay(d), entries: [] };
      }
      groups[dateStr].entries.push(entry);
    }

    // Include approved leaves within range
    for (const leave of leaves) {
      if (leave.status !== 'approved') continue;
      const lStart = new Date(leave.start_date);
      const lEnd = new Date(leave.end_date);
      const cur = new Date(Math.max(lStart.getTime(), fromDate.getTime()));
      const maxEnd = new Date(Math.min(lEnd.getTime(), toDate.getTime() - 1));
      while (cur <= maxEnd) {
        const dateStr = ymd(cur);
        if (!groups[dateStr]) {
          groups[dateStr] = { date: startOfDay(cur), entries: [] };
        }
        cur.setDate(cur.getDate() + 1);
      }
    }

    // In single day mode, ensure the day is always in the list
    if (mode === 'day') {
      const dateStr = ymd(referenceDate);
      if (!groups[dateStr]) {
        groups[dateStr] = { date: startOfDay(referenceDate), entries: [] };
      }
    }

    return Object.values(groups)
      .sort((a, b) => b.date.getTime() - a.date.getTime())
      .map((g) => {
        const dateStr = ymd(g.date);
        const leave = leaves.find(
          (l) => l.status === 'approved' && l.start_date <= dateStr && l.end_date >= dateStr,
        );
        const workSec = g.entries
          .filter((e) => e.type === 'work')
          .reduce((sum, e) => sum + Number(e.durationSeconds ?? 0), 0);
        const travelSec = g.entries
          .filter((e) => e.type === 'travel')
          .reduce((sum, e) => sum + Number(e.durationSeconds ?? 0), 0);
        const totalSec = workSec + travelSec;
        const isWeekday = g.date.getDay() !== 0 && g.date.getDay() !== 6;
        const status: 'worked' | 'vacation' | 'absent' | 'weekend' = leave
          ? 'vacation'
          : totalSec > 0
          ? 'worked'
          : isWeekday
          ? 'absent'
          : 'weekend';

        return {
          dateStr,
          date: g.date,
          entries: g.entries,
          workSec,
          travelSec,
          totalSec,
          status,
          leave,
        };
      });
  }, [entries, leaves, fromDate, toDate, mode, referenceDate]);

  // Multi-day Summary KPI calculations
  const stats = useMemo(() => {
    const totalWorkSec = entries
      .filter((e) => e.type === 'work')
      .reduce((sum, e) => sum + Number(e.durationSeconds ?? 0), 0);
    const totalTravelSec = entries
      .filter((e) => e.type === 'travel')
      .reduce((sum, e) => sum + Number(e.durationSeconds ?? 0), 0);
    const totalSec = totalWorkSec + totalTravelSec;

    const workedDaysSet = new Set(
      entries
        .filter((e) => (e.type === 'work' || e.type === 'travel') && Number(e.durationSeconds ?? 0) > 0)
        .map((e) => ymd(new Date(e.startedAt))),
    );
    const activeDaysCount = workedDaysSet.size;

    let vacationDaysCount = 0;
    for (const leave of leaves) {
      if (leave.status !== 'approved') continue;
      const lStart = new Date(leave.start_date);
      const lEnd = new Date(leave.end_date);
      const cur = new Date(Math.max(lStart.getTime(), fromDate.getTime()));
      const maxEnd = new Date(Math.min(lEnd.getTime(), toDate.getTime() - 1));
      while (cur <= maxEnd) {
        if (cur.getDay() !== 0 && cur.getDay() !== 6) {
          vacationDaysCount++;
        }
        cur.setDate(cur.getDate() + 1);
      }
    }

    const dailyAvgSec = activeDaysCount > 0 ? Math.round(totalSec / activeDaysCount) : 0;

    return {
      totalWorkSec,
      totalTravelSec,
      totalSec,
      activeDaysCount,
      vacationDaysCount,
      dailyAvgSec,
    };
  }, [entries, leaves, fromDate, toDate]);

  // Labels for the header navigation
  const rangeLabel = useMemo(() => {
    if (mode === 'day') {
      return referenceDate.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    }
    if (mode === 'week') {
      const start = startOfWeek(referenceDate);
      const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
      const startStr = start.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
      const endStr = end.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
      const weekNum = getISOWeekNumber(start);
      return `${startStr} – ${endStr} (${t('history.weekLabel', { week: weekNum })})`;
    }
    if (mode === 'month') {
      return referenceDate.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
    }
    const sStr = customRange.start.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
    const eStr = customRange.end.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
    return `${sStr} – ${eStr}`;
  }, [mode, referenceDate, customRange, locale, t]);

  // Can navigate forward check
  const canGoForward = useMemo(() => {
    if (mode === 'day') return referenceDate < today;
    if (mode === 'week') return startOfWeek(referenceDate) < startOfWeek(today);
    if (mode === 'month') return startOfMonth(referenceDate) < startOfMonth(today);
    return false;
  }, [mode, referenceDate, today]);

  const stepPeriod = (dir: -1 | 1) => {
    if (dir === 1 && !canGoForward) return;
    if (mode === 'day') {
      setReferenceDate((d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + dir));
    } else if (mode === 'week') {
      setReferenceDate((d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + dir * 7));
    } else if (mode === 'month') {
      setReferenceDate((d) => new Date(d.getFullYear(), d.getMonth() + dir, 1));
    }
  };

  const openCalendar = () => {
    if (mode === 'custom') {
      setPendingStart(customRange.start);
      setPendingEnd(customRange.end);
      setCalendarMonth(customRange.end);
    } else {
      setCalendarMonth(referenceDate);
    }
    setCalendarVisible(true);
  };

  const goCalendarMonth = (amount: number) => {
    setCalendarMonth((month) => {
      const nextMonth = new Date(month.getFullYear(), month.getMonth() + amount, 1);
      const currentMonth = new Date(today.getFullYear(), today.getMonth(), 1);
      return nextMonth > currentMonth ? currentMonth : nextMonth;
    });
  };

  const handleDaySelect = (day: Date) => {
    if (day > today) return;

    if (mode === 'day') {
      setReferenceDate(startOfDay(day));
      setCalendarVisible(false);
    } else if (mode === 'week') {
      setReferenceDate(startOfWeek(day));
      setCalendarVisible(false);
    } else if (mode === 'month') {
      setReferenceDate(startOfMonth(day));
      setCalendarVisible(false);
    } else {
      // Custom range selection
      if (!pendingStart || (pendingStart && pendingEnd)) {
        setPendingStart(day);
        setPendingEnd(null);
      } else {
        if (day < pendingStart) {
          setPendingStart(day);
          setPendingEnd(null);
        } else {
          setPendingEnd(day);
        }
      }
    }
  };

  const applyCustomRange = () => {
    if (!pendingStart) return;
    const finalEnd = pendingEnd ?? pendingStart;
    setCustomRange({ start: pendingStart, end: finalEnd });
    setCalendarVisible(false);
  };

  const setPresetRange = (preset: 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth' | 'last30Days') => {
    let s: Date;
    let e: Date;

    if (preset === 'thisWeek') {
      s = startOfWeek(today);
      e = today;
    } else if (preset === 'lastWeek') {
      const prevWeekDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 7);
      s = startOfWeek(prevWeekDate);
      e = new Date(s.getFullYear(), s.getMonth(), s.getDate() + 6);
    } else if (preset === 'thisMonth') {
      s = startOfMonth(today);
      e = today;
    } else if (preset === 'lastMonth') {
      const lastMonthDate = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      s = startOfMonth(lastMonthDate);
      e = new Date(today.getFullYear(), today.getMonth(), 0);
    } else {
      s = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29);
      e = today;
    }

    setPendingStart(s);
    setPendingEnd(e);
    setCalendarMonth(e);
  };

  // Single-day status fallback
  const singleDayData = groupedData[0];
  const singleDayStatus = singleDayData?.status ?? 'absent';
  const singleDayWorkSec = singleDayData?.totalSec ?? 0;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar style="light" />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => router.back()}
          accessibilityLabel={t('history.back')}
        >
          <Svg width={20} height={20} viewBox="0 0 24 24">
            <Path d="M15 19L8 12L15 5" stroke={COLORS.text} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </TouchableOpacity>
        <Text style={styles.title}>{t('history.title')}</Text>
        <TouchableOpacity
          style={styles.filterButton}
          onPress={openCalendar}
          accessibilityLabel={t('history.filter')}
        >
          <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
            <Path d="M4 6h16M7 12h10M10 18h4" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
          </Svg>
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadData(fromDate, toDate);
            }}
            tintColor={COLORS.blue}
          />
        }
      >
        {/* Mode Selector Segmented Tabs */}
        <View style={styles.modeContainer}>
          {(['day', 'week', 'month', 'custom'] as ViewMode[]).map((m) => {
            const active = mode === m;
            return (
              <TouchableOpacity
                key={m}
                style={[styles.modeTab, active && styles.modeTabActive]}
                onPress={() => {
                  setMode(m);
                  if (m === 'custom' && !customRange) {
                    setCustomRange({
                      start: new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6),
                      end: today,
                    });
                  }
                }}
                activeOpacity={0.8}
              >
                <Text style={[styles.modeTabText, active && styles.modeTabTextActive]}>
                  {t(`history.modes.${m}`)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Range Navigation Bar */}
        <View style={styles.navBar}>
          {mode !== 'custom' ? (
            <TouchableOpacity
              style={styles.navArrow}
              onPress={() => stepPeriod(-1)}
              activeOpacity={0.7}
            >
              <Text style={styles.navArrowText}>‹</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 36 }} />
          )}

          <TouchableOpacity
            style={styles.navCenter}
            onPress={openCalendar}
            activeOpacity={0.85}
          >
            <Text style={styles.navLabel}>{rangeLabel}</Text>
            <Text style={styles.navChevron}>⌄</Text>
          </TouchableOpacity>

          {mode !== 'custom' ? (
            <TouchableOpacity
              style={[styles.navArrow, !canGoForward && styles.navArrowDisabled]}
              onPress={() => stepPeriod(1)}
              disabled={!canGoForward}
              activeOpacity={0.7}
            >
              <Text style={[styles.navArrowText, !canGoForward && styles.navArrowTextDisabled]}>›</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 36 }} />
          )}
        </View>

        {loading ? <ActivityIndicator color={COLORS.blue} style={styles.loader} /> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {/* Summary Card */}
        {!loading && !error ? (
          mode === 'day' ? (
            /* Single Day Summary */
            <View style={styles.summaryCard}>
              <View
                style={[
                  styles.statusIcon,
                  singleDayStatus === 'worked'
                    ? styles.workedIcon
                    : singleDayStatus === 'vacation'
                    ? styles.vacationIcon
                    : styles.absentIcon,
                ]}
              >
                <Text style={styles.statusIconText}>
                  {singleDayStatus === 'worked' ? '✓' : singleDayStatus === 'vacation' ? '◆' : '!'}
                </Text>
              </View>
              <View style={styles.summaryText}>
                <Text style={styles.summaryLabel}>{t(`history.status.${singleDayStatus}`)}</Text>
                <Text style={styles.summaryHint}>{t(`history.statusHint.${singleDayStatus}`)}</Text>
              </View>
              <View style={styles.timeBlock}>
                <Text style={styles.timeValue}>
                  {singleDayStatus === 'worked' ? formatDuration(singleDayWorkSec) : '—'}
                </Text>
                <Text style={styles.timeLabel}>{t('history.workTime')}</Text>
              </View>
            </View>
          ) : (
            /* Multi-Day Timeframe KPI Card */
            <View style={styles.timeframeCard}>
              <View style={styles.timeframeHeader}>
                <View>
                  <Text style={styles.timeframeEyebrow}>{t('history.totalWork')}</Text>
                  <Text style={styles.timeframeBigVal}>{formatDuration(stats.totalSec)}</Text>
                </View>
                <View style={styles.badgeDays}>
                  <Text style={styles.badgeDaysText}>
                    {stats.activeDaysCount} {t('history.daysWorked')}
                  </Text>
                </View>
              </View>

              <View style={styles.statsGrid}>
                <View style={styles.statCol}>
                  <Text style={styles.statLabel}>{t('history.workDuration')}</Text>
                  <Text style={styles.statValue}>{formatDuration(stats.totalWorkSec)}</Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statCol}>
                  <Text style={styles.statLabel}>{t('history.travelDuration')}</Text>
                  <Text style={styles.statValue}>{formatDuration(stats.totalTravelSec)}</Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statCol}>
                  <Text style={styles.statLabel}>{t('history.dailyAverage')}</Text>
                  <Text style={styles.statValue}>{formatDuration(stats.dailyAvgSec)}</Text>
                </View>
                {stats.vacationDaysCount > 0 ? (
                  <>
                    <View style={styles.statDivider} />
                    <View style={styles.statCol}>
                      <Text style={styles.statLabel}>{t('history.vacationDays')}</Text>
                      <Text style={[styles.statValue, { color: COLORS.blue }]}>{stats.vacationDaysCount} d</Text>
                    </View>
                  </>
                ) : null}
              </View>
            </View>
          )
        ) : null}

        {/* Activity Details Feed */}
        {!loading && !error ? (
          mode === 'day' ? (
            /* Day View Details */
            singleDayStatus === 'worked' && singleDayData && singleDayData.entries.length > 0 ? (
              <View style={styles.detailCard}>
                <Text style={styles.cardTitle}>{t('history.details')}</Text>
                {singleDayData.entries
                  .filter((entry) => entry.type === 'work' || entry.type === 'travel')
                  .map((entry) => (
                    <View key={entry.id} style={styles.entryRow}>
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <View style={styles.entryTypeRow}>
                          <View
                            style={[
                              styles.entryTypePill,
                              entry.type === 'travel' ? styles.travelPill : styles.workPill,
                            ]}
                          >
                            <Text
                              style={[
                                styles.entryTypePillText,
                                entry.type === 'travel' ? styles.travelPillText : styles.workPillText,
                              ]}
                            >
                              {entry.type === 'travel' ? t('history.travel') : t('history.work')}
                            </Text>
                          </View>
                          {entry.projectName ? (
                            <Text style={styles.projectNameText} numberOfLines={1}>
                              {entry.projectName}
                            </Text>
                          ) : null}
                        </View>
                        <Text style={styles.entryTime}>
                          {new Date(entry.startedAt).toLocaleTimeString(locale, {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          –{' '}
                          {entry.endedAt
                            ? new Date(entry.endedAt).toLocaleTimeString(locale, {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : t('history.inProgress')}
                        </Text>
                      </View>
                      <Text style={styles.entryDuration}>
                        {formatDuration(Number(entry.durationSeconds ?? 0))}
                      </Text>
                    </View>
                  ))}
              </View>
            ) : singleDayStatus === 'vacation' ? (
              <View style={styles.infoCard}>
                <Text style={styles.infoCardTitle}>{t('history.status.vacation')}</Text>
                <Text style={styles.infoCardDesc}>{t('history.statusHint.vacation')}</Text>
              </View>
            ) : (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyCardText}>{t('history.noActivitiesDay')}</Text>
              </View>
            )
          ) : (
            /* Multi-Day Feed (Grouped by Day) */
            groupedData.filter((g) => g.totalSec > 0 || g.leave).length > 0 ? (
              <View style={{ marginTop: 14 }}>
                {groupedData
                  .filter((g) => g.totalSec > 0 || g.leave)
                  .map((group) => {
                    const dayTitle = group.date.toLocaleDateString(locale, {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                    });
                    const isWorked = group.status === 'worked';
                    const isVacation = group.status === 'vacation';

                    return (
                      <View key={group.dateStr} style={styles.groupCard}>
                        {/* Day Card Header */}
                        <View style={styles.groupHeader}>
                          <View style={styles.groupTitleWrap}>
                            <View
                              style={[
                                styles.groupDot,
                                isWorked
                                  ? styles.workDot
                                  : isVacation
                                  ? styles.vacationDot
                                  : styles.absentDot,
                              ]}
                            />
                            <Text style={styles.groupDayTitle}>{dayTitle}</Text>
                            <View
                              style={[
                                styles.groupBadge,
                                isWorked
                                  ? styles.groupBadgeWorked
                                  : isVacation
                                  ? styles.groupBadgeVacation
                                  : styles.groupBadgeAbsent,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.groupBadgeText,
                                  isWorked
                                    ? styles.groupBadgeTextWorked
                                    : isVacation
                                    ? styles.groupBadgeTextVacation
                                    : styles.groupBadgeTextAbsent,
                                ]}
                              >
                                {t(`history.status.${group.status}`)}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.groupTotalTime}>
                            {group.totalSec > 0 ? formatDuration(group.totalSec) : '—'}
                          </Text>
                        </View>

                        {/* Leave Notice */}
                        {group.leave ? (
                          <View style={styles.groupLeaveNotice}>
                            <Text style={styles.groupLeaveText}>
                              {t('history.status.vacation')} ({group.leave.type})
                            </Text>
                          </View>
                        ) : null}

                        {/* Activities for the day */}
                        {group.entries
                          .filter((e) => e.type === 'work' || e.type === 'travel')
                          .map((entry) => (
                            <View key={entry.id} style={styles.entryRow}>
                              <View style={{ flex: 1, marginRight: 8 }}>
                                <View style={styles.entryTypeRow}>
                                  <View
                                    style={[
                                      styles.entryTypePill,
                                      entry.type === 'travel' ? styles.travelPill : styles.workPill,
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.entryTypePillText,
                                        entry.type === 'travel' ? styles.travelPillText : styles.workPillText,
                                      ]}
                                    >
                                      {entry.type === 'travel' ? t('history.travel') : t('history.work')}
                                    </Text>
                                  </View>
                                  {entry.projectName ? (
                                    <Text style={styles.projectNameText} numberOfLines={1}>
                                      {entry.projectName}
                                    </Text>
                                  ) : null}
                                </View>
                                <Text style={styles.entryTime}>
                                  {new Date(entry.startedAt).toLocaleTimeString(locale, {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}{' '}
                                  –{' '}
                                  {entry.endedAt
                                    ? new Date(entry.endedAt).toLocaleTimeString(locale, {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })
                                    : t('history.inProgress')}
                                </Text>
                              </View>
                              <Text style={styles.entryDuration}>
                                {formatDuration(Number(entry.durationSeconds ?? 0))}
                              </Text>
                            </View>
                          ))}
                      </View>
                    );
                  })}
              </View>
            ) : (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyCardText}>{t('history.noActivities')}</Text>
              </View>
            )
          )
        ) : null}

        {/* Legend */}
        <View style={styles.legend}>
          <View style={styles.legendItem}>
            <View style={[styles.dot, styles.workDot]} />
            <Text style={styles.legendText}>{t('history.status.worked')}</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.dot, styles.vacationDot]} />
            <Text style={styles.legendText}>{t('history.status.vacation')}</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.dot, styles.absentDot]} />
            <Text style={styles.legendText}>{t('history.status.absent')}</Text>
          </View>
        </View>
      </ScrollView>

      {/* Interactive Calendar & Range Picker Modal */}
      <Modal
        visible={calendarVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setCalendarVisible(false)}
      >
        <Pressable style={styles.modalOverlay} onPress={() => setCalendarVisible(false)}>
          <Pressable style={styles.calendarCard} onPress={(event) => event.stopPropagation()}>
            <View style={styles.calendarHeader}>
              <Text style={styles.calendarTitle}>
                {mode === 'custom' ? t('history.selectRange') : t('history.chooseDate')}
              </Text>
              <TouchableOpacity onPress={() => setCalendarVisible(false)}>
                <Text style={styles.close}>×</Text>
              </TouchableOpacity>
            </View>

            {/* Quick Presets for Custom mode */}
            {mode === 'custom' ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ flexGrow: 0, flexShrink: 0 }}
                contentContainerStyle={styles.presetsRow}
              >
                {(['thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'last30Days'] as const).map((p) => (
                  <TouchableOpacity
                    key={p}
                    style={styles.presetChip}
                    onPress={() => setPresetRange(p)}
                  >
                    <Text style={styles.presetChipText}>{t(`history.presets.${p}`)}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : null}

            {/* Month Switcher */}
            <View style={styles.monthRow}>
              <TouchableOpacity onPress={() => goCalendarMonth(-1)} style={styles.monthArrow}>
                <Text style={styles.monthArrowText}>‹</Text>
              </TouchableOpacity>
              <Text style={styles.monthLabel}>
                {calendarMonth.toLocaleDateString(locale, { month: 'long', year: 'numeric' })}
              </Text>
              <TouchableOpacity
                onPress={() => goCalendarMonth(1)}
                disabled={
                  calendarMonth.getFullYear() === today.getFullYear() &&
                  calendarMonth.getMonth() === today.getMonth()
                }
                style={[
                  styles.monthArrow,
                  calendarMonth.getFullYear() === today.getFullYear() &&
                    calendarMonth.getMonth() === today.getMonth() &&
                    styles.disabledMonthArrow,
                ]}
              >
                <Text style={styles.monthArrowText}>›</Text>
              </TouchableOpacity>
            </View>

            {/* Weekday headers */}
            <View style={styles.weekRow}>
              {[
                t('history.mon'),
                t('history.tue'),
                t('history.wed'),
                t('history.thu'),
                t('history.fri'),
                t('history.sat'),
                t('history.sun'),
              ].map((day, index) => (
                <Text key={`${day}-${index}`} style={styles.weekDay}>
                  {day}
                </Text>
              ))}
            </View>

            {/* Days Grid */}
            <View style={styles.grid}>
              {calendarDays(calendarMonth).map((day, index) => {
                if (!day) {
                  return <View key={`empty-${index}`} style={styles.dayContainer} />;
                }

                const isFuture = day > today;
                const dayYmd = ymd(day);

                let isSelected = false;
                let isInRange = false;
                let isStart = false;
                let isEnd = false;

                if (mode === 'day') {
                  isSelected = dayYmd === ymd(referenceDate);
                } else if (mode === 'week') {
                  const weekStart = startOfWeek(referenceDate);
                  const weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 6);
                  isSelected = day >= weekStart && day <= weekEnd;
                } else if (mode === 'month') {
                  isSelected =
                    day.getFullYear() === referenceDate.getFullYear() &&
                    day.getMonth() === referenceDate.getMonth();
                } else {
                  // Custom range
                  isStart = !!pendingStart && dayYmd === ymd(pendingStart);
                  isEnd = !!pendingEnd && dayYmd === ymd(pendingEnd);
                  isInRange =
                    !!pendingStart &&
                    !!pendingEnd &&
                    day > pendingStart &&
                    day < pendingEnd;
                  isSelected = isStart || isEnd;
                }

                return (
                  <View
                    key={dayYmd}
                    style={[
                      styles.dayContainer,
                      isInRange && styles.dayInRangeBg,
                      isStart && pendingEnd && styles.dayRangeStartBg,
                      isEnd && pendingStart && styles.dayRangeEndBg,
                    ]}
                  >
                    <TouchableOpacity
                      disabled={isFuture}
                      onPress={() => handleDaySelect(day)}
                      style={[
                        styles.dayButton,
                        isSelected && styles.selectedDayButton,
                        isFuture && styles.disabledDay,
                      ]}
                    >
                      <Text
                        style={[
                          styles.dayText,
                          isSelected && styles.selectedDayText,
                          isFuture && styles.disabledDayText,
                        ]}
                      >
                        {day.getDate()}
                      </Text>
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>

            {/* Footer Actions */}
            {mode === 'custom' ? (
              <View style={styles.customModalFooter}>
                <TouchableOpacity
                  style={styles.modalSecondaryBtn}
                  onPress={() => {
                    setPendingStart(null);
                    setPendingEnd(null);
                  }}
                >
                  <Text style={styles.modalSecondaryBtnText}>{t('history.reset')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalPrimaryBtn, !pendingStart && styles.modalPrimaryBtnDisabled]}
                  onPress={applyCustomRange}
                  disabled={!pendingStart}
                >
                  <Text style={styles.modalPrimaryBtnText}>{t('history.apply')}</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.todayButton}
                onPress={() => handleDaySelect(today)}
              >
                <Text style={styles.todayText}>{t('history.today')}</Text>
              </TouchableOpacity>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: {
    height: 72,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backButton: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterButton: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: COLORS.blue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { color: '#FFF', fontFamily: 'Poppins_900Black', fontSize: 20 },
  content: { padding: 16, paddingBottom: 40 },

  /* Mode Segmented Bar */
  modeContainer: {
    flexDirection: 'row',
    backgroundColor: '#0D2438',
    borderRadius: 18,
    padding: 4,
    marginBottom: 14,
  },
  modeTab: {
    flex: 1,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
  },
  modeTabActive: {
    backgroundColor: COLORS.blue,
  },
  modeTabText: {
    color: COLORS.muted,
    fontFamily: 'Poppins_500Medium',
    fontSize: 13,
  },
  modeTabTextActive: {
    color: '#0D2438',
    fontFamily: 'Poppins_800ExtraBold',
  },

  /* Range Navigator Bar */
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 10,
    marginBottom: 14,
  },
  navArrow: {
    width: 36,
    height: 36,
    borderRadius: 14,
    backgroundColor: '#FAF3E7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  navArrowDisabled: {
    opacity: 0.35,
  },
  navArrowText: {
    fontSize: 22,
    lineHeight: 24,
    color: COLORS.blue,
    fontFamily: 'Poppins_600SemiBold',
  },
  navArrowTextDisabled: {
    color: COLORS.muted,
  },
  navCenter: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  navLabel: {
    color: COLORS.text,
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 14,
    textAlign: 'center',
  },
  navChevron: {
    color: COLORS.secondaryText,
    fontSize: 18,
    marginLeft: 6,
  },

  loader: { marginTop: 24 },
  error: {
    color: '#FFD9D2',
    textAlign: 'center',
    fontFamily: 'Poppins_400Regular',
    marginTop: 18,
  },

  /* Single Day Summary Card */
  summaryCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 24,
    padding: 18,
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#0D2438',
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 3,
  },
  statusIcon: {
    width: 46,
    height: 46,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  workedIcon: { backgroundColor: COLORS.green },
  vacationIcon: { backgroundColor: COLORS.blue },
  absentIcon: { backgroundColor: COLORS.red },
  statusIconText: {
    fontSize: 21,
    fontFamily: 'Poppins_800ExtraBold',
    color: '#FFF6E9',
  },
  summaryText: { flex: 1, marginLeft: 12 },
  summaryLabel: { color: COLORS.text, fontFamily: 'Poppins_600SemiBold', fontSize: 16 },
  summaryHint: {
    color: COLORS.secondaryText,
    fontFamily: 'Poppins_400Regular',
    fontSize: 11,
    marginTop: 2,
  },
  timeBlock: { alignItems: 'flex-end' },
  timeValue: { color: COLORS.blue, fontFamily: 'Poppins_800ExtraBold', fontSize: 18 },
  timeLabel: { color: COLORS.secondaryText, fontFamily: 'Poppins_400Regular', fontSize: 10 },

  /* Timeframe Summary KPI Card */
  timeframeCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 24,
    padding: 18,
    shadowColor: '#0D2438',
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 3,
  },
  timeframeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  timeframeEyebrow: {
    color: COLORS.secondaryText,
    fontFamily: 'Poppins_500Medium',
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  timeframeBigVal: {
    color: COLORS.blue,
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 26,
    marginTop: 2,
  },
  badgeDays: {
    backgroundColor: COLORS.blueSoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
  },
  badgeDaysText: {
    color: COLORS.blue,
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 12,
  },
  statsGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFAF1',
    borderRadius: 18,
    paddingVertical: 12,
    paddingHorizontal: 8,
  },
  statCol: {
    flex: 1,
    alignItems: 'center',
  },
  statDivider: {
    width: 1,
    height: 24,
    backgroundColor: COLORS.border,
  },
  statLabel: {
    color: COLORS.secondaryText,
    fontFamily: 'Poppins_400Regular',
    fontSize: 10,
  },
  statValue: {
    color: COLORS.text,
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
    marginTop: 2,
  },

  /* Day Single Detail Card */
  detailCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 22,
    padding: 16,
    marginTop: 14,
  },
  cardTitle: {
    color: COLORS.text,
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 15,
    marginBottom: 8,
  },
  infoCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 22,
    padding: 18,
    marginTop: 14,
    alignItems: 'center',
  },
  infoCardTitle: {
    color: COLORS.blue,
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 16,
  },
  infoCardDesc: {
    color: COLORS.secondaryText,
    fontFamily: 'Poppins_400Regular',
    fontSize: 12,
    marginTop: 4,
    textAlign: 'center',
  },
  emptyCard: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 20,
    padding: 24,
    marginTop: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyCardText: {
    color: COLORS.lightMuted,
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    textAlign: 'center',
  },

  /* Multi-Day Group Cards */
  groupCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 22,
    padding: 16,
    marginBottom: 12,
  },
  groupHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#FAF3E7',
  },
  groupTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  groupDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 8,
  },
  groupDayTitle: {
    color: COLORS.text,
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 14,
  },
  groupBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    marginLeft: 8,
  },
  groupBadgeWorked: { backgroundColor: COLORS.greenSoft },
  groupBadgeVacation: { backgroundColor: COLORS.blueSoft },
  groupBadgeAbsent: { backgroundColor: COLORS.redSoft },
  groupBadgeText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 10,
  },
  groupBadgeTextWorked: { color: '#0A5C37' },
  groupBadgeTextVacation: { color: COLORS.blue },
  groupBadgeTextAbsent: { color: COLORS.red },
  groupTotalTime: {
    color: COLORS.blue,
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 14,
  },
  groupLeaveNotice: {
    backgroundColor: COLORS.blueSoft,
    padding: 10,
    borderRadius: 14,
    marginTop: 10,
  },
  groupLeaveText: {
    color: COLORS.blue,
    fontFamily: 'Poppins_500Medium',
    fontSize: 12,
  },

  /* Entry Row */
  entryRow: {
    paddingVertical: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#FAF3E7',
  },
  entryTypeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
  },
  entryTypePill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
    marginRight: 6,
  },
  workPill: { backgroundColor: '#EAD9C2' },
  travelPill: { backgroundColor: COLORS.amberSoft },
  entryTypePillText: {
    fontSize: 10,
    fontFamily: 'Poppins_600SemiBold',
  },
  workPillText: { color: '#16334D' },
  travelPillText: { color: '#B97A14' },
  projectNameText: {
    color: COLORS.text,
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
    flexShrink: 1,
  },
  entryTime: {
    color: COLORS.secondaryText,
    fontFamily: 'Poppins_400Regular',
    fontSize: 11,
    marginTop: 2,
  },
  entryDuration: {
    color: COLORS.blue,
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
  },

  /* Legend */
  legend: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 24,
    paddingHorizontal: 8,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4, marginRight: 6 },
  workDot: { backgroundColor: COLORS.green },
  vacationDot: { backgroundColor: COLORS.blue },
  absentDot: { backgroundColor: COLORS.red },
  legendText: {
    color: COLORS.lightMuted,
    fontFamily: 'Poppins_400Regular',
    fontSize: 11,
  },

  /* Modal */
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(8, 26, 42, 0.72)',
    justifyContent: 'center',
    padding: 16,
  },
  calendarCard: {
    backgroundColor: COLORS.modal,
    borderRadius: 28,
    padding: 18,
    maxHeight: '90%',
  },
  calendarHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  calendarTitle: {
    color: '#0D2438',
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 17,
  },
  close: {
    color: COLORS.secondaryText,
    fontSize: 26,
    lineHeight: 26,
  },

  /* Presets in Modal */
  presetsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 8,
  },
  presetChip: {
    backgroundColor: COLORS.surface,
    height: 32,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  presetChipText: {
    color: COLORS.blue,
    fontFamily: 'Poppins_500Medium',
    fontSize: 12,
  },

  monthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    marginBottom: 12,
  },
  monthLabel: {
    color: COLORS.blue,
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 16,
  },
  monthArrow: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledMonthArrow: { opacity: 0.35 },
  monthArrowText: {
    fontSize: 20,
    lineHeight: 22,
    color: COLORS.blue,
  },

  weekRow: { flexDirection: 'row', marginBottom: 6 },
  weekDay: {
    width: '14.285%',
    textAlign: 'center',
    color: COLORS.muted,
    fontFamily: 'Poppins_500Medium',
    fontSize: 10,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  dayContainer: {
    width: '14.285%',
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayButton: {
    width: 36,
    height: 36,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedDayButton: {
    backgroundColor: COLORS.blue,
  },
  dayText: {
    color: '#0D2438',
    fontFamily: 'Poppins_500Medium',
    fontSize: 13,
  },
  selectedDayText: {
    color: '#FFF',
    fontFamily: 'Poppins_600SemiBold',
  },
  disabledDay: { opacity: 0.35 },
  disabledDayText: { color: COLORS.muted },

  /* Range selection ribbons */
  dayInRangeBg: {
    backgroundColor: '#D9EEF7',
  },
  dayRangeStartBg: {
    backgroundColor: '#D9EEF7',
    borderTopLeftRadius: 18,
    borderBottomLeftRadius: 18,
  },
  dayRangeEndBg: {
    backgroundColor: '#D9EEF7',
    borderTopRightRadius: 18,
    borderBottomRightRadius: 18,
  },

  customModalFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    gap: 12,
  },
  modalSecondaryBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  modalSecondaryBtnText: {
    color: COLORS.secondaryText,
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
  },
  modalPrimaryBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: COLORS.blue,
    alignItems: 'center',
  },
  modalPrimaryBtnDisabled: {
    opacity: 0.5,
  },
  modalPrimaryBtnText: {
    color: '#FFF6E9',
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
  },

  todayButton: { alignItems: 'center', paddingTop: 16 },
  todayText: {
    color: COLORS.blue,
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
  },
});
