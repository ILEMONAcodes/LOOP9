import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  TextInput,
  Modal,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { useFocusEffect } from 'expo-router';
import { useLocalization } from '../../localization';
import { errorMessageForCode, errorTextFor, ERROR_ALERT_TITLE_KEY } from '../../lib/format-error';
import { MaterialCatalogItem, materialApi } from '../../lib/domain-api';
import { extractErrorCode } from '../../lib/api';
import { offlineQueue, OfflineQueue, uuidv4 } from '../../lib/offline-queue';
import { getOrCreateDeviceId } from '../../lib/token-store';
import { EmptyState } from '../../components/EmptyState';

interface MaterialItem {
  id: string;
  name: string;
  amount: string;
  unit: string;
}

type OpenPicker = 'material' | null;

const COLORS = {
  bg: '#081A2A',
  surface: '#FFF6E9',
  surfaceMuted: '#FAF3E7',
  brand: '#E85D26',
  brandSoft: '#FDE9DD',
  ink: '#0D2438',
  inkMuted: '#4D6076',
  inkFaint: '#8296AB',
  line: '#EAD9C2',
  danger: '#A82F2F',
  onDark: '#FFF6E9',
  onDarkMuted: '#93A7BA',
  warn: '#F5D98B',
};

/**
 * Localization keys used here:
 *   material.entries, material.logMaterial, material.selectMaterial,
 *   material.amount, material.save, material.emptyCatalog,
 *   material.pendingSync, material.emptyTitle, material.emptySubtitle.
 */
export default function MaterialScreen() {
  const { t } = useLocalization();

  const [materials, setMaterials] = useState<MaterialItem[]>([]);
  const [catalog, setCatalog] = useState<MaterialCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingSync, setPendingSync] = useState(false);
  const hasLoaded = useRef(false);

  // Sheet + form state
  const [modalVisible, setModalVisible] = useState(false);
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [openPicker, setOpenPicker] = useState<OpenPicker>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(
    async (showSpinner: boolean) => {
      if (showSpinner) setLoading(true);
      setLoadError(null);
      try {
        const [catalogRows, consumptionRows] = await Promise.all([
          materialApi.catalog().catch(() => [] as MaterialCatalogItem[]),
          materialApi.myConsumptions().catch(() => [] as Record<string, unknown>[]),
        ]);
        setCatalog(catalogRows);
        setMaterials(
          consumptionRows.map((r) => ({
            id: String(r.id),
            name: String(r.name ?? r.manual_name ?? r.sku),
            amount: String(r.quantity),
            unit: String(r.unit),
          })),
        );
        hasLoaded.current = true;
      } catch (e) {
        setLoadError(errorTextFor(e, t));
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  // P4: retry queued material ops (backoff-aware); shared by focus + pull-to-refresh.
  const syncPendingQueue = useCallback(async () => {
    const pending = await offlineQueue.pendingCount();
    setPendingSync(pending > 0);
    if (pending > 0) {
      await offlineQueue.flush();
    }
    setPendingSync((await offlineQueue.pendingCount()) > 0);
  }, []);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await load(false);
      await syncPendingQueue();
    } finally {
      setRefreshing(false);
    }
  }, [load, syncPendingQueue]);

  useFocusEffect(
    useCallback(() => {
      load(!hasLoaded.current);
      syncPendingQueue();
      void getOrCreateDeviceId(); // ensures device id exists for the device_seq ledger
    }, [load, syncPendingQueue]),
  );

  const selectedCatalog = catalog.find((m) => m.id === selectedMaterialId);
  const handleOpenModal = () => {
    setSelectedMaterialId(null);
    setAmount('');
    setOpenPicker(null);
    setModalVisible(true);
  };

  const handleCloseModal = () => {
    setModalVisible(false);
    setOpenPicker(null);
  };

  const handleSaveMaterial = async () => {
    const qty = Number(amount.replace(',', '.'));
    if (!Number.isFinite(qty) || qty <= 0) {
      Alert.alert(t('material.amount'), t('auth.errors.validation'));
      return;
    }
    if (!selectedCatalog) {
      Alert.alert(t('material.selectMaterial'), t('auth.errors.validation'));
      return;
    }

    setSaving(true);
    try {
      // Catalog path: stock decrement + idempotency handled on the server.
      await materialApi.consume({
        materialId: selectedCatalog.id,
        quantity: qty,
        clientRequestId: uuidv4(),
      });
      handleCloseModal();
      await load(false);
    } catch (e) {
      if (OfflineQueue.isNetworkError(e)) {
        // P4 decision 11: no connectivity -> durable queue, flushed via /sync/batch.
        // Payload keys are snake_case, matching the sync handler contract.
        await offlineQueue.enqueue(
          'material.log_create',
          {
            material_id: selectedCatalog.id,
            quantity: qty,
          },
          `material:${selectedCatalog.id}`,
        );
        setPendingSync(true);
        handleCloseModal();
      } else {
        const info = extractErrorCode(e);
        Alert.alert(t(ERROR_ALERT_TITLE_KEY), errorMessageForCode(info.code, t) ?? info.message ?? String(e));
      }
    } finally {
      setSaving(false);
    }
  };

  const togglePicker = (which: Exclude<OpenPicker, null>) =>
    setOpenPicker((prev) => (prev === which ? null : which));

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar style="light" />

      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerCount}>{materials.length}</Text>
          <Text style={styles.headerLabel}>{t('material.entries')}</Text>
        </View>
        <Pressable
          style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}
          onPress={handleOpenModal}
          accessibilityRole="button"
          accessibilityLabel={t('material.logMaterial')}
        >
          <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
            <Path d="M12 5V19M5 12H19" stroke="#0D2438" strokeWidth="2.6" strokeLinecap="round" />
          </Svg>
          <Text style={styles.addButtonText}>{t('material.logMaterial')}</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#FFFFFF"
            progressBackgroundColor="#081A2A"
            colors={['#FFFFFF']}
          />
        }
      >
        {pendingSync ? (
          <View style={styles.pendingBanner}>
            <View style={styles.pendingDot} />
            <Text style={styles.pendingText}>{t('material.pendingSync')}</Text>
          </View>
        ) : null}
        {loading ? <ActivityIndicator size="small" color="#FFFFFF" style={styles.spinner} /> : null}
        {loadError ? (
          <Pressable onPress={() => load(true)} style={styles.errorBox}>
            <Text style={styles.errorBoxText}>{loadError}</Text>
          </Pressable>
        ) : null}
        {!loading && !loadError && materials.length === 0 ? (
          <EmptyState icon="material" title={t('material.emptyTitle')} subtitle={t('material.emptySubtitle')} />
        ) : null}

        {materials.map((item) => (
          <View key={item.id} style={styles.card}>
            <Text style={styles.cardName} numberOfLines={2}>
              {item.name}
            </Text>
            <View style={styles.qty}>
              <Text style={styles.qtyValue}>{item.amount}</Text>
              <Text style={styles.qtyUnit}>{item.unit}</Text>
            </View>
          </View>
        ))}
      </ScrollView>

      {/* Add material: bottom sheet */}
      <Modal visible={modalVisible} transparent animationType="slide" onRequestClose={handleCloseModal}>
        <KeyboardAvoidingView
          style={styles.sheetRoot}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <Pressable style={styles.backdrop} onPress={handleCloseModal} accessibilityLabel="Close" />
          <View style={styles.sheet}>
            <View style={styles.grabber} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>{t('material.logMaterial')}</Text>
              <Pressable onPress={handleCloseModal} hitSlop={12} style={styles.closeBtn} accessibilityRole="button">
                <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
                  <Path d="M18 6L6 18M6 6L18 18" stroke={COLORS.inkMuted} strokeWidth="2.6" strokeLinecap="round" />
                </Svg>
              </Pressable>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.sheetBody}
            >
              {/* Material */}
              <View>
                <PickerTrigger
                  value={selectedCatalog ? `${selectedCatalog.name} (${selectedCatalog.unit})` : undefined}
                  placeholder={t('material.selectMaterial')}
                  open={openPicker === 'material'}
                  onPress={() => togglePicker('material')}
                />
                {openPicker === 'material' ? (
                  <View style={styles.options}>
                    {catalog.length === 0 ? (
                      <Text style={styles.emptyCatalog}>{t('material.emptyCatalog')}</Text>
                    ) : (
                      <ScrollView nestedScrollEnabled style={styles.optionsScroll} keyboardShouldPersistTaps="handled">
                        {catalog.map((m) => (
                          <Option
                            key={m.id}
                            label={`${m.name} (${m.unit})`}
                            selected={m.id === selectedMaterialId}
                            onPress={() => {
                              setSelectedMaterialId(m.id);
                              setOpenPicker(null);
                            }}
                          />
                        ))}
                      </ScrollView>
                    )}
                  </View>
                ) : null}
              </View>

              {/* Amount + unit */}
              <View style={styles.amountRow}>
                <TextInput
                  style={[styles.input, styles.amountInput]}
                  placeholder={t('material.amount')}
                  placeholderTextColor={COLORS.inkFaint}
                  keyboardType="decimal-pad"
                  value={amount}
                  onChangeText={setAmount}
                />
                {selectedCatalog ? (
                  <View style={styles.unitFixed}>
                    <Text style={styles.unitFixedText}>{selectedCatalog.unit}</Text>
                  </View>
                ) : null}
              </View>

              <Pressable
                style={({ pressed }) => [styles.submit, pressed && styles.pressed, saving && styles.disabled]}
                onPress={handleSaveMaterial}
                disabled={saving}
                accessibilityRole="button"
              >
                {saving ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.submitText}>{t('material.save')}</Text>
                )}
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

function PickerTrigger({
  value,
  placeholder,
  open,
  invalid,
  onPress,
}: {
  value?: string;
  placeholder: string;
  open: boolean;
  invalid?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={[styles.input, styles.trigger, open && styles.triggerOpen]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
    >
      <Text
        style={[styles.triggerText, !value && styles.triggerPlaceholder, !value && invalid && styles.triggerInvalid]}
        numberOfLines={1}
      >
        {value ?? placeholder}
      </Text>
      <Svg width={18} height={18} viewBox="0 0 24 24" fill="none" style={open ? styles.chevronOpen : undefined}>
        <Path d="M6 9L12 15L18 9" stroke={COLORS.inkMuted} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </Pressable>
  );
}

function Option({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.option, pressed && styles.optionPressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
    >
      <Text style={[styles.optionText, selected && styles.optionTextSelected]} numberOfLines={1}>
        {label}
      </Text>
      {selected ? (
        <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
          <Path d="M5 13L9 17L19 7" stroke={COLORS.brand} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 18,
  },
  headerCount: { fontFamily: 'Poppins_900Black', fontSize: 38, color: COLORS.onDark, letterSpacing: -0.5, lineHeight: 38 },
  headerLabel: { fontFamily: 'Poppins_500Medium', fontSize: 14, color: COLORS.onDarkMuted },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: COLORS.brand,
  },
  addButtonText: { fontFamily: 'Poppins_800ExtraBold', fontSize: 14, color: '#0D2438' },
  pressed: { opacity: 0.85 },
  disabled: { opacity: 0.5 },

  // List
  list: { paddingHorizontal: 20, paddingBottom: 40 },
  spinner: { marginVertical: 24 },
  errorBox: { backgroundColor: 'rgba(255, 138, 122, 0.14)', borderRadius: 16, padding: 14, marginBottom: 12 },
  errorBoxText: { fontFamily: 'Poppins_500Medium', fontSize: 13, color: '#FFD9D2', textAlign: 'center' },
  pendingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(233, 180, 76, 0.12)',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 14,
  },
  pendingDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS.warn },
  pendingText: { flex: 1, fontFamily: 'Poppins_500Medium', fontSize: 13, color: COLORS.warn },

  card: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: COLORS.surface,
    borderRadius: 24,
    paddingVertical: 16,
    paddingHorizontal: 18,
    marginBottom: 10,
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
    elevation: 3,
  },
  cardName: { flex: 1, fontFamily: 'Poppins_800ExtraBold', fontSize: 15, lineHeight: 21, color: COLORS.ink },
  qty: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    backgroundColor: COLORS.brandSoft,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  qtyValue: { fontFamily: 'Poppins_600SemiBold', fontSize: 15, color: COLORS.brand },
  qtyUnit: { fontFamily: 'Poppins_500Medium', fontSize: 12, color: COLORS.brand },

  // Sheet
  sheetRoot: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(8, 26, 42, 0.6)' },
  sheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '88%',
    paddingTop: 8,
  },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: COLORS.line },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 6,
  },
  sheetTitle: { fontFamily: 'Poppins_600SemiBold', fontSize: 18, color: COLORS.ink, letterSpacing: -0.2 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 20,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetBody: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 28, gap: 12 },

  input: {
    height: 50,
    borderRadius: 16,
    paddingHorizontal: 16,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1.5,
    borderColor: 'transparent',
    fontFamily: 'Poppins_400Regular',
    fontSize: 15,
    color: COLORS.ink,
  },
  trigger: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  triggerOpen: { borderColor: COLORS.brand, backgroundColor: COLORS.surface },
  triggerText: { flex: 1, fontFamily: 'Poppins_400Regular', fontSize: 15, color: COLORS.ink },
  triggerPlaceholder: { color: COLORS.inkMuted },
  triggerInvalid: { color: COLORS.danger },
  chevronOpen: { transform: [{ rotate: '180deg' }] },

  // Inline option lists (no absolute positioning, so no z-index/elevation conflicts)
  options: {
    marginTop: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.line,
    backgroundColor: COLORS.surface,
    overflow: 'hidden',
  },
  optionsScroll: { maxHeight: 200 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  optionPressed: { backgroundColor: COLORS.surfaceMuted },
  optionText: { flex: 1, fontFamily: 'Poppins_400Regular', fontSize: 14, color: COLORS.ink },
  optionTextSelected: { fontFamily: 'Poppins_600SemiBold', color: COLORS.brand },
  emptyCatalog: { fontFamily: 'Poppins_400Regular', fontSize: 14, color: COLORS.inkMuted, padding: 16 },

  amountRow: { flexDirection: 'row', gap: 10 },
  amountInput: { flex: 1 },
  unitFixed: {
    minWidth: 72,
    height: 50,
    paddingHorizontal: 16,
    borderRadius: 16,
    backgroundColor: COLORS.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unitFixedText: { fontFamily: 'Poppins_600SemiBold', fontSize: 15, color: COLORS.brand },

  submit: {
    height: 52,
    borderRadius: 18,
    backgroundColor: COLORS.brand,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  submitText: { fontFamily: 'Poppins_800ExtraBold', fontSize: 15, color: '#0D2438' },
});
