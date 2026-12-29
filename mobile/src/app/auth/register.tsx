import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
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
import { LoopMark } from '../../components/LoopMark';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import Svg, { Path, Rect } from 'react-native-svg';
import { useLocalization } from '../../localization';
import { authApi, extractErrorCode } from '../../lib/api';
import { errorKeyFor } from '../../lib/format-error';
import { normalizeE164 } from '../../lib/phone';
import { pickAvatarImage, isExpectedAvatarError, type PickedAvatar } from '../../lib/avatar';
import { setPendingRegistration } from '../../lib/token-store';
import { QRScannerModal } from '../../components/QRScannerModal';

const PLACEHOLDER_AVATAR = require('../../../assets/images/user.png');

const ChevronLeftIcon = () => (
  <View style={styles.chevronLeftBox}><View style={styles.chevronLeft} /></View>
);

const CheckIcon = ({ color = '#FFFFFF', size = 26 }: { color?: string; size?: number }) => (
  <View style={[styles.checkIcon, { width: size, height: size }]}>
    <View style={[styles.checkStroke, { borderColor: color, width: size * 0.58, height: size * 0.32 }]} />
  </View>
);

const CrossIcon = ({ color = '#FFFFFF', size = 28 }: { color?: string; size?: number }) => (
  <View style={[styles.crossIcon, { width: size, height: size }]}>
    <View style={[styles.crossStroke, { backgroundColor: color, transform: [{ rotate: '45deg' }] }]} />
    <View style={[styles.crossStroke, { backgroundColor: color, transform: [{ rotate: '-45deg' }] }]} />
  </View>
);

const DoubleChevronRightIcon = () => (
  <View style={styles.doubleChevron}><View style={styles.rightChevron} /><View style={styles.rightChevron} /></View>
);

const QrScanIcon = ({ size = 20, color = '#FFFFFF' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Rect x="7" y="7" width="3" height="3" fill={color} />
    <Rect x="14" y="7" width="3" height="3" fill={color} />
    <Rect x="7" y="14" width="3" height="3" fill={color} />
    <Path d="M14 14h3v3h-3z" fill={color} />
  </Svg>
);

type Step = 1 | 2 | 3;

export default function RegisterPage() {
  const router = useRouter();
  const { t } = useLocalization();
  const [step, setStep] = useState<Step>(1);
  const [avatar, setAvatar] = useState<PickedAvatar | null>(null);
  const [lastName, setLastName] = useState('');
  const [firstName, setFirstName] = useState('');
  const [personalNumber, setPersonalNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [projectCode, setProjectCode] = useState('');
  const [verifiedProject, setVerifiedProject] = useState<{ id: string; name: string; code: string } | null>(null);
  const [verifyingProject, setVerifyingProject] = useState(false);
  const [projectStatusMessage, setProjectStatusMessage] = useState<string | null>(null);
  const [qrScannerVisible, setQrScannerVisible] = useState(false);
  const [driverLicense, setDriverLicense] = useState<boolean | null>(null);
  const [verificationCode, setVerificationCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [termsViewed, setTermsViewed] = useState(false);
  const [privacyViewed, setPrivacyViewed] = useState(false);
  const [registrationSubmitted, setRegistrationSubmitted] = useState(false);
  const [registerResponse, setRegisterResponse] = useState<{ phoneMasked: string; message: string; devCode?: string; autoVerified?: boolean; project?: { id: string; name: string; code: string } } | null>(null);
  const [pendingApproval, setPendingApproval] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const handleValidateProjectCode = useCallback(async (codeToValidate: string) => {
    const trimmed = codeToValidate.trim();
    if (!trimmed) {
      setVerifiedProject(null);
      setProjectStatusMessage(null);
      return;
    }
    setVerifyingProject(true);
    setProjectStatusMessage(null);
    try {
      const proj = await authApi.getProjectByCode(trimmed);
      setVerifiedProject(proj);
      setProjectCode(proj.code);
      setProjectStatusMessage(null);
    } catch {
      setVerifiedProject(null);
      setProjectStatusMessage(t('auth.register.invalidProjectCode'));
    } finally {
      setVerifyingProject(false);
    }
  }, [t]);

  const handleProjectQrScanned = (scannedCodeOrId: string) => {
    setProjectCode(scannedCodeOrId);
    handleValidateProjectCode(scannedCodeOrId);
  };

  const normalizedPhone = useMemo(() => normalizeE164(phone), [phone]);
  const isStep1Complete = !!firstName.trim() && !!lastName.trim() && !!normalizedPhone && driverLicense !== null;
  const acceptedTerms = termsViewed && privacyViewed;
  const isStep2Complete = !!verificationCode.trim() && password.length >= 6 && password === confirmPassword && acceptedTerms;

  const failWith = (code?: string | null, fallbackKey?: string) => setErrorText(t(fallbackKey ?? errorKeyFor(code)));

  const handleBack = () => {
    setErrorText(null);
    if (step === 1) router.replace('/auth/login');
    else if (step === 2) setStep(1);
    else setStep(2);
  };

  const handlePickAvatar = async () => {
    setErrorText(null);
    try {
      const picked = await pickAvatarImage();
      if (picked) setAvatar(picked);
    } catch (error) {
      if (!isExpectedAvatarError(error)) failWith(null, 'auth.errors.generic');
    }
  };

  const handleNext = () => {
    setErrorText(null);
    if (!firstName.trim() || !lastName.trim()) return failWith(null, 'auth.errors.validation');
    if (!normalizedPhone) return failWith(null, 'auth.login.phoneInvalid');
    if (driverLicense === null) return failWith(null, 'auth.errors.validation');
    setStep(2);
  };

  const submitRegistration = async () => {
    if (!normalizedPhone) return failWith(null, 'auth.login.phoneInvalid');
    if (password.length < 6) return failWith(null, 'auth.errors.passwordTooShort');
    if (password !== confirmPassword) return failWith(null, 'auth.errors.validation');
    if (!acceptedTerms) return failWith(null, 'auth.activation.acceptedTermsRequired');

    setSubmitting(true);
    try {
      const response = await authApi.register({
        phone: normalizedPhone,
        password,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        personnelNumber: personalNumber.trim() || undefined,
        driverLicense,
        acceptedTerms: true,
        avatar,
        projectCode: projectCode.trim() || undefined,
      });
      setRegisterResponse(response);
      setRegistrationSubmitted(true);
      if (response.devCode) setVerificationCode(response.devCode);
      if (response.autoVerified) {
        setPendingApproval(true);
        await setPendingRegistration(null);
        setStep(3);
      } else {
        await setPendingRegistration(response.phoneMasked);
      }
    } catch (error) {
      failWith(extractErrorCode(error).code);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify = async () => {
    setErrorText(null);
    if (!registerResponse || verificationCode.trim().length !== 6) return failWith(null, 'auth.activation.missingCode');
    setVerifying(true);
    try {
      const result = await authApi.verifyPhone({ phone: normalizedPhone ?? phone.trim(), code: verificationCode.trim() });
      if (result.status === 'pending_approval') {
        setPendingApproval(true);
        await setPendingRegistration(null);
        setStep(3);
      }
    } catch (error) {
      const info = extractErrorCode(error);
      failWith(null, info.code === 'AUTH_CODE_INVALID' ? 'auth.activation.wrongCode' : errorKeyFor(info.code));
    } finally {
      setVerifying(false);
    }
  };

  const handleSecondStep = async () => {
    setErrorText(null);
    if (!registrationSubmitted) return submitRegistration();
    return handleVerify();
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.container}>
          <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled" bounces={false} showsVerticalScrollIndicator={false}>
            <TouchableOpacity style={styles.backButton} onPress={handleBack} activeOpacity={0.8}><ChevronLeftIcon /></TouchableOpacity>

            {step === 1 && (
              <View style={styles.stepContainer}>
                <View style={{ alignItems: 'center', marginTop: 4 }}><LoopMark size={52} reversed /></View>
                <Text style={styles.screenTitle}>{t('auth.register.step1Title')}</Text>
                <TouchableOpacity style={styles.avatarButton} onPress={handlePickAvatar} activeOpacity={0.85}>
                  <Image source={avatar ? { uri: avatar.uri } : PLACEHOLDER_AVATAR} style={styles.avatar} />
                </TouchableOpacity>
                <View style={styles.formContainer}>
                  <Field placeholder={t('auth.register.lastNamePlaceholder')} value={lastName} onChangeText={setLastName} />
                  <Field placeholder={t('auth.register.firstNamePlaceholder')} value={firstName} onChangeText={setFirstName} />
                  <Field placeholder={t('auth.register.personalNumberPlaceholder')} value={personalNumber} onChangeText={setPersonalNumber} />
                  <Field placeholder={t('auth.register.phoneNumberPlaceholder')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />

                  {/* Project code & QR scanner */}
                  <View style={styles.projectCodeRow}>
                    <View style={styles.projectInputWrapper}>
                      <TextInput
                        style={styles.input}
                        placeholder={t('auth.register.projectCodePlaceholder')}
                        placeholderTextColor="#93A7BA"
                        value={projectCode}
                        onChangeText={(val) => {
                          setProjectCode(val.toUpperCase());
                          if (verifiedProject && val.toUpperCase() !== verifiedProject.code) {
                            setVerifiedProject(null);
                          }
                          if (projectStatusMessage) setProjectStatusMessage(null);
                        }}
                        onBlur={() => {
                          if (projectCode.trim()) {
                            handleValidateProjectCode(projectCode);
                          }
                        }}
                        autoCapitalize="characters"
                        autoCorrect={false}
                      />
                      {verifyingProject ? (
                        <ActivityIndicator size="small" color="#E85D26" style={{ marginRight: 8 }} />
                      ) : null}
                    </View>
                    <TouchableOpacity
                      style={styles.qrScanBtn}
                      onPress={() => setQrScannerVisible(true)}
                      activeOpacity={0.85}
                      accessibilityLabel={t('auth.register.scanProjectQr')}
                    >
                      <QrScanIcon size={22} color="#0D2438" />
                    </TouchableOpacity>
                  </View>
                  {verifiedProject ? (
                    <View style={styles.verifiedProjectChip}>
                      <Text style={styles.verifiedProjectText}>
                        ✓ {verifiedProject.name} ({verifiedProject.code})
                      </Text>
                      <TouchableOpacity
                        onPress={() => {
                          setVerifiedProject(null);
                          setProjectCode('');
                          setProjectStatusMessage(null);
                        }}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Text style={styles.clearProjectText}>✕</Text>
                      </TouchableOpacity>
                    </View>
                  ) : null}
                  {projectStatusMessage ? (
                    <Text style={styles.projectErrorText}>{projectStatusMessage}</Text>
                  ) : null}
                </View>
                <Text style={styles.licenseLabel}>{t('auth.register.driversLicenseLabel')}</Text>
                <View style={styles.licenseRow}>
                  <TouchableOpacity style={[styles.licenseButton, styles.licenseYes, driverLicense === true && styles.licenseSelected]} onPress={() => setDriverLicense(true)} activeOpacity={0.85}><CheckIcon /></TouchableOpacity>
                  <TouchableOpacity style={[styles.licenseButton, styles.licenseNo, driverLicense === false && styles.licenseSelectedNo]} onPress={() => setDriverLicense(false)} activeOpacity={0.85}><CrossIcon /></TouchableOpacity>
                </View>
                {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}
                <TouchableOpacity style={[styles.bottomButton, !isStep1Complete && styles.bottomButtonDisabled]} onPress={handleNext} activeOpacity={0.85}><DoubleChevronRightIcon /></TouchableOpacity>
              </View>
            )}

            {step === 2 && (
              <View style={styles.stepContainer}>
                <Text style={styles.screenTitle}>{t('auth.register.step2Title')}</Text>
                <View style={styles.formContainer}>
                  <Field placeholder={t('auth.register.codePlaceholder')} value={verificationCode} onChangeText={(value) => setVerificationCode(value.replace(/[^0-9]/g, '').slice(0, 6))} keyboardType="number-pad" />
                  <PasswordField placeholder={t('auth.register.passwordPlaceholder')} value={password} onChangeText={setPassword} visible={showPassword} onToggle={() => setShowPassword((value) => !value)} />
                  <PasswordField placeholder={t('auth.register.confirmPasswordPlaceholder')} value={confirmPassword} onChangeText={setConfirmPassword} visible={showConfirmPassword} onToggle={() => setShowConfirmPassword((value) => !value)} />
                  <View style={styles.legalRow}>
                    <TouchableOpacity style={[styles.legalCard, termsViewed && styles.legalCardSelected]} onPress={() => { setTermsViewed(true); router.push('/legal/terms'); }} activeOpacity={0.85}><Text style={styles.legalCardText}>{t('auth.register.terms')}</Text></TouchableOpacity>
                    <TouchableOpacity style={[styles.legalCard, privacyViewed && styles.legalCardSelected]} onPress={() => { setPrivacyViewed(true); router.push('/legal/privacy'); }} activeOpacity={0.85}><Text style={styles.legalCardText}>{t('auth.register.privacy')}</Text></TouchableOpacity>
                  </View>
                </View>
                {registerResponse?.message && !pendingApproval ? <Text style={styles.stepHint}>{registerResponse.message}</Text> : null}
                {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}
                {(submitting || verifying) ? <ActivityIndicator color="#FFFFFF" style={styles.spinner} /> : null}
                <TouchableOpacity style={[styles.bottomButton, !isStep2Complete && !registrationSubmitted && styles.bottomButtonDisabled]} onPress={handleSecondStep} activeOpacity={0.85}><CheckIcon color={!isStep2Complete && !registrationSubmitted ? '#000000' : '#FFFFFF'} /></TouchableOpacity>
              </View>
            )}

            {step === 3 && (
              <View style={styles.stepContainer}>
                <Text style={styles.screenTitle}>{t('auth.activation.step3Title')}</Text>
                <Text style={styles.stepHint}>{registerResponse?.message || t('auth.activation.step3Hint')}</Text>
                {registerResponse?.project ? (
                  <Text style={[styles.stepHint, { color: '#1D9E5F', marginTop: 10, fontWeight: '600' }]}>
                    {t('auth.register.addedToProject', { name: registerResponse.project.name })}
                  </Text>
                ) : null}
                <TouchableOpacity style={styles.bottomButton} onPress={() => router.replace('/auth/login')} activeOpacity={0.85}><Text style={styles.buttonText}>{t('auth.activation.backToLogin')}</Text></TouchableOpacity>
              </View>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </TouchableWithoutFeedback>
      <QRScannerModal
        visible={qrScannerVisible}
        onClose={() => setQrScannerVisible(false)}
        onCodeScanned={handleProjectQrScanned}
      />
    </SafeAreaView>
  );
}

function Field({ placeholder, value, onChangeText, keyboardType = 'default' }: { placeholder: string; value: string; onChangeText: (value: string) => void; keyboardType?: 'default' | 'phone-pad' | 'number-pad' }) {
  return <View style={styles.inputWrapper}><TextInput style={styles.input} placeholder={placeholder} placeholderTextColor="#93A7BA" value={value} onChangeText={onChangeText} keyboardType={keyboardType} autoCapitalize="none" autoCorrect={false} /></View>;
}

function PasswordField({ placeholder, value, onChangeText, visible, onToggle }: { placeholder: string; value: string; onChangeText: (value: string) => void; visible: boolean; onToggle: () => void }) {
  return <View style={styles.inputWrapper}><TextInput style={[styles.input, styles.passwordInput]} placeholder={placeholder} placeholderTextColor="#93A7BA" value={value} onChangeText={onChangeText} secureTextEntry={!visible} autoCapitalize="none" autoCorrect={false} /><TouchableOpacity onPress={onToggle} style={styles.eyeButton}><Text style={styles.eyeText}>{visible ? '◉' : '◌'}</Text></TouchableOpacity></View>;
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#081A2A' },
  container: { flex: 1 },
  scrollContent: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 16, paddingBottom: 24 },

  backButton: { width: 44, height: 44, borderRadius: 18, backgroundColor: '#0D2438', alignItems: 'center', justifyContent: 'center' },
  chevronLeftBox: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  chevronLeft: { width: 11, height: 11, borderLeftWidth: 2.5, borderTopWidth: 2.5, borderColor: '#FFF6E9', transform: [{ rotate: '-45deg' }, { translateX: 2 }] },

  stepContainer: { width: '100%', alignItems: 'center' },
  screenTitle: { fontFamily: 'Poppins_900Black', fontSize: 30, lineHeight: 36, color: '#FFF6E9', textAlign: 'center', marginTop: 8, marginBottom: 24, letterSpacing: -0.5 },

  avatarButton: { width: 80, height: 80, borderRadius: 24, borderWidth: 3, borderColor: '#FFF6E9', overflow: 'hidden', marginBottom: 24 },
  avatar: { width: '100%', height: '100%' },

  formContainer: { width: '100%', gap: 12 },
  inputWrapper: { width: '100%', height: 54, borderRadius: 18, backgroundColor: '#FFF6E9', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18 },
  input: { flex: 1, height: '100%', padding: 0, color: '#0D2438', fontFamily: 'Poppins_400Regular', fontSize: 15 },
  passwordInput: { paddingRight: 8 },
  eyeButton: { padding: 8 },
  eyeText: { color: '#93A7BA', fontSize: 18 },

  projectCodeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, width: '100%' },
  projectInputWrapper: { flex: 1, height: 54, borderRadius: 18, backgroundColor: '#FFF6E9', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18 },
  qrScanBtn: { width: 54, height: 54, borderRadius: 18, backgroundColor: '#E85D26', alignItems: 'center', justifyContent: 'center' },
  verifiedProjectChip: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: 'rgba(29, 158, 95, 0.2)', borderWidth: 1, borderColor: '#1D9E5F', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, width: '100%', marginTop: 2 },
  verifiedProjectText: { color: '#FFF6E9', fontFamily: 'Poppins_500Medium', fontSize: 13, flex: 1 },
  clearProjectText: { color: '#FFF6E9', fontSize: 16, fontWeight: '700', paddingLeft: 8 },
  projectErrorText: { color: '#FFD9D2', fontFamily: 'Poppins_400Regular', fontSize: 12, marginTop: 2 },

  licenseLabel: { alignSelf: 'flex-start', color: '#FFF6E9', fontFamily: 'Poppins_400Regular', fontSize: 15, marginTop: 20, marginBottom: 8 },
  licenseRow: { width: '100%', flexDirection: 'row', gap: 16 },
  licenseButton: { flex: 1, height: 54, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  licenseYes: { backgroundColor: '#C44A1A' },
  licenseNo: { backgroundColor: '#A82F2F' },
  licenseSelected: { borderColor: '#FFF6E9', borderWidth: 3 },
  licenseSelectedNo: { borderColor: '#FFF6E9', borderWidth: 3 },

  legalRow: { flexDirection: 'row', gap: 12, width: '100%' },
  legalCard: { flex: 1, minHeight: 60, borderRadius: 18, backgroundColor: '#FFF6E9', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  legalCardSelected: { borderWidth: 3, borderColor: '#E85D26' },
  legalCardText: { color: '#0D2438', fontFamily: 'Poppins_400Regular', fontSize: 13, lineHeight: 18, textAlign: 'center' },
  acceptRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' },
  checkbox: { width: 22, height: 22, borderRadius: 6, backgroundColor: '#FFF6E9', alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  checkboxSelected: { borderWidth: 2, borderColor: '#E85D26' },
  acceptText: { color: '#FFF6E9', fontFamily: 'Poppins_400Regular', fontSize: 13, flexShrink: 1 },

  bottomButton: { width: '100%', height: 56, borderRadius: 999, backgroundColor: '#E85D26', alignItems: 'center', justifyContent: 'center', marginTop: 32, marginBottom: 4 },
  bottomButtonDisabled: { backgroundColor: '#C9D6E2' },
  buttonText: { color: '#0D2438', fontFamily: 'Poppins_800ExtraBold', fontSize: 16 },

  checkIcon: { alignItems: 'center', justifyContent: 'center' },
  checkStroke: { borderLeftWidth: 3, borderBottomWidth: 3, transform: [{ rotate: '-45deg' }] },
  crossIcon: { alignItems: 'center', justifyContent: 'center' },
  crossStroke: { position: 'absolute', width: '100%', height: 3 },
  doubleChevron: { flexDirection: 'row', alignItems: 'center' },
  rightChevron: { width: 10, height: 10, borderTopWidth: 3, borderRightWidth: 3, borderColor: '#FFF6E9', transform: [{ rotate: '45deg' }], marginHorizontal: -2 },

  errorText: { color: '#FFD9D2', fontFamily: 'Poppins_500Medium', fontSize: 13, textAlign: 'center', marginTop: 14 },
  stepHint: { color: '#FFF6E9', fontFamily: 'Poppins_400Regular', fontSize: 13, lineHeight: 20, textAlign: 'center', marginTop: 14 },
  spinner: { marginTop: 12 },
});
