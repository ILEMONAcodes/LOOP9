import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import * as Location from 'expo-location';
import * as WebBrowser from 'expo-web-browser';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { useLocalization } from '../../localization';
import { errorMessageForCode, errorTextFor, ERROR_ALERT_TITLE_KEY } from '../../lib/format-error';
import { RoadIcon } from '../../components/TabSvgIcons';
import { TimeStateResult, timeApi } from '../../lib/domain-api';
import { extractErrorCode } from '../../lib/api';
import type { ProjectOption } from '../../lib/domain-api';
import { EmptyState } from '../../components/EmptyState';
import { LoopMark } from '../../components/LoopMark';
import { colors, stateColors } from '../../theme';

type ShiftTarget = 'working' | 'driving' | 'break' | 'stopped';
type RingMode = 'working' | 'driving' | 'break' | 'off';

const TICK_MS = 1000;

// Shift-state colours (theme.stateColors): working green, driving sky,
// break mustard, stopped navy. Order matters: interpolation indexes.
const MODE_INDEX: Record<RingMode, number> = { off: 0, working: 1, driving: 2, break: 3 };
const MODE_COLOR: Record<RingMode, string> = {
  off: colors.navyRaised,
  working: stateColors.working.dot,
  driving: stateColors.driving.dot,
  break: stateColors.break.dot,
};
const MODE_PILL: Record<RingMode, { fill: string; onFill: string }> = {
  off: { fill: colors.navyRaised, onFill: colors.cream },
  working: stateColors.working,
  driving: stateColors.driving,
  break: stateColors.break,
};

/** Local midnight (not UTC midnight) so "today" matches the user's actual day. */
const localMidnightIso = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
};

const hhmmss = (totalSeconds: number) => {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(sec)}`;
};


/* ------------------------------------------------------------------ */
/* Animated ring                                                       */
/* ------------------------------------------------------------------ */
function Ring({
  index,
  diameter,
  thickness,
  mode,
}: {
  index: number;
  diameter: number;
  thickness: number;
  mode: RingMode;
}) {
  const pulse = useSharedValue(0);
  const colorIdx = useSharedValue(MODE_INDEX[mode]);

  useEffect(() => {
    colorIdx.value = withTiming(MODE_INDEX[mode], { duration: 450 });
    cancelAnimation(pulse);
    if (mode === 'off') {
      pulse.value = withTiming(0, { duration: 350 });
    } else {
      // Running: lively pulse. Break: slower, calmer pulse.
      const duration = mode === 'break' ? 1800 : 900;
      pulse.value = 0;
      pulse.value = withDelay(
        index * 220,
        withRepeat(withTiming(1, { duration, easing: Easing.inOut(Easing.ease) }), -1, true),
      );
    }
  }, [mode, index, pulse, colorIdx]);

  const style = useAnimatedStyle(() => ({
    borderColor: interpolateColor(
      colorIdx.value,
      [0, 1, 2, 3],
      [MODE_COLOR.off, MODE_COLOR.working, MODE_COLOR.driving, MODE_COLOR.break],
    ),
    opacity: 0.8 + pulse.value * 0.2,
    transform: [{ scale: 1 + pulse.value * 0.05 }],
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          width: diameter,
          height: diameter,
          borderRadius: diameter / 2,
          borderWidth: thickness,
        },
        style,
      ]}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Clock button (big circle)                                           */
/* ------------------------------------------------------------------ */
function ClockButton({
  size,
  mode,
  disabled,
  onPress,
  accessibilityLabel,
}: {
  size: number;
  mode: RingMode;
  disabled: boolean;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const press = useSharedValue(1);
  const pressStyle = useAnimatedStyle(() => ({ transform: [{ scale: press.value }] }));
  const thickness = size * 0.06;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      // Reanimated shared values are intentionally mutated by press handlers.
      // eslint-disable-next-line react-hooks/immutability
      onPressIn={() => (press.value = withSpring(0.96))}
      // eslint-disable-next-line react-hooks/immutability
      onPressOut={() => (press.value = withSpring(1))}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
    >
      <Animated.View
        style={[
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: colors.navy,
            borderWidth: 4,
            borderColor: colors.orange,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: disabled ? 0.7 : 1,
          },
          pressStyle,
        ]}
      >
        <Ring index={0} diameter={size * 0.82} thickness={thickness} mode={mode} />
        <Ring index={1} diameter={size * 0.62} thickness={thickness} mode={mode} />
        <Ring index={2} diameter={size * 0.42} thickness={thickness} mode={mode} />
        <LoopMark size={size * 0.34} reversed />
      </Animated.View>
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Screen                                                              */
/* ------------------------------------------------------------------ */
export default function StartScreen() {
  const router = useRouter();
  const { t } = useLocalization();
  const { width, height } = useWindowDimensions();
  // The bottom action rows appear while clocked in. Keep the clock and its
  // hint inside the space left between the header and those rows.
  const circleSize = Math.min(width - 40, 300, Math.max(180, height - 410));

  const [stateResult, setStateResult] = useState<TimeStateResult | null>(null);
  const [syncedAt, setSyncedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [completedToday, setCompletedToday] = useState<number | null>(null);
  const [travelPickerOpen, setTravelPickerOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [transacting, setTransacting] = useState(false);
  const [openingMap, setOpeningMap] = useState(false);

  const loadState = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setErrorText(null);
      try {
        const [state, projectOptions, completed] = await Promise.all([
          timeApi.state(),
          timeApi.projects().catch(() => [] as ProjectOption[]),
          (async () => {
            const list = await timeApi.summarizeToday(localMidnightIso());
            // The API returns camelCase fields. The running segment is added
            // live below from the state endpoint.
            return (list as { type?: string; durationSeconds?: number | null }[])
              .filter((r) => r.type === 'work' || r.type === 'travel')
              .reduce((sum, r) => sum + (r.durationSeconds ?? 0), 0);
          })().catch(() => null),
        ]);
        setProjects(Array.isArray(projectOptions) ? projectOptions : []);
        setStateResult(state);
        setSyncedAt(Date.now());
        setNow(Date.now());
        setCompletedToday(completed as number | null);
      } catch (e) {
        setErrorText(errorTextFor(e, t));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [t],
  );

  useFocusEffect(
    useCallback(() => {
      loadState();
    }, [loadState]),
  );

  const shiftState = stateResult?.state ?? 'idle';
  const baseElapsed = useMemo(
    () => (typeof stateResult?.elapsed_seconds === 'number' ? stateResult.elapsed_seconds : 0),
    [stateResult?.elapsed_seconds],
  );
  const running = shiftState === 'working' || shiftState === 'driving' || shiftState === 'break';
  const countsAsWork = shiftState === 'working' || shiftState === 'driving';

  // Wall-clock anchored ticking: stays accurate even if the app was backgrounded.
  useEffect(() => {
    if (!running) return;
    // The interval is the external clock source for this live display.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [running]);

  const sinceSync = running ? Math.max(0, Math.floor((now - syncedAt) / 1000)) : 0;
  const sessionElapsed = baseElapsed + sinceSync;
  // Total for today = finished entries + the running work/travel segment (breaks excluded).
  const todayTotal = (completedToday ?? 0) + (countsAsWork ? sessionElapsed : 0);

  const ringMode: RingMode = !running ? 'off' : shiftState === 'break' ? 'break' : shiftState === 'driving' ? 'driving' : 'working';

  const fail = (e: unknown) => {
    const info = extractErrorCode(e);
    Alert.alert(t(ERROR_ALERT_TITLE_KEY), errorMessageForCode(info.code, t) ?? info.message ?? String(e));
  };

  const transition = useCallback(
    async (toState: ShiftTarget, projectId?: string) => {
      const previousState = stateResult;
      const previousCompletedToday = completedToday;
      const optimisticNow = Date.now();

      // Reflect the action immediately so the screen feels responsive while
      // the request is in flight. A failed request restores the prior state.
      if (toState === 'stopped') {
        setCompletedToday((previousCompletedToday ?? 0) + sessionElapsed);
      }
      setStateResult((prev) => ({
        ...(prev ?? {}),
        state: toState,
        elapsed_seconds: 0,
      } as TimeStateResult));
      setSyncedAt(optimisticNow);
      setNow(optimisticNow);
      setTransacting(true);
      try {
        const result = await timeApi.transitions({ toState, projectId });
        const newState = (result as TimeStateResult).state ?? toState;
        setStateResult((prev) => ({ ...(prev ?? {}), ...result, state: newState } as TimeStateResult));
        setSyncedAt(Date.now());
        setNow(Date.now());
        // Refresh totals in the background so the finished segment is counted.
        loadState(true);
      } catch (e) {
        setStateResult(previousState);
        setCompletedToday(previousCompletedToday);
        setSyncedAt(Date.now());
        setNow(Date.now());
        fail(e);
      } finally {
        setTransacting(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [completedToday, fail, loadState, sessionElapsed, stateResult, t],
  );

  /* ----- Circle: clock in / clock out only ----- */
  const confirmClockOut = () => {
    Alert.alert(t('start.clockOutConfirm.title'), t('start.clockOutConfirm.message'), [
      { text: t('start.clockOutConfirm.cancel'), style: 'cancel' },
      {
        text: t('start.actions.clockOut'),
        style: 'destructive',
        onPress: () => transition('stopped'),
      },
    ]);
  };

  const onCirclePress = () => {
    if (transacting || loading) return;
    if (running) confirmClockOut();
    else transition('working');
  };

  /* ----- Buttons under the circle (back to work / arrive on site) ----- */
  const targets: { label: string; to: ShiftTarget; project?: boolean }[] =
    shiftState === 'break'
      ? [{ label: t('start.actions.backToWork'), to: 'working' }]
      : shiftState === 'driving'
        ? [{ label: t('start.actions.startWork'), to: 'working', project: true }]
        : [];

  const openProjectPicker = (target: ShiftTarget) => {
    if (target !== 'driving' && target !== 'working') {
      transition(target);
      return;
    }
    if (!projects.length) {
      transition(target);
      return;
    }
    setTravelPickerOpen(true);
  };

  /* ----- Open map application ----- */
  const openMapApp = async () => {
    if (openingMap) return;
    setOpeningMap(true);
    try {
      let coords: { latitude: number; longitude: number } | null = null;
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        let granted = perm.status === 'granted';
        if (!granted && perm.canAskAgain) {
          const req = await Location.requestForegroundPermissionsAsync();
          granted = req.status === 'granted';
        }
        if (granted) {
          const last = await Location.getLastKnownPositionAsync();
          if (last?.coords) {
            coords = last.coords;
          } else {
            const current = await Promise.race([
              Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
            ]);
            if (current && 'coords' in current) {
              coords = current.coords;
            }
          }
        }
      } catch {
        // Fall back to opening maps without preset coordinates
      }

      const mapUrl = Platform.select({
        ios: coords ? `maps:0,0?q=${coords.latitude},${coords.longitude}` : 'maps:',
        android: coords ? `geo:0,0?q=${coords.latitude},${coords.longitude}` : 'geo:0,0',
        default: coords
          ? `https://www.google.com/maps/search/?api=1&query=${coords.latitude},${coords.longitude}`
          : 'https://www.google.com/maps',
      });

      try {
        await Linking.openURL(mapUrl);
      } catch {
        const webFallback = coords
          ? `https://www.google.com/maps/search/?api=1&query=${coords.latitude},${coords.longitude}`
          : 'https://www.google.com/maps';
        await WebBrowser.openBrowserAsync(webFallback).catch(() => {
          Linking.openURL(webFallback).catch(() => {});
        });
      }
    } finally {
      setOpeningMap(false);
    }
  };

  /* ----- Labels ----- */
  const stateLabel = loading
    ? ''
    : t(
        shiftState === 'working'
          ? 'start.state.working'
          : shiftState === 'driving'
            ? 'start.state.driving'
            : shiftState === 'break'
              ? 'start.state.break'
              : shiftState === 'stopped'
                ? 'start.state.stopped'
                : 'start.state.idle',
      );
  const circleHint = running ? t('start.tapToClockOut') : t('start.tapToClockIn');

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar style="light" />

      {/* Header: live daily total + current session */}
      <View style={styles.header}>
        <Text style={styles.secondaryTime} testID="today-worked">
          {hhmmss(todayTotal)}
        </Text>
        <Text style={styles.secondaryLabel}>{t('start.todayTotal')}</Text>

        <View style={styles.primaryTimeCard}>
          <Text style={styles.primaryTimeLabel}>{t('start.currentSession')}</Text>
          <Text style={styles.primaryTimeText}>{loading ? '…' : hhmmss(running ? sessionElapsed : 0)}</Text>
        </View>

        {!loading ? (
          <View style={[styles.stateChip, { backgroundColor: MODE_PILL[ringMode].fill }]}>
            <View style={[styles.stateDot, { backgroundColor: MODE_PILL[ringMode].onFill }]} />
            <Text style={[styles.stateHint, { color: MODE_PILL[ringMode].onFill }]}>{stateLabel}</Text>
          </View>
        ) : null}
        {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}
      </View>

      {/* Center: clock in / out circle */}
      <View style={styles.contentArea}>
        <ClockButton
          size={circleSize}
          mode={ringMode}
          disabled={transacting || loading}
          onPress={onCirclePress}
          accessibilityLabel={circleHint}
        />
        <View style={styles.hintRow}>
          {loading || transacting ? (
            <ActivityIndicator size="small" color="#E85D26" style={{ marginRight: 8 }} />
          ) : null}
          <Text style={styles.circleHint}>{circleHint}</Text>
        </View>
      </View>

      {/* Transition buttons (back to work / start work) */}
      {targets.length > 0 ? (
        <View style={[styles.bottomBar, styles.transBar]}>
          {targets.map((action) => (
            <TouchableOpacity
              key={action.to}
              style={[styles.actionButton, styles.textActionButton, { backgroundColor: stateColors.working.fill }]}
              activeOpacity={0.8}
              disabled={transacting}
              onPress={() => (action.project ? openProjectPicker(action.to) : transition(action.to))}
            >
              <Text style={[styles.actionButtonText, { color: colors.cream }]} numberOfLines={1} adjustsFontSizeToFit>
                {action.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      {/* Bottom action row */}
      <View style={styles.bottomBar}>
        <TouchableOpacity
          style={[styles.actionButton, styles.leaveActionButton, { backgroundColor: stateColors.leave.fill }]}
          activeOpacity={0.8}
          onPress={() => router.push('/pages/leave' as any)}
        >
          <Text style={styles.actionButtonText} numberOfLines={1} adjustsFontSizeToFit>
            {t('start.leave')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.actionButton, styles.iconButton, { backgroundColor: colors.sky }]}
          activeOpacity={0.8}
          onPress={openMapApp}
          disabled={openingMap}
          accessibilityRole="button"
          accessibilityLabel={t('start.location.open')}
        >
          {openingMap ? (
            <ActivityIndicator size="small" color={colors.navy} />
          ) : (
            <RoadIcon size={24} color={colors.navy} />
          )}
        </TouchableOpacity>

      </View>

      {/* Project picker (driving requires a project) */}
      <Modal
        visible={travelPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setTravelPickerOpen(false)}
      >
        <View style={styles.pickerBackdrop}>
          <View style={styles.pickerCard}>
            <Text style={styles.pickerTitle}>{t('start.actions.pickProject')}</Text>
            {projects.length === 0 ? (
              <EmptyState icon="project" title={t('start.actions.noProjects')} style={{ paddingVertical: 18 }} />
            ) : (
              projects.map((p) => (
                <TouchableOpacity
                  key={p.id}
                  style={styles.pickerRow}
                  onPress={() => {
                    setTravelPickerOpen(false);
                    const target = shiftState === 'driving' ? 'working' : 'driving';
                    transition(target, p.id);
                  }}
                >
                  <Text style={styles.pickerRowText}>{p.name}</Text>
                  <Text style={styles.pickerRowCode}>{p.code}</Text>
                </TouchableOpacity>
              ))
            )}
            <TouchableOpacity style={styles.pickerCancel} onPress={() => setTravelPickerOpen(false)}>
              <Text style={styles.pickerCancelText}>✕</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#081A2A',
    justifyContent: 'space-between',
  },
  header: {
    alignItems: 'center',
    paddingTop: 16,
    paddingHorizontal: 16,
  },
  secondaryTime: {
    fontFamily: 'Poppins_900Black',
    fontSize: 38,
    color: '#FFF6E9',
    letterSpacing: 0.5,
  },
  secondaryLabel: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 11,
    letterSpacing: 1.6,
    textTransform: 'uppercase',
    color: '#93A7BA',
    marginTop: 2,
    marginBottom: 14,
  },
  primaryTimeCard: {
    backgroundColor: '#FFF6E9',
    borderRadius: 28,
    paddingHorizontal: 42,
    paddingVertical: 12,
    minWidth: 190,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 4,
  },
  primaryTimeLabel: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 10,
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    color: '#4D6076',
  },
  primaryTimeText: {
    fontFamily: 'Poppins_900Black',
    fontSize: 38,
    color: '#0D2438',
    letterSpacing: -0.5,
    lineHeight: 46,
    textAlign: 'center',
  },
  stateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 7,
  },
  stateDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  stateHint: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 12,
    color: '#C9D6E2',
    letterSpacing: 1.5,
    textTransform: 'uppercase',
  },
  errorText: {
    marginTop: 6,
    fontFamily: 'Poppins_500Medium',
    fontSize: 13,
    color: '#FFD9D2',
    textAlign: 'center',
  },
  contentArea: {
    flex: 1,
    minHeight: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  hintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 16,
    minHeight: 24,
  },
  circleHint: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 15,
    color: '#C9D6E2',
  },
  transBar: {
    marginBottom: 12,
    flexWrap: 'wrap',
    rowGap: 10,
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 16,
    gap: 12,
  },
  actionButton: {
    height: 58,
    backgroundColor: '#FFF6E9',
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  textActionButton: {
    flex: 1,
    paddingHorizontal: 8,
  },
  leaveActionButton: {
    flex: 1,
    paddingHorizontal: 8,
  },
  iconButton: {
    width: 54,
  },
  actionButtonText: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 15,
    color: '#0D2438',
    textAlign: 'center',
  },
  pickerBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(8, 26, 42, 0.72)',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  pickerCard: {
    backgroundColor: '#FFF6E9',
    borderRadius: 28,
    padding: 20,
  },
  pickerTitle: {
    fontFamily: 'Poppins_900Black',
    fontSize: 18,
    color: '#0D2438',
    marginBottom: 12,
    textAlign: 'center',
  },
  pickerRow: {
    backgroundColor: '#F3E8D5',
    borderRadius: 999,
    height: 52,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  pickerRowText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    color: '#0D2438',
    flex: 1,
  },
  pickerRowCode: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
    color: colors.orangeDeep,
  },
  pickerCancel: {
    alignItems: 'center',
    paddingVertical: 10,
  },
  pickerCancelText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 16,
    color: '#4D6076',
  },
});
