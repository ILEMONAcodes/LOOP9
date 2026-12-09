import React, { createContext, useContext, useEffect, useState, useMemo, ReactNode } from 'react';
import { AppState, AppStateStatus } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import { I18n, TranslateOptions } from 'i18n-js';
import en from './translations/en';
import de from './translations/de';
import zh from './translations/zh';

export type SupportedLocale = 'en' | 'de' | 'zh';

export const LANGUAGE_STORAGE_KEY = '@app_language_preference';

export const SUPPORTED_LOCALES: { code: SupportedLocale; label: string; name: string }[] = [
  { code: 'en', label: 'EN', name: 'English' },
  { code: 'de', label: 'DE', name: 'Deutsch' },
  { code: 'zh', label: 'ZH', name: '中文' },
];

export const translations = {
  en,
  de,
  zh,
};

// Initialize i18n instance according to Expo localization guide
export const i18n = new I18n(translations);
i18n.enableFallback = true;
i18n.defaultLocale = 'en';

export function isSupportedLocale(val: unknown): val is SupportedLocale {
  return val === 'en' || val === 'de' || val === 'zh';
}

/**
 * Resolves the device's language to one of the supported locales ('en', 'de', 'zh')
 */
export function getDeviceLocale(): SupportedLocale {
  const locales = getLocales();
  const primaryLang = locales[0]?.languageCode?.toLowerCase();

  if (primaryLang === 'de') {
    return 'de';
  }
  if (primaryLang === 'zh') {
    return 'zh';
  }
  return 'en';
}

// Set initial locale
i18n.locale = getDeviceLocale();

interface LocalizationContextType {
  locale: SupportedLocale;
  setLocale: (newLocale: SupportedLocale) => void;
  t: (scope: string, options?: TranslateOptions) => string;
  supportedLocales: typeof SUPPORTED_LOCALES;
}

const LocalizationContext = createContext<LocalizationContextType>({
  locale: 'en',
  setLocale: () => {},
  t: (scope: string, options?: TranslateOptions) => i18n.t(scope, options),
  supportedLocales: SUPPORTED_LOCALES,
});

interface LocalizationProviderProps {
  children: ReactNode;
}

export function LocalizationProvider({ children }: LocalizationProviderProps) {
  const [locale, setLocaleState] = useState<SupportedLocale>(() => {
    const initial = getDeviceLocale();
    i18n.locale = initial;
    return initial;
  });

  const [isManualOverride, setIsManualOverride] = useState(false);

  // Restore saved locale preference on mount
  useEffect(() => {
    let isMounted = true;

    async function loadPersistedLocale() {
      try {
        const savedLocale = await AsyncStorage.getItem(LANGUAGE_STORAGE_KEY);
        if (isMounted && savedLocale && isSupportedLocale(savedLocale)) {
          setIsManualOverride(true);
          i18n.locale = savedLocale;
          setLocaleState(savedLocale);
        }
      } catch (error) {
        console.warn('Failed to load persisted language preference:', error);
      }
    }

    loadPersistedLocale();

    return () => {
      isMounted = false;
    };
  }, []);

  const setLocale = (newLocale: SupportedLocale) => {
    setIsManualOverride(true);
    i18n.locale = newLocale;
    setLocaleState(newLocale);
    AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, newLocale).catch((error) => {
      console.warn('Failed to persist language preference:', error);
    });
  };

  // Listen to AppState changes (e.g., when Android user changes system locale in settings and no manual override has been set)
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState: AppStateStatus) => {
      if (nextAppState === 'active' && !isManualOverride) {
        const detectedLocale = getDeviceLocale();
        if (i18n.locale !== detectedLocale) {
          i18n.locale = detectedLocale;
          setLocaleState(detectedLocale);
        }
      }
    });

    return () => {
      subscription.remove();
    };
  }, [isManualOverride]);

  const t = useMemo(() => {
    return (scope: string, options?: TranslateOptions) => {
      return i18n.t(scope, options);
    };
  }, [locale]);

  const contextValue = useMemo(
    () => ({
      locale,
      setLocale,
      t,
      supportedLocales: SUPPORTED_LOCALES,
    }),
    [locale, t]
  );

  return (
    <LocalizationContext.Provider value={contextValue}>
      {children}
    </LocalizationContext.Provider>
  );
}

export function useLocalization() {
  const context = useContext(LocalizationContext);
  if (!context) {
    throw new Error('useLocalization must be used within a LocalizationProvider');
  }
  return context;
}

