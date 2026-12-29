import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ActivityIndicator,
  Animated,
  Easing,
  Alert,
  Linking,
  Dimensions,
  Platform,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import Svg, { Path, Rect, Circle } from 'react-native-svg';
import { useLocalization } from '../localization';
import { chatApi } from '../lib/chat-api';
import { errorTextFor } from '../lib/format-error';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const SCAN_AREA_SIZE = Math.min(SCREEN_WIDTH * 0.72, 280);

export function parseProjectIdFromScannedData(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();

  // Pattern 1: loop9://project/<id_or_code> (legacy counted-tech:// kept working)
  const schemeMatch = trimmed.match(/(?:loop9|counted-tech):\/\/project\/([0-9a-fA-F-]{36}|[A-Za-z0-9_-]{2,30})/i);
  if (schemeMatch) return schemeMatch[1];

  // Pattern 2: URL containing /project/<id_or_code> or /projects/<id_or_code>
  const urlMatch = trimmed.match(/\/projects?\/([0-9a-fA-F-]{36}|[A-Za-z0-9_-]{2,30})/i);
  if (urlMatch) return urlMatch[1];

  // Pattern 3: Direct UUID
  const uuidMatch = trimmed.match(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/);
  if (uuidMatch) return uuidMatch[0].toLowerCase();

  // Pattern 4: Direct alphanumeric project code (2 to 20 chars like MP2867 or PRJ-01)
  const codeMatch = trimmed.match(/^[A-Za-z0-9_-]{2,20}$/);
  if (codeMatch) return codeMatch[0].toUpperCase();

  return null;
}

interface QRScannerModalProps {
  visible: boolean;
  onClose: () => void;
  onSuccess?: (roomId: string, projectName: string) => void;
  onCodeScanned?: (codeOrId: string) => void;
}

export function QRScannerModal({ visible, onClose, onSuccess, onCodeScanned }: QRScannerModalProps) {
  const { t } = useLocalization();
  const router = useRouter();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [scanning, setScanning] = useState(false);
  const scanLockRef = useRef(false);

  // Laser animation line
  const laserAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) {
      setTorch(false);
      setScanning(false);
      scanLockRef.current = false;
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(laserAnim, {
          toValue: SCAN_AREA_SIZE - 4,
          duration: 1800,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(laserAnim, {
          toValue: 0,
          duration: 1800,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();

    return () => loop.stop();
  }, [visible, laserAnim]);

  const handleBarCodeScanned = useCallback(
    async ({ data }: { data: string }) => {
      if (scanLockRef.current || scanning) return;
      const projectId = parseProjectIdFromScannedData(data);

      if (!projectId) {
        scanLockRef.current = true;
        Alert.alert(t('common.error'), t('chat.invalidQrCode'), [
          {
            text: t('common.ok'),
            onPress: () => {
              scanLockRef.current = false;
            },
          },
        ]);
        return;
      }

      if (onCodeScanned) {
        onClose();
        onCodeScanned(projectId);
        return;
      }

      scanLockRef.current = true;
      setScanning(true);

      try {
        const res = await chatApi.scanJoinProject(projectId);
        onClose();
        if (onSuccess) {
          onSuccess(res.roomId, res.projectName);
        } else {
          router.push({
            pathname: '/pages/chat-detail',
            params: { roomId: res.roomId, recipientName: res.projectName },
          });
        }
      } catch (err: any) {
        const code = err?.response?.data?.code || err?.code;
        if (code === 'PROJECT_ROOM_NOT_FOUND') {
          Alert.alert(t('chat.noProjectChatTitle'), t('chat.noProjectChatMsg'), [
            {
              text: t('common.ok'),
              onPress: () => {
                scanLockRef.current = false;
                setScanning(false);
              },
            },
          ]);
        } else if (code === 'PROJECT_NOT_FOUND') {
          Alert.alert(t('common.error'), t('chat.invalidQrCode'), [
            {
              text: t('common.ok'),
              onPress: () => {
                scanLockRef.current = false;
                setScanning(false);
              },
            },
          ]);
        } else {
          Alert.alert(t('common.error'), errorTextFor(err, t), [
            {
              text: t('common.ok'),
              onPress: () => {
                scanLockRef.current = false;
                setScanning(false);
              },
            },
          ]);
        }
      }
    },
    [scanning, t, onClose, onSuccess, onCodeScanned, router],
  );

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={styles.container}>
        <StatusBar style="light" />

        {!permission ? (
          <View style={styles.centerContainer}>
            <ActivityIndicator size="large" color="#E85D26" />
          </View>
        ) : !permission.granted ? (
          <SafeAreaView style={styles.permissionContainer} edges={['top', 'bottom', 'left', 'right']}>
            <View style={styles.permissionCard}>
              <View style={styles.permissionIconCircle}>
                <CameraIcon size={36} color="#E85D26" />
              </View>
              <Text style={styles.permissionTitle}>{t('chat.cameraPermissionTitle')}</Text>
              <Text style={styles.permissionDesc}>{t('chat.cameraPermissionDesc')}</Text>

              <TouchableOpacity style={styles.grantBtn} activeOpacity={0.8} onPress={requestPermission}>
                <Text style={styles.grantBtnText}>{t('chat.grantPermission')}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.settingsBtn}
                activeOpacity={0.7}
                onPress={() => Linking.openSettings()}
              >
                <Text style={styles.settingsBtnText}>{t('chat.openSettings')}</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.closeBtnSecondary} activeOpacity={0.7} onPress={onClose}>
                <Text style={styles.closeBtnText}>{t('chat.close')}</Text>
              </TouchableOpacity>
            </View>
          </SafeAreaView>
        ) : (
          <View style={StyleSheet.absoluteFill}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              enableTorch={torch}
              barcodeScannerSettings={{
                barcodeTypes: ['qr'],
              }}
              onBarcodeScanned={scanning ? undefined : handleBarCodeScanned}
            />

            {/* Darkened Overlay Backdrop */}
            <SafeAreaView style={styles.overlay} edges={['top', 'bottom', 'left', 'right']}>
              {/* Top Bar */}
              <View style={styles.topBar}>
                <View style={styles.topBarText}>
                  <Text style={styles.topBarTitle}>{t('chat.scanQr')}</Text>
                  <Text style={styles.topBarSubtitle}>{t('chat.scanQrSubtitle')}</Text>
                </View>

                <TouchableOpacity
                  style={styles.circleButton}
                  activeOpacity={0.7}
                  onPress={onClose}
                  accessibilityLabel={t('chat.close')}
                >
                  <CloseIcon size={20} color="#FFFFFF" />
                </TouchableOpacity>
              </View>

              {/* Viewfinder Target */}
              <View style={styles.viewFinderContainer}>
                <View style={[styles.viewFinder, { width: SCAN_AREA_SIZE, height: SCAN_AREA_SIZE }]}>
                  {/* Four Corner Brackets */}
                  <View style={[styles.corner, styles.cornerTL]} />
                  <View style={[styles.corner, styles.cornerTR]} />
                  <View style={[styles.corner, styles.cornerBL]} />
                  <View style={[styles.corner, styles.cornerBR]} />

                  {/* Animated Laser Line */}
                  <Animated.View
                    style={[
                      styles.laserLine,
                      {
                        transform: [{ translateY: laserAnim }],
                      },
                    ]}
                  />

                  {scanning && (
                    <View style={styles.scanningOverlay}>
                      <ActivityIndicator size="large" color="#FFFFFF" />
                      <Text style={styles.joiningText}>{t('chat.joiningProject')}</Text>
                    </View>
                  )}
                </View>
              </View>

              {/* Bottom Control Bar */}
              <View style={styles.bottomBar}>
                <TouchableOpacity
                  style={[styles.torchButton, torch && styles.torchButtonActive]}
                  activeOpacity={0.8}
                  onPress={() => setTorch((prev) => !prev)}
                >
                  <FlashIcon size={22} color={torch ? '#0D2438' : '#FFFFFF'} />
                  <Text style={[styles.torchText, torch && styles.torchTextActive]}>
                    {torch ? 'Flash On' : 'Flash Off'}
                  </Text>
                </TouchableOpacity>
              </View>
            </SafeAreaView>
          </View>
        )}
      </View>
    </Modal>
  );
}

/* ---------- Icons ---------- */

function CameraIcon({ size = 32, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle cx="12" cy="13" r="4" stroke={color} strokeWidth="2" />
    </Svg>
  );
}

function FlashIcon({ size = 20, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function CloseIcon({ size = 20, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M18 6L6 18M6 6l12 12" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0D2438',
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0D2438',
  },
  permissionContainer: {
    flex: 1,
    backgroundColor: '#0D2438',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  permissionCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#0D2438',
    borderRadius: 28,
    padding: 28,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  permissionIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(232, 93, 38, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  permissionTitle: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 20,
    color: '#FFF6E9',
    textAlign: 'center',
    marginBottom: 8,
  },
  permissionDesc: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    color: '#8296AB',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  grantBtn: {
    width: '100%',
    backgroundColor: '#E85D26',
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  grantBtnText: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 15,
    color: '#0D2438',
  },
  settingsBtn: {
    width: '100%',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 999,
    paddingVertical: 13,
    alignItems: 'center',
    marginBottom: 10,
  },
  settingsBtnText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    color: '#EAD9C2',
  },
  closeBtnSecondary: {
    paddingVertical: 10,
    paddingHorizontal: 20,
  },
  closeBtnText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    color: '#4D6076',
  },

  /* Camera Overlay */
  overlay: {
    flex: 1,
    justifyContent: 'space-between',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: Platform.OS === 'android' ? 20 : 10,
  },
  topBarText: {
    flex: 1,
    marginRight: 16,
  },
  topBarTitle: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 20,
    color: '#FFF6E9',
  },
  topBarSubtitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12,
    color: 'rgba(255,255,255,0.75)',
    marginTop: 2,
  },
  circleButton: {
    width: 40,
    height: 40,
    borderRadius: 24,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },

  /* Viewfinder */
  viewFinderContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewFinder: {
    borderRadius: 28,
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  corner: {
    position: 'absolute',
    width: 32,
    height: 32,
    borderColor: '#E85D26',
  },
  cornerTL: {
    top: 0,
    left: 0,
    borderTopWidth: 4,
    borderLeftWidth: 4,
    borderTopLeftRadius: 18,
  },
  cornerTR: {
    top: 0,
    right: 0,
    borderTopWidth: 4,
    borderRightWidth: 4,
    borderTopRightRadius: 18,
  },
  cornerBL: {
    bottom: 0,
    left: 0,
    borderBottomWidth: 4,
    borderLeftWidth: 4,
    borderBottomLeftRadius: 18,
  },
  cornerBR: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderBottomRightRadius: 18,
  },
  laserLine: {
    height: 3,
    width: '100%',
    backgroundColor: '#E85D26',
    shadowColor: '#E85D26',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 1,
    shadowRadius: 8,
    elevation: 4,
  },
  scanningOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(8, 26, 42, 0.85)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  joiningText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    color: '#FFF6E9',
  },

  /* Bottom Bar */
  bottomBar: {
    alignItems: 'center',
    paddingBottom: 36,
  },
  torchButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 28,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
  },
  torchButtonActive: {
    backgroundColor: '#FFF6E9',
  },
  torchText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    color: '#FFF6E9',
  },
  torchTextActive: {
    color: '#0D2438',
  },
});
