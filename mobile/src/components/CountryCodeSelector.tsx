import React, { useCallback, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { COUNTRY_CODES, Country } from '../lib/phone';
import { useLocalization } from '../localization';

type Props = {
  selected: Country | null;
  onSelect: (country: Country) => void;
  /** Red highlight when validation flagged the selector (missing selection). */
  invalid?: boolean;
};

/**
 * Explicit country-code selector (plan.md §8, A3): no preselected default.
 * Powered by @shopify/flash-list for optimized performance with 250+ world countries.
 */
export default function CountryCodeSelector({ selected, onSelect, invalid }: Props) {
  const { t } = useLocalization();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COUNTRY_CODES;
    return COUNTRY_CODES.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.dial.includes(q) ||
        c.name.toLowerCase().includes(q),
    );
  }, [query]);

  const handleSelect = useCallback(
    (item: Country) => {
      onSelect(item);
      setOpen(false);
      setQuery('');
    },
    [onSelect],
  );

  const renderItem = useCallback(
    ({ item }: { item: Country }) => (
      <Pressable
        style={styles.row}
        onPress={() => handleSelect(item)}
        accessibilityRole="button"
        accessibilityLabel={`${item.name}, ${item.dial}`}
      >
        <View style={styles.leftCol}>
          <Text style={styles.rowName} numberOfLines={1}>
            {item.name}
          </Text>
        </View>
        <Text style={styles.rowCode}>
          {item.code} {item.dial}
        </Text>
      </Pressable>
    ),
    [handleSelect],
  );

  return (
    <>
      <Pressable
        style={[styles.pill, invalid && styles.pillInvalid]}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={selected ? `${selected.name} ${selected.dial}` : t('auth.login.countryNotDefault')}
      >
        <View style={styles.pillContent}>
          <Text
            style={selected ? styles.pillText : [styles.pillText, styles.pillTextMuted]}
            numberOfLines={1}
          >
            {selected ? `${selected.name} ${selected.dial}` : t('auth.login.countryNotDefault')}
          </Text>
        </View>
        <Text style={styles.caret}>▾</Text>
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        {/* Tapping the dimmed area outside the sheet closes the selector. */}
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)} accessibilityLabel={t('legal.close')}>
          {/* Inner pressable absorbs taps so they don't bubble to the backdrop. */}
          <Pressable style={styles.sheet}>
            <Text style={styles.title}>{t('auth.login.countrySelectorTitle')}</Text>
            <TextInput
              style={styles.search}
              placeholder={t('auth.login.countrySelectorSearch')}
              placeholderTextColor="#9AA4AE"
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
              autoCapitalize="none"
              clearButtonMode="while-editing"
              accessibilityLabel={t('auth.login.countrySelectorSearch')}
            />
            <View style={styles.listContainer}>
              <FlashList
                data={filtered}
                renderItem={renderItem}
                keyExtractor={(item) => item.code}
                keyboardShouldPersistTaps="handled"
              />
            </View>
            <Pressable style={styles.close} onPress={() => setOpen(false)}>
              <Text style={styles.closeText}>{t('legal.close')}</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 44,
    borderWidth: 2,
    borderColor: 'transparent',
    marginBottom: 12,
  },
  pillContent: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  pillText: { color: '#FFFFFF', fontFamily: 'Poppins_500Medium', fontSize: 14, flexShrink: 1 },
  pillTextMuted: { opacity: 0.7 },
  pillInvalid: { borderColor: '#FF6363' },
  caret: { color: '#FFFFFF', marginLeft: 8 },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 28,
    height: '75%',
  },
  title: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 17,
    color: '#1E293B',
    marginBottom: 12,
  },
  search: {
    backgroundColor: '#F1F5F9',
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 44,
    marginBottom: 8,
    color: '#1E293B',
  },
  listContainer: {
    flex: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E2E8F0',
  },
  leftCol: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 12,
  },
  rowName: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 15,
    color: '#0F172A',
    flexShrink: 1,
  },
  rowCode: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 14,
    color: '#4269E1',
  },
  close: {
    alignItems: 'center',
    marginTop: 12,
  },
  closeText: {
    fontFamily: 'Poppins_600SemiBold',
    color: '#4269E1',
    fontSize: 15,
  },
});
