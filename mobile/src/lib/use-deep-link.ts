import { useEffect, useRef } from 'react';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { Alert } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { chatApi } from './chat-api';
import { parseProjectIdFromScannedData } from '../components/QRScannerModal';
import { useLocalization } from '../localization';
import { errorTextFor } from './format-error';

/**
 * Global deep link listener for LOOP9 project links.
 * Handles URLs like `loop9://project/<uuid>` and the legacy
 * `counted-tech://project/<uuid>` scheme (kept working for printed QR codes).
 * If the user is authenticated, automatically resolves the project group room,
 * auto-joins membership, and navigates to the project chat page.
 * If unauthenticated, per confirmed product decision, discards the link.
 */
export function useDeepLinkHandler() {
  const router = useRouter();
  const { authenticated, loading } = useAuth();
  const { t } = useLocalization();
  const handledUrlRef = useRef<string | null>(null);
  const processingRef = useRef(false);

  useEffect(() => {
    if (loading || !authenticated) return;

    const processUrl = async (url: string | null) => {
      if (!url || typeof url !== 'string') return;
      if (handledUrlRef.current === url || processingRef.current) return;

      const projectId = parseProjectIdFromScannedData(url);
      if (!projectId) return;

      handledUrlRef.current = url;
      processingRef.current = true;

      try {
        const res = await chatApi.scanJoinProject(projectId);
        router.push({
          pathname: '/pages/chat-detail',
          params: { roomId: res.roomId, recipientName: res.projectName },
        });
      } catch (err: any) {
        const code = err?.response?.data?.code || err?.code;
        if (code === 'PROJECT_ROOM_NOT_FOUND') {
          Alert.alert(t('chat.noProjectChatTitle'), t('chat.noProjectChatMsg'));
        } else if (code === 'PROJECT_NOT_FOUND') {
          Alert.alert(t('common.error'), t('chat.invalidQrCode'));
        } else {
          Alert.alert(t('common.error'), errorTextFor(err, t));
        }
      } finally {
        processingRef.current = false;
      }
    };

    // Check initial launch URL
    Linking.getInitialURL().then(processUrl).catch(() => {});

    // Listen to new incoming URLs while running
    const sub = Linking.addEventListener('url', (event) => {
      void processUrl(event.url);
    });

    return () => {
      sub.remove();
    };
  }, [authenticated, loading, router, t]);
}
