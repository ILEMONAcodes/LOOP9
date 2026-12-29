import React, { useMemo, useState } from 'react';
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
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useLocalization } from '../../localization';
import LanguageSelector from '../../components/LanguageSelector';
import { LoopMark } from '../../components/LoopMark';
import { authApi } from '../../lib/api';
import { errorTextFor } from '../../lib/format-error';

const MIN_PASSWORD_LENGTH = 12;

export default function ResetPasswordPage() {
  const router = useRouter();
  const { t } = useLocalization();
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const initialToken = useMemo(() => {
    const raw = params.token;
    if (Array.isArray(raw)) return raw[0] ?? '';
    return raw ?? '';
  }, [params.token]);

  const [token, setToken] = useState(initialToken);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const handleSubmit = async () => {
    setErrorMessage(null);
    const trimmedToken = token.trim();
    if (!trimmedToken) {
      setErrorMessage(t('auth.resetPassword.tokenRequired'));
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setErrorMessage(t('auth.resetPassword.tooShort'));
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage(t('auth.resetPassword.passwordMismatch'));
      return;
    }

    setSubmitting(true);
    try {
      await authApi.confirmPasswordReset({ token: trimmedToken, newPassword: password });
      setDone(true);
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
              <Text style={styles.title}>{t('auth.resetPassword.title')}</Text>
              <Text style={styles.subtitle}>{t('auth.resetPassword.subtitle')}</Text>
            </View>

            {done ? (
              <View style={styles.successContainer}>
                <Text style={styles.successText}>{t('auth.resetPassword.success')}</Text>
                <TouchableOpacity
                  style={[styles.submitButton, { marginTop: 20 }]}
                  onPress={() => router.replace('/auth/login')}
                  activeOpacity={0.85}
                >
                  <Text style={styles.submitText}>{t('auth.resetPassword.backToLogin')}</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <View style={styles.formContainer}>
                  {!initialToken ? (
                    <View style={styles.inputWrapper}>
                      <TextInput
                        style={styles.input}
                        placeholder={t('auth.resetPassword.tokenPlaceholder')}
                        placeholderTextColor="#93A7BA"
                        value={token}
                        onChangeText={setToken}
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                    </View>
                  ) : null}
                  <View style={styles.inputWrapper}>
                    <TextInput
                      style={styles.input}
                      placeholder={t('auth.resetPassword.newPasswordPlaceholder')}
                      placeholderTextColor="#93A7BA"
                      value={password}
                      onChangeText={setPassword}
                      secureTextEntry
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                  </View>
                  <View style={styles.inputWrapper}>
                    <TextInput
                      style={styles.input}
                      placeholder={t('auth.resetPassword.confirmPasswordPlaceholder')}
                      placeholderTextColor="#93A7BA"
                      value={confirmPassword}
                      onChangeText={setConfirmPassword}
                      secureTextEntry
                      autoCapitalize="none"
                      autoCorrect={false}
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
                      <Text style={styles.submitText}>{t('auth.resetPassword.submitButton')}</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </>
            )}

            {!done ? (
              <View style={styles.bottomContainer}>
                <TouchableOpacity onPress={() => router.replace('/auth/login')} activeOpacity={0.7}>
                  <Text style={styles.bottomText}>{t('auth.resetPassword.backToLogin')}</Text>
                </TouchableOpacity>
              </View>
            ) : null}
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
  successContainer: { marginTop: 12, alignItems: 'center' },
  successText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 15,
    color: '#DCF0E4',
    textAlign: 'center',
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
