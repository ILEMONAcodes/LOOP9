import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

const PENDING_REGISTRATION_KEY = 'auth.pending_registration';
const DEVICE_ID_KEY = 'push.device_id';

export type StoredTokens = {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt?: number;
};

const ACCESS_KEY = 'auth.access_token';
const REFRESH_KEY = 'auth.refresh_token';
const EXPIRY_KEY = 'auth.access_expires_at';

export class SecureTokenStore {
  async load(): Promise<StoredTokens | null> {
    const [accessToken, refreshToken, expiresAt] = await Promise.all([
      SecureStore.getItemAsync(ACCESS_KEY),
      SecureStore.getItemAsync(REFRESH_KEY),
      SecureStore.getItemAsync(EXPIRY_KEY),
    ]);
    if (!accessToken || !refreshToken) return null;
    return {
      accessToken,
      refreshToken,
      accessTokenExpiresAt: expiresAt ? Number(expiresAt) : undefined,
    };
  }

  /** Returns true when at least a refresh token was removed. */
  async clear(): Promise<boolean> {
    const existing = await this.load();
    await Promise.all([
      SecureStore.deleteItemAsync(ACCESS_KEY).catch(() => undefined),
      SecureStore.deleteItemAsync(REFRESH_KEY).catch(() => undefined),
      SecureStore.deleteItemAsync(EXPIRY_KEY).catch(() => undefined),
    ]);
    return !!(existing?.refreshToken || existing?.accessToken);
  }

  async save(
    tokens: { accessToken: string; refreshToken: string; expiresIn?: number },
  ): Promise<void> {
    const pairs: [string, string][] = [
      [ACCESS_KEY, tokens.accessToken],
      [REFRESH_KEY, tokens.refreshToken],
    ];
    if (tokens.expiresIn) {
      pairs.push([EXPIRY_KEY, String(Date.now() + tokens.expiresIn * 1000)]);
    }
    await Promise.all(pairs.map(([key, value]) => SecureStore.setItemAsync(key, value)));
  }
}

export const tokenStore = new SecureTokenStore();

/** Stable per-install device id for push registration (plan.md P3 device integration). */
export async function getOrCreateDeviceId(): Promise<string> {
  let deviceId = await AsyncStorage.getItem(DEVICE_ID_KEY).catch(() => null);
  if (!deviceId) {
    deviceId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    await AsyncStorage.setItem(DEVICE_ID_KEY, deviceId).catch(() => undefined);
  }
  return deviceId;
}

export async function getAppVersion(): Promise<string | null> {
  const Constants = await import('expo-constants');
  return Constants.default.expoConfig?.version ?? null;
}

/**
 * Ephemeral (per-registration) verification state — non-sensitive context only:
 * which stage of registration the user is at. NOT for tokens.
 */
export async function setPendingRegistration(phoneMasked: string | null) {
  if (phoneMasked === null) {
    await AsyncStorage.removeItem(PENDING_REGISTRATION_KEY).catch(() => undefined);
    return;
  }
  await AsyncStorage.setItem(PENDING_REGISTRATION_KEY, phoneMasked).catch(() => undefined);
}

export async function getPendingRegistration(): Promise<string | null> {
  return AsyncStorage.getItem(PENDING_REGISTRATION_KEY).catch(() => null);
}
