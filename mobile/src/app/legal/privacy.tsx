import React from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  TouchableWithoutFeedback,
  Platform,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useLocalization } from '../../localization';
import LanguageSelector from '../../components/LanguageSelector';
import { LoopMark } from '../../components/LoopMark';

// Close Cross Icon (✕)
const CloseIcon = ({ color = '#FFFFFF', size = 18 }: { color?: string; size?: number }) => (
  <View style={[styles.iconWrapper, { width: size, height: size }]}>
    <View style={[styles.crossLine, { backgroundColor: color, width: size * 0.9 }]} />
    <View
      style={[
        styles.crossLine,
        styles.crossLineSecond,
        { backgroundColor: color, width: size * 0.9 },
      ]}
    />
  </View>
);

// Checkmark Icon (✓)
const CheckIcon = ({ color = '#FFFFFF', size = 22 }: { color?: string; size?: number }) => (
  <View style={[styles.iconWrapper, { width: size, height: size }]}>
    <View
      style={[
        styles.checkMark,
        {
          width: size * 0.58,
          height: size * 0.32,
          borderColor: color,
        },
      ]}
    />
  </View>
);

export default function PrivacyPage() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useLocalization();

  const handleClose = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/auth/register');
    }
  };

  const handleAccept = () => {
    handleClose();
  };

  return (
    <View style={styles.backdrop}>
      <StatusBar style="light" />

      {/* Dismiss modal when tapping outside */}
      <TouchableWithoutFeedback onPress={handleClose}>
        <View style={StyleSheet.absoluteFill} />
      </TouchableWithoutFeedback>

      <SafeAreaView
        edges={['top', 'bottom']}
        style={[
          styles.safeArea,
          {
            paddingTop: Math.max(insets.top, 12),
            paddingBottom: Math.max(insets.bottom, 12),
          },
        ]}
      >
        <View style={styles.cardContainer}>
          {/* Top Bar with Language Selector and Close Button */}
          <View style={styles.headerRow}>
            <View style={styles.langSelectorWrapper}>
              <LanguageSelector />
            </View>

            <TouchableOpacity
              style={styles.closeButton}
              onPress={handleClose}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={t('legal.close') || 'Close'}
            >
              <CloseIcon color="#FFFFFF" size={16} />
            </TouchableOpacity>
          </View>

          {/* Title */}
          <View style={{ alignItems: 'center', marginTop: 6 }}><LoopMark size={46} /></View>
          <Text style={styles.title}>{t('legal.privacy.title')}</Text>

          {/* Scrollable Privacy Content */}
          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            bounces={true}
          >
            <Text style={styles.paragraph}>{t('legal.privacy.p1')}</Text>
            <Text style={styles.paragraph}>{t('legal.privacy.p2')}</Text>
            <Text style={styles.paragraph}>{t('legal.privacy.p3')}</Text>
            <Text style={styles.paragraph}>{t('legal.privacy.p4')}</Text>
          </ScrollView>

          {/* Blue Bottom Action Button with White Checkmark */}
          <TouchableOpacity
            style={styles.actionButton}
            onPress={handleAccept}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={t('legal.accept') || 'Accept'}
          >
            <CheckIcon color="#0D2438" size={24} />
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(8, 26, 42, 0.88)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  safeArea: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  cardContainer: {
    width: '100%',
    maxHeight: '92%',
    backgroundColor: '#FFF6E9',
    borderRadius: 32,
    paddingTop: 18,
    paddingBottom: 22,
    paddingHorizontal: 22,
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.28,
    shadowRadius: 24,
    elevation: 12,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    width: '100%',
    marginBottom: 4,
  },
  langSelectorWrapper: {
    transform: [{ scale: 0.85 }],
    transformOrigin: 'left center',
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: 999,
    backgroundColor: '#0D2438',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    elevation: 3,
  },
  iconWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  crossLine: {
    position: 'absolute',
    height: 2.6,
    borderRadius: 1.5,
    transform: [{ rotate: '45deg' }],
  },
  crossLineSecond: {
    transform: [{ rotate: '-45deg' }],
  },
  checkMark: {
    borderLeftWidth: 3,
    borderBottomWidth: 3,
    transform: [{ rotate: '-45deg' }, { translateY: -1 }],
    borderBottomLeftRadius: 1.5,
  },
  title: {
    fontFamily: 'Poppins_900Black',
    fontSize: 24,
    color: '#0D2438',
    textAlign: 'center',
    marginTop: 8,
    marginBottom: 16,
    letterSpacing: -0.3,
  },
  scrollView: {
    flexGrow: 0,
    maxHeight: Platform.OS === 'ios' ? 440 : 400,
  },
  scrollContent: {
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  paragraph: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 13.5,
    color: '#4D6076',
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 16,
  },
  actionButton: {
    width: '100%',
    height: 58,
    backgroundColor: '#E85D26',
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 14,
    shadowColor: '#E85D26',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 4,
  },
});