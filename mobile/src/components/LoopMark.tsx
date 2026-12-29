import React from 'react';
import Svg, { G, Path } from 'react-native-svg';
import { colors } from '../theme';

/**
 * LOOP9 "Loop Nine" mark (Logo A, final kit): an open ring whose right side
 * flows into a sweeping tail, reading as a 9. Paths are the exact filled
 * outlines from the logo kit (symbol viewBox 0 0 256 256); the reversed cut
 * is thinned slightly to counter irradiation on navy. No font is involved —
 * the wordmark below is the kit's custom geometric letterforms as paths.
 */

const RING_PATH =
  'M193.89 134.79 A76.00 76.00 0 1 1 193.89 41.21 A16.00 16.00 0 0 1 168.67 60.91 A44.00 44.00 0 1 0 168.67 115.09 A16.00 16.00 0 0 1 193.89 134.79 Z';
const TAIL_PATH =
  'M165.60 54.00 L197.00 48.10 C212.00 130.00 202.00 222.00 120.80 243.30 L111.20 212.70 C171.00 197.00 181.00 127.00 165.60 54.00 Z';
const RING_PATH_REVERSED =
  'M192.71 133.87 A74.50 74.50 0 1 1 192.71 42.13 A14.50 14.50 0 0 1 169.85 59.99 A45.50 45.50 0 1 0 169.85 116.01 A14.50 14.50 0 0 1 192.71 133.87 Z';
const TAIL_PATH_REVERSED =
  'M167.00 53.50 L196.00 48.00 C210.00 130.00 200.00 220.00 122.00 241.00 L113.00 214.00 C172.00 198.00 180.00 128.00 167.00 53.50 Z';

type LoopMarkProps = {
  size?: number;
  /** Ring colour. Defaults to navy (use cream on navy backgrounds). */
  ringColor?: string;
  /** Tail colour. Defaults to burnt orange. */
  tailColor?: string;
  /** Use the thinned reversed cut (for dark backgrounds). */
  reversed?: boolean;
};

export function LoopMark({
  size = 40,
  ringColor,
  tailColor = colors.orange,
  reversed = false,
}: LoopMarkProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 256 256" accessibilityLabel="LOOP9">
      <Path d={reversed ? RING_PATH_REVERSED : RING_PATH} fill={ringColor ?? (reversed ? colors.cream : colors.navy)} fillRule="evenodd" />
      <Path d={reversed ? TAIL_PATH_REVERSED : TAIL_PATH} fill={tailColor} fillRule="evenodd" />
    </Svg>
  );
}

/**
 * Horizontal lockup (mark + custom LOOP9 wordmark), exact kit geometry
 * (viewBox 0 0 710 240). `color` is the letterform/ring colour — cream on
 * navy, navy on cream; the 9 and the tail stay burnt orange.
 */
export function LoopLockup({ width = 180, color = colors.cream }: { width?: number; color?: string }) {
  const reversed = color === colors.cream;
  return (
    <Svg width={width} height={(width * 240) / 710} viewBox="0 0 710 240" accessibilityLabel="LOOP9">
      <G transform="translate(-24.15 14.04) scale(0.830)">
        <Path d={reversed ? RING_PATH_REVERSED : RING_PATH} fill={color} fillRule="evenodd" />
        <Path d={reversed ? TAIL_PATH_REVERSED : TAIL_PATH} fill={colors.orange} fillRule="evenodd" />
      </G>
      <G transform="translate(179.04 62.22) scale(1.111)">
        <Path d="M0.0 0 L24.0 0 L24.0 80.0 L62.0 80.0 L62.0 104.0 L0.0 104.0 Z" fill={color} fillRule="evenodd" />
        <Path
          d="M76.0 52.0 A44.0 54.0 0 1 0 164.0 52.0 A44.0 54.0 0 1 0 76.0 52.0 Z M100.0 52.0 A20.0 30.0 0 1 0 140.0 52.0 A20.0 30.0 0 1 0 100.0 52.0 Z"
          fill={color}
          fillRule="evenodd"
        />
        <Path
          d="M178.0 52.0 A44.0 54.0 0 1 0 266.0 52.0 A44.0 54.0 0 1 0 178.0 52.0 Z M202.0 52.0 A20.0 30.0 0 1 0 242.0 52.0 A20.0 30.0 0 1 0 202.0 52.0 Z"
          fill={color}
          fillRule="evenodd"
        />
        <Path
          d="M280.0 0 L322.0 0 A34.0 34.0 0 0 1 322.0 68.0 L304.0 68.0 L304.0 104.0 L280.0 104.0 Z M304.0 24.0 L322.0 24.0 A10.0 10.0 0 0 1 322.0 44.0 L304.0 44.0 Z"
          fill={color}
          fillRule="evenodd"
        />
        <Path
          d="M370.0 36 A42 42 0 1 0 454.0 36 A42 42 0 1 0 370.0 36 Z M394.0 36 A18 18 0 1 0 430.0 36 A18 18 0 1 0 394.0 36 Z"
          fill={colors.orange}
          fillRule="evenodd"
        />
        <Path
          d="M428.0 24 L451.0 19 C458.0 62 446.0 97 406.0 104 L399.0 82 C430.0 76 435.0 48 428.0 24 Z"
          fill={colors.orange}
          fillRule="evenodd"
        />
      </G>
    </Svg>
  );
}
