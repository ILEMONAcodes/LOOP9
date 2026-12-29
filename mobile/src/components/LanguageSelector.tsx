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
    backgroundColor: '#0D2438',
    borderRadius: 999,
    padding: 3,
    alignSelf: 'center',
    borderWidth: 1,
    borderColor: '#16334D',
  },
  button: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonActive: {
    backgroundColor: '#E85D26',
    shadowColor: '#E85D26',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 4,
    elevation: 2,
  },
  text: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 12,
    color: '#8296AB',
  },
  textActive: {
    fontFamily: 'Poppins_800ExtraBold',
    color: '#0D2438',
  },
});
