import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  TextInput,
  Alert,
  Platform,
  Modal,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import Svg, { Path, Circle, Rect, Line } from 'react-native-svg';
import * as Sharing from 'expo-sharing';
import * as Linking from 'expo-linking';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useLocalization } from '../../localization';
import {
  documentsApi,
  downloadDocumentToCache,
  sendDocumentToRoom,
  fileKindOf,
  formatBytes,
  formatDocDate,
  type DocumentFolder,
  type DocumentItem,
  type Customer,
  type FileKind,
} from '../../lib/documents-api';
import { chatApi, type ChatRoom, type DirectoryEntry } from '../../lib/chat-api';
import { resolvePinned, type PinnedChat } from '../../lib/chat-pinned';
import { FileTypeIcon, FolderGlyph } from '../../components/FileTypeIcon';
import { BottomSheet } from '../../components/BottomSheet';
import { UserAvatar } from '../../components/UserAvatar';
import { ChatKindAvatar } from '../../components/ChatKindAvatar';
import { authApi } from '../../lib/api';

/* ---------- SVG Icons ---------- */

const PlusIcon = ({ color = '#FFFFFF', size = 20 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M12 5v14M5 12h14" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const TrashIcon = ({ color = '#C93B3B', size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    <Line x1="10" y1="11" x2="10" y2="17" stroke={color} strokeWidth="2" strokeLinecap="round" />
    <Line x1="14" y1="11" x2="14" y2="17" stroke={color} strokeWidth="2" strokeLinecap="round" />
  </Svg>
);

const EditIcon = ({ color = '#FFFFFF', size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const MoreVerticalIcon = ({ color = '#8296AB', size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="5" r="1.5" fill={color} />
    <Circle cx="12" cy="12" r="1.5" fill={color} />
    <Circle cx="12" cy="19" r="1.5" fill={color} />
  </Svg>
);

const CameraIcon = ({ color = '#FFFFFF', size = 20 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    <Circle cx="12" cy="13" r="4" stroke={color} strokeWidth="2" />
  </Svg>
);

const PhotoIcon = ({ color = '#FFFFFF', size = 20 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="3" y="3" width="18" height="18" rx="3" stroke={color} strokeWidth="2" />
    <Circle cx="8.5" cy="8.5" r="1.5" fill={color} />
    <Path d="M21 15l-5-5L5 21" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const BackIcon = ({ color = '#FFFFFF', size = 24 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M15 18l-6-6 6-6" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const SearchIcon = ({ color = '#8296AB', size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="11" cy="11" r="7" stroke={color} strokeWidth="2" />
    <Path d="M16.5 16.5L21 21" stroke={color} strokeWidth="2" strokeLinecap="round" />
  </Svg>
);

const CloseCircleIcon = ({ color = '#8296AB', size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="12" cy="12" r="9" fill={color} />
    <Path d="M9 9l6 6M15 9l-6 6" stroke="#081A2A" strokeWidth="2" strokeLinecap="round" />
  </Svg>
);

const EyeIcon = ({ color = '#FFFFFF', size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Circle cx="12" cy="12" r="3" stroke={color} strokeWidth="2" />
  </Svg>
);

const SendIcon = ({ color = '#FFFFFF', size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M22 2L11 13" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M22 2L15 22L11 13L2 9L22 2Z" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const ChevronRight = ({ color = '#8296AB', size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M9 18l6-6-6-6" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const CheckIcon = ({ color = '#0E7C4A', size = 20 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M20 6L9 17L4 12" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

const BuildingIcon = ({ color = '#FFFFFF', size = 18 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="4" y="2" width="16" height="20" rx="2" stroke={color} strokeWidth="2" />
    <Path d="M9 6h2M13 6h2M9 10h2M13 10h2M9 14h2M13 14h2M9 18h6" stroke={color} strokeWidth="2" strokeLinecap="round" />
  </Svg>
);

type TargetKind = 'colleague' | 'customer';

export default function DocumentsScreen() {
  const router = useRouter();
  const { t } = useLocalization();

  // Navigation / Folder state
  const [currentFolder, setCurrentFolder] = useState<DocumentFolder | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedKindFilter, setSelectedKindFilter] = useState<'all' | 'pdf' | 'image' | 'sheet' | 'doc'>('all');

  // Data state
  const [folders, setFolders] = useState<DocumentFolder[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [pinnedChats, setPinnedChats] = useState<PinnedChat[]>([]);
  const [directoryEmployees, setDirectoryEmployees] = useState<DirectoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // BottomSheet modal state for selected document
  const [selectedDoc, setSelectedDoc] = useState<DocumentItem | null>(null);
  const [actionTab, setActionTab] = useState<'view' | 'sendColleague' | 'sendCustomer'>('view');
  const [selectedRecipientId, setSelectedRecipientId] = useState<string | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [optionalMessage, setOptionalMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // CRUD state
  const [uploading, setUploading] = useState(false);
  const [isAddMenuVisible, setIsAddMenuVisible] = useState(false);
  const [isFolderModalVisible, setIsFolderModalVisible] = useState(false);
  const [folderActionTarget, setFolderActionTarget] = useState<DocumentFolder | null>(null);
  const [isFolderOptionsVisible, setIsFolderOptionsVisible] = useState(false);
  const [folderNameInput, setFolderNameInput] = useState('');
  const [folderSubmitting, setFolderSubmitting] = useState(false);

  // Load documents, folders, and directory
  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [foldersRes, docsRes, clientsRes, roomsRes, directoryRes, me] = await Promise.all([
        documentsApi.folders().catch(() => []),
        documentsApi.list().catch(() => []),
        documentsApi.customers().catch(() => []),
        chatApi.rooms().catch(() => []),
        chatApi.directory().catch(() => []),
        authApi.me().catch(() => null),
      ]);

      setFolders(Array.isArray(foldersRes) ? foldersRes : []);
      setDocuments(Array.isArray(docsRes) ? docsRes : []);
      setCustomers(Array.isArray(clientsRes) ? clientsRes : []);

      // Resolve pinned chats and colleagues for sending
      const resolution = resolvePinned(roomsRes ?? [], directoryRes ?? [], me?.id ?? null);
      setPinnedChats(resolution.pinned);
      setDirectoryEmployees((directoryRes ?? []).filter((e) => e.id !== me?.id));
    } catch (err) {
      console.warn('[DocumentsScreen] load error:', err);
      setFolders([]);
      setDocuments([]);
      setCustomers([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadData();
    } finally {
      setRefreshing(false);
    }
  }, [loadData]);

  // Current folder's subfolders
  const currentSubfolders = useMemo(() => {
    return folders.filter((f) => f.parentId === (currentFolder?.id ?? null));
  }, [folders, currentFolder]);

  // Documents in current view (matching folder + search query + kind filter)
  const filteredDocuments = useMemo(() => {
    return documents.filter((doc) => {
      // Folder check
      const matchesFolder = currentFolder
        ? doc.folderId === currentFolder.id
        : doc.folderId === null || !folders.some((f) => f.id === doc.folderId);

      if (!matchesFolder && !searchQuery.trim()) return false;

      // Search query check (matches name)
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        if (!doc.name.toLowerCase().includes(q)) return false;
      }

      // Kind filter check
      if (selectedKindFilter !== 'all') {
        const kind = fileKindOf(doc.contentType, doc.name);
        if (kind !== selectedKindFilter) return false;
      }

      return true;
    });
  }, [documents, currentFolder, folders, searchQuery, selectedKindFilter]);

  // Count documents per folder
  const getDocCountForFolder = useCallback(
    (folderId: string) => {
      const folder = folders.find((f) => f.id === folderId);
      if (folder && typeof folder.fileCount === 'number') {
        return folder.fileCount;
      }
      return documents.filter((d) => d.folderId === folderId).length;
    },
    [folders, documents],
  );

  // Handle open document modal
  const handleSelectDoc = (doc: DocumentItem) => {
    setSelectedDoc(doc);
    setActionTab('view');
    setSelectedRecipientId(pinnedChats[0]?.roomId ?? null);
    setSelectedCustomerId(customers[0]?.id ?? null);
    setOptionalMessage('');
    setActionSuccess(null);
  };

  // Close modal
  const handleCloseModal = () => {
    setSelectedDoc(null);
    setActionSuccess(null);
    setSubmitting(false);
  };

  // Action 1: View / Open Document
  const handleOpenDocument = async (doc: DocumentItem) => {
    setSubmitting(true);
    try {
      // 1. Try downloading to cache and sharing
      const localUri = await downloadDocumentToCache(doc).catch(() => null);
      if (localUri && (await Sharing.isAvailableAsync())) {
        await Sharing.shareAsync(localUri, {
          mimeType: doc.contentType,
          dialogTitle: doc.name,
        });
        return;
      }

      // 2. Fallback to presigned URL
      const { url } = await documentsApi.downloadUrl(doc.id).catch(() => ({ url: '' }));
      if (url) {
        await Linking.openURL(url);
        return;
      }

      Alert.alert(t('common.error'), t('documents.previewNotAvailable'));
    } catch (err: any) {
      Alert.alert(t('common.error'), err?.message || t('documents.previewNotAvailable'));
    } finally {
      setSubmitting(false);
    }
  };

  // Action 2: Send to Colleague / Group Chat
  const handleSendToColleague = async () => {
    if (!selectedDoc || !selectedRecipientId) return;
    setSubmitting(true);
    try {
      let targetRoomId = selectedRecipientId;

      // Check if it's an employee user id (needs DM creation)
      const isEmployeeUser = directoryEmployees.some((e) => e.id === selectedRecipientId);
      if (isEmployeeUser) {
        const dm = await chatApi.createDm(selectedRecipientId);
        targetRoomId = dm.id;
      }

      // Download doc to local cache and send to room
      const localUri = await downloadDocumentToCache(selectedDoc).catch(() => null);
      if (localUri) {
        await sendDocumentToRoom(targetRoomId, selectedDoc, localUri, optionalMessage);
      } else {
        // Fallback message with document name
        const text = optionalMessage.trim()
          ? `${optionalMessage.trim()}\n📄 ${selectedDoc.name}`
          : `📄 ${selectedDoc.name} (${formatBytes(selectedDoc.sizeBytes)})`;
        await chatApi.send(targetRoomId, text);
      }

      setActionSuccess(t('documents.colleagueSent'));
      setTimeout(() => {
        handleCloseModal();
      }, 1500);
    } catch (err: any) {
      Alert.alert(t('common.error'), err?.message || t('documents.sendFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  // Action 3: Send to Customer
  const handleSendToCustomer = async () => {
    if (!selectedDoc || !selectedCustomerId) return;
    setSubmitting(true);
    try {
      await documentsApi.sendToCustomer(selectedDoc.id, {
        clientId: selectedCustomerId,
        message: optionalMessage.trim() || undefined,
      });

      setActionSuccess(t('documents.customerSentSuccess'));
      setTimeout(() => {
        handleCloseModal();
      }, 1500);
    } catch (err: any) {
      Alert.alert(t('common.error'), err?.message || t('documents.sendFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  // Upload handlers
  const performUpload = async (
    uri: string,
    name: string,
    contentType?: string,
    sizeBytes?: number
  ) => {
    setUploading(true);
    try {
      await documentsApi.uploadDocument(uri, {
        name,
        contentType,
        sizeBytes,
        folderId: currentFolder?.id ?? null,
      });
      Alert.alert('✓', t('documents.uploadSuccess'));
      await loadData();
    } catch (err: any) {
      Alert.alert(t('common.error'), err?.message || t('documents.uploadFailed'));
    } finally {
      setUploading(false);
    }
  };

  const handlePickDocument = async () => {
    setIsAddMenuVisible(false);
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
      });
      if (res.canceled || !res.assets || res.assets.length === 0) return;
      const asset = res.assets[0];
      await performUpload(asset.uri, asset.name, asset.mimeType ?? undefined, asset.size ?? undefined);
    } catch (err: any) {
      Alert.alert(t('common.error'), err?.message || t('documents.uploadFailed'));
    }
  };

  const handleTakePhoto = async () => {
    setIsAddMenuVisible(false);
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(t('common.error'), 'Camera permission is required');
        return;
      }
      const res = await ImagePicker.launchCameraAsync({
        quality: 0.85,
      });
      if (res.canceled || !res.assets || res.assets.length === 0) return;
      const asset = res.assets[0];
      const filename = `photo_${Date.now()}.jpg`;
      await performUpload(asset.uri, filename, 'image/jpeg');
    } catch (err: any) {
      Alert.alert(t('common.error'), err?.message || t('documents.uploadFailed'));
    }
  };

  const handlePickPhoto = async () => {
    setIsAddMenuVisible(false);
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.85,
      });
      if (res.canceled || !res.assets || res.assets.length === 0) return;
      const asset = res.assets[0];
      const ext = (asset.fileName?.split('.').pop() || 'jpg').toLowerCase();
      const filename = asset.fileName || `image_${Date.now()}.${ext}`;
      await performUpload(asset.uri, filename, asset.mimeType || `image/${ext}`);
    } catch (err: any) {
      Alert.alert(t('common.error'), err?.message || t('documents.uploadFailed'));
    }
  };

  // Folder CRUD handlers
  const handleOpenNewFolderModal = () => {
    setIsAddMenuVisible(false);
    setFolderActionTarget(null);
    setFolderNameInput('');
    setIsFolderModalVisible(true);
  };

  const handleOpenRenameFolderModal = (folder: DocumentFolder) => {
    setIsFolderOptionsVisible(false);
    setFolderActionTarget(folder);
    setFolderNameInput(folder.name);
    setIsFolderModalVisible(true);
  };

  const handleSaveFolder = async () => {
    const trimmed = folderNameInput.trim();
    if (!trimmed) return;
    setFolderSubmitting(true);
    try {
      if (folderActionTarget) {
        await documentsApi.renameFolder(folderActionTarget.id, trimmed);
        Alert.alert('✓', t('documents.folderRenamed'));
        if (currentFolder?.id === folderActionTarget.id) {
          setCurrentFolder((prev) => (prev ? { ...prev, name: trimmed } : null));
        }
      } else {
        await documentsApi.createFolder(trimmed, currentFolder?.id ?? null);
        Alert.alert('✓', t('documents.folderCreated'));
      }
      setIsFolderModalVisible(false);
      setFolderNameInput('');
      setFolderActionTarget(null);
      await loadData();
    } catch (err: any) {
      Alert.alert(t('common.error'), err?.message || 'Failed to save folder');
    } finally {
      setFolderSubmitting(false);
    }
  };

  const handleDeleteFolder = (folder: DocumentFolder) => {
    setIsFolderOptionsVisible(false);
    Alert.alert(
      t('documents.deleteFolder'),
      t('documents.deleteFolderConfirm'),
      [
        { text: t('profile.cancel'), style: 'cancel' },
        {
          text: t('documents.deleteFolder'),
          style: 'destructive',
          onPress: async () => {
            try {
              await documentsApi.deleteFolder(folder.id);
              Alert.alert('✓', t('documents.folderDeleted'));
              if (currentFolder?.id === folder.id) {
                setCurrentFolder(null);
              }
              await loadData();
            } catch (err: any) {
              Alert.alert(t('common.error'), err?.message || 'Failed to delete folder');
            }
          },
        },
      ]
    );
  };

  // Document Delete handler
  const handleDeleteDocument = (doc: DocumentItem) => {
    Alert.alert(
      t('documents.deleteDoc'),
      t('documents.deleteDocConfirm'),
      [
        { text: t('profile.cancel'), style: 'cancel' },
        {
          text: t('documents.deleteDoc'),
          style: 'destructive',
          onPress: async () => {
            try {
              await documentsApi.deleteDocument(doc.id);
              Alert.alert('✓', t('documents.docDeleted'));
              handleCloseModal();
              await loadData();
            } catch (err: any) {
              Alert.alert(t('common.error'), err?.message || 'Failed to delete document');
            }
          },
        },
      ]
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar style="light" />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => (currentFolder ? setCurrentFolder(null) : router.back())}
          accessibilityRole="button"
          accessibilityLabel={t('documents.back')}
        >
          <BackIcon size={24} color="#FFFFFF" />
        </TouchableOpacity>

        <View style={styles.headerTextWrap}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {currentFolder ? currentFolder.name : t('documents.title')}
          </Text>
          <Text style={styles.headerSubtitle}>
            {currentFolder ? `${t('documents.root')} > ${currentFolder.name}` : t('documents.subtitle')}
          </Text>
        </View>

        {currentFolder ? (
          <TouchableOpacity
            style={styles.headerFolderMenuBtn}
            onPress={() => {
              setFolderActionTarget(currentFolder);
              setIsFolderOptionsVisible(true);
            }}
            accessibilityLabel={t('documents.actions')}
          >
            <MoreVerticalIcon size={20} color="#FFFFFF" />
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity
          style={styles.headerAddBtn}
          onPress={() => setIsAddMenuVisible(true)}
          accessibilityRole="button"
          accessibilityLabel={t('documents.add')}
        >
          <PlusIcon size={18} color="#0D2438" />
          <Text style={styles.headerAddBtnText}>{t('documents.add')}</Text>
        </TouchableOpacity>
      </View>

      {/* Search Input Bar */}
      <View style={styles.searchContainer}>
        <View style={styles.searchBar}>
          <SearchIcon size={18} color="#8296AB" />
          <TextInput
            style={styles.searchInput}
            placeholder={t('documents.searchPlaceholder')}
            placeholderTextColor="#8296AB"
            value={searchQuery}
            onChangeText={setSearchQuery}
            clearButtonMode="while-editing"
          />
          {searchQuery ? (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <CloseCircleIcon size={18} color="#8296AB" />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* Filter Chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.filterChipsScroll}
        contentContainerStyle={styles.filterChipsContainer}
      >
        {[
          { key: 'all', label: 'All' },
          { key: 'pdf', label: 'PDFs' },
          { key: 'image', label: 'Images' },
          { key: 'sheet', label: 'Sheets' },
          { key: 'doc', label: 'Docs' },
        ].map((chip) => {
          const isSelected = selectedKindFilter === chip.key;
          return (
            <TouchableOpacity
              key={chip.key}
              style={[styles.filterChip, isSelected && styles.filterChipActive]}
              onPress={() => setSelectedKindFilter(chip.key as any)}
            >
              <Text style={[styles.filterChipText, isSelected && styles.filterChipTextActive]}>
                {chip.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {/* Main Content */}
      <ScrollView
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#FFFFFF"
            colors={['#FFFFFF']}
          />
        }
      >
        {loading && !refreshing ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color="#E85D26" />
            <Text style={styles.loadingText}>{t('documents.downloading')}</Text>
          </View>
        ) : null}

        {/* ======================================================== */}
        {/* FOLDERS LIST                                             */}
        {/* ======================================================== */}
        {!searchQuery && currentSubfolders.length > 0 ? (
          <View style={styles.sectionWrap}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>{t('documents.folders').toUpperCase()}</Text>
              <Text style={styles.sectionCount}>{currentSubfolders.length}</Text>
            </View>

            <View style={styles.folderGrid}>
              {currentSubfolders.map((folder) => {
                const count = getDocCountForFolder(folder.id);
                return (
                  <TouchableOpacity
                    key={folder.id}
                    style={styles.folderCard}
                    activeOpacity={0.75}
                    onPress={() => setCurrentFolder(folder)}
                  >
                    <View style={styles.folderIconWrap}>
                      <FolderGlyph size={28} color="#E9B44C" />
                    </View>
                    <View style={styles.folderTextWrap}>
                      <Text style={styles.folderName} numberOfLines={1}>
                        {folder.name}
                      </Text>
                      <Text style={styles.folderCount}>
                        {count} {count === 1 ? 'file' : 'files'}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={styles.folderOptionBtn}
                      hitSlop={10}
                      onPress={(e) => {
                        e.stopPropagation();
                        setFolderActionTarget(folder);
                        setIsFolderOptionsVisible(true);
                      }}
                    >
                      <MoreVerticalIcon size={18} color="#8296AB" />
                    </TouchableOpacity>
                    <ChevronRight size={18} color="#4D6076" />
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* ======================================================== */}
        {/* DOCUMENTS LIST                                           */}
        {/* ======================================================== */}
        <View style={styles.sectionWrap}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>
              {currentFolder ? currentFolder.name.toUpperCase() : t('documents.allFiles').toUpperCase()}
            </Text>
            <Text style={styles.sectionCount}>{filteredDocuments.length}</Text>
          </View>

          {filteredDocuments.length === 0 && !loading ? (
            <View style={styles.emptyWrap}>
              <FolderGlyph size={48} color="#4D6076" />
              <Text style={styles.emptyTitle}>{t('documents.emptyFiles')}</Text>
            </View>
          ) : null}

          {filteredDocuments.map((doc) => {
            const kind = fileKindOf(doc.contentType, doc.name);
            return (
              <Pressable
                key={doc.id}
                style={({ pressed }) => [styles.docRow, pressed && styles.docRowPressed]}
                onPress={() => handleSelectDoc(doc)}
              >
                <FileTypeIcon kind={kind} size={44} />

                <View style={styles.docInfo}>
                  <Text style={styles.docName} numberOfLines={1}>
                    {doc.name}
                  </Text>
                  <Text style={styles.docMeta}>
                    {formatBytes(doc.sizeBytes)} • {formatDocDate(doc.createdAt)}
                  </Text>
                </View>

                {/* Quick actions */}
                <View style={styles.docActions}>
                  <TouchableOpacity
                    style={styles.docActionButton}
                    onPress={() => handleOpenDocument(doc)}
                    hitSlop={8}
                  >
                    <EyeIcon size={17} color="#8296AB" />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.docActionButton, styles.docActionSend]}
                    onPress={() => {
                      setSelectedDoc(doc);
                      setActionTab('sendColleague');
                    }}
                    hitSlop={8}
                  >
                    <SendIcon size={16} color="#8ECFE8" />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.docActionButton, styles.docActionDelete]}
                    onPress={() => handleDeleteDocument(doc)}
                    hitSlop={8}
                  >
                    <TrashIcon size={16} color="#C93B3B" />
                  </TouchableOpacity>
                </View>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>

      {/* ======================================================== */}
      {/* DOCUMENT ACTION BOTTOM SHEET MODAL                       */}
      {/* ======================================================== */}
      {selectedDoc ? (
        <BottomSheet
          visible={!!selectedDoc}
          onClose={handleCloseModal}
          title={selectedDoc.name}
          subtitle={`${formatBytes(selectedDoc.sizeBytes)} • ${formatDocDate(selectedDoc.createdAt)}`}
          maxHeightRatio={0.9}
        >
          <View style={styles.modalContent}>
            {/* Success message banner */}
            {actionSuccess ? (
              <View style={styles.successBanner}>
                <CheckIcon size={22} color="#0E7C4A" />
                <Text style={styles.successText}>{actionSuccess}</Text>
              </View>
            ) : null}

            {/* Action Segmented Tabs */}
            <View style={styles.modalTabs}>
              <TouchableOpacity
                style={[styles.modalTab, actionTab === 'view' && styles.modalTabActive]}
                onPress={() => setActionTab('view')}
              >
                <EyeIcon size={16} color={actionTab === 'view' ? '#FFFFFF' : '#8296AB'} />
                <Text style={[styles.modalTabText, actionTab === 'view' && styles.modalTabTextActive]}>
                  {t('documents.openDoc')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modalTab, actionTab === 'sendColleague' && styles.modalTabActive]}
                onPress={() => setActionTab('sendColleague')}
              >
                <SendIcon size={15} color={actionTab === 'sendColleague' ? '#FFFFFF' : '#8296AB'} />
                <Text
                  style={[styles.modalTabText, actionTab === 'sendColleague' && styles.modalTabTextActive]}
                >
                  {t('documents.sendToColleague')}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.modalTab, actionTab === 'sendCustomer' && styles.modalTabActive]}
                onPress={() => setActionTab('sendCustomer')}
              >
                <BuildingIcon size={15} color={actionTab === 'sendCustomer' ? '#FFFFFF' : '#8296AB'} />
                <Text style={[styles.modalTabText, actionTab === 'sendCustomer' && styles.modalTabTextActive]}>
                  {t('documents.sendToCustomer')}
                </Text>
              </TouchableOpacity>
            </View>

            {/* TAB 1: VIEW / PREVIEW */}
            {actionTab === 'view' ? (
              <View style={styles.tabBody}>
                <View style={styles.previewCard}>
                  <FileTypeIcon kind={fileKindOf(selectedDoc.contentType, selectedDoc.name)} size={64} />
                  <Text style={styles.previewName}>{selectedDoc.name}</Text>
                  <Text style={styles.previewMeta}>
                    {selectedDoc.contentType || 'Application File'} • {formatBytes(selectedDoc.sizeBytes)}
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.primaryActionButton}
                  disabled={submitting}
                  onPress={() => handleOpenDocument(selectedDoc)}
                >
                  {submitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <EyeIcon size={18} color="#FFFFFF" />
                      <Text style={styles.primaryButtonText}>{t('documents.openDoc')}</Text>
                    </>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.deleteActionButton}
                  disabled={submitting}
                  onPress={() => handleDeleteDocument(selectedDoc)}
                >
                  <TrashIcon size={18} color="#C93B3B" />
                  <Text style={styles.deleteButtonText}>{t('documents.deleteDoc')}</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {/* TAB 2: SEND TO COLLEAGUE / GROUP CHAT */}
            {actionTab === 'sendColleague' ? (
              <View style={styles.tabBody}>
                <Text style={styles.fieldLabel}>{t('documents.selectRecipient')}</Text>

                {pinnedChats.length === 0 && directoryEmployees.length === 0 ? (
                  <View style={styles.emptyWrap}>
                    <Text style={styles.emptyTitle}>{t('chat.emptyChats') || 'No recipients available'}</Text>
                  </View>
                ) : (
                  <ScrollView style={styles.recipientList} nestedScrollEnabled>
                    {/* Pinned Channels */}
                    {pinnedChats.map((chat) => {
                      const isSelected = selectedRecipientId === (chat.roomId || chat.targetUserId);
                      const title =
                        chat.name ||
                        (chat.kind === 'project'
                          ? t('chat.projectGroup')
                          : chat.kind === 'company'
                            ? t('chat.companyGroup')
                            : t('chat.adminChat'));

                      return (
                        <TouchableOpacity
                          key={chat.kind}
                          style={[styles.recipientItem, isSelected && styles.recipientItemSelected]}
                          onPress={() => setSelectedRecipientId(chat.roomId || chat.targetUserId)}
                        >
                          <ChatKindAvatar kind={chat.kind} size={38} photoUrl={chat.avatarUrl} />
                          <View style={styles.recipientInfo}>
                            <Text style={styles.recipientName} numberOfLines={1}>
                              {title}
                            </Text>
                            <Text style={styles.recipientSub} numberOfLines={1}>
                              {chat.kind === 'admin'
                                ? t('chat.adminSubtitle')
                                : `${chat.memberCount} ${t('chat.members')}`}
                            </Text>
                          </View>
                          {isSelected ? <CheckIcon size={18} color="#E85D26" /> : null}
                        </TouchableOpacity>
                      );
                    })}

                    {/* Individual Colleagues */}
                    {directoryEmployees.map((emp) => {
                      const isSelected = selectedRecipientId === emp.id || selectedRecipientId === emp.roomId;
                      return (
                        <TouchableOpacity
                          key={emp.id}
                          style={[styles.recipientItem, isSelected && styles.recipientItemSelected]}
                          onPress={() => setSelectedRecipientId(emp.roomId || emp.id)}
                        >
                          <UserAvatar uri={emp.avatarUrl ?? null} size={38} borderRadius={19} />
                          <View style={styles.recipientInfo}>
                            <Text style={styles.recipientName} numberOfLines={1}>
                              {emp.firstName} {emp.lastName}
                            </Text>
                            <Text style={styles.recipientSub} numberOfLines={1}>
                              {emp.role}
                            </Text>
                          </View>
                          {isSelected ? <CheckIcon size={18} color="#E85D26" /> : null}
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                )}

                {/* Optional Message Field */}
                <Text style={styles.fieldLabel}>{t('documents.optionalMessage')}</Text>
                <TextInput
                  style={styles.messageInput}
                  placeholder={t('documents.optionalMessagePlaceholder')}
                  placeholderTextColor="#4D6076"
                  value={optionalMessage}
                  onChangeText={setOptionalMessage}
                  multiline
                />

                <TouchableOpacity
                  style={[
                    styles.primaryActionButton,
                    (!selectedRecipientId || submitting) && styles.buttonDisabled,
                  ]}
                  disabled={!selectedRecipientId || submitting}
                  onPress={handleSendToColleague}
                >
                  {submitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <SendIcon size={18} color="#FFFFFF" />
                      <Text style={styles.primaryButtonText}>{t('documents.send')}</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            ) : null}

            {/* TAB 3: SEND TO CUSTOMER */}
            {actionTab === 'sendCustomer' ? (
              <View style={styles.tabBody}>
                <Text style={styles.fieldLabel}>{t('documents.selectCustomer')}</Text>

                {customers.length === 0 ? (
                  <View style={styles.emptyWrap}>
                    <BuildingIcon size={32} color="#4D6076" />
                    <Text style={styles.emptyTitle}>{t('documents.noCustomers')}</Text>
                  </View>
                ) : (
                  <ScrollView style={styles.recipientList} nestedScrollEnabled>
                    {customers.map((cust) => {
                      const isSelected = selectedCustomerId === cust.id;
                      return (
                        <TouchableOpacity
                          key={cust.id}
                          style={[styles.recipientItem, isSelected && styles.recipientItemSelected]}
                          onPress={() => setSelectedCustomerId(cust.id)}
                        >
                          <View style={styles.customerAvatar}>
                            <BuildingIcon size={20} color="#FFFFFF" />
                          </View>
                          <View style={styles.recipientInfo}>
                            <Text style={styles.recipientName} numberOfLines={1}>
                              {cust.name}
                            </Text>
                            <Text style={styles.recipientSub} numberOfLines={1}>
                              {cust.projectName || cust.contactName || cust.email}
                            </Text>
                          </View>
                          {isSelected ? <CheckIcon size={18} color="#E85D26" /> : null}
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                )}

                {/* Optional Message Field */}
                <Text style={styles.fieldLabel}>{t('documents.optionalMessage')}</Text>
                <TextInput
                  style={styles.messageInput}
                  placeholder={t('documents.optionalMessagePlaceholder')}
                  placeholderTextColor="#4D6076"
                  value={optionalMessage}
                  onChangeText={setOptionalMessage}
                  multiline
                />

                <TouchableOpacity
                  style={[
                    styles.primaryActionButton,
                    (!selectedCustomerId || submitting || customers.length === 0) && styles.buttonDisabled,
                  ]}
                  disabled={!selectedCustomerId || submitting || customers.length === 0}
                  onPress={handleSendToCustomer}
                >
                  {submitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <BuildingIcon size={18} color="#FFFFFF" />
                      <Text style={styles.primaryButtonText}>{t('documents.send')}</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
        </BottomSheet>
      ) : null}

      {/* ======================================================== */}
      {/* ADD / UPLOAD MENU BOTTOM SHEET                           */}
      {/* ======================================================== */}
      <BottomSheet
        visible={isAddMenuVisible}
        onClose={() => setIsAddMenuVisible(false)}
        title={t('documents.add')}
        subtitle={currentFolder ? currentFolder.name : t('documents.root')}
      >
        <View style={styles.addMenuContent}>
          <TouchableOpacity style={styles.addMenuItem} onPress={handlePickDocument}>
            <View style={[styles.addMenuIconWrap, { backgroundColor: '#1D6F9F' }]}>
              <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                <Path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                <Path d="M14 2v6h6" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                <Path d="M12 18v-6M9 15l3-3 3 3" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </Svg>
            </View>
            <View style={styles.addMenuTextWrap}>
              <Text style={styles.addMenuTitle}>{t('documents.uploadDoc')}</Text>
              <Text style={styles.addMenuSub}>{t('documents.chooseFile')}</Text>
            </View>
            <ChevronRight size={18} color="#4D6076" />
          </TouchableOpacity>

          <TouchableOpacity style={styles.addMenuItem} onPress={handleTakePhoto}>
            <View style={[styles.addMenuIconWrap, { backgroundColor: '#0E7C4A' }]}>
              <CameraIcon size={20} color="#FFFFFF" />
            </View>
            <View style={styles.addMenuTextWrap}>
              <Text style={styles.addMenuTitle}>{t('documents.takePhoto')}</Text>
              <Text style={styles.addMenuSub}>Receipt, Invoice, Scan</Text>
            </View>
            <ChevronRight size={18} color="#4D6076" />
          </TouchableOpacity>

          <TouchableOpacity style={styles.addMenuItem} onPress={handlePickPhoto}>
            <View style={[styles.addMenuIconWrap, { backgroundColor: '#1D6F9F' }]}>
              <PhotoIcon size={20} color="#FFFFFF" />
            </View>
            <View style={styles.addMenuTextWrap}>
              <Text style={styles.addMenuTitle}>{t('documents.choosePhoto')}</Text>
              <Text style={styles.addMenuSub}>Camera Roll / Gallery</Text>
            </View>
            <ChevronRight size={18} color="#4D6076" />
          </TouchableOpacity>

          <TouchableOpacity style={styles.addMenuItem} onPress={handleOpenNewFolderModal}>
            <View style={[styles.addMenuIconWrap, { backgroundColor: '#E9B44C' }]}>
              <FolderGlyph size={22} color="#FFFFFF" />
            </View>
            <View style={styles.addMenuTextWrap}>
              <Text style={styles.addMenuTitle}>{t('documents.newFolder')}</Text>
              <Text style={styles.addMenuSub}>{t('documents.createFolder')}</Text>
            </View>
            <ChevronRight size={18} color="#4D6076" />
          </TouchableOpacity>
        </View>
      </BottomSheet>

      {/* ======================================================== */}
      {/* FOLDER OPTIONS BOTTOM SHEET                              */}
      {/* ======================================================== */}
      <BottomSheet
        visible={isFolderOptionsVisible}
        onClose={() => {
          setIsFolderOptionsVisible(false);
          setFolderActionTarget(null);
        }}
        title={folderActionTarget?.name || t('documents.folders')}
        subtitle={t('documents.actions')}
      >
        <View style={styles.addMenuContent}>
          <TouchableOpacity
            style={styles.addMenuItem}
            onPress={() => folderActionTarget && handleOpenRenameFolderModal(folderActionTarget)}
          >
            <View style={[styles.addMenuIconWrap, { backgroundColor: '#1D6F9F' }]}>
              <EditIcon size={18} color="#FFFFFF" />
            </View>
            <View style={styles.addMenuTextWrap}>
              <Text style={styles.addMenuTitle}>{t('documents.renameFolder')}</Text>
            </View>
            <ChevronRight size={18} color="#4D6076" />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.addMenuItem}
            onPress={() => folderActionTarget && handleDeleteFolder(folderActionTarget)}
          >
            <View style={[styles.addMenuIconWrap, { backgroundColor: '#C93B3B' }]}>
              <TrashIcon size={18} color="#FFFFFF" />
            </View>
            <View style={styles.addMenuTextWrap}>
              <Text style={[styles.addMenuTitle, { color: '#C93B3B' }]}>{t('documents.deleteFolder')}</Text>
            </View>
            <ChevronRight size={18} color="#4D6076" />
          </TouchableOpacity>
        </View>
      </BottomSheet>

      {/* ======================================================== */}
      {/* CREATE / RENAME FOLDER MODAL                             */}
      {/* ======================================================== */}
      <Modal
        visible={isFolderModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!folderSubmitting) {
            setIsFolderModalVisible(false);
            setFolderActionTarget(null);
          }
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.folderModalCard}>
            <Text style={styles.folderModalTitle}>
              {folderActionTarget ? t('documents.renameFolder') : t('documents.newFolder')}
            </Text>
            <Text style={styles.folderModalSub}>
              {t('documents.folderNamePlaceholder')}
            </Text>

            <TextInput
              style={styles.folderModalInput}
              placeholder={t('documents.folderName')}
              placeholderTextColor="#8296AB"
              value={folderNameInput}
              onChangeText={setFolderNameInput}
              autoFocus
              selectTextOnFocus
              editable={!folderSubmitting}
            />

            <View style={styles.folderModalActions}>
              <TouchableOpacity
                style={styles.folderModalCancelBtn}
                disabled={folderSubmitting}
                onPress={() => {
                  setIsFolderModalVisible(false);
                  setFolderActionTarget(null);
                }}
              >
                <Text style={styles.folderModalCancelText}>{t('profile.cancel')}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.folderModalSaveBtn,
                  (!folderNameInput.trim() || folderSubmitting) && styles.buttonDisabled,
                ]}
                disabled={!folderNameInput.trim() || folderSubmitting}
                onPress={handleSaveFolder}
              >
                {folderSubmitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.folderModalSaveText}>{t('profile.save')}</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ======================================================== */}
      {/* UPLOADING OVERLAY                                        */}
      {/* ======================================================== */}
      {uploading ? (
        <View style={styles.uploadingOverlay} pointerEvents="auto">
          <View style={styles.uploadingCard}>
            <ActivityIndicator size="large" color="#1D6F9F" />
            <Text style={styles.uploadingText}>{t('documents.uploading')}</Text>
          </View>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#081A2A',
  },

  /* Header */
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
    gap: 12,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 24,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextWrap: {
    flex: 1,
  },
  headerTitle: {
    fontFamily: 'Poppins_900Black',
    fontSize: 22,
    color: '#FFF6E9',
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12,
    color: '#8296AB',
  },

  /* Search Bar */
  searchContainer: {
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderRadius: 18,
    paddingHorizontal: 14,
    height: 44,
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  searchInput: {
    flex: 1,
    fontFamily: 'Poppins_400Regular',
    fontSize: 14,
    color: '#FFF6E9',
  },

  /* Filter Chips */
  filterChipsScroll: {
    flexGrow: 0,
    flexShrink: 0,
  },
  filterChipsContainer: {
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 8,
    alignItems: 'center',
  },
  filterChip: {
    height: 32,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  filterChipActive: {
    backgroundColor: '#E85D26',
    borderColor: '#E85D26',
  },
  filterChipText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 12.5,
    color: '#8296AB',
  },
  filterChipTextActive: {
    color: '#0D2438',
  },

  contentContainer: {
    paddingBottom: 40,
  },

  /* Sections */
  sectionWrap: {
    marginTop: 10,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  sectionTitle: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 11.5,
    color: '#8ECFE8',
    letterSpacing: 0.6,
  },
  sectionCount: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 11.5,
    color: '#4D6076',
  },

  /* Folders */
  folderGrid: {
    paddingHorizontal: 16,
    gap: 8,
  },
  folderCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderRadius: 18,
    padding: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    gap: 12,
  },
  folderIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 16,
    backgroundColor: 'rgba(233, 180, 76, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  folderTextWrap: {
    flex: 1,
  },
  folderName: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14.5,
    color: '#FFF6E9',
    letterSpacing: -0.2,
  },
  folderCount: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12,
    color: '#8296AB',
    marginTop: 1,
  },

  /* Documents */
  docRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.07)',
    gap: 14,
  },
  docRowPressed: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  docInfo: {
    flex: 1,
  },
  docName: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14.5,
    color: '#FFF6E9',
    letterSpacing: -0.2,
  },
  docMeta: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12,
    color: '#8296AB',
    marginTop: 2,
  },
  docActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  docActionButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  docActionSend: {
    backgroundColor: 'rgba(232, 93, 38, 0.20)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(142, 207, 232, 0.4)',
  },

  /* Empty & Loading */
  emptyWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 36,
    gap: 10,
  },
  emptyTitle: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 14,
    color: '#8296AB',
  },
  loadingContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
    gap: 12,
  },
  loadingText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    color: '#8296AB',
  },

  /* ==================== Modal Styles ==================== */
  modalContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 20,
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(14, 124, 74, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(14, 124, 74, 0.35)',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    marginBottom: 14,
  },
  successText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 13,
    color: '#2FAE6B',
    flex: 1,
  },
  modalTabs: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderRadius: 16,
    padding: 3,
    marginBottom: 16,
  },
  modalTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 14,
    gap: 6,
  },
  modalTabActive: {
    backgroundColor: '#E85D26',
  },
  modalTabText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 12,
    color: '#8296AB',
  },
  modalTabTextActive: {
    color: '#0D2438',
    fontFamily: 'Poppins_800ExtraBold',
  },
  tabBody: {
    gap: 14,
  },
  previewCard: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderRadius: 20,
    padding: 24,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    gap: 10,
  },
  previewName: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 16,
    color: '#FFF6E9',
    textAlign: 'center',
  },
  previewMeta: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12.5,
    color: '#8296AB',
    textAlign: 'center',
  },
  fieldLabel: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 12.5,
    color: '#D9C9AE',
    marginTop: 4,
  },
  recipientList: {
    maxHeight: 180,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
  },
  recipientItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
    gap: 10,
  },
  recipientItemSelected: {
    backgroundColor: 'rgba(232, 93, 38, 0.18)',
  },
  recipientInfo: {
    flex: 1,
  },
  recipientName: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 13.5,
    color: '#FFF6E9',
  },
  recipientSub: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 11.5,
    color: '#8296AB',
  },
  customerAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#0E7C4A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  messageInput: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    color: '#FFF6E9',
    minHeight: 64,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  primaryActionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#E85D26',
    borderRadius: 18,
    paddingVertical: 13,
    gap: 8,
    marginTop: 6,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  primaryButtonText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 14,
    color: '#FFF6E9',
  },
  headerFolderMenuBtn: {
    width: 38,
    height: 38,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E85D26',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    gap: 4,
    shadowColor: '#E85D26',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 3,
  },
  headerAddBtnText: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 13,
    color: '#0D2438',
  },
  folderOptionBtn: {
    width: 32,
    height: 32,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  docActionDelete: {
    backgroundColor: 'rgba(201, 59, 59, 0.15)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(201, 59, 59, 0.35)',
  },
  deleteActionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(201, 59, 59, 0.12)',
    borderRadius: 18,
    paddingVertical: 12,
    gap: 8,
    marginTop: 10,
    borderWidth: 1,
    borderColor: 'rgba(201, 59, 59, 0.3)',
  },
  deleteButtonText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 14,
    color: '#C93B3B',
  },
  addMenuContent: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 10,
  },
  addMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderRadius: 18,
    padding: 14,
    gap: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  addMenuIconWrap: {
    width: 42,
    height: 42,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addMenuTextWrap: {
    flex: 1,
  },
  addMenuTitle: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 14,
    color: '#FFF6E9',
  },
  addMenuSub: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12,
    color: '#8296AB',
    marginTop: 1,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  folderModalCard: {
    width: '100%',
    backgroundColor: '#0D2438',
    borderRadius: 24,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    shadowColor: '#0D2438',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.4,
    shadowRadius: 20,
    elevation: 10,
  },
  folderModalTitle: {
    fontFamily: 'Poppins_800ExtraBold',
    fontSize: 18,
    color: '#FFF6E9',
  },
  folderModalSub: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12.5,
    color: '#8296AB',
    marginTop: 2,
    marginBottom: 16,
  },
  folderModalInput: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    color: '#FFF6E9',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    marginBottom: 18,
  },
  folderModalActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
  },
  folderModalCancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 14,
  },
  folderModalCancelText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    color: '#8296AB',
  },
  folderModalSaveBtn: {
    backgroundColor: '#E85D26',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 14,
    minWidth: 80,
    alignItems: 'center',
  },
  folderModalSaveText: {
    fontFamily: 'Poppins_600SemiBold',
    fontSize: 14,
    color: '#FFF6E9',
  },
  uploadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 999,
  },
  uploadingCard: {
    backgroundColor: '#0D2438',
    borderRadius: 20,
    paddingHorizontal: 28,
    paddingVertical: 22,
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  uploadingText: {
    fontFamily: 'Poppins_500Medium',
    fontSize: 14,
    color: '#FFF6E9',
  },
});
