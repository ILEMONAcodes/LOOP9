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
import { LeaveRequest, leaveApi } from '../../lib/domain-api';
import { extractErrorCode } from '../../lib/api';
import { EmptyState } from '../../components/EmptyState';

const STATUS_COLORS: Record<LeaveRequest['status'], string> = {
  approved: '#10B981',
  pending: '#F59E0B',
  rejected: '#B91C1C',
  cancelled: '#94A3B8',
};

const ddmmYYYY = (iso: string) => {
  const [y, m, d] = iso.split('T')[0].split('-');
  return y && m && d ? `${d}.${m}.${y}` : iso;
};

function toYmd(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function SickDaysPage() {
  const router = useRouter();
  const { t } = useLocalization();

  const [sickRecords, setSickRecords] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [modalVisible, setModalVisible] = useState(false);
  const [startDate, setStartDate] = useState(new Date());
  const [endDate, setEndDate] = useState(new Date());
  const [showStart, setShowStart] = useState(false);
  const [showEnd, setShowEnd] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const handleCloseModal = useCallback(() => {
    setModalVisible(false);
    setShowStart(false);
    setShowEnd(false);
    setReason('');
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const page = await leaveApi.list({
        type: 'sick',
        year: new Date().getFullYear(),
        limit: 100,
      });
      setSickRecords(page.items.filter((r) => r.type === 'sick'));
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

  const handleSaveSickLeave = async () => {
    setSaving(true);
    try {
      const startYmd = toYmd(startDate);
      const endYmd = toYmd(endDate);
      await leaveApi.create({
        type: 'sick',
        startDate: startYmd,
        endDate: endYmd,
        firstDayPart: 'full',
        lastDayPart: 'full',
        reason: reason.trim() || undefined,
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

      {/* Top Header Row with Black Rounded Back Button */}
      <View style={styles.headerRow}>
        <TouchableOpacity
          style={styles.backButton}
          activeOpacity={0.8}
          onPress={() => router.back()}
          accessibilityLabel="Back"
        >
          <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
            <Path
              d="M15 19L8 12L15 5"
              stroke="#FFFFFF"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </TouchableOpacity>

        {/* Add record + submit mirroring the vacation screen */}
        <TouchableOpacity
          style={styles.addButton}
          activeOpacity={0.8}
          onPress={() => setModalVisible(true)}
          accessibilityLabel={t('sickDays.newSickLeave')}
        >
          <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
            <Path d="M12 5V19M5 12H19" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </TouchableOpacity>
      </View>

      {/* Main Content Area */}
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
        {loading ? <ActivityIndicator size="small" color="#FFFFFF" style={{ marginTop: 16 }} /> : null}
        {loadError ? <Text style={styles.loadError}>{loadError}</Text> : null}
        {!loading && !loadError && !sickRecords.length ? (
          <EmptyState
            icon="calendar"
            title={t('sickDays.emptyTitle')}
            subtitle={t('sickDays.emptySubtitle')}
          />
        ) : null}
        {sickRecords.map((r) => {
          const color = STATUS_COLORS[r.status] ?? STATUS_COLORS.pending;
          const statusLabel = t(`sickDays.status.${r.status}`);
          return (
            <View key={r.id} style={styles.whiteCard}>
              {/* Start Date Pill */}
              <View style={styles.datePill}>
                <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                  <Rect x="3" y="4" width="18" height="17" rx="3" stroke="#000000" strokeWidth="2" />
                  <Line x1="16" y1="2" x2="16" y2="6" stroke="#000000" strokeWidth="2" strokeLinecap="round" />
                  <Line x1="8" y1="2" x2="8" y2="6" stroke="#000000" strokeWidth="2" strokeLinecap="round" />
                  <Line x1="3" y1="9" x2="21" y2="9" stroke="#000000" strokeWidth="2" />
                </Svg>
                <Text style={styles.datePillText}>{ddmmYYYY(r.start_date)}</Text>
              </View>

              {/* End Date Pill */}
              <View style={styles.datePill}>
                <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                  <Rect x="3" y="4" width="18" height="17" rx="3" stroke="#000000" strokeWidth="2" />
                  <Line x1="16" y1="2" x2="16" y2="6" stroke="#000000" strokeWidth="2" strokeLinecap="round" />
                  <Line x1="8" y1="2" x2="8" y2="6" stroke="#000000" strokeWidth="2" strokeLinecap="round" />
                  <Line x1="3" y1="9" x2="21" y2="9" stroke="#000000" strokeWidth="2" />
                </Svg>
                <Text style={styles.datePillText}>{ddmmYYYY(r.end_date)}</Text>
              </View>

              {/* Status Badge Footer (label ALWAYS next to the dot) */}
              <View style={styles.cardFooter}>
                <View style={[styles.statusBadge, { backgroundColor: `${color}1A` }]}>
                  <View style={[styles.statusDot, { backgroundColor: color }]} />
                  <Text style={[styles.statusBadgeText, { color }]}>{statusLabel}</Text>
                </View>
                {r.days_requested ? (
                  <Text style={styles.daysRequestedText}>
                    {Number(r.days_requested)}{' '}
                    {Number(r.days_requested) === 1 ? t('sickDays.unitDay') : t('sickDays.unitDays')}
                  </Text>
                ) : null}
              </View>
            </View>
          );
        })}
      </ScrollView>

      {/* Date Edit / Add Modal Dialog */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={handleCloseModal}
      >
        <TouchableWithoutFeedback onPress={handleCloseModal}>
          <View style={styles.modalOverlay}>
            <TouchableWithoutFeedback onPress={() => {}}>
              <View style={styles.modalCard}>
                {/* Close Button top-right */}
                <TouchableOpacity
                  style={styles.modalCloseButton}
                  onPress={handleCloseModal}
                  activeOpacity={0.7}
                  accessibilityLabel={t('sickDays.close')}
                >
                  <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                    <Path
                      d="M18 6L6 18M6 6L18 18"
                      stroke="#FFFFFF"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </Svg>
                </TouchableOpacity>

                {/* Form Fields: von / bis */}
                <View style={styles.formContainer}>
                  {/* Field 1: von */}
                  <View style={styles.modalFieldGroup}>
                    <Text style={styles.modalFieldLabel}>{t('sickDays.from')}</Text>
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

                  {/* Field 2: bis */}
                  <View style={styles.modalFieldGroup}>
                    <Text style={styles.modalFieldLabel}>{t('sickDays.to')}</Text>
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

                  {/* Optional note */}
                  <View style={styles.modalFieldGroup}>
                    <Text style={styles.modalFieldLabel}>{t('sickDays.reason')}</Text>
                    <TextInput
                      style={styles.modalTextInput}
                      value={reason}
                      onChangeText={setReason}
                      multiline
                      maxLength={500}
                      placeholder={t('sickDays.reason')}
                      placeholderTextColor="#94A3B8"
                    />
                  </View>

                  {/* Blue Submit Checkmark Button */}
                  <TouchableOpacity
                    style={styles.modalSubmitButton}
                    activeOpacity={0.85}
                    onPress={handleSaveSickLeave}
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

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#283544',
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
  headerRow: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 24,
    flexDirection: "row",
    justifyContent: "space-between"
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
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
  contentContainer: {
    paddingHorizontal: 16,
    paddingBottom: 32,
  },
  whiteCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 14,
    flexDirection: 'row',
    gap: 12,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 3,
    marginBottom: 16,
  },
  datePill: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#E8ECF9', // Soft light lavender-blue pill
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 8,
  },
  datePillText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    color: '#000000',
    letterSpacing: -0.2,
  },

  /* Modal Styling */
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
  modalTextInput: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: 'Poppins_400Regular',
    fontSize: 14,
    color: '#0F172A',
    textAlignVertical: 'top',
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
