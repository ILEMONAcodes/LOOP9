import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import Svg, { Path, Circle, Rect, Line } from 'react-native-svg';
import { useLocalization } from '../../localization';
import { errorMessageForCode, ERROR_ALERT_TITLE_KEY } from '../../lib/format-error';
import { useAuth } from '../../context/AuthContext';
import { authApi, extractErrorCode } from '../../lib/api';
import { isExpectedAvatarError, pickAvatarImage, type PickedAvatar } from '../../lib/avatar';
import { mediaApi } from '../../lib/chat-api';
import { employeeStatusPill } from '../../lib/account-status';
import { timeApi } from '../../lib/domain-api';
import { UserAvatar } from '../../components/UserAvatar';

const COLORS = {
  blue: '#E85D26',
  blueDark: '#0D2438',
  blueSoft: '#FDE9DD',
  purple: '#1D6F9F',
  purpleSoft: '#E3F2F9',
  amber: '#B97A14',
  amberSoft: '#FDF0D3',
  green: '#0E7C4A',
  greenSoft: '#DCF0E4',
  slate: '#43566A',
  slateSoft: '#FAF3E7',
  background: '#081A2A',
  surface: '#FFF6E9',
  border: '#EAD9C2',
  text: '#0D2438',
  textSecondary: '#4D6076',
  muted: '#8296AB',
  danger: '#C93B3B',
};

type EditableField = 'firstName' | 'lastName' | 'phone' | 'address' | 'bankAccountHolder' | 'bankIban' | 'bankBic';

export default function ProfileDetailPage() {
  const router = useRouter();
  const { t } = useLocalization();
  const { me, refreshMe } = useAuth();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Partial<Record<EditableField, string>>>({});
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [shiftState, setShiftState] = useState<string>('idle');

  const loadShiftState = useCallback(async () => {
    try {
      const res = await timeApi.state();
      setShiftState(res?.state ?? 'idle');
    } catch {
      setShiftState('idle');
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadShiftState();
      refreshMe();
    }, [loadShiftState, refreshMe]),
  );

  const startEditing = () => {
    setDraft({
      firstName: me?.firstName ?? '',
      lastName: me?.lastName ?? '',
      phone: me?.phone ?? '',
      bankAccountHolder: me?.bankAccountHolder ?? '',
      bankIban: me?.bankIban ?? '',
      bankBic: me?.bankBic ?? '',
    });
    setEditing(true);
  };

  const cancelEditing = () => {
    setDraft({});
    setEditing(false);
  };

  /** Same avatar flow as the profile tab; shown as a tap-to-change when editing. */
  const changeAvatar = async (picked: PickedAvatar) => {
    setAvatarBusy(true);
    try {
      const attachment = await mediaApi.uploadProfileAvatar(picked.uri, {
        width: picked.width,
        height: picked.height,
      });
      await authApi.updateMe({ avatarId: attachment.id });
      await refreshMe();
    } catch (e) {
      Alert.alert(t(ERROR_ALERT_TITLE_KEY), errorMessageForCode(extractErrorCode(e).code, t) ?? String(e));
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleAvatarPress = async (): Promise<void> => {
    if (!editing || avatarBusy) return;
    let picked;
    try {
      picked = await pickAvatarImage();
    } catch (e) {
      if (!isExpectedAvatarError(e)) {
        Alert.alert(t(ERROR_ALERT_TITLE_KEY), errorMessageForCode(extractErrorCode(e).code, t) ?? String(e));
      }
      return;
    }
    if (!picked) return;
    await changeAvatar(picked);
  };

  const handleAvatarRemove = async (): Promise<void> => {
    if (!editing || avatarBusy) return;
    const current = (typeof me?.avatarUrl === 'string' && me.avatarUrl) || null;
    if (!current) return;
    setAvatarBusy(true);
    try {
      await authApi.updateMe({ avatarId: null });
      await refreshMe();
    } catch (e) {
      Alert.alert(t(ERROR_ALERT_TITLE_KEY), errorMessageForCode(extractErrorCode(e).code, t) ?? String(e));
    } finally {
      setAvatarBusy(false);
    }
  };

  const saveEdits = async () => {
    setSaving(true);
    try {
      await authApi.updateMe({
        firstName: draft.firstName?.trim() || undefined,
        lastName: draft.lastName?.trim() || undefined,
        phone: draft.phone === undefined ? undefined : draft.phone.trim() || null,
        bankAccountHolder:
          draft.bankAccountHolder === undefined ? undefined : draft.bankAccountHolder.trim() || null,
        bankIban: draft.bankIban === undefined ? undefined : draft.bankIban.trim() || null,
        bankBic: draft.bankBic === undefined ? undefined : draft.bankBic.trim() || null,
      });
      setEditing(false);
      await refreshMe();
    } catch (e) {
      const info = extractErrorCode(e);
      Alert.alert(t(ERROR_ALERT_TITLE_KEY), errorMessageForCode(info.code, t) ?? info.message ?? String(e));
    } finally {
      setSaving(false);
    }
  };

  const fullName = me?.firstName || me?.lastName
    ? `${me?.firstName ?? ''} ${me?.lastName ?? ''}`.trim()
    : '—';

  // Dynamic shift/clock-in status (not static "Active" account status).
  const statusPill = employeeStatusPill(shiftState, typeof me?.status === 'string' ? me.status : undefined);

  // Helper to render view/edit rows cleanly
  const renderRow = (
    label: string,
    value: string | null | undefined,
    field?: EditableField,
    placeholder?: string,
    keyboardType: 'default' | 'phone-pad' = 'default'
  ) => {
    const displayVal = value && value.trim() ? value : '—';
    const isEditingField = editing && !!field;

    if (isEditingField && field) {
      return (
        <View style={styles.editRowWrap}>
          <Text style={styles.fieldLabel}>{label}</Text>
          <TextInput
            style={styles.fieldInput}
            value={draft[field] ?? ''}
            onChangeText={(txt) => setDraft((prev) => ({ ...prev, [field]: txt }))}
            placeholder={placeholder ?? label}
            placeholderTextColor={COLORS.muted}
            keyboardType={keyboardType}
            autoCapitalize={field === 'phone' || field === 'bankIban' || field === 'bankBic' ? 'none' : 'words'}
          />
        </View>
      );
    }

    return (
      <View style={styles.viewRow}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={styles.rowValue} numberOfLines={1}>{displayVal}</Text>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar style="light" />

      {/* Top Header Bar (Matching Calendar UI Style) */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          activeOpacity={0.8}
          onPress={() => router.back()}
          accessibilityLabel={t('documents.back')}
        >
          <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
            <Path
              d="M15 19l-7-7 7-7"
              stroke={COLORS.blueDark}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </TouchableOpacity>

        <Text style={styles.headerTitle}>{t('profile.profileItem')}</Text>

        {editing ? (
          <View style={styles.editActionsRow}>
            <TouchableOpacity
              style={styles.cancelBtn}
              activeOpacity={0.8}
              onPress={cancelEditing}
              disabled={saving}
            >
              <Text style={styles.cancelBtnText}>{t('profile.cancel')}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.saveBtn}
              activeOpacity={0.8}
              onPress={saveEdits}
              disabled={saving}
            >
              {saving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
                    <Path d="M20 6L9 17l-5-5" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                  </Svg>
                  <Text style={styles.saveBtnText}>{t('profile.save')}</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity
            style={styles.editButton}
            activeOpacity={0.8}
            onPress={startEditing}
            accessibilityLabel={t('profile.edit')}
          >
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Path
                d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"
                stroke="#FFFFFF"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <Path
                d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"
                stroke="#FFFFFF"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
          </TouchableOpacity>
        )}
      </View>

      <ScrollView
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
      >
        {/* Avatar Hero Presentation */}
        <View style={styles.heroSection}>
          <TouchableOpacity
            style={styles.avatarWrapper}
            activeOpacity={editing ? 0.75 : 1}
            disabled={!editing || avatarBusy}
            onPress={handleAvatarPress}
            onLongPress={handleAvatarRemove}
          >
            <View style={styles.avatarBorderRing}>
              <UserAvatar
                uri={(typeof me?.avatarUrl === 'string' && me.avatarUrl) || null}
                size={100}
                borderRadius={26}
              />
            </View>

            {editing ? (
              <View style={styles.avatarOverlayBadge}>
                {avatarBusy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
                    <Path
                      d="M4 7h3l2-2h6l2 2h3v12H4Z"
                      stroke="#FFFFFF"
                      strokeWidth="2"
                      strokeLinejoin="round"
                    />
                    <Circle cx="12" cy="13" r="3" stroke="#FFFFFF" strokeWidth="2" />
                  </Svg>
                )}
              </View>
            ) : null}
          </TouchableOpacity>

          {editing ? (
            <Text style={styles.changePhotoHint}>{t('profile.tapToChangePhoto')}</Text>
          ) : null}

          <Text style={styles.heroName}>{fullName}</Text>

          {/* Badges row */}
          <View style={styles.heroBadgesRow}>
            {typeof me?.personnelNumber === 'string' && me.personnelNumber ? (
              <View style={styles.badgePill}>
                <Text style={styles.badgePillText}>#{me.personnelNumber}</Text>
              </View>
            ) : null}
            <View style={[styles.badgePill, styles.badgePillGreen]}>
              <View style={[styles.greenActiveDot, { backgroundColor: statusPill.dot }]} />
              <Text style={[styles.badgePillGreenText, { color: statusPill.text }]}>{t(statusPill.key)}</Text>
            </View>
            {me?.role ? (
              <View style={[styles.badgePill, styles.badgePillBlue]}>
                <Text style={styles.badgePillBlueText}>{String(me.role).toUpperCase()}</Text>
              </View>
            ) : null}
          </View>
        </View>

        {/* Card 1: Personal Information (Persönliche Daten) */}
        <View style={styles.infoCard}>
          <View style={styles.cardHeader}>
            <View style={[styles.cardHeaderIcon, { backgroundColor: COLORS.blueSoft }]}>
              <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"
                  stroke={COLORS.blue}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <Circle cx="12" cy="7" r="4" stroke={COLORS.blue} strokeWidth="2.2" />
              </Svg>
            </View>
            <Text style={styles.cardHeaderTitle}>{t('profile.personalSection')}</Text>
          </View>

          {/* Employee Number (always read-only) */}
          <View style={styles.viewRow}>
            <Text style={styles.rowLabel}>{t('profile.personalInfo.employeeNumber')}</Text>
            <View style={styles.readOnlyBadge}>
              <Text style={styles.readOnlyBadgeText}>
                {typeof me?.personnelNumber === 'string' && me.personnelNumber ? me.personnelNumber : '—'}
              </Text>
            </View>
          </View>
          <View style={styles.divider} />

          {/* First Name */}
          {renderRow(t('profile.personalInfo.firstName'), me?.firstName, 'firstName')}
          <View style={styles.divider} />

          {/* Last Name */}
          {renderRow(t('profile.personalInfo.name'), me?.lastName, 'lastName')}
          <View style={styles.divider} />

          {/* Phone */}
          {renderRow(t('profile.personalInfo.phoneNumber'), me?.phone, 'phone', '+49 123 4567890', 'phone-pad')}
          <View style={styles.divider} />

          {/* Driver's License */}
          <View style={styles.viewRow}>
            <Text style={styles.rowLabel}>{t('profile.personalInfo.driversLicense')}</Text>
            <View
              style={[
                styles.licenseBadge,
                me?.driverLicense ? styles.licenseBadgeYes : styles.licenseBadgeNo,
              ]}
            >
              <Text
                style={[
                  styles.licenseBadgeText,
                  me?.driverLicense ? styles.licenseBadgeTextYes : styles.licenseBadgeTextNo,
                ]}
              >
                {me?.driverLicense
                  ? t('profile.personalInfo.driversLicenseYes')
                  : t('profile.personalInfo.driversLicenseNo')}
              </Text>
            </View>
          </View>
        </View>

        {/* Card 2: Bank & Payout Details (Bankverbindung) */}
        <View style={styles.infoCard}>
          <View style={styles.cardHeader}>
            <View style={[styles.cardHeaderIcon, { backgroundColor: COLORS.blueSoft }]}>
              <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                <Rect x="2" y="5" width="20" height="14" rx="2" stroke={COLORS.blue} strokeWidth="2.2" />
                <Line x1="2" y1="10" x2="22" y2="10" stroke={COLORS.blue} strokeWidth="2.2" />
              </Svg>
            </View>
            <Text style={styles.cardHeaderTitle}>{t('profile.bankSection')}</Text>
          </View>

          {/* Account Holder */}
          {renderRow(t('profile.personalInfo.bankAccountHolder'), me?.bankAccountHolder, 'bankAccountHolder')}
          <View style={styles.divider} />

          {/* IBAN */}
          {renderRow(t('profile.personalInfo.bankIban'), me?.bankIban, 'bankIban', 'DE00 0000 0000 0000 0000 00')}
          <View style={styles.divider} />

          {/* BIC */}
          {renderRow(t('profile.personalInfo.bankBic'), me?.bankBic, 'bankBic', 'MARKDEF1XXX')}
        </View>

        {/* Card 3: Account & System (Konto & System) */}
        <View style={styles.infoCard}>
          <View style={styles.cardHeader}>
            <View style={[styles.cardHeaderIcon, { backgroundColor: COLORS.blueSoft }]}>
              <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"
                  stroke={COLORS.blue}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </Svg>
            </View>
            <Text style={styles.cardHeaderTitle}>{t('profile.accountSection')}</Text>
          </View>

          {/* Email */}
          <View style={styles.viewRow}>
            <Text style={styles.rowLabel}>{t('profile.emailLabel')}</Text>
            <Text style={styles.rowValue} numberOfLines={1}>
              {me?.email ?? '—'}
            </Text>
          </View>
          <View style={styles.divider} />

          {/* Role */}
          <View style={styles.viewRow}>
            <Text style={styles.rowLabel}>{t('profile.roleLabel')}</Text>
            <View style={styles.systemPill}>
              <Text style={styles.systemPillText}>{me?.role ? String(me.role).toUpperCase() : 'EMPLOYEE'}</Text>
            </View>
          </View>
          <View style={styles.divider} />

          {/* Password Change Shortcut */}
          <TouchableOpacity
            style={styles.actionRow}
            activeOpacity={0.8}
            onPress={() => router.push('/pages/change-password')}
          >
            <Text style={styles.actionRowText}>{t('profile.changePassword')}</Text>
            <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
              <Path d="M9 18l6-6-6-6" stroke={COLORS.blue} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },

  /* Header Bar */
  header: {
    height: 68,
    paddingHorizontal: 20,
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
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  headerTitle: {
    color: '#FFF6E9',
    fontFamily: 'Poppins_900Black',
    fontSize: 18,
    letterSpacing: -0.2,
  },
  editButton: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: COLORS.blue,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: COLORS.blue,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.3,
    shadowRadius: 5,
    elevation: 3,
  },
  editActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cancelBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
  },
  cancelBtnText: {
    color: '#FFF6E9',
    fontFamily: 'Poppins_500Medium',
    fontSize: 13,
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: COLORS.green,
    shadowColor: COLORS.green,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 2,
  },
  saveBtnText: {
    color: '#FFF6E9',
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
  },

  /* Content */
  contentContainer: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 40,
  },

  /* Hero Section */
  heroSection: {
    alignItems: 'center',
    marginBottom: 24,
  },
  avatarWrapper: {
    position: 'relative',
    marginBottom: 10,
  },
  avatarBorderRing: {
    width: 106,
    height: 106,
    borderRadius: 29,
    padding: 3,
    backgroundColor: '#FFF6E9',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 5,
  },
  avatarOverlayBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 32,
    height: 32,
    borderRadius: 20,
    backgroundColor: COLORS.blue,
    borderWidth: 2,
    borderColor: '#FFF6E9',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
    elevation: 4,
  },
  changePhotoHint: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 12,
    color: COLORS.blueSoft,
    marginBottom: 6,
  },
  heroName: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 22,
    color: '#FFF6E9',
    letterSpacing: -0.3,
    marginTop: 4,
    textAlign: 'center',
  },
  heroBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  badgePill: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 8,
  },
  badgePillText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 12,
    color: '#FFF6E9',
  },
  badgePillGreen: {
    backgroundColor: '#FFF6E9',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  greenActiveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#0E7C4A',
  },
  badgePillGreenText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 11,
    color: '#0A5C37',
  },
  badgePillBlue: {
    backgroundColor: COLORS.blueSoft,
  },
  badgePillBlueText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 11,
    color: COLORS.blue,
  },

  /* Structured Info Card */
  infoCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 24,
    padding: 18,
    marginBottom: 16,
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  cardHeaderIcon: {
    width: 32,
    height: 32,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  cardHeaderTitle: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 15,
    color: COLORS.text,
    letterSpacing: -0.2,
  },

  /* Rows */
  viewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  rowLabel: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 13,
    color: COLORS.textSecondary,
    flex: 1,
    marginRight: 12,
  },
  rowValue: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 14,
    color: COLORS.text,
    textAlign: 'right',
    maxWidth: '60%',
  },
  divider: {
    height: 1,
    backgroundColor: '#FAF3E7',
    marginVertical: 4,
  },

  /* Badges inside cards */
  readOnlyBadge: {
    backgroundColor: COLORS.slateSoft,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 8,
  },
  readOnlyBadgeText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
    color: COLORS.slate,
  },
  licenseBadge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 8,
  },
  licenseBadgeYes: {
    backgroundColor: '#DCF0E4',
  },
  licenseBadgeNo: {
    backgroundColor: '#FBE3E0',
  },
  licenseBadgeText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 12,
  },
  licenseBadgeTextYes: {
    color: '#0A5C37',
  },
  licenseBadgeTextNo: {
    color: COLORS.danger,
  },
  systemPill: {
    backgroundColor: COLORS.purpleSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  systemPillText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 11,
    color: COLORS.purple,
  },

  /* Edit Inputs */
  editRowWrap: {
    paddingVertical: 6,
  },
  fieldLabel: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 12,
    color: COLORS.textSecondary,
    marginBottom: 4,
  },
  fieldInput: {
    backgroundColor: '#FFFAF1',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    color: COLORS.text,
  },

  /* Action Row */
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  actionRowText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 14,
    color: COLORS.blue,
  },
});
