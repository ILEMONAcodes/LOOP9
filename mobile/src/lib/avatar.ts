import * as ImagePicker from 'expo-image-picker';

/**
 * Profile avatar pipeline: system image picker (square crop) → presigned R2
 * upload (scope 'profile') → PATCH /auth/me { avatarId }. Shared by the profile
 * tab and the profile-detail page.
 */

export type PickedAvatar = {
  uri: string;
  width?: number;
  height?: number;
};

export type AvatarError = 'PERMISSION_DENIED' | 'CANCELED';

function normalizeError(e: unknown): AvatarError | null {
  const code = (e as { code?: unknown })?.code;
  if (code === 'PERMISSION_DENIED' || code === 'CANCELED') return code as AvatarError;
  return null;
}

/**
 * Launch the OS image picker with a square-crop editor. Resolves null when the
 * user cancels; throws `{ code: 'PERMISSION_DENIED' }` when access is refused.
 */
export async function pickAvatarImage(): Promise<PickedAvatar | null> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw Object.assign(new Error('Media library permission denied'), { code: 'PERMISSION_DENIED' });
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.7,
  });
  if (result.canceled || result.assets.length === 0) {
    throw Object.assign(new Error('Picker canceled'), { code: 'CANCELED' });
  }
  const asset = result.assets[0];
  return { uri: asset.uri, width: asset.width, height: asset.height };
}

/** Returns true when the thrown error is an expected user-flow signal (not a bug). */
export function isExpectedAvatarError(e: unknown): boolean {
  return normalizeError(e) !== null;
}
