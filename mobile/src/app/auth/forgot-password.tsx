import React, { useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useLocalization } from '../../localization';
import LanguageSelector from '../../components/LanguageSelector';
import { authApi } from '../../lib/api';
import { errorTextFor } from '../../lib/format-error';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function ForgotPasswordPage() {
  const router = useRouter();
  const { t } = useLocalization();
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [devToken, setDevToken] = useState<string | null>(null);

  const handleSubmit = async () => {
    setErrorMessage(null);
    const trimmed = email.trim();
    if (!trimmed || !EMAIL_RE.test(trimmed)) {
      setErrorMessage(t('auth.forgotPassword.emailInvalid'));
      return;
    }

    setSubmitting(true);
    try {
      const res = await authApi.requestPasswordReset({ email: trimmed });
      if (res.resetToken) {
        setDevToken(res.resetToken);
      }
      setSent(true);
    } catch (e) {
      setErrorMessage(errorTextFor(e, t));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.container}
        >
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            bounces={false}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.topBar}>
              <LanguageSelector />
            </View>

            <View style={styles.headerContainer}>
              <Text style={styles.title}>{t('auth.forgotPassword.title')}</Text>
              <Text style={styles.subtitle}>{t('auth.forgotPassword.subtitle')}</Text>
            </View>

            <View style={styles.formContainer}>
              <View style={styles.inputWrapper}>
                <TextInput
                  style={styles.input}
                  placeholder={t('auth.forgotPassword.emailPlaceholder')}
                  placeholderTextColor="#9AA4AE"
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  editable={!sent}
                />
              </View>
            </View>

            {errorMessage || submitting ? (
              <View style={styles.errorContainer}>
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.errorText}>{errorMessage}</Text>
                )}
              </View>
            ) : null}

            {sent ? (
              <View style={styles.successContainer}>
                <Text style={styles.successText}>{t('auth.forgotPassword.sent')}</Text>
                <Text style={styles.successHint}>{t('auth.forgotPassword.expiresHint')}</Text>
                {devToken ? (
                  <TouchableOpacity
                    style={styles.devLink}
                    onPress={() =>
                      router.push({
                        pathname: '/auth/reset-password',
                        params: { token: devToken },
                      })
                    }
                    activeOpacity={0.7}
                  >
                    <Text style={styles.devLinkText}>{t('auth.forgotPassword.openResetDev')}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : (
              <View style={styles.actionContainer}>
                <TouchableOpacity
                  style={styles.submitButton}
                  onPress={handleSubmit}
                  activeOpacity={0.85}
                  disabled={submitting}
                >
                  {submitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.submitText}>{t('auth.forgotPassword.submitButton')}</Text>
                  )}
                </TouchableOpacity>
              </View>
            )}

            <View style={styles.bottomContainer}>
              <TouchableOpacity onPress={() => router.replace('/auth/login')} activeOpacity={0.7}>
                <Text style={styles.bottomText}>{t('auth.forgotPassword.backToLogin')}</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </TouchableWithoutFeedback>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#273444' },
  container: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    justifyContent: 'space-between',
    paddingTop: 16,
    paddingBottom: 20,
  },
  topBar: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginBottom: 4,
  },
  headerContainer: { alignItems: 'center', marginTop: 10, marginBottom: 36 },
  title: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 27,
    color: '#FFFFFF',
    textAlign: 'center',
    letterSpacing: -0.3,
    marginBottom: 16,
  },
  subtitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 14.5,
    color: '#FFFFFF',
    textAlign: 'center',
    lineHeight: 22,
    opacity: 0.95,
  },
  formContainer: { width: '100%', gap: 16 },
  inputWrapper: {
    width: '100%',
    height: 58,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  input: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 15.5,
    color: '#1E293B',
    height: '100%',
    padding: 0,
  },
  errorContainer: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 99, 99, 0.18)',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginTop: 16,
  },
  errorText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 13.5,
    color: '#FFD9D9',
    textAlign: 'center',
  },
  successContainer: {
    marginTop: 24,
    backgroundColor: 'rgba(16, 185, 129, 0.18)',
    borderRadius: 12,
    padding: 14,
    gap: 8,
  },
  successText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    color: '#D1FAE5',
    textAlign: 'center',
  },
  successHint: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    color: '#A7F3D0',
    textAlign: 'center',
  },
  devLink: { marginTop: 8, alignItems: 'center' },
  devLinkText: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 14,
    color: '#FFFFFF',
    textDecorationLine: 'underline',
  },
  actionContainer: { width: '100%', alignItems: 'center', marginTop: 40, marginBottom: 24 },
  submitButton: {
    width: '100%',
    height: 56,
    backgroundColor: '#4269E1',
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitText: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 16,
    color: '#FFFFFF',
  },
  bottomContainer: { alignItems: 'center', marginTop: 'auto', paddingVertical: 12 },
  bottomText: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 14.5,
    color: '#FFFFFF',
    textAlign: 'center',
  },
});
