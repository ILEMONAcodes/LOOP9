import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import Svg, { Path } from 'react-native-svg';
import { useLocalization } from '../../localization';
import { authApi, session, extractErrorCode } from '../../lib/api';
import { errorMessageForCode } from '../../lib/format-error';

// Eye Icon (password visible)
const EyeIcon = ({ color = '#93A7BA', size = 20 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M1 12C1 12 5 4 12 4C19 4 23 12 23 12C23 12 19 20 12 20C5 20 1 12 1 12Z"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M12 15C13.6569 15 15 13.6569 15 12C15 10.3431 13.6569 9 12 9C10.3431 9 9 10.3431 9 12C9 13.6569 10.3431 15 12 15Z"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

// Eye Off Icon (password hidden)
const EyeOffIcon = ({ color = '#93A7BA', size = 20 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M17.94 17.94A10.07 10.07 0 0112 20C5 20 1 12 1 12A21.75 21.75 0 016.06 6.06L17.94 17.94Z"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M9.9 4.24A9.12 9.12 0 0112 4C19 4 23 12 23 12A21.6 21.6 0 0119.78 16.22"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M14.12 14.12A3 3 0 019.88 9.88"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M1 1L23 23"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export default function ChangePasswordPage() {
  const router = useRouter();
  const { t } = useLocalization();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async () => {
    setErrorMessage(null);

    if (!currentPassword) {
      setErrorMessage(t('profile.changePasswordFlow.currentPasswordRequired'));
      return;
    }

    if (!newPassword) {
      setErrorMessage(t('profile.changePasswordFlow.newPasswordRequired'));
      return;
    }

    if (newPassword.length < 6) {
      setErrorMessage(t('profile.changePasswordFlow.passwordTooShort'));
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage(t('profile.changePasswordFlow.passwordsDoNotMatch'));
      return;
    }

    if (newPassword === currentPassword) {
      setErrorMessage(t('profile.changePasswordFlow.passwordSameAsCurrent'));
      return;
    }

    setSubmitting(true);
    try {
      const result = await authApi.changePassword({
        currentPassword,
        newPassword,
      });

      // Update session with new token pair so user session is maintained seamlessly
      if (result && result.accessToken) {
        await session.setCurrent(result);
      }

      Alert.alert(
        t('profile.changePasswordFlow.successTitle'),
        t('profile.changePasswordFlow.successMessage'),
        [
          {
            text: 'OK',
            onPress: () => router.back(),
          },
        ],
      );
    } catch (e) {
      const info = extractErrorCode(e);
      const translatedMsg = errorMessageForCode(info.code, t);
      setErrorMessage(translatedMsg ?? info.message ?? String(e));
    } finally {
      setSubmitting(false);
    }
  };

  const isFormValid =
    currentPassword.length > 0 &&
    newPassword.length >= 6 &&
    confirmPassword.length >= 6 &&
    newPassword === confirmPassword;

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
      </View>

      <ScrollView
        contentContainerStyle={styles.contentContainer}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.titleSection}>
          <Text style={styles.titleText}>{t('profile.changePasswordFlow.title')}</Text>
          <Text style={styles.subtitleText}>{t('profile.changePasswordFlow.subtitle')}</Text>
        </View>

        {errorMessage ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>{errorMessage}</Text>
          </View>
        ) : null}

        {/* Current Password Field */}
        <View style={styles.inputGroup}>
          <Text style={styles.inputLabel}>
            {t('profile.changePasswordFlow.currentPasswordLabel')}
          </Text>
          <View style={styles.passwordInputWrapper}>
            <TextInput
              style={styles.passwordInput}
              placeholder={t('profile.changePasswordFlow.currentPasswordPlaceholder')}
              placeholderTextColor="#4D6076"
              value={currentPassword}
              onChangeText={setCurrentPassword}
              secureTextEntry={!showCurrentPassword}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TouchableOpacity
              style={styles.eyeButton}
              activeOpacity={0.7}
              onPress={() => setShowCurrentPassword((prev) => !prev)}
            >
              {showCurrentPassword ? <EyeOffIcon /> : <EyeIcon />}
            </TouchableOpacity>
          </View>
        </View>

        {/* New Password Field */}
        <View style={styles.inputGroup}>
          <Text style={styles.inputLabel}>
            {t('profile.changePasswordFlow.newPasswordLabel')}
          </Text>
          <View style={styles.passwordInputWrapper}>
            <TextInput
              style={styles.passwordInput}
              placeholder={t('profile.changePasswordFlow.newPasswordPlaceholder')}
              placeholderTextColor="#4D6076"
              value={newPassword}
              onChangeText={setNewPassword}
              secureTextEntry={!showNewPassword}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TouchableOpacity
              style={styles.eyeButton}
              activeOpacity={0.7}
              onPress={() => setShowNewPassword((prev) => !prev)}
            >
              {showNewPassword ? <EyeOffIcon /> : <EyeIcon />}
            </TouchableOpacity>
          </View>
        </View>

        {/* Confirm New Password Field */}
        <View style={styles.inputGroup}>
          <Text style={styles.inputLabel}>
            {t('profile.changePasswordFlow.confirmPasswordLabel')}
          </Text>
          <View style={styles.passwordInputWrapper}>
            <TextInput
              style={styles.passwordInput}
              placeholder={t('profile.changePasswordFlow.confirmPasswordPlaceholder')}
              placeholderTextColor="#4D6076"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              secureTextEntry={!showConfirmPassword}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TouchableOpacity
              style={styles.eyeButton}
              activeOpacity={0.7}
              onPress={() => setShowConfirmPassword((prev) => !prev)}
            >
              {showConfirmPassword ? <EyeOffIcon /> : <EyeIcon />}
            </TouchableOpacity>
          </View>
        </View>

        {/* Submit Button */}
        <TouchableOpacity
          style={[styles.submitButton, !isFormValid && styles.submitButtonDisabled]}
          activeOpacity={0.8}
          disabled={submitting}
          onPress={handleSubmit}
        >
          {submitting ? (
            <ActivityIndicator size="small" color="#0D2438" />
          ) : (
            <Text style={styles.submitButtonText}>
              {t('profile.changePasswordFlow.submitButton')}
            </Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0D2438',
  },
  headerRow: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 16,
    flexDirection: 'row',
    justifyContent: 'flex-start',
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 16,
    backgroundColor: '#0D2438',
    alignItems: 'center',
    justifyContent: 'center',
  },
  contentContainer: {
    paddingHorizontal: 20,
    paddingBottom: 40,
  },
  titleSection: {
    marginTop: 8,
    marginBottom: 24,
  },
  titleText: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 26,
    color: '#FFF6E9',
    letterSpacing: -0.5,
  },
  subtitleText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 14,
    color: '#8296AB',
    marginTop: 6,
    lineHeight: 20,
  },
  errorBanner: {
    backgroundColor: 'rgba(201, 59, 59, 0.15)',
    borderWidth: 1,
    borderColor: '#C93B3B',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 20,
  },
  errorBannerText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 13,
    color: '#F2A49B',
  },
  inputGroup: {
    marginBottom: 20,
  },
  inputLabel: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 14,
    color: '#FFFAF1',
    marginBottom: 8,
  },
  passwordInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0D2438',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#16334D',
    paddingHorizontal: 14,
    height: 52,
  },
  passwordInput: {
    flex: 1,
    height: '100%',
    fontFamily: 'Poppins_400Regular',
    fontSize: 15,
    color: '#FFF6E9',
  },
  eyeButton: {
    padding: 6,
    marginLeft: 6,
  },
  submitButton: {
    backgroundColor: '#1D6F9F',
    height: 52,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
    shadowColor: '#1D6F9F',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  submitButtonDisabled: {
    opacity: 0.6,
  },
  submitButtonText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 16,
    color: '#0D2438',
  },
});
