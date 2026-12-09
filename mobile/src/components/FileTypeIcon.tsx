import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { FileKind } from '../lib/documents-api';

/** Coloured document tile with a dog-ear and a short type label (PDF, DOC, XLS…). */

export const FILE_THEME: Record<FileKind, { bg: string; fg: string; label: string }> = {
  pdf: { bg: '#EF4444', fg: '#FFFFFF', label: 'PDF' },
  image: { bg: '#8B5CF6', fg: '#FFFFFF', label: 'IMG' },
  doc: { bg: '#3B82F6', fg: '#FFFFFF', label: 'DOC' },
  sheet: { bg: '#10B981', fg: '#FFFFFF', label: 'XLS' },
  slides: { bg: '#F97316', fg: '#FFFFFF', label: 'PPT' },
  video: { bg: '#EC4899', fg: '#FFFFFF', label: 'VID' },
  archive: { bg: '#64748B', fg: '#FFFFFF', label: 'ZIP' },
  other: { bg: '#475569', fg: '#FFFFFF', label: 'FILE' },
};

export function FileTypeIcon({ kind, size = 46 }: { kind: FileKind; size?: number }) {
  const theme = FILE_THEME[kind];
  const width = Math.round(size * 0.82);
  const ear = Math.round(size * 0.28);
  return (
    <View style={{ width, height: size }}>
      <Svg width={width} height={size} viewBox={`0 0 ${width} ${size}`}>
        <Path
          d={`M6 0 H${width - ear} L${width} ${ear} V${size - 6} Q${width} ${size} ${width - 6} ${size} H6 Q0 ${size} 0 ${size - 6} V6 Q0 0 6 0 Z`}
          fill={theme.bg}
        />
        <Path d={`M${width - ear} 0 V${ear - 4} Q${width - ear} ${ear} ${width - ear + 4} ${ear} H${width} Z`} fill="rgba(255,255,255,0.35)" />
      </Svg>
      <View style={styles.labelWrap} pointerEvents="none">
        <Text style={[styles.label, { color: theme.fg, fontSize: Math.max(8, Math.round(size * 0.2)) }]}>
          {theme.label}
        </Text>
      </View>
    </View>
  );
}

export const FolderGlyph = ({ color = '#FFFFFF', size = 26 }: { color?: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.3c.6 0 1.2.25 1.6.7l1.2 1.3h6.9A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5v-10z"
      fill={color}
    />
  </Svg>
);

const styles = StyleSheet.create({
  labelWrap: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: '18%',
  },
  label: {
    fontFamily: 'Poppins_700Bold',
    letterSpacing: 0.4,
  },
});
