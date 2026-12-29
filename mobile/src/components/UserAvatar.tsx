import React from 'react';
import { Image, StyleSheet, Text, View, StyleProp, ImageStyle } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

/**
 * Shared avatar: renders the user's uploaded photo when a URL is available,
 * otherwise a silhouette placeholder. Used by chat list, chat detail, and the
 * directory modal.
 */
type UserAvatarProps = {
  uri?: string | null;
  /** Rendered width/height in px. */
  size: number;
  /** Corner radius; defaults to fully circular. */
  borderRadius?: number;
  /** Placeholder background fill. */
  fill?: string;
  /** Placeholder silhouette color. */
  silhouette?: string;
  style?: StyleProp<ImageStyle>;
};

export function UserAvatar({
  uri,
  size,
  borderRadius,
  fill = '#EAD9C2',
  silhouette = '#4D6076',
  style,
}: UserAvatarProps) {
  const radius = borderRadius ?? size / 2;
  const iconSize = Math.round(size * 0.5);

  if (uri) {
    return (
      <Image
        source={{ uri }}
        style={[{ width: size, height: size, borderRadius: radius, backgroundColor: fill }, style]}
        resizeMode="cover"
      />
    );
  }

  return (
    <View
      style={[
        { width: size, height: size, borderRadius: radius, backgroundColor: fill },
        styles.fallback,
        style,
      ]}
      pointerEvents="none"
    >
      <Svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill={silhouette}>
        <Circle cx="12" cy="8" r="4" />
        <Path d="M4 20c0-4 3.6-6 8-6s8 2 8 6Z" />
      </Svg>
    </View>
  );
}

/** First-letter fallback used where a text initial reads better than the silhouette. */
export function InitialsAvatar({
  name,
  size,
  borderRadius,
  fill = '#E85D26',
  color = '#0D2438',
  style,
}: {
  name?: string | null;
  size: number;
  borderRadius?: number;
  fill?: string;
  color?: string;
  style?: StyleProp<ImageStyle>;
}) {
  const radius = borderRadius ?? size / 2;
  const initials = (name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');

  if (initials.length === 0) {
    return (
      <UserAvatar size={size} borderRadius={borderRadius} fill={fill} silhouette={color} style={style} />
    );
  }

  return (
    <View
      style={[
        { width: size, height: size, borderRadius: radius, backgroundColor: fill },
        styles.center,
        style,
      ]}
      pointerEvents="none"
    >
      <Text style={[styles.initials, { fontSize: Math.round(size / 2.4), color }]}>{initials}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: {
    fontFamily: 'Poppins_800ExtraBold',
  },
});
