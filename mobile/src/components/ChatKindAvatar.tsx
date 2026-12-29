import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { UserAvatar } from './UserAvatar';
import type { PinnedKind } from '../lib/chat-pinned';

/**
 * Visual identity for the three pinned chats. Each kind has its own colour and
 * glyph so they're recognisable at a glance at the top of the chat list.
 */

export const PINNED_THEME: Record<PinnedKind, { bg: string; ring: string; soft: string; text: string; glyph: string }> = {
  project: { bg: '#E85D26', ring: 'rgba(232, 93, 38, 0.45)', soft: 'rgba(232, 93, 38, 0.18)', text: '#F5A97F', glyph: '#0D2438' },
  company: { bg: '#0E7C4A', ring: 'rgba(47, 174, 107, 0.45)', soft: 'rgba(14, 124, 74, 0.22)', text: '#7BD6A8', glyph: '#FFF6E9' },
  admin: { bg: '#E9B44C', ring: 'rgba(233, 180, 76, 0.45)', soft: 'rgba(233, 180, 76, 0.18)', text: '#F5D98B', glyph: '#0D2438' },
};

type IconProps = { color?: string; size?: number };

export const BriefcaseIcon = ({ color = '#FFFFFF', size = 24 }: IconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="3" y="7" width="18" height="13" rx="3" stroke={color} strokeWidth="2" />
    <Path d="M8.5 7V5.5A2.5 2.5 0 0 1 11 3h2a2.5 2.5 0 0 1 2.5 2.5V7" stroke={color} strokeWidth="2" />
    <Path d="M3 12.5h18" stroke={color} strokeWidth="2" />
    <Rect x="10.5" y="11" width="3" height="3" rx="1" fill={color} />
  </Svg>
);

export const PeopleIcon = ({ color = '#FFFFFF', size = 24 }: IconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Circle cx="9" cy="8" r="3.2" stroke={color} strokeWidth="2" />
    <Path d="M3 19.5c0-3.3 2.7-5.6 6-5.6s6 2.3 6 5.6" stroke={color} strokeWidth="2" strokeLinecap="round" />
    <Circle cx="17" cy="9" r="2.4" stroke={color} strokeWidth="2" />
    <Path d="M16.5 13.9c2.6.3 4.5 2.4 4.5 5.1" stroke={color} strokeWidth="2" strokeLinecap="round" />
  </Svg>
);

export const ShieldIcon = ({ color = '#FFFFFF', size = 24 }: IconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M12 3l7 2.8v5.4c0 4.4-2.9 8.2-7 9.8-4.1-1.6-7-5.4-7-9.8V5.8L12 3z"
      stroke={color}
      strokeWidth="2"
      strokeLinejoin="round"
    />
    <Path d="M9 12l2.2 2.2L15.5 10" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);

export const PinIcon = ({ color = '#8296AB', size = 13 }: IconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M14.5 3.5l6 6-2.6 1.1-3.6 3.6.4 4.6-1.9 1.9-4-4-5.3 5.3-1-1 5.3-5.3-4-4 1.9-1.9 4.6.4 3.6-3.6 1.1-2.6z"
      fill={color}
    />
  </Svg>
);

export const PINNED_ICON: Record<PinnedKind, (p: IconProps) => React.ReactElement> = {
  project: BriefcaseIcon,
  company: PeopleIcon,
  admin: ShieldIcon,
};

type Props = {
  kind: PinnedKind;
  size?: number;
  /** Admin chat may show the admin's photo; the shield then becomes a small badge. */
  photoUrl?: string | null;
};

export function ChatKindAvatar({ kind, size = 54, photoUrl }: Props) {
  const theme = PINNED_THEME[kind];
  const Icon = PINNED_ICON[kind];
  const radius = Math.round(size * 0.32);

  if (kind === 'admin' && photoUrl) {
    const badge = Math.round(size * 0.42);
    return (
      <View style={{ width: size, height: size }}>
        <UserAvatar uri={photoUrl} size={size} borderRadius={size / 2} />
        <View
          style={[
            styles.badge,
            { width: badge, height: badge, borderRadius: badge / 2, backgroundColor: theme.bg },
          ]}
        >
          <Icon size={Math.round(badge * 0.62)} color={theme.glyph} />
        </View>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.tile,
        { width: size, height: size, borderRadius: radius, backgroundColor: theme.bg, borderColor: theme.ring },
      ]}
    >
      {/* Soft highlight in the top-left corner for depth without a gradient lib. */}
      <View
        pointerEvents="none"
        style={[styles.highlight, { width: size * 1.1, height: size * 0.7, borderRadius: size, top: -size * 0.35, left: -size * 0.3 }]}
      />
      <Icon size={Math.round(size * 0.48)} color={theme.glyph} />
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  highlight: {
    position: 'absolute',
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  badge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#081A2A',
  },
});
