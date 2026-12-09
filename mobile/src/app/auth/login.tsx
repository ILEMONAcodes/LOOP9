import React, { useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  TouchableWithoutFeedback,
  Keyboard,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useLocalization } from '../../localization';
import LanguageSelector from '../../components/LanguageSelector';
import { normalizeE164 } from '../../lib/phone';
import { errorKeyFor } from '../../lib/format-error';
import { extractErrorCode } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';

export default function LoginPage() {
  const router = useRouter();
  const { t } = useLocalization();
  const { loginWithPhone } = useAuth();
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  // Field-level validation flag: which input the error belongs to.
  const [invalidField, setInvalidField] = useState<'phone' | null>(null);

  const handleLogin = async () => {
    setErrorKey(null);
    setInvalidField(null);
    const normalizedPhone = normalizeE164(phone);
    if (!normalizedPhone) {
      setInvalidField('phone');
      setErrorKey(t('auth.login.phoneInvalid'));
      return;
    }
    if (!password) {
      setErrorKey(t('auth.errors.validation'));
      return;
    }
    setSubmitting(true);
    try {
      await loginWithPhone(normalizedPhone, password);
      router.replace('/tabs/start');
    } catch (e: any) {
      const serverResponse = e?.response?.data ?? e?.data ?? e;
      try {
        console.log('Login error server response:\n' + JSON.stringify(serverResponse, null, 2));
      } catch {
        console.log('Login error server response:', serverResponse);
      }

      const info = extractErrorCode(e);
      // Pending-verification accounts route to registration/verification screens.
      if (info.code === 'AUTH_PENDING_VERIFICATION') {
        router.push('/auth/register');
        return;
      }
      if (info.code === 'AUTH_PENDING_APPROVAL') {
        setErrorKey(t('auth.errors.pendingApproval'));
        return;
      }
      setErrorKey(t(errorKeyFor(info.code)));
    } finally {
      setSubmitting(false);
    }
  };

  const handleNavigateRegister = () => {
    router.push('/auth/register');
  };

  const handleHelpPress = () => {
    router.push('/legal/privacy');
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
            {/* Top Language Selector */}
            <View style={styles.topBar}>
              <LanguageSelector />
            </View>

            {/* Header Section */}
            <View style={styles.headerContainer}>
              <Text style={styles.title}>{t('auth.login.title')}</Text>
              <Text style={styles.subtitle}>{t('auth.login.subtitle')}</Text>
            </View>

            {/* Input Form Section */}
            <View style={styles.formContainer}>
              <View
                style={[
                  styles.inputWrapper,
                  invalidField === 'phone' && styles.inputWrapperInvalid,
                ]}
              >
                <TextInput
                  style={styles.input}
                  placeholder={t('auth.login.phoneNumberPlaceholder')}
                  placeholderTextColor="#9AA4AE"
                  value={phone}
                  onChangeText={(value) => {
                    setPhone(value);
                    setInvalidField(null);
                  }}
                  keyboardType="phone-pad"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>

              <View style={styles.inputWrapper}>
                <TextInput
                  style={styles.input}
                  placeholder={t('auth.login.passwordPlaceholder')}
                  placeholderTextColor="#9AA4AE"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>

              <TouchableOpacity
                onPress={() => router.push('/auth/forgot-password')}
                activeOpacity={0.7}
                style={styles.forgotLink}
              >
                <Text style={styles.forgotText}>{t('auth.login.forgotPassword')}</Text>
              </TouchableOpacity>
            </View>

            {errorKey || submitting ? (
              <View style={styles.errorContainer} testID="login-status">
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.errorText}>{errorKey}</Text>
                )}
              </View>
            ) : null}

            {/* Action Section */}
            <View style={styles.actionContainer}>
              <TouchableOpacity
                style={styles.submitButton}
                onPress={handleLogin}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityLabel="login"
              >
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <View style={styles.checkIconContainer}>
                    <View style={styles.checkmark} />
                  </View>
                )}
              </TouchableOpacity>

              {/* Register Navigation */}
              <TouchableOpacity
                style={styles.registerContainer}
                onPress={handleNavigateRegister}
                activeOpacity={0.7}
              >
                <Text style={styles.registerSubText}>{t('auth.login.noAccount')}</Text>
                <Text style={styles.registerHighlightText}>{t('auth.login.register')}</Text>
              </TouchableOpacity>
            </View>

            {/* Bottom Support Section */}
            <View style={styles.bottomContainer}>
              <TouchableOpacity onPress={handleHelpPress} activeOpacity={0.7}>
                <Text style={styles.bottomText}>{t('auth.login.helpSupport')}</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </TouchableWithoutFeedback>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#273444',
  },
  container: {
    flex: 1,
  },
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
  headerContainer: {
    alignItems: 'center',
    marginTop: 10,
    marginBottom: 36,
  },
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
  formContainer: {
    width: '100%',
    gap: 16,
  },
  forgotLink: {
    alignSelf: 'flex-end',
    marginTop: -4,
  },
  forgotText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 13.5,
    color: '#FFFFFF',
    opacity: 0.9,
  },
  inputWrapper: {
    width: '100%',
    height: 58,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    justifyContent: 'center',
    paddingHorizontal: 20,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  input: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 15.5,
    color: '#1E293B',
    height: '100%',
    padding: 0,
  },
  inputWrapperInvalid: {
    borderWidth: 2,
    borderColor: '#FF6363',
  },
  errorContainer: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 99, 99, 0.18)',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  errorText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 13.5,
    color: '#FFD9D9',
    textAlign: 'center',
  },
  actionContainer: {
    width: '100%',
    alignItems: 'center',
    marginTop: 56,
    marginBottom: 40,
  },
  submitButton: {
    width: '100%',
    height: 56,
    backgroundColor: '#4269E1',
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#4269E1',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 4,
  },
  checkIconContainer: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkmark: {
    width: 14,
    height: 8,
    borderColor: '#FFFFFF',
    borderLeftWidth: 2.8,
    borderBottomWidth: 2.8,
    transform: [{ rotate: '-45deg' }, { translateY: -1 }],
    borderBottomLeftRadius: 1,
  },
  registerContainer: {
    alignItems: 'center',
    marginTop: 24,
  },
  registerSubText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 14.5,
    color: '#FFFFFF',
    marginBottom: 2,
  },
  registerHighlightText: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 15,
    color: '#FFFFFF',
  },
  bottomContainer: {
    alignItems: 'center',
    marginTop: 'auto',
    paddingVertical: 12,
  },
  bottomText: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 14.5,
    color: '#FFFFFF',
    textAlign: 'center',
  },
});
