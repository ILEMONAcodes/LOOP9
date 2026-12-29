import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import Svg, { Path, Circle, Rect, Line } from 'react-native-svg';
import { useLocalization } from '../../localization';
import LanguageSelector from '../../components/LanguageSelector';
import { UserAvatar } from '../../components/UserAvatar';
import { useAuth } from '../../context/AuthContext';
import { authApi, extractErrorCode } from '../../lib/api';
import { isExpectedAvatarError, pickAvatarImage } from '../../lib/avatar';
import { mediaApi } from '../../lib/chat-api';
import { employeeStatusPill } from '../../lib/account-status';
import { timeApi } from '../../lib/domain-api';
import { errorTextFor, ERROR_ALERT_TITLE_KEY } from '../../lib/format-error';
import { QRScannerModal } from '../../components/QRScannerModal';
import { LoopMark } from '../../components/LoopMark';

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
  cyan: '#1D6F9F',
  cyanSoft: '#E3F2F9',
  indigo: '#1D6F9F',
  indigoSoft: '#E3F2F9',
  background: '#081A2A',
  surface: '#FFF6E9',
  border: '#EAD9C2',
  text: '#0D2438',
  textSecondary: '#4D6076',
  muted: '#8296AB',
  danger: '#C93B3B',
  dangerSoft: '#FBE3E0',
};

export default function ProfileScreen() {
  const router = useRouter();
  const { t } = useLocalization();
  const { logout, me, refreshMe } = useAuth();
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [qrScannerVisible, setQrScannerVisible] = useState(false);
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

  const handleLogout = async () => {
    try {
      await logout();
    } catch (e) {
      console.log('Logout error:', extractErrorCode(e).message);
    }
    router.replace('/auth/login');
  };

  /**
   * Avatar flow (plan.md T6, scope 'profile'): system picker → presigned PUT
   * upload → confirm → PATCH /auth/me { avatarId } → refresh me (new URL).
   */
  const handleChangePhoto = useCallback(async () => {
    if (avatarBusy) return;
    let picked;
    try {
      picked = await pickAvatarImage();
    } catch (e) {
      if (!isExpectedAvatarError(e)) {
        Alert.alert(t(ERROR_ALERT_TITLE_KEY), errorTextFor(e, t));
      }
      return;
    }
    if (!picked) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      const attachment = await mediaApi.uploadProfileAvatar(picked.uri, {
        width: picked.width,
        height: picked.height,
      });
      await authApi.updateMe({ avatarId: attachment.id });
      await refreshMe();
    } catch (e) {
      setAvatarError(errorTextFor(e, t));
    } finally {
      setAvatarBusy(false);
    }
  }, [avatarBusy, refreshMe, t]);

  const handleRemovePhoto = useCallback(async () => {
    if (avatarBusy) return;
    if (!me?.avatarId && !me?.avatarUrl) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      await authApi.updateMe({ avatarId: null });
      await refreshMe();
    } catch (e) {
      setAvatarError(errorTextFor(e, t));
    } finally {
      setAvatarBusy(false);
    }
  }, [avatarBusy, me?.avatarId, me?.avatarUrl, refreshMe, t]);

  const fullName = me?.firstName || me?.lastName
    ? `${me?.firstName ?? ''} ${me?.lastName ?? ''}`.trim()
    : (t('profile.title') || 'Profile');

  // Dynamic shift/clock-in status (not static "Active" account status).
  const statusPill = employeeStatusPill(shiftState, typeof me?.status === 'string' ? me.status : undefined);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar style="light" />

      {/* Top Header Row */}
      <View style={styles.topBar}>
        <Text style={styles.topBarTitle}>{t('profile.title')}</Text>
        <View style={styles.langWrapper}>
          <LanguageSelector />
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
      >
        {/* Hero User Card */}
        <View style={styles.userCard}>
          <View style={styles.userInfoLeft}>
            <TouchableOpacity
              style={styles.avatarButton}
              activeOpacity={0.85}
              disabled={avatarBusy}
              onPress={handleChangePhoto}
              onLongPress={handleRemovePhoto}
              accessibilityLabel={t('profile.changePhoto')}
            >
              <View style={styles.avatarBorderRing}>
                <UserAvatar
                  uri={(typeof me?.avatarUrl === 'string' && me.avatarUrl) || null}
                  size={64}
                  borderRadius={18}
                />
              </View>
              {/* Camera badge: marks the avatar as tappable */}
              <View style={styles.avatarBadge}>
                {avatarBusy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Svg width={11} height={11} viewBox="0 0 24 24" fill="none">
                    <Rect x="3" y="6" width="18" height="14" rx="3" fill="#FFFFFF" />
                    <Circle cx="12" cy="13" r="3.5" fill="#081A2A" />
                    <Path d="M8 6l1.2-2h5.6L16 6" fill="#FFFFFF" />
                    <Line x1="18" y1="8.5" x2="18" y2="9" stroke="#081A2A" strokeWidth="1.6" strokeLinecap="round" />
                  </Svg>
                )}
              </View>
            </TouchableOpacity>

            <View style={styles.nameAndBadges}>
              <Text style={styles.userNameText} numberOfLines={1}>
                {fullName}
              </Text>

              {/* Tag / Status row */}
              <View style={styles.tagRow}>
                {typeof me?.personnelNumber === 'string' && me.personnelNumber ? (
                  <View style={styles.badgePill}>
                    <Text style={styles.badgePillText}>#{me.personnelNumber}</Text>
                  </View>
                ) : null}
                <View style={[styles.badgePill, { backgroundColor: statusPill.bg }]}>
                  <View style={[styles.greenActiveDot, { backgroundColor: statusPill.dot }]} />
                  <Text style={[styles.badgePillGreenText, { color: statusPill.text }]}>{t(statusPill.key)}</Text>
                </View>
              </View>
            </View>
          </View>

          {/* Logout Button */}
          <TouchableOpacity
            style={styles.logoutButton}
            activeOpacity={0.8}
            onPress={handleLogout}
            accessibilityLabel={t('profile.logout')}
          >
            <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
              <Path
                d="M12 3V12"
                stroke={COLORS.danger}
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <Path
                d="M18.36 6.64A9 9 0 1 1 5.64 6.64"
                stroke={COLORS.danger}
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
          </TouchableOpacity>
        </View>

        {avatarError ? <Text style={styles.avatarErrorText}>{avatarError}</Text> : null}

        {/* Quick KPI / Shortcut Cards (Matching Calendar UI card style) */}
        <View style={styles.quickGrid}>
          {/* Quick Card 1: Zeiterfassung */}
          <TouchableOpacity
            style={[styles.quickCard, { backgroundColor: '#E9B44C' }]}
            activeOpacity={0.85}
            onPress={() => router.push('/pages/history')}
          >
            <View style={[styles.quickIconWrap, { backgroundColor: '#0D2438' }]}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Circle cx="12" cy="12" r="9" stroke="#FFF6E9" strokeWidth="2" />
                <Path d="M12 7v5l3 3" stroke="#FFF6E9" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </Svg>
            </View>
            <View style={styles.quickContent}>
              <Text style={styles.quickTitle} numberOfLines={1}>{t('profile.history')}</Text>
              <Text style={styles.quickSubtitle} numberOfLines={1}>{t('profile.historySubtitle')}</Text>
            </View>
            <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
              <Path d="M9 18l6-6-6-6" stroke={COLORS.muted} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>

          {/* Quick Card 2: Dokumente */}
          <TouchableOpacity
            style={[styles.quickCard, { backgroundColor: '#8ECFE8' }]}
            activeOpacity={0.85}
            onPress={() => router.push('/pages/documents')}
          >
            <View style={[styles.quickIconWrap, { backgroundColor: '#0D2438' }]}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M4 4h6l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"
                  stroke="#FFF6E9"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </Svg>
            </View>
            <View style={styles.quickContent}>
              <Text style={styles.quickTitle} numberOfLines={1}>{t('documents.title')}</Text>
              <Text style={styles.quickSubtitle} numberOfLines={1}>{t('profile.documentsSubtitle')}</Text>
            </View>
            <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
              <Path d="M9 18l6-6-6-6" stroke={COLORS.muted} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>
        </View>

        {/* Section 1: Über mich / About me */}
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>{t('profile.aboutMeSection')}</Text>

          {/* Profile Details */}
          <TouchableOpacity
            style={styles.menuItemCard}
            activeOpacity={0.8}
            onPress={() => router.push('/pages/profile-detail')}
          >
            <View style={[styles.menuIconBox, { backgroundColor: COLORS.blueSoft }]}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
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
            <View style={styles.menuTextWrap}>
              <Text style={styles.menuItemText}>{t('profile.profileItem')}</Text>
              <Text style={styles.menuItemSubtitle}>{t('profile.profileSubtitle')}</Text>
            </View>
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Path d="M9 18l6-6-6-6" stroke={COLORS.muted} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>

          {/* Zeiterfassung / History */}
          <TouchableOpacity
            style={styles.menuItemCard}
            activeOpacity={0.8}
            onPress={() => router.push('/pages/history')}
          >
            <View style={[styles.menuIconBox, { backgroundColor: COLORS.blueSoft }]}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Rect x="3" y="4" width="18" height="18" rx="2" stroke={COLORS.blue} strokeWidth="2.2" />
                <Path d="M16 2v4M8 2v4M3 10h18" stroke={COLORS.blue} strokeWidth="2.2" strokeLinecap="round" />
              </Svg>
            </View>
            <View style={styles.menuTextWrap}>
              <Text style={styles.menuItemText}>{t('profile.history')}</Text>
              <Text style={styles.menuItemSubtitle}>{t('profile.historySubtitle')}</Text>
            </View>
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Path d="M9 18l6-6-6-6" stroke={COLORS.muted} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>

          {/* Dokumente / Documents */}
          <TouchableOpacity
            style={styles.menuItemCard}
            activeOpacity={0.8}
            onPress={() => router.push('/pages/documents')}
          >
            <View style={[styles.menuIconBox, { backgroundColor: COLORS.blueSoft }]}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"
                  stroke={COLORS.blue}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <Path d="M13 2v7h7M9 13h6M9 17h4" stroke={COLORS.blue} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </Svg>
            </View>
            <View style={styles.menuTextWrap}>
              <Text style={styles.menuItemText}>{t('documents.title')}</Text>
              <Text style={styles.menuItemSubtitle}>{t('profile.documentsSubtitle')}</Text>
            </View>
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Path d="M9 18l6-6-6-6" stroke={COLORS.muted} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>

          {/* Receipts / Belege (Coming Soon) */}
          <TouchableOpacity
            style={styles.menuItemCard}
            activeOpacity={0.8}
            onPress={() => router.push('/pages/receipts' as any)}
          >
            <View style={[styles.menuIconBox, { backgroundColor: COLORS.blueSoft }]}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1-2-1z"
                  stroke={COLORS.blue}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <Path d="M8 7h8M8 11h8M8 15h5" stroke={COLORS.blue} strokeWidth="2.2" strokeLinecap="round" />
              </Svg>
            </View>
            <View style={styles.menuTextWrap}>
              <Text style={styles.menuItemText}>{t('profile.receipts')}</Text>
              <Text style={styles.menuItemSubtitle}>{t('profile.receiptsSubtitle')}</Text>
            </View>
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Path d="M9 18l6-6-6-6" stroke={COLORS.muted} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>

          {/* Scan Project QR */}
          <TouchableOpacity
            style={styles.menuItemCard}
            activeOpacity={0.8}
            onPress={() => setQrScannerVisible(true)}
          >
            <View style={[styles.menuIconBox, { backgroundColor: COLORS.blueSoft }]}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"
                  stroke={COLORS.blue}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <Rect x="7" y="7" width="3" height="3" fill={COLORS.blue} />
                <Rect x="14" y="7" width="3" height="3" fill={COLORS.blue} />
                <Rect x="7" y="14" width="3" height="3" fill={COLORS.blue} />
                <Path d="M14 14h3v3h-3z" fill={COLORS.blue} />
              </Svg>
            </View>
            <View style={styles.menuTextWrap}>
              <Text style={styles.menuItemText}>{t('chat.scanQr')}</Text>
              <Text style={styles.menuItemSubtitle}>{t('chat.scanQrSubtitle')}</Text>
            </View>
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Path d="M9 18l6-6-6-6" stroke={COLORS.muted} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>
        </View>

        {/* Section 2: Einstellungen / Settings */}
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>{t('profile.settingsSection')}</Text>

          {/* Passwort ändern */}
          <TouchableOpacity
            style={styles.menuItemCard}
            activeOpacity={0.8}
            onPress={() => router.push('/pages/change-password')}
          >
            <View style={[styles.menuIconBox, { backgroundColor: COLORS.blueSoft }]}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Rect x="3" y="11" width="18" height="11" rx="2" stroke={COLORS.blue} strokeWidth="2.2" />
                <Path d="M7 11V7a5 5 0 0 1 10 0v4" stroke={COLORS.blue} strokeWidth="2.2" strokeLinecap="round" />
              </Svg>
            </View>
            <View style={styles.menuTextWrap}>
              <Text style={styles.menuItemText}>{t('profile.changePassword')}</Text>
              <Text style={styles.menuItemSubtitle}>{t('profile.passwordSubtitle')}</Text>
            </View>
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Path d="M9 18l6-6-6-6" stroke={COLORS.muted} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>

          {/* Impressum */}
          <TouchableOpacity
            style={styles.menuItemCard}
            activeOpacity={0.8}
            onPress={() => router.push('/legal/terms')}
          >
            <View style={[styles.menuIconBox, { backgroundColor: COLORS.blueSoft }]}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Circle cx="12" cy="12" r="9" stroke={COLORS.blue} strokeWidth="2.2" />
                <Path d="M12 8h.01M11 12h2v4h-2" stroke={COLORS.blue} strokeWidth="2.2" strokeLinecap="round" />
              </Svg>
            </View>
            <View style={styles.menuTextWrap}>
              <Text style={styles.menuItemText}>{t('profile.imprint')}</Text>
              <Text style={styles.menuItemSubtitle}>{t('profile.imprintSubtitle')}</Text>
            </View>
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Path d="M9 18l6-6-6-6" stroke={COLORS.muted} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>

          {/* Datenschutzerklärung */}
          <TouchableOpacity
            style={styles.menuItemCard}
            activeOpacity={0.8}
            onPress={() => router.push('/legal/privacy')}
          >
            <View style={[styles.menuIconBox, { backgroundColor: COLORS.blueSoft }]}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"
                  stroke={COLORS.blue}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </Svg>
            </View>
            <View style={styles.menuTextWrap}>
              <Text style={styles.menuItemText}>{t('profile.privacyPolicy')}</Text>
              <Text style={styles.menuItemSubtitle}>{t('profile.privacySubtitle')}</Text>
            </View>
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Path d="M9 18l6-6-6-6" stroke={COLORS.muted} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>

          {/* Allgemeine Geschäftsbedingungen */}
          <TouchableOpacity
            style={styles.menuItemCard}
            activeOpacity={0.8}
            onPress={() => router.push('/legal/terms')}
          >
            <View style={[styles.menuIconBox, { backgroundColor: COLORS.blueSoft }]}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
                  stroke={COLORS.blue}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <Path d="M14 2v6h6M16 13H8M16 17H8M10 9H8" stroke={COLORS.blue} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </Svg>
            </View>
            <View style={styles.menuTextWrap}>
              <Text style={styles.menuItemText}>{t('profile.termsAndConditions')}</Text>
              <Text style={styles.menuItemSubtitle}>{t('profile.termsSubtitle')}</Text>
            </View>
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Path d="M9 18l6-6-6-6" stroke={COLORS.muted} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </TouchableOpacity>
        </View>

        {/* Subtle App Version Footer */}
        <View style={styles.footer}>
          <LoopMark size={34} reversed />
          <Text style={styles.footerText}>LOOP9 • v1.0.0</Text>
        </View>
      </ScrollView>
      <QRScannerModal
        visible={qrScannerVisible}
        onClose={() => setQrScannerVisible(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 8,
  },
  topBarTitle: {
    color: '#FFF6E9',
    fontFamily: 'Poppins_900Black',
    fontSize: 27,
    letterSpacing: -0.3,
  },
  langWrapper: {
    borderRadius: 16,
    overflow: 'hidden',
  },
  contentContainer: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 40,
  },

  /* Hero User Card */
  userCard: {
    backgroundColor: COLORS.blue,
    borderRadius: 28,
    paddingVertical: 18,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    overflow: 'hidden',
    position: 'relative',
    shadowColor: COLORS.blue,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 14,
    elevation: 6,
  },
  userInfoLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 12,
  },
  avatarButton: {
    width: 68,
    height: 68,
    position: 'relative',
  },
  avatarBorderRing: {
    width: 68,
    height: 68,
    borderRadius: 24,
    padding: 2,
    backgroundColor: '#FFF6E9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarBadge: {
    position: 'absolute',
    right: -3,
    bottom: -3,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: COLORS.blueDark,
    borderWidth: 1.5,
    borderColor: '#FFF6E9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarErrorText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12,
    color: '#FFD9D2',
    marginTop: -6,
    marginBottom: 12,
    textAlign: 'center',
  },
  nameAndBadges: {
    marginLeft: 14,
    flex: 1,
  },
  userNameText: {
    fontFamily: 'Poppins_900Black',
    fontSize: 20,
    color: '#0D2438',
    letterSpacing: -0.3,
  },
  tagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
    flexWrap: 'wrap',
  },
  badgePill: {
    backgroundColor: 'rgba(13, 36, 56, 0.88)',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  badgePillText: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 11,
    color: '#FFF6E9',
  },
  badgePillGreen: {
    backgroundColor: 'rgba(255, 255, 255, 0.9)',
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
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 11,
    color: '#0A5C37',
  },
  logoutButton: {
    width: 44,
    height: 44,
    backgroundColor: '#FFF6E9',
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 5,
    elevation: 3,
  },

  /* Quick Shortcut Cards Strip */
  quickGrid: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 22,
  },
  quickCard: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: 24,
    paddingVertical: 12,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  quickIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  quickContent: {
    flex: 1,
    marginRight: 4,
  },
  quickTitle: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 13,
    color: COLORS.text,
  },
  quickSubtitle: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 10,
    color: '#43566A',
    marginTop: 1,
  },

  /* Section Styling */
  section: {
    marginBottom: 20,
  },
  sectionHeader: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 12,
    color: '#FFF6E9',
    marginBottom: 12,
    textTransform: 'uppercase',
    letterSpacing: 1.6,
  },

  /* Menu Item Cards */
  menuItemCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 24,
    paddingVertical: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
  },
  menuIconBox: {
    width: 44,
    height: 44,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  menuTextWrap: {
    flex: 1,
    marginRight: 8,
  },
  menuItemText: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 14,
    color: COLORS.text,
    letterSpacing: -0.2,
  },
  menuItemSubtitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 11,
    color: COLORS.textSecondary,
    marginTop: 2,
  },

  /* Footer */
  footer: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  footerText: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 12,
    letterSpacing: 1.2,
    color: COLORS.muted,
    marginTop: 10,
  },
});
