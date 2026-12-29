import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  TextInput,
  Alert,
  Platform,
  Modal,
  Image,
  Dimensions,
  KeyboardAvoidingView,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import Svg, { Path, Circle, Rect } from 'react-native-svg';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { useLocalization } from '../../localization';
import {
  receiptsApi,
  type ReceiptItem,
  type ReceiptCategory,
  type ReceiptStatus,
  type PaymentMethod,
} from '../../lib/receipts-api';
import { timeApi, type ProjectOption } from '../../lib/domain-api';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

/* ---------------- Palette ---------------- */
const COLORS = {
  bg: '#081A2A',
  card: '#081A2A',
  cardElevated: '#16334D',
  cardSubtle: '#0D2438',
  border: '#24425E',
  borderLight: 'rgba(255, 255, 255, 0.08)',
  primary: '#E85D26',
  primarySoft: 'rgba(232, 93, 38, 0.15)',
  text: '#FFF6E9',
  textSecondary: '#8296AB',
  muted: '#4D6076',
  success: '#0E7C4A',
  successSoft: 'rgba(14, 124, 74, 0.15)',
  warning: '#E9B44C',
  warningSoft: 'rgba(233, 180, 76, 0.15)',
  danger: '#C93B3B',
  dangerSoft: 'rgba(201, 59, 59, 0.15)',
  cyan: '#1D6F9F',
  cyanSoft: 'rgba(142, 207, 232, 0.15)',
  purple: '#1D6F9F',
  purpleSoft: 'rgba(29, 111, 159, 0.15)',
  pink: '#C93B3B',
  pinkSoft: 'rgba(201, 59, 59, 0.15)',
};

/* ---------------- Icons ---------------- */
const BackIcon = ({ size = 24, color = '#FFFFFF' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M15 18l-6-6 6-6" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const PlusIcon = ({ size = 18, color = '#FFFFFF' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M12 5v14M5 12h14" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const SearchIcon = ({ size = 18, color = '#8296AB' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="11" cy="11" r="7" stroke={color} strokeWidth="2" />
    <Path d="M16.5 16.5L21 21" stroke={color} strokeWidth="2" strokeLinecap="round" />
  </Svg>
);

const CloseCircleIcon = ({ size = 18, color = '#8296AB' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="9" fill={color} />
    <Path d="M9 9l6 6M15 9l-6 6" stroke="#081A2A" strokeWidth="2" strokeLinecap="round" />
  </Svg>
);

const CameraIcon = ({ size = 20, color = '#FFFFFF' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Circle cx="12" cy="13" r="4" stroke={color} strokeWidth="2" />
  </Svg>
);

const GalleryIcon = ({ size = 20, color = '#FFFFFF' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="3" y="3" width="18" height="18" rx="2" stroke={color} strokeWidth="2" />
    <Circle cx="8.5" cy="8.5" r="1.5" fill={color} />
    <Path d="M21 15l-5-5L5 21" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const FileIcon = ({ size = 20, color = '#FFFFFF' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path d="M13 2v7h7" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const ShareIcon = ({ size = 18, color = '#FFFFFF' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="18" cy="5" r="3" stroke={color} strokeWidth="2" />
    <Circle cx="6" cy="12" r="3" stroke={color} strokeWidth="2" />
    <Circle cx="18" cy="19" r="3" stroke={color} strokeWidth="2" />
    <Path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98" stroke={color} strokeWidth="2" />
  </Svg>
);

const EditIcon = ({ size = 18, color = '#FFFFFF' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

const TrashIcon = ({ size = 18, color = '#C93B3B' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2M10 11v6M14 11v6"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

const CloseIcon = ({ size = 20, color = '#FFFFFF' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M18 6L6 18M6 6l12 12" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const ReceiptGlyph = ({ size = 20, color = '#FFFFFF' }: { size?: number; color?: string }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M4 2v20l3-2 3 2 3-2 3 2 4-2V2l-4 2-3-2-3 2-3-2-3 2z"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path d="M8 8h8M8 12h8M8 16h5" stroke={color} strokeWidth="2" strokeLinecap="round" />
  </Svg>
);

const CATEGORY_META: Record<
  ReceiptCategory,
  { labelKey: string; color: string; softColor: string; icon: string }
> = {
  fuel: { labelKey: 'receipts.categories.fuel', color: COLORS.warning, softColor: COLORS.warningSoft, icon: '⛽' },
  material: { labelKey: 'receipts.categories.material', color: COLORS.primary, softColor: COLORS.primarySoft, icon: '🧱' },
  tools: { labelKey: 'receipts.categories.tools', color: COLORS.purple, softColor: COLORS.purpleSoft, icon: '🔧' },
  parking: { labelKey: 'receipts.categories.parking', color: COLORS.cyan, softColor: COLORS.cyanSoft, icon: '🅿️' },
  meals: { labelKey: 'receipts.categories.meals', color: COLORS.pink, softColor: COLORS.pinkSoft, icon: '☕' },
  other: { labelKey: 'receipts.categories.other', color: COLORS.success, softColor: COLORS.successSoft, icon: '🧾' },
};

export default function ReceiptsScreen() {
  const router = useRouter();
  const { t } = useLocalization();

  /* State */
  const [receipts, setReceipts] = useState<ReceiptItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStatus, setSelectedStatus] = useState<'all' | ReceiptStatus>('all');
  const [selectedCategory, setSelectedCategory] = useState<'all' | ReceiptCategory>('all');

  /* Modals */
  const [addModalVisible, setAddModalVisible] = useState(false);
  const [detailModalVisible, setDetailModalVisible] = useState(false);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [imageViewerVisible, setImageViewerVisible] = useState(false);
  const [selectedReceipt, setSelectedReceipt] = useState<ReceiptItem | null>(null);

  /* Form Fields */
  const [formMerchant, setFormMerchant] = useState('');
  const [formAmount, setFormAmount] = useState('');
  const [formCategory, setFormCategory] = useState<ReceiptCategory>('fuel');
  const [formProjectId, setFormProjectId] = useState<string | null>(null);
  const [formPaymentMethod, setFormPaymentMethod] = useState<PaymentMethod>('company_card');
  const [formNotes, setFormNotes] = useState('');
  const [formImageUri, setFormImageUri] = useState<string>('');
  const [formFileType, setFormFileType] = useState<'image' | 'pdf'>('image');
  const [formDate, setFormDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [submitting, setSubmitting] = useState(false);

  /* Load receipts & projects */
  const loadData = useCallback(async () => {
    try {
      const [loadedReceipts, loadedProjects] = await Promise.all([
        receiptsApi.list(),
        timeApi.projects().catch(() => [] as ProjectOption[]),
      ]);
      setReceipts(loadedReceipts);
      if (Array.isArray(loadedProjects)) {
        setProjects(loadedProjects);
      }
    } catch (err) {
      console.warn('[ReceiptsScreen] Failed to load data:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    loadData();
  }, [loadData]);

  /* KPI Summary */
  const summary = useMemo(() => {
    return receiptsApi.getSummary(receipts);
  }, [receipts]);

  /* Filtered list */
  const filteredReceipts = useMemo(() => {
    let result = receipts;

    if (selectedStatus !== 'all') {
      result = result.filter((r) => r.status === selectedStatus);
    }

    if (selectedCategory !== 'all') {
      result = result.filter((r) => r.category === selectedCategory);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter(
        (r) =>
          r.merchant.toLowerCase().includes(q) ||
          (r.projectName && r.projectName.toLowerCase().includes(q)) ||
          (r.notes && r.notes.toLowerCase().includes(q)) ||
          r.amount.toString().includes(q)
      );
    }

    return result;
  }, [receipts, selectedStatus, selectedCategory, searchQuery]);

  /* Photo / Document Picking */
  const handleTakePhoto = async () => {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(t('common.error'), t('receipts.cameraPermissionDenied'));
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'] as any,
        allowsEditing: true,
        quality: 0.85,
      });
      if (!result.canceled && result.assets && result.assets[0]) {
        setFormImageUri(result.assets[0].uri);
        setFormFileType('image');
      }
    } catch (err) {
      console.warn('[ReceiptsScreen] Camera error:', err);
    }
  };

  const handleChooseGallery = async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(t('common.error'), t('receipts.galleryPermissionDenied'));
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'] as any,
        allowsEditing: true,
        quality: 0.85,
      });
      if (!result.canceled && result.assets && result.assets[0]) {
        setFormImageUri(result.assets[0].uri);
        setFormFileType('image');
      }
    } catch (err) {
      console.warn('[ReceiptsScreen] Gallery error:', err);
    }
  };

  const handleUploadDocument = async () => {
    try {
      const doc = await DocumentPicker.getDocumentAsync({
        type: ['image/*', 'application/pdf'],
        copyToCacheDirectory: true,
      });
      if (!doc.canceled && doc.assets && doc.assets[0]) {
        const asset = doc.assets[0];
        setFormImageUri(asset.uri);
        setFormFileType(asset.mimeType === 'application/pdf' ? 'pdf' : 'image');
      }
    } catch (err) {
      console.warn('[ReceiptsScreen] Document picker error:', err);
    }
  };

  /* Open Add Modal */
  const openAddModal = () => {
    setFormMerchant('');
    setFormAmount('');
    setFormCategory('fuel');
    setFormProjectId(projects[0]?.id || null);
    setFormPaymentMethod('company_card');
    setFormNotes('');
    setFormImageUri('');
    setFormFileType('image');
    setFormDate(new Date().toISOString().split('T')[0]);
    setAddModalVisible(true);
  };

  /* Submit New Receipt */
  const handleCreateReceipt = async () => {
    if (!formMerchant.trim()) {
      Alert.alert(t('common.error'), t('receipts.merchantRequired'));
      return;
    }
    const parsedAmount = parseFloat(formAmount.replace(',', '.'));
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      Alert.alert(t('common.error'), t('receipts.amountRequired'));
      return;
    }
    if (!formImageUri) {
      Alert.alert(t('common.error'), t('receipts.photoRequired'));
      return;
    }

    setSubmitting(true);
    try {
      const selectedProj = projects.find((p) => p.id === formProjectId);
      const created = await receiptsApi.create({
        merchant: formMerchant,
        amount: parsedAmount,
        currency: 'EUR',
        date: formDate,
        category: formCategory,
        projectId: formProjectId,
        projectName: selectedProj ? selectedProj.name : null,
        paymentMethod: formPaymentMethod,
        notes: formNotes,
        imageUri: formImageUri,
        fileType: formFileType,
      });

      setReceipts((prev) => [created, ...prev]);
      setAddModalVisible(false);
      Alert.alert(t('receipts.receiptDetails'), t('receipts.successCreated'));
    } catch (err) {
      console.warn('[ReceiptsScreen] Create failed:', err);
      Alert.alert(t('common.error'), 'Failed to save receipt. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  /* Open Edit Modal */
  const openEditModal = (receipt: ReceiptItem) => {
    setSelectedReceipt(receipt);
    setFormMerchant(receipt.merchant);
    setFormAmount(receipt.amount.toFixed(2));
    setFormCategory(receipt.category);
    setFormProjectId(receipt.projectId || null);
    setFormPaymentMethod(receipt.paymentMethod);
    setFormNotes(receipt.notes || '');
    setFormImageUri(receipt.imageUri);
    setFormFileType(receipt.fileType);
    setFormDate(receipt.date);
    setEditModalVisible(true);
  };

  /* Submit Edit */
  const handleUpdateReceipt = async () => {
    if (!selectedReceipt) return;
    if (!formMerchant.trim()) {
      Alert.alert(t('common.error'), t('receipts.merchantRequired'));
      return;
    }
    const parsedAmount = parseFloat(formAmount.replace(',', '.'));
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      Alert.alert(t('common.error'), t('receipts.amountRequired'));
      return;
    }

    setSubmitting(true);
    try {
      const selectedProj = projects.find((p) => p.id === formProjectId);
      const updated = await receiptsApi.update(selectedReceipt.id, {
        merchant: formMerchant,
        amount: parsedAmount,
        category: formCategory,
        projectId: formProjectId,
        projectName: selectedProj ? selectedProj.name : null,
        paymentMethod: formPaymentMethod,
        notes: formNotes,
        imageUri: formImageUri,
        fileType: formFileType,
        date: formDate,
      });

      setReceipts((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setSelectedReceipt(updated);
      setEditModalVisible(false);
      Alert.alert(t('receipts.receiptDetails'), t('receipts.successUpdated'));
    } catch (err) {
      console.warn('[ReceiptsScreen] Update failed:', err);
      Alert.alert(t('common.error'), 'Failed to update receipt.');
    } finally {
      setSubmitting(false);
    }
  };

  /* Delete Receipt */
  const handleDeleteReceipt = (receipt: ReceiptItem) => {
    Alert.alert(
      t('receipts.deleteReceipt'),
      t('receipts.deleteConfirm'),
      [
        { text: t('common.error') === '错误' ? '取消' : 'Cancel', style: 'cancel' },
        {
          text: t('receipts.deleteReceipt'),
          style: 'destructive',
          onPress: async () => {
            try {
              await receiptsApi.delete(receipt.id);
              setReceipts((prev) => prev.filter((r) => r.id !== receipt.id));
              setDetailModalVisible(false);
              setEditModalVisible(false);
              setSelectedReceipt(null);
            } catch (err) {
              console.warn('[ReceiptsScreen] Delete failed:', err);
            }
          },
        },
      ]
    );
  };

  /* Share Receipt */
  const handleShareReceipt = async (receipt: ReceiptItem) => {
    try {
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        Alert.alert(t('common.error'), 'Sharing is not available on this device.');
        return;
      }
      await Sharing.shareAsync(receipt.imageUri);
    } catch (err) {
      console.warn('[ReceiptsScreen] Share error:', err);
    }
  };

  /* Category Chip helper */
  const categoryChips: { key: 'all' | ReceiptCategory; label: string }[] = [
    { key: 'all', label: t('receipts.categories.all') },
    { key: 'fuel', label: `${CATEGORY_META.fuel.icon} ${t('receipts.categories.fuel')}` },
    { key: 'material', label: `${CATEGORY_META.material.icon} ${t('receipts.categories.material')}` },
    { key: 'tools', label: `${CATEGORY_META.tools.icon} ${t('receipts.categories.tools')}` },
    { key: 'parking', label: `${CATEGORY_META.parking.icon} ${t('receipts.categories.parking')}` },
    { key: 'meals', label: `${CATEGORY_META.meals.icon} ${t('receipts.categories.meals')}` },
    { key: 'other', label: `${CATEGORY_META.other.icon} ${t('receipts.categories.other')}` },
  ];

  /* Status Badge Helper */
  const renderStatusBadge = (status: ReceiptStatus) => {
    let bg = COLORS.warningSoft;
    let text = COLORS.warning;
    let label = t('receipts.status.pending');

    if (status === 'approved') {
      bg = COLORS.successSoft;
      text = COLORS.success;
      label = t('receipts.status.approved');
    } else if (status === 'reimbursed') {
      bg = COLORS.cyanSoft;
      text = COLORS.cyan;
      label = t('receipts.status.reimbursed');
    }

    return (
      <View style={[styles.statusBadge, { backgroundColor: bg }]}>
        <View style={[styles.statusDot, { backgroundColor: text }]} />
        <Text style={[styles.statusBadgeText, { color: text }]} numberOfLines={1}>
          {label}
        </Text>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar style="light" />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          activeOpacity={0.7}
          onPress={() => router.back()}
          accessibilityLabel={t('receipts.back')}
        >
          <BackIcon size={22} />
        </TouchableOpacity>

        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {t('receipts.title')}
          </Text>
          <Text style={styles.headerSubtitle} numberOfLines={1} ellipsizeMode="tail">
            {t('receipts.subtitle')}
          </Text>
        </View>

        <TouchableOpacity
          style={styles.addButton}
          activeOpacity={0.85}
          onPress={openAddModal}
          accessibilityLabel={t('receipts.addReceipt')}
        >
          <PlusIcon size={16} color="#FFFFFF" />
          <Text style={styles.addButtonText}>{t('receipts.addReceipt')}</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={COLORS.primary}
            colors={[COLORS.primary]}
          />
        }
      >
        {/* KPI Summary Cards */}
        <View style={styles.kpiContainer}>
          <View style={[styles.kpiCard, styles.kpiCardMain]}>
            <View style={styles.kpiTopRow}>
              <Text style={styles.kpiLabel}>{t('receipts.totalSpent')}</Text>
              <View style={styles.kpiIconBox}>
                <ReceiptGlyph size={18} color={COLORS.primary} />
              </View>
            </View>
            <Text style={styles.kpiValueMain} numberOfLines={1} adjustsFontSizeToFit>
              € {summary.totalAmount.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </Text>
            <Text style={styles.kpiSubtext}>
              {summary.count} {t('receipts.title').toLowerCase()}
            </Text>
          </View>

          <View style={styles.kpiRow}>
            <View style={[styles.kpiCardSmall, { borderColor: 'rgba(233, 180, 76, 0.25)' }]}>
              <Text style={styles.kpiSmallLabel} numberOfLines={1} ellipsizeMode="tail">
                {t('receipts.pendingCount')}
              </Text>
              <View style={styles.kpiNumberRow}>
                <Text style={[styles.kpiSmallValue, { color: COLORS.warning }]}>{summary.pendingCount}</Text>
                <View style={[styles.kpiIndicator, { backgroundColor: COLORS.warning }]} />
              </View>
            </View>

            <View style={[styles.kpiCardSmall, { borderColor: 'rgba(14, 124, 74, 0.25)' }]}>
              <Text style={styles.kpiSmallLabel} numberOfLines={1} ellipsizeMode="tail">
                {t('receipts.approvedCount')}
              </Text>
              <View style={styles.kpiNumberRow}>
                <Text style={[styles.kpiSmallValue, { color: COLORS.success }]}>{summary.approvedCount}</Text>
                <View style={[styles.kpiIndicator, { backgroundColor: COLORS.success }]} />
              </View>
            </View>
          </View>
        </View>

        {/* Search Bar */}
        <View style={styles.searchBar}>
          <SearchIcon size={18} color={COLORS.muted} />
          <TextInput
            style={styles.searchInput}
            placeholder={t('receipts.searchPlaceholder')}
            placeholderTextColor={COLORS.muted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            returnKeyType="search"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <CloseCircleIcon size={18} color={COLORS.muted} />
            </TouchableOpacity>
          )}
        </View>

        {/* Status Filter Tabs (Horizontal Scroll - Never overlaps) */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.statusTabsScroll}
          contentContainerStyle={styles.statusTabsScrollContent}
        >
          {(['all', 'pending', 'approved', 'reimbursed'] as const).map((statusKey) => {
            const active = selectedStatus === statusKey;
            const label =
              statusKey === 'all'
                ? t('receipts.status.all')
                : statusKey === 'pending'
                ? t('receipts.status.pending')
                : statusKey === 'approved'
                ? t('receipts.status.approved')
                : t('receipts.status.reimbursed');

            const count =
              statusKey === 'all'
                ? receipts.length
                : receipts.filter((r) => r.status === statusKey).length;

            return (
              <TouchableOpacity
                key={statusKey}
                style={[styles.statusTab, active && styles.statusTabActive]}
                activeOpacity={0.8}
                onPress={() => setSelectedStatus(statusKey)}
              >
                <Text style={[styles.statusTabText, active && styles.statusTabTextActive]}>
                  {label}
                </Text>
                <View style={[styles.statusTabBadge, active && styles.statusTabBadgeActive]}>
                  <Text style={[styles.statusTabBadgeText, active && styles.statusTabBadgeTextActive]}>
                    {count}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Category Horizontal Filter Chips */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.categoryScroll}
          contentContainerStyle={styles.categoryScrollContent}
        >
          {categoryChips.map((chip) => {
            const active = selectedCategory === chip.key;
            return (
              <TouchableOpacity
                key={chip.key}
                style={[styles.categoryChip, active && styles.categoryChipActive]}
                activeOpacity={0.8}
                onPress={() => setSelectedCategory(chip.key)}
              >
                <Text style={[styles.categoryChipText, active && styles.categoryChipTextActive]}>
                  {chip.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Receipts List */}
        <View style={styles.listSection}>
          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={COLORS.primary} />
            </View>
          ) : filteredReceipts.length === 0 ? (
            <View style={styles.emptyCard}>
              <View style={styles.emptyIconCircle}>
                <ReceiptGlyph size={32} color={COLORS.muted} />
              </View>
              <Text style={styles.emptyTitle}>{t('receipts.emptyTitle')}</Text>
              <Text style={styles.emptySubtitle}>{t('receipts.emptySubtitle')}</Text>
              <TouchableOpacity style={styles.emptyButton} activeOpacity={0.85} onPress={openAddModal}>
                <PlusIcon size={16} color="#FFFFFF" />
                <Text style={styles.emptyButtonText}>{t('receipts.addReceipt')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            filteredReceipts.map((item) => {
              const meta = CATEGORY_META[item.category] || CATEGORY_META.other;
              return (
                <TouchableOpacity
                  key={item.id}
                  style={styles.receiptCard}
                  activeOpacity={0.88}
                  onPress={() => {
                    setSelectedReceipt(item);
                    setDetailModalVisible(true);
                  }}
                >
                  {/* Left: Thumbnail */}
                  <TouchableOpacity
                    style={styles.thumbnailWrap}
                    activeOpacity={0.8}
                    onPress={() => {
                      setSelectedReceipt(item);
                      setImageViewerVisible(true);
                    }}
                  >
                    {item.fileType === 'pdf' ? (
                      <View style={[styles.pdfThumbnail, { backgroundColor: meta.softColor }]}>
                        <FileIcon size={24} color={meta.color} />
                        <Text style={[styles.pdfThumbText, { color: meta.color }]}>PDF</Text>
                      </View>
                    ) : (
                      <Image source={{ uri: item.imageUri }} style={styles.thumbnailImage} resizeMode="cover" />
                    )}
                  </TouchableOpacity>

                  {/* Center: Details */}
                  <View style={styles.receiptInfo}>
                    <View style={styles.merchantRow}>
                      <Text style={styles.merchantText} numberOfLines={1} ellipsizeMode="tail">
                        {item.merchant}
                      </Text>
                    </View>

                    <View style={styles.badgeRow}>
                      <View style={[styles.categoryPill, { backgroundColor: meta.softColor }]}>
                        <Text style={[styles.categoryPillText, { color: meta.color }]}>
                          {meta.icon} {t(meta.labelKey)}
                        </Text>
                      </View>

                      <View style={styles.paymentMethodPill}>
                        <Text style={styles.paymentMethodPillText} numberOfLines={1} ellipsizeMode="tail">
                          {item.paymentMethod === 'company_card'
                            ? t('receipts.paymentMethods.companyCard')
                            : t('receipts.paymentMethods.privateAdvance')}
                        </Text>
                      </View>
                    </View>

                    {item.projectName ? (
                      <Text style={styles.projectText} numberOfLines={1} ellipsizeMode="tail">
                        📁 {item.projectName}
                      </Text>
                    ) : null}

                    <Text style={styles.dateText}>{item.date}</Text>
                  </View>

                  {/* Right: Amount & Status (Guaranteed Width & never overlaps) */}
                  <View style={styles.receiptRight}>
                    <Text style={styles.amountText} numberOfLines={1}>
                      € {item.amount.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </Text>
                    {renderStatusBadge(item.status)}
                  </View>
                </TouchableOpacity>
              );
            })
          )}
        </View>
      </ScrollView>

      {/* ================= ADD RECEIPT MODAL ================= */}
      <Modal
        visible={addModalVisible}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setAddModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
                <Text style={styles.modalTitle} numberOfLines={1}>{t('receipts.addReceipt')}</Text>
                <Text style={styles.modalSubtitle} numberOfLines={1} ellipsizeMode="tail">{t('receipts.subtitle')}</Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseButton}
                activeOpacity={0.7}
                onPress={() => setAddModalVisible(false)}
              >
                <CloseIcon size={20} color={COLORS.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={{ paddingBottom: 24 }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {/* Photo preview / upload box */}
              <Text style={styles.inputLabel}>{t('receipts.viewReceipt')}</Text>
              {formImageUri ? (
                <View style={styles.attachedPreviewContainer}>
                  <Image source={{ uri: formImageUri }} style={styles.attachedImage} resizeMode="cover" />
                  <View style={styles.attachedImageOverlay}>
                    <TouchableOpacity
                      style={styles.retakeBtn}
                      activeOpacity={0.8}
                      onPress={handleTakePhoto}
                    >
                      <CameraIcon size={16} />
                      <Text style={styles.retakeBtnText}>{t('receipts.retake')}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.removePhotoBtn}
                      activeOpacity={0.8}
                      onPress={() => setFormImageUri('')}
                    >
                      <TrashIcon size={16} color="#FFFFFF" />
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <View style={styles.captureMethodsRow}>
                  <TouchableOpacity
                    style={[styles.captureMethodBtn, { borderColor: COLORS.primary }]}
                    activeOpacity={0.8}
                    onPress={handleTakePhoto}
                  >
                    <View style={[styles.captureIconCircle, { backgroundColor: COLORS.primarySoft }]}>
                      <CameraIcon size={20} color={COLORS.primary} />
                    </View>
                    <Text style={styles.captureBtnText} numberOfLines={1}>{t('receipts.scanReceipt')}</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.captureMethodBtn}
                    activeOpacity={0.8}
                    onPress={handleChooseGallery}
                  >
                    <View style={[styles.captureIconCircle, { backgroundColor: COLORS.purpleSoft }]}>
                      <GalleryIcon size={20} color={COLORS.purple} />
                    </View>
                    <Text style={styles.captureBtnText} numberOfLines={1}>{t('receipts.chooseGallery')}</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.captureMethodBtn}
                    activeOpacity={0.8}
                    onPress={handleUploadDocument}
                  >
                    <View style={[styles.captureIconCircle, { backgroundColor: COLORS.cyanSoft }]}>
                      <FileIcon size={20} color={COLORS.cyan} />
                    </View>
                    <Text style={styles.captureBtnText} numberOfLines={1}>{t('receipts.uploadFile')}</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Merchant */}
              <Text style={styles.inputLabel}>{t('receipts.merchant')}</Text>
              <TextInput
                style={styles.textInput}
                placeholder={t('receipts.merchantPlaceholder')}
                placeholderTextColor={COLORS.muted}
                value={formMerchant}
                onChangeText={setFormMerchant}
              />

              {/* Amount & Date in 2 columns */}
              <View style={styles.formRow2}>
                <View style={styles.formCol}>
                  <Text style={styles.inputLabel}>{t('receipts.amount')}</Text>
                  <TextInput
                    style={styles.textInput}
                    placeholder="0.00"
                    placeholderTextColor={COLORS.muted}
                    keyboardType="numeric"
                    value={formAmount}
                    onChangeText={setFormAmount}
                  />
                </View>

                <View style={styles.formCol}>
                  <Text style={styles.inputLabel}>{t('receipts.date')}</Text>
                  <TextInput
                    style={styles.textInput}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={COLORS.muted}
                    value={formDate}
                    onChangeText={setFormDate}
                  />
                </View>
              </View>

              {/* Category selector */}
              <Text style={styles.inputLabel}>{t('receipts.category')}</Text>
              <View style={styles.categoryPickerRow}>
                {(['fuel', 'material', 'tools', 'parking', 'meals', 'other'] as ReceiptCategory[]).map((cat) => {
                  const meta = CATEGORY_META[cat];
                  const selected = formCategory === cat;
                  return (
                    <TouchableOpacity
                      key={cat}
                      style={[
                        styles.categoryPickChip,
                        selected && { backgroundColor: meta.softColor, borderColor: meta.color },
                      ]}
                      activeOpacity={0.8}
                      onPress={() => setFormCategory(cat)}
                    >
                      <Text style={styles.categoryPickIcon}>{meta.icon}</Text>
                      <Text style={[styles.categoryPickText, selected && { color: meta.color, fontWeight: '700' }]}>
                        {t(meta.labelKey)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Project selector */}
              <Text style={styles.inputLabel}>{t('receipts.project')}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.projectScroll}>
                <TouchableOpacity
                  style={[styles.projectChip, formProjectId === null && styles.projectChipActive]}
                  onPress={() => setFormProjectId(null)}
                >
                  <Text style={[styles.projectChipText, formProjectId === null && styles.projectChipTextActive]}>
                    -- {t('receipts.selectProject')} --
                  </Text>
                </TouchableOpacity>
                {projects.map((proj) => {
                  const selected = formProjectId === proj.id;
                  return (
                    <TouchableOpacity
                      key={proj.id}
                      style={[styles.projectChip, selected && styles.projectChipActive]}
                      onPress={() => setFormProjectId(proj.id)}
                    >
                      <Text style={[styles.projectChipText, selected && styles.projectChipTextActive]}>
                        📁 {proj.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              {/* Payment Method */}
              <Text style={styles.inputLabel}>{t('receipts.paymentMethod')}</Text>
              <View style={styles.paymentMethodRow}>
                <TouchableOpacity
                  style={[
                    styles.paymentMethodOption,
                    formPaymentMethod === 'company_card' && styles.paymentMethodOptionActive,
                  ]}
                  activeOpacity={0.8}
                  onPress={() => setFormPaymentMethod('company_card')}
                >
                  <Text
                    style={[
                      styles.paymentMethodOptionText,
                      formPaymentMethod === 'company_card' && styles.paymentMethodOptionTextActive,
                    ]}
                    numberOfLines={1}
                  >
                    💳 {t('receipts.paymentMethods.companyCard')}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.paymentMethodOption,
                    formPaymentMethod === 'private_advance' && styles.paymentMethodOptionActive,
                  ]}
                  activeOpacity={0.8}
                  onPress={() => setFormPaymentMethod('private_advance')}
                >
                  <Text
                    style={[
                      styles.paymentMethodOptionText,
                      formPaymentMethod === 'private_advance' && styles.paymentMethodOptionTextActive,
                    ]}
                    numberOfLines={1}
                  >
                    💵 {t('receipts.paymentMethods.privateAdvance')}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Notes */}
              <Text style={styles.inputLabel}>{t('receipts.notes')}</Text>
              <TextInput
                style={[styles.textInput, styles.textArea]}
                placeholder={t('receipts.notesPlaceholder')}
                placeholderTextColor={COLORS.muted}
                value={formNotes}
                onChangeText={setFormNotes}
                multiline
                numberOfLines={3}
              />

              {/* Action Buttons */}
              <View style={styles.modalButtonsRow}>
                <TouchableOpacity
                  style={styles.cancelBtn}
                  activeOpacity={0.8}
                  onPress={() => setAddModalVisible(false)}
                >
                  <Text style={styles.cancelBtnText}>
                    {t('common.error') === '错误' ? '取消' : 'Cancel'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.submitBtn, submitting && styles.submitBtnDisabled]}
                  activeOpacity={0.85}
                  onPress={handleCreateReceipt}
                  disabled={submitting}
                >
                  {submitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.submitBtnText}>{t('receipts.submit')}</Text>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ================= DETAIL MODAL ================= */}
      <Modal
        visible={detailModalVisible && !!selectedReceipt}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setDetailModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { maxHeight: '90%' }]}>
            {selectedReceipt && (
              <>
                <View style={styles.modalHeader}>
                  <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
                    <Text style={styles.modalTitle} numberOfLines={1}>{selectedReceipt.merchant}</Text>
                    <Text style={styles.modalSubtitle}>{selectedReceipt.date}</Text>
                  </View>
                  <TouchableOpacity
                    style={styles.modalCloseButton}
                    onPress={() => setDetailModalVisible(false)}
                  >
                    <CloseIcon size={20} color={COLORS.textSecondary} />
                  </TouchableOpacity>
                </View>

                <ScrollView
                  style={styles.modalScroll}
                  contentContainerStyle={{ paddingBottom: 24 }}
                  showsVerticalScrollIndicator={false}
                >
                  {/* Big Image preview */}
                  <TouchableOpacity
                    activeOpacity={0.9}
                    onPress={() => setImageViewerVisible(true)}
                    style={styles.detailImageContainer}
                  >
                    <Image source={{ uri: selectedReceipt.imageUri }} style={styles.detailImage} resizeMode="cover" />
                    <View style={styles.zoomHintOverlay}>
                      <Text style={styles.zoomHintText}>🔍 Tap to view full image</Text>
                    </View>
                  </TouchableOpacity>

                  {/* Detail stats grid - 100% Responsive */}
                  <View style={styles.detailGrid}>
                    <View style={styles.detailGridItem}>
                      <Text style={styles.detailGridLabel}>{t('receipts.amount')}</Text>
                      <Text style={styles.detailGridAmount} numberOfLines={1} adjustsFontSizeToFit>
                        €{' '}
                        {selectedReceipt.amount.toLocaleString('de-DE', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </Text>
                    </View>

                    <View style={styles.detailGridItem}>
                      <Text style={styles.detailGridLabel}>{t('receipts.status.all')}</Text>
                      <View style={{ marginTop: 4, alignSelf: 'flex-start' }}>{renderStatusBadge(selectedReceipt.status)}</View>
                    </View>

                    <View style={styles.detailGridItem}>
                      <Text style={styles.detailGridLabel}>{t('receipts.category')}</Text>
                      <Text style={styles.detailGridValue} numberOfLines={1}>
                        {CATEGORY_META[selectedReceipt.category]?.icon}{' '}
                        {t(CATEGORY_META[selectedReceipt.category]?.labelKey || 'receipts.categories.other')}
                      </Text>
                    </View>

                    <View style={styles.detailGridItem}>
                      <Text style={styles.detailGridLabel}>{t('receipts.paymentMethod')}</Text>
                      <Text style={styles.detailGridValue} numberOfLines={1}>
                        {selectedReceipt.paymentMethod === 'company_card'
                          ? t('receipts.paymentMethods.companyCard')
                          : t('receipts.paymentMethods.privateAdvance')}
                      </Text>
                    </View>
                  </View>

                  {selectedReceipt.projectName ? (
                    <View style={styles.detailRowSection}>
                      <Text style={styles.detailGridLabel}>{t('receipts.project')}</Text>
                      <Text style={styles.detailProjectValue} numberOfLines={1}>📁 {selectedReceipt.projectName}</Text>
                    </View>
                  ) : null}

                  {selectedReceipt.notes ? (
                    <View style={styles.detailRowSection}>
                      <Text style={styles.detailGridLabel}>{t('receipts.notes')}</Text>
                      <Text style={styles.detailNotesValue}>{selectedReceipt.notes}</Text>
                    </View>
                  ) : null}

                  {/* Actions Bar */}
                  <View style={styles.detailActionsRow}>
                    <TouchableOpacity
                      style={styles.detailActionBtn}
                      activeOpacity={0.8}
                      onPress={() => handleShareReceipt(selectedReceipt)}
                    >
                      <ShareIcon size={18} color={COLORS.primary} />
                      <Text style={[styles.detailActionBtnText, { color: COLORS.primary }]}>
                        {t('receipts.share')}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.detailActionBtn}
                      activeOpacity={0.8}
                      onPress={() => {
                        setDetailModalVisible(false);
                        openEditModal(selectedReceipt);
                      }}
                    >
                      <EditIcon size={18} color="#FFFFFF" />
                      <Text style={[styles.detailActionBtnText, { color: '#FFF6E9' }]}>
                        {t('receipts.editReceipt')}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.detailActionBtn, styles.detailDeleteBtn]}
                      activeOpacity={0.8}
                      onPress={() => handleDeleteReceipt(selectedReceipt)}
                    >
                      <TrashIcon size={18} color={COLORS.danger} />
                      <Text style={[styles.detailActionBtnText, { color: COLORS.danger }]}>
                        {t('receipts.deleteReceipt')}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </ScrollView>
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* ================= EDIT MODAL ================= */}
      <Modal
        visible={editModalVisible && !!selectedReceipt}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setEditModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
                <Text style={styles.modalTitle} numberOfLines={1}>{t('receipts.editReceipt')}</Text>
                <Text style={styles.modalSubtitle} numberOfLines={1}>{selectedReceipt?.merchant}</Text>
              </View>
              <TouchableOpacity
                style={styles.modalCloseButton}
                onPress={() => setEditModalVisible(false)}
              >
                <CloseIcon size={20} color={COLORS.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={{ paddingBottom: 24 }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.inputLabel}>{t('receipts.merchant')}</Text>
              <TextInput
                style={styles.textInput}
                value={formMerchant}
                onChangeText={setFormMerchant}
              />

              <View style={styles.formRow2}>
                <View style={styles.formCol}>
                  <Text style={styles.inputLabel}>{t('receipts.amount')}</Text>
                  <TextInput
                    style={styles.textInput}
                    keyboardType="numeric"
                    value={formAmount}
                    onChangeText={setFormAmount}
                  />
                </View>

                <View style={styles.formCol}>
                  <Text style={styles.inputLabel}>{t('receipts.date')}</Text>
                  <TextInput
                    style={styles.textInput}
                    value={formDate}
                    onChangeText={setFormDate}
                  />
                </View>
              </View>

              <Text style={styles.inputLabel}>{t('receipts.category')}</Text>
              <View style={styles.categoryPickerRow}>
                {(['fuel', 'material', 'tools', 'parking', 'meals', 'other'] as ReceiptCategory[]).map((cat) => {
                  const meta = CATEGORY_META[cat];
                  const selected = formCategory === cat;
                  return (
                    <TouchableOpacity
                      key={cat}
                      style={[
                        styles.categoryPickChip,
                        selected && { backgroundColor: meta.softColor, borderColor: meta.color },
                      ]}
                      onPress={() => setFormCategory(cat)}
                    >
                      <Text style={styles.categoryPickIcon}>{meta.icon}</Text>
                      <Text style={[styles.categoryPickText, selected && { color: meta.color, fontWeight: '700' }]}>
                        {t(meta.labelKey)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.inputLabel}>{t('receipts.paymentMethod')}</Text>
              <View style={styles.paymentMethodRow}>
                <TouchableOpacity
                  style={[
                    styles.paymentMethodOption,
                    formPaymentMethod === 'company_card' && styles.paymentMethodOptionActive,
                  ]}
                  onPress={() => setFormPaymentMethod('company_card')}
                >
                  <Text
                    style={[
                      styles.paymentMethodOptionText,
                      formPaymentMethod === 'company_card' && styles.paymentMethodOptionTextActive,
                    ]}
                    numberOfLines={1}
                  >
                    💳 {t('receipts.paymentMethods.companyCard')}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.paymentMethodOption,
                    formPaymentMethod === 'private_advance' && styles.paymentMethodOptionActive,
                  ]}
                  onPress={() => setFormPaymentMethod('private_advance')}
                >
                  <Text
                    style={[
                      styles.paymentMethodOptionText,
                      formPaymentMethod === 'private_advance' && styles.paymentMethodOptionTextActive,
                    ]}
                    numberOfLines={1}
                  >
                    💵 {t('receipts.paymentMethods.privateAdvance')}
                  </Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.inputLabel}>{t('receipts.notes')}</Text>
              <TextInput
                style={[styles.textInput, styles.textArea]}
                value={formNotes}
                onChangeText={setFormNotes}
                multiline
                numberOfLines={3}
              />

              <View style={styles.modalButtonsRow}>
                <TouchableOpacity
                  style={styles.cancelBtn}
                  onPress={() => setEditModalVisible(false)}
                >
                  <Text style={styles.cancelBtnText}>
                    {t('common.error') === '错误' ? '取消' : 'Cancel'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.submitBtn, submitting && styles.submitBtnDisabled]}
                  onPress={handleUpdateReceipt}
                  disabled={submitting}
                >
                  {submitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.submitBtnText}>{t('receipts.submit')}</Text>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ================= FULLSCREEN LIGHTBOX ================= */}
      <Modal
        visible={imageViewerVisible && !!selectedReceipt}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setImageViewerVisible(false)}
      >
        <View style={styles.lightboxBackdrop}>
          <SafeAreaView style={styles.lightboxSafeArea} edges={['top', 'left', 'right']}>
            <View style={styles.lightboxHeader}>
              <View style={{ flex: 1, minWidth: 0, marginRight: 8 }}>
                <Text style={styles.lightboxTitle} numberOfLines={1}>{selectedReceipt?.merchant}</Text>
                <Text style={styles.lightboxSubtitle} numberOfLines={1}>
                  € {selectedReceipt?.amount.toFixed(2)} • {selectedReceipt?.date}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.lightboxCloseBtn}
                onPress={() => setImageViewerVisible(false)}
              >
                <CloseIcon size={24} color="#FFFFFF" />
              </TouchableOpacity>
            </View>

            <View style={styles.lightboxImageContainer}>
              {selectedReceipt?.imageUri ? (
                <Image
                  source={{ uri: selectedReceipt.imageUri }}
                  style={styles.lightboxImage}
                  resizeMode="contain"
                />
              ) : null}
            </View>

            {selectedReceipt && (
              <View style={styles.lightboxBottomBar}>
                <TouchableOpacity
                  style={styles.lightboxShareBtn}
                  onPress={() => handleShareReceipt(selectedReceipt)}
                >
                  <ShareIcon size={18} color="#FFFFFF" />
                  <Text style={styles.lightboxShareText}>{t('receipts.share')}</Text>
                </TouchableOpacity>
              </View>
            )}
          </SafeAreaView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

/* ---------------- Styles ---------------- */
const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  container: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  scrollContent: {
    paddingBottom: 40,
  },

  /* Header */
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderLight,
    backgroundColor: COLORS.bg,
  },
  backButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: COLORS.card,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    flexShrink: 0,
  },
  headerTitleWrap: {
    flex: 1,
    minWidth: 0,
    marginRight: 8,
  },
  headerTitle: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 17,
    color: COLORS.text,
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 11,
    color: COLORS.textSecondary,
    marginTop: 1,
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.primary,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 14,
    gap: 5,
    flexShrink: 0,
  },
  addButtonText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 12,
    color: '#FFF6E9',
  },

  /* KPI Summary */
  kpiContainer: {
    paddingHorizontal: 16,
    paddingTop: 16,
    gap: 10,
  },
  kpiCard: {
    backgroundColor: COLORS.card,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
  },
  kpiCardMain: {
    borderLeftWidth: 4,
    borderLeftColor: COLORS.primary,
  },
  kpiTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  kpiLabel: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 11,
    color: COLORS.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  kpiIconBox: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: COLORS.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kpiValueMain: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 26,
    color: COLORS.text,
    marginTop: 6,
    letterSpacing: -0.5,
  },
  kpiSubtext: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 11,
    color: COLORS.muted,
    marginTop: 2,
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 10,
  },
  kpiCardSmall: {
    flex: 1,
    backgroundColor: COLORS.card,
    borderRadius: 18,
    padding: 12,
    borderWidth: 1,
    minWidth: 0,
  },
  kpiSmallLabel: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 11,
    color: COLORS.textSecondary,
  },
  kpiNumberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  kpiSmallValue: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 20,
    letterSpacing: -0.5,
  },
  kpiIndicator: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },

  /* Search */
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.card,
    marginHorizontal: 16,
    marginTop: 14,
    paddingHorizontal: 14,
    height: 44,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    gap: 10,
  },
  searchInput: {
    flex: 1,
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    color: COLORS.text,
  },

  /* Status Tabs Scroll (Never Overlaps) */
  statusTabsScroll: {
    marginTop: 12,
  },
  statusTabsScrollContent: {
    paddingHorizontal: 16,
    gap: 8,
  },
  statusTab: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: COLORS.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'transparent',
    gap: 6,
    flexShrink: 0,
  },
  statusTabActive: {
    backgroundColor: COLORS.cardElevated,
    borderColor: COLORS.primary,
  },
  statusTabText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 11,
    color: COLORS.textSecondary,
  },
  statusTabTextActive: {
    color: COLORS.text,
    fontFamily: 'Poppins_600SemiBold',
  },
  statusTabBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    backgroundColor: COLORS.bg,
  },
  statusTabBadgeActive: {
    backgroundColor: COLORS.primary,
  },
  statusTabBadgeText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 10,
    color: COLORS.muted,
  },
  statusTabBadgeTextActive: {
    color: '#0D2438',
  },

  /* Category Scroll */
  categoryScroll: {
    marginTop: 10,
  },
  categoryScrollContent: {
    paddingHorizontal: 16,
    gap: 8,
  },
  categoryChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 24,
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    flexShrink: 0,
  },
  categoryChipActive: {
    backgroundColor: COLORS.primarySoft,
    borderColor: COLORS.primary,
  },
  categoryChipText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  categoryChipTextActive: {
    color: '#FFF6E9',
    fontFamily: 'Poppins_600SemiBold',
  },

  /* List Section */
  listSection: {
    paddingHorizontal: 16,
    marginTop: 14,
    gap: 10,
  },
  centerBox: {
    paddingVertical: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Receipt Card */
  receiptCard: {
    flexDirection: 'row',
    backgroundColor: COLORS.card,
    borderRadius: 18,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    alignItems: 'flex-start',
  },
  thumbnailWrap: {
    width: 60,
    height: 60,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: COLORS.cardElevated,
    marginRight: 10,
    flexShrink: 0,
  },
  thumbnailImage: {
    width: '100%',
    height: '100%',
  },
  pdfThumbnail: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pdfThumbText: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 9,
    marginTop: 2,
  },
  receiptInfo: {
    flex: 1,
    minWidth: 0,
    marginRight: 10,
  },
  merchantRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  merchantText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 14,
    color: COLORS.text,
    letterSpacing: -0.2,
    flex: 1,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  categoryPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  categoryPillText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 10,
  },
  paymentMethodPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: COLORS.cardElevated,
    maxWidth: 130,
  },
  paymentMethodPillText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 10,
    color: COLORS.textSecondary,
  },
  projectText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 11,
    color: COLORS.textSecondary,
    marginTop: 4,
  },
  dateText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 10,
    color: COLORS.muted,
    marginTop: 2,
  },
  receiptRight: {
    alignItems: 'flex-end',
    justifyContent: 'flex-start',
    flexShrink: 0,
    minWidth: 80,
    gap: 6,
  },
  amountText: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 15,
    color: COLORS.text,
    textAlign: 'right',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    gap: 4,
    flexShrink: 0,
    alignSelf: 'flex-end',
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusBadgeText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 10,
  },

  /* Empty state */
  emptyCard: {
    backgroundColor: COLORS.card,
    borderRadius: 20,
    padding: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    marginTop: 10,
  },
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: COLORS.cardElevated,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  emptyTitle: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 15,
    color: COLORS.text,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12,
    color: COLORS.textSecondary,
    textAlign: 'center',
    marginTop: 4,
    maxWidth: 240,
  },
  emptyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.primary,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 16,
    gap: 6,
    marginTop: 14,
  },
  emptyButtonText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
    color: '#FFF6E9',
  },

  /* Modal Backdrop & Card */
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: COLORS.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '90%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderLight,
  },
  modalTitle: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 17,
    color: COLORS.text,
    letterSpacing: -0.3,
  },
  modalSubtitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 11,
    color: COLORS.textSecondary,
    marginTop: 1,
  },
  modalCloseButton: {
    width: 32,
    height: 32,
    borderRadius: 20,
    backgroundColor: COLORS.cardElevated,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  modalScroll: {
    marginTop: 10,
  },

  /* Form Elements */
  inputLabel: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 12,
    marginBottom: 6,
  },
  textInput: {
    backgroundColor: COLORS.cardElevated,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    color: COLORS.text,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
  },
  textArea: {
    height: 70,
    textAlignVertical: 'top',
  },
  formRow2: {
    flexDirection: 'row',
    gap: 10,
  },
  formCol: {
    flex: 1,
  },

  /* Capture methods */
  captureMethodsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 4,
  },
  captureMethodBtn: {
    flex: 1,
    backgroundColor: COLORS.cardElevated,
    borderRadius: 16,
    padding: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.borderLight,
  },
  captureIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  captureBtnText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 10,
    color: COLORS.text,
    textAlign: 'center',
  },
  attachedPreviewContainer: {
    position: 'relative',
    height: 150,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: COLORS.cardElevated,
    marginBottom: 6,
  },
  attachedImage: {
    width: '100%',
    height: '100%',
  },
  attachedImageOverlay: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    flexDirection: 'row',
    gap: 8,
  },
  retakeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(13, 36, 56, 0.9)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    gap: 5,
  },
  retakeBtnText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 11,
    color: '#FFF6E9',
  },
  removePhotoBtn: {
    backgroundColor: COLORS.danger,
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Category picker */
  categoryPickerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  categoryPickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: COLORS.cardElevated,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    gap: 6,
    flexShrink: 0,
  },
  categoryPickIcon: {
    fontSize: 13,
  },
  categoryPickText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 11,
    color: COLORS.textSecondary,
  },

  /* Project chips */
  projectScroll: {
    marginBottom: 4,
  },
  projectChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: COLORS.cardElevated,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    marginRight: 8,
  },
  projectChipActive: {
    backgroundColor: COLORS.primarySoft,
    borderColor: COLORS.primary,
  },
  projectChipText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  projectChipTextActive: {
    color: '#FFF6E9',
    fontFamily: 'Poppins_600SemiBold',
  },

  /* Payment method row */
  paymentMethodRow: {
    flexDirection: 'row',
    gap: 8,
  },
  paymentMethodOption: {
    flex: 1,
    backgroundColor: COLORS.cardElevated,
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    alignItems: 'center',
  },
  paymentMethodOptionActive: {
    backgroundColor: COLORS.primarySoft,
    borderColor: COLORS.primary,
  },
  paymentMethodOptionText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 11,
    color: COLORS.textSecondary,
    textAlign: 'center',
  },
  paymentMethodOptionTextActive: {
    color: '#FFF6E9',
    fontFamily: 'Poppins_600SemiBold',
  },

  /* Modal Action buttons */
  modalButtonsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 18,
    marginBottom: 10,
  },
  cancelBtn: {
    flex: 1,
    backgroundColor: COLORS.cardElevated,
    paddingVertical: 12,
    borderRadius: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.borderLight,
  },
  cancelBtnText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
    color: COLORS.textSecondary,
  },
  submitBtn: {
    flex: 2,
    backgroundColor: COLORS.primary,
    paddingVertical: 12,
    borderRadius: 16,
    alignItems: 'center',
  },
  submitBtnDisabled: {
    opacity: 0.6,
  },
  submitBtnText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
    color: '#FFF6E9',
  },

  /* Detail Modal */
  detailImageContainer: {
    height: 190,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: COLORS.cardElevated,
    position: 'relative',
    marginBottom: 12,
  },
  detailImage: {
    width: '100%',
    height: '100%',
  },
  zoomHintOverlay: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  zoomHintText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 10,
    color: '#FFF6E9',
  },
  detailGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  detailGridItem: {
    width: '48%',
    flexGrow: 1,
    backgroundColor: COLORS.cardElevated,
    borderRadius: 16,
    padding: 12,
  },
  detailGridLabel: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 11,
    color: COLORS.textSecondary,
  },
  detailGridAmount: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 18,
    color: COLORS.text,
    marginTop: 4,
  },
  detailGridValue: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 12,
    color: COLORS.text,
    marginTop: 4,
  },
  detailRowSection: {
    backgroundColor: COLORS.cardElevated,
    borderRadius: 16,
    padding: 12,
    marginTop: 10,
  },
  detailProjectValue: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
    color: COLORS.text,
    marginTop: 4,
  },
  detailNotesValue: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12,
    color: COLORS.textSecondary,
    marginTop: 4,
    lineHeight: 18,
  },
  detailActionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 16,
    marginBottom: 12,
  },
  detailActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.cardElevated,
    paddingVertical: 12,
    borderRadius: 16,
    gap: 6,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
  },
  detailDeleteBtn: {
    borderColor: 'rgba(201, 59, 59, 0.3)',
    backgroundColor: COLORS.dangerSoft,
  },
  detailActionBtnText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 12,
  },

  /* Lightbox */
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: '#0D2438',
  },
  lightboxSafeArea: {
    flex: 1,
  },
  lightboxHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
  },
  lightboxTitle: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 16,
    color: '#FFF6E9',
  },
  lightboxSubtitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12,
    color: '#8296AB',
  },
  lightboxCloseBtn: {
    padding: 6,
  },
  lightboxImageContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  lightboxImage: {
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT * 0.75,
  },
  lightboxBottomBar: {
    paddingHorizontal: 20,
    paddingVertical: 16,
    alignItems: 'center',
  },
  lightboxShareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.primary,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 16,
    gap: 8,
  },
  lightboxShareText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 13,
    color: '#FFF6E9',
  },
});
