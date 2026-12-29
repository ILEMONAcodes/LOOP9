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
import { LoopMark } from '../../components/LoopMark';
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
              <View style={{ alignItems: 'center', marginBottom: 18 }}><LoopMark size={56} reversed /></View>
              <Text style={styles.title}>{t('auth.forgotPassword.title')}</Text>
              <Text style={styles.subtitle}>{t('auth.forgotPassword.subtitle')}</Text>
            </View>

            <View style={styles.formContainer}>
              <View style={styles.inputWrapper}>
                <TextInput
                  style={styles.input}
                  placeholder={t('auth.forgotPassword.emailPlaceholder')}
                  placeholderTextColor="#93A7BA"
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
                  <ActivityIndicator size="small" color="#FFF6E9" />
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
                    <ActivityIndicator size="small" color="#0D2438" />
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
  safeArea: { flex: 1, backgroundColor: '#081A2A' },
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
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 27,
    color: '#FFF6E9',
    textAlign: 'center',
    letterSpacing: -0.3,
    marginBottom: 16,
  },
  subtitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 14.5,
    color: '#FFF6E9',
    textAlign: 'center',
    lineHeight: 22,
    opacity: 0.95,
  },
  formContainer: { width: '100%', gap: 16 },
  inputWrapper: {
    width: '100%',
    height: 58,
    backgroundColor: '#FFF6E9',
    borderRadius: 20,
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  input: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 15.5,
    color: '#0D2438',
    height: '100%',
    padding: 0,
  },
  errorContainer: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 138, 122, 0.18)',
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginTop: 16,
  },
  errorText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 13.5,
    color: '#FFD9D2',
    textAlign: 'center',
  },
  successContainer: {
    marginTop: 24,
    backgroundColor: 'rgba(14, 124, 74, 0.18)',
    borderRadius: 16,
    padding: 14,
    gap: 8,
  },
  successText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    color: '#DCF0E4',
    textAlign: 'center',
  },
  successHint: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    color: '#BFE3CE',
    textAlign: 'center',
  },
  devLink: { marginTop: 8, alignItems: 'center' },
  devLinkText: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 14,
    color: '#FFF6E9',
    textDecorationLine: 'underline',
  },
  actionContainer: { width: '100%', alignItems: 'center', marginTop: 40, marginBottom: 24 },
  submitButton: {
    width: '100%',
    height: 56,
    backgroundColor: '#E85D26',
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitText: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 16,
    color: '#0D2438',
  },
  bottomContainer: { alignItems: 'center', marginTop: 'auto', paddingVertical: 12 },
  bottomText: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 14.5,
    color: '#FFF6E9',
    textAlign: 'center',
  },
});
