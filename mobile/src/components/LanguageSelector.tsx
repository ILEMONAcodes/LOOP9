import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useLocalization, SupportedLocale } from '../localization';

export default function LanguageSelector() {
  const { locale, setLocale, supportedLocales } = useLocalization();

  return (
    <View style={styles.container}>
      {supportedLocales.map((item) => {
        const isActive = locale === item.code;
        return (
          <TouchableOpacity
            key={item.code}
            onPress={() => setLocale(item.code as SupportedLocale)}
            style={[styles.button, isActive && styles.buttonActive]}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={`Change language to ${item.name}`}
          >
            <Text style={[styles.text, isActive && styles.textActive]}>
              {item.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    backgroundColor: '#1E293B',
    borderRadius: 20,
    padding: 3,
    alignSelf: 'center',
    borderWidth: 1,
    borderColor: '#334155',
  },
  button: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonActive: {
    backgroundColor: '#4269E1',
    shadowColor: '#4269E1',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 4,
    elevation: 2,
  },
  text: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 12,
    color: '#94A3B8',
  },
  textActive: {
    fontFamily: 'Poppins_700Bold',
    color: '#FFFFFF',
  },
});
