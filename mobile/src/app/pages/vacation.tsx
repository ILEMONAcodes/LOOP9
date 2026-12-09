import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Modal,
  ScrollView,
  TouchableWithoutFeedback,
  RefreshControl,
  ActivityIndicator,
  Alert,
  TextInput,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import Svg, { Path, Rect, Line } from 'react-native-svg';
import { useLocalization } from '../../localization';
import { errorMessageForCode, errorTextFor, ERROR_ALERT_TITLE_KEY } from '../../lib/format-error';
import { LeaveRequest, LeaveBalance, leaveApi } from '../../lib/domain-api';
import { extractErrorCode } from '../../lib/api';
import { EmptyState } from '../../components/EmptyState';

/**
 * plan.md decision 6 — status colors: approved=green, pending=amber,
 * rejected=red, cancelled=grey. A text label is ALWAYS rendered next to the pill.
 */
const STATUS_STYLE: Record<LeaveRequest['status'], { bg: string; dot: string; label: string }> = {
  approved: { bg: '#10B981', dot: '#10B981', label: 'vacation.status.approved' },
  pending: { bg: '#F59E0B', dot: '#F59E0B', label: 'vacation.status.pending' },
  rejected: { bg: '#EF4444', dot: '#EF4444', label: 'vacation.status.rejected' },
  cancelled: { bg: '#94A3B8', dot: '#94A3B8', label: 'vacation.status.cancelled' },
};

const ddmmYYYY = (iso: string) => {
  if (!iso) return '';
  // Handles 'YYYY-MM-DD', 'YYYY-MM-DDTHH:mm:ss.sssZ', etc.
  const datePart = iso.includes('T') ? iso.split('T')[0] : iso;
  const parts = datePart.split('-');
  if (parts.length >= 3) {
    const [y, m, d] = parts;
    return `${d.padStart(2, '0')}.${m.padStart(2, '0')}.${y}`;
  }
  return iso;
};

export default function VacationPage() {
  const router = useRouter();
  const { t } = useLocalization();

  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [balances, setBalances] = useState<{ entitled: number | null; remaining: number | null }>({
    entitled: null,
    remaining: null,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [modalVisible, setModalVisible] = useState(false);
  const [startDate, setStartDate] = useState(new Date());
  const [endDate, setEndDate] = useState(new Date());
  const [showStart, setShowStart] = useState(false);
  const [showEnd, setShowEnd] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const year = new Date().getFullYear();
      const [page, balanceRows] = await Promise.all([
        leaveApi.list({ type: 'vacation', year, limit: 100 }),
        leaveApi.balances().catch(() => [] as LeaveBalance[]),
      ]);
      setRequests(page.items.filter((r) => r.type === 'vacation'));
      const vacationRow = balanceRows.find(
        (b) => b.type === 'vacation' && Number(b.year) === year,
      );
      if (vacationRow) {
        const entitled = Number(vacationRow.entitledDays ?? vacationRow.entitled_days ?? 0);
        const used = Number(vacationRow.usedDays ?? vacationRow.used_days ?? 0);
        const reserved = Number(vacationRow.reservedDays ?? vacationRow.reserved_days ?? 0);
        const remaining = vacationRow.availableDays != null
          ? Number(vacationRow.availableDays)
          : entitled - used - reserved;
        setBalances({ entitled, remaining });
      } else {
        setBalances({ entitled: null, remaining: null });
      }
    } catch (e) {
      setLoadError(errorTextFor(e, t));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useFocusEffect(
    React.useCallback(() => {
      load();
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

  const handleSaveVacation = async () => {
    setSaving(true);
    try {
      const startYmd = toYmd(startDate);
      const endYmd = toYmd(endDate);
      await leaveApi.create({
        type: 'vacation',
        startDate: startYmd,
        endDate: endYmd,
        firstDayPart: 'full',
        lastDayPart: 'full',
        reason: undefined,
      });
      setModalVisible(false);
      await load();
    } catch (e) {
      const info = extractErrorCode(e);
      Alert.alert(t(ERROR_ALERT_TITLE_KEY), errorMessageForCode(info.code, t) ?? info.message ?? String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar style="light" />

      {/* Top Navigation Row */}
      <View style={styles.headerRow}>
        <TouchableOpacity style={styles.backButton} activeOpacity={0.8} onPress={() => router.back()}>
          <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
            <Path
              d="M15 19L8 12L15 5"
              stroke="#000000"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.addButton}
          activeOpacity={0.8}
          onPress={() => setModalVisible(true)}
          accessibilityLabel={t('vacation.confirm')}
        >
          <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
            <Path d="M12 5V19M5 12H19" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </TouchableOpacity>
      </View>

      {balances.entitled !== null ? (
        <Text style={styles.balanceText}>
          {t('vacation.balance')}: {balances.remaining} / {balances.entitled}
        </Text>
      ) : null}

      {/* Vacation Feed Content */}
      <ScrollView
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#FFFFFF"
            progressBackgroundColor="#283544"
            colors={["#FFFFFF"]}
          />
        }
      >
        <View style={styles.columnsHeaderRow}>
          <Text style={styles.columnHeaderText}>{t('vacation.from')}</Text>
          <Text style={styles.columnHeaderText}>{t('vacation.to')}</Text>
        </View>

        {loading ? <ActivityIndicator size="small" color="#FFFFFF" style={{ marginTop: 16 }} /> : null}
        {loadError ? <Text style={styles.loadError}>{loadError}</Text> : null}
        {!loading && !loadError && !requests.length ? (
          <EmptyState
            icon="calendar"
            title={t('vacation.emptyTitle')}
            subtitle={t('vacation.emptySubtitle')}
          />
        ) : null}

        <View style={styles.vacationList}>
          {requests.map((r) => {
            const css = STATUS_STYLE[r.status] ?? STATUS_STYLE.pending;
            const statusLabel = t(css.label);
            return (
              <View key={r.id} style={styles.requestCard}>
                <View style={styles.datePairRow}>
                  {/* Start Date Pill */}
                  <View style={styles.datePill}>
                    <CalendarGlyph color="#475569" />
                    <Text style={styles.datePillText} numberOfLines={1}>
                      {ddmmYYYY(r.start_date)}
                    </Text>
                  </View>

                  {/* End Date Pill */}
                  <View style={styles.datePill}>
                    <CalendarGlyph color="#475569" />
                    <Text style={styles.datePillText} numberOfLines={1}>
                      {ddmmYYYY(r.end_date)}
                    </Text>
                  </View>
                </View>

                {/* Status Badge Footer */}
                <View style={styles.cardFooter}>
                  <View style={[styles.statusBadge, { backgroundColor: `${css.bg}1A` }]}>
                    <View style={[styles.statusDot, { backgroundColor: css.dot }]} />
                    <Text style={[styles.statusBadgeText, { color: css.bg }]}>
                      {statusLabel}
                    </Text>
                  </View>
                  {r.days_requested ? (
                    <Text style={styles.daysRequestedText}>
                      {Number(r.days_requested)} {Number(r.days_requested) === 1 ? 'day' : 'days'}
                    </Text>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      </ScrollView>

      {/* Add Vacation Modal Dialog (date pickers wired) */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <TouchableWithoutFeedback onPress={() => setModalVisible(false)}>
          <View style={styles.modalOverlay}>
            <TouchableWithoutFeedback onPress={() => {}}>
              <View style={styles.modalCard}>
                <TouchableOpacity
                  style={styles.modalCloseButton}
                  onPress={() => setModalVisible(false)}
                  activeOpacity={0.7}
                >
                  <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                    <Path d="M18 6L6 18M6 6L18 18" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                  </Svg>
                </TouchableOpacity>

                <View style={styles.formContainer}>
                  <View style={styles.modalFieldGroup}>
                    <Text style={styles.modalFieldLabel}>{t('vacation.from')}</Text>
                    <TouchableOpacity
                      style={styles.modalDateSelector}
                      activeOpacity={0.8}
                      onPress={() => setShowStart(true)}
                    >
                      <View style={styles.modalDateLeft}>
                        <Text style={styles.modalDateText}>{ddmmYYYY(toYmd(startDate))}</Text>
                      </View>
                      <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                        <Path d="M6 9L12 15L18 9" stroke="#33363F" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                      </Svg>
                    </TouchableOpacity>
                  </View>

                  <View style={styles.modalFieldGroup}>
                    <Text style={styles.modalFieldLabel}>{t('vacation.to')}</Text>
                    <TouchableOpacity
                      style={styles.modalDateSelector}
                      activeOpacity={0.8}
                      onPress={() => setShowEnd(true)}
                    >
                      <View style={styles.modalDateLeft}>
                        <Text style={styles.modalDateText}>{ddmmYYYY(toYmd(endDate))}</Text>
                      </View>
                      <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                        <Path d="M6 9L12 15L18 9" stroke="#33363F" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                      </Svg>
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity
                    style={styles.modalSubmitButton}
                    activeOpacity={0.85}
                    onPress={handleSaveVacation}
                    disabled={saving}
                  >
                    {saving ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
                        <Path d="M5 13L9 17L19 7" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                      </Svg>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>

        {showStart ? (
          <DateTimePicker
            value={startDate}
            mode="date"
            minimumDate={new Date()}
            onChange={(event, date) => {
              setShowStart(false);
              if (date) {
                setStartDate(date);
                if (date > endDate) setEndDate(date);
              }
            }}
          />
        ) : null}
        {showEnd ? (
          <DateTimePicker
            value={endDate}
            mode="date"
            minimumDate={startDate}
            onChange={(event, date) => {
              setShowEnd(false);
              if (date) setEndDate(date);
            }}
          />
        ) : null}
      </Modal>
    </SafeAreaView>
  );
}

const CalendarGlyph = ({ color = '#FFFFFF' }: { color?: string }) => (
  <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
    <Rect x="3" y="4" width="18" height="17" rx="3" stroke={color} strokeWidth="2" />
    <Line x1="16" y1="2" x2="16" y2="6" stroke={color} strokeWidth="2" strokeLinecap="round" />
    <Line x1="8" y1="2" x2="8" y2="6" stroke={color} strokeWidth="2" strokeLinecap="round" />
    <Line x1="3" y1="9" x2="21" y2="9" stroke={color} strokeWidth="2" />
  </Svg>
);

function toYmd(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#283544',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 12,
  },
  balanceText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
    color: '#CBD5E1',
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  addButton: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#4A6DE8',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 4,
  },
  contentContainer: {
    paddingHorizontal: 16,
    paddingBottom: 32,
  },
  columnsHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    marginBottom: 10,
  },
  columnHeaderText: {
    flex: 1,
    fontFamily: 'Poppins_400Regular',
    fontSize: 16,
    color: '#CBD5E1',
  },
  loadError: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 13,
    color: '#FFD9D9',
    textAlign: 'center',
    marginTop: 12,
  },
  emptyText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 14,
    color: '#9AA4AE',
    textAlign: 'center',
    marginTop: 24,
  },
  vacationList: {
    gap: 12,
  },
  requestCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
    gap: 10,
  },
  datePairRow: {
    flexDirection: 'row',
    gap: 10,
  },
  datePill: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 8,
  },
  datePillText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 13.5,
    color: '#0F172A',
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    paddingTop: 2,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusBadgeText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 12,
    letterSpacing: 0.1,
  },
  daysRequestedText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 12,
    color: '#64748B',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(20, 26, 35, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#F1F4F9',
    borderRadius: 24,
    padding: 20,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 16,
    elevation: 10,
  },
  modalCloseButton: {
    alignSelf: 'flex-end',
    width: 38,
    height: 38,
    backgroundColor: '#000000',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  formContainer: {
    gap: 14,
  },
  modalFieldGroup: {
    gap: 6,
  },
  modalFieldLabel: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    color: '#000000',
  },
  modalDateSelector: {
    backgroundColor: '#E8ECF9',
    borderRadius: 14,
    height: 52,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalDateLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  modalDateText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    color: '#000000',
  },
  dayPartRow: {
    flexDirection: 'row',
    gap: 8,
  },
  dayPartBtn: {
    flex: 1,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    height: 44,
  },
  dayPartBtnActive: {
    backgroundColor: '#4269E1',
  },
  dayPartText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 13,
    color: '#1E293B',
  },
  dayPartTextActive: {
    color: '#FFFFFF',
  },
  modalSubmitButton: {
    backgroundColor: '#4361EE',
    borderRadius: 14,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
    shadowColor: '#4361EE',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 4,
  },
});
