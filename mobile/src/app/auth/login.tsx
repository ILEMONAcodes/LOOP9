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
import { LoopLockup } from '../../components/LoopMark';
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
              <LoopLockup width={196} />
              <View style={styles.blockBar}>
                <View style={[styles.blockSegment, { backgroundColor: '#E85D26' }]} />
                <View style={[styles.blockSegment, { backgroundColor: '#E9B44C' }]} />
                <View style={[styles.blockSegment, { backgroundColor: '#8ECFE8' }]} />
                <View style={[styles.blockSegment, { backgroundColor: '#0E7C4A' }]} />
              </View>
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
                  placeholderTextColor="#93A7BA"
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
                  placeholderTextColor="#93A7BA"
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
                  <ActivityIndicator size="small" color="#FFF6E9" />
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
                  <ActivityIndicator size="small" color="#0D2438" />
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
    backgroundColor: '#081A2A',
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
    marginTop: 18,
    marginBottom: 36,
  },
  blockBar: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 22,
    marginBottom: 26,
  },
  blockSegment: {
    width: 34,
    height: 8,
    borderRadius: 999,
  },
  title: {
    fontFamily: 'Poppins_900Black',
    fontSize: 32,
    color: '#FFF6E9',
    textAlign: 'center',
    letterSpacing: -0.3,
    marginBottom: 16,
  },
  subtitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 14.5,
    color: '#C9D6E2',
    textAlign: 'center',
    lineHeight: 22,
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
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 13.5,
    color: '#8ECFE8',
  },
  inputWrapper: {
    width: '100%',
    height: 58,
    backgroundColor: '#FFF6E9',
    borderRadius: 20,
    justifyContent: 'center',
    paddingHorizontal: 20,
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  input: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 15.5,
    color: '#0D2438',
    height: '100%',
    padding: 0,
  },
  inputWrapperInvalid: {
    borderWidth: 2,
    borderColor: '#FF8A7A',
  },
  errorContainer: {
    alignItems: 'center',
    backgroundColor: 'rgba(255, 138, 122, 0.18)',
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  errorText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 13.5,
    color: '#FFD9D2',
    textAlign: 'center',
  },
  actionContainer: {
    width: '100%',
    alignItems: 'center',
    marginTop: 40,
    marginBottom: 32,
  },
  submitButton: {
    width: '100%',
    height: 60,
    backgroundColor: '#E85D26',
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#E85D26',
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
    borderColor: '#0D2438',
    borderLeftWidth: 3.4,
    borderBottomWidth: 3.4,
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
    color: '#FFF6E9',
    marginBottom: 2,
  },
  registerHighlightText: {
    fontFamily: 'Poppins_900Black',
    fontSize: 16,
    color: '#E85D26',
  },
  bottomContainer: {
    alignItems: 'center',
    marginTop: 'auto',
    paddingVertical: 12,
  },
  bottomText: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 14.5,
    color: '#FFF6E9',
    textAlign: 'center',
  },
});
