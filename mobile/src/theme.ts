/**
 * LOOP9 mobile design system — mirrors the admin tokens
 * (admin/src/app/globals.css): deep navy ink on warm cream, burnt orange as
 * the action colour, mustard/sky/coral/green as section and state colours.
 * Bold colour-blocked sections, heavy geometric type, chunky rounded cards
 * and pill buttons. No mascot, no character motif.
 *
 * Contrast rules (same as admin): navy text on cream/orange/mustard/sky;
 * cream/white text on navy/coral/green. Orange is an accent/action fill
 * with navy text, never small text on white (use orangeDeep there).
 */
export const colors = {
  navy: '#0D2438',
  navyDeep: '#081A2A',
  navyRaised: '#16334D',
  navyLine: '#24425E',
  cream: '#FFF6E9',
  creamDim: '#F3E8D5',
  orange: '#E85D26',
  orangeDeep: '#C44A1A',
  orangeSoft: '#FDE9DD',
  coral: '#C93B3B',
  coralSoft: '#FBE3E0',
  coralLight: '#FF8A7A',
  mustard: '#E9B44C',
  mustardDeep: '#B97A14',
  mustardSoft: '#FDF0D3',
  sky: '#8ECFE8',
  skyDeep: '#1D6F9F',
  skySoft: '#E3F2F9',
  green: '#0E7C4A',
  greenBright: '#2FAE6B',
  greenSoft: '#DCF0E4',
  inkSoft: '#43566A',
  inkMuted: '#4D6076',
  inkFaint: '#8296AB',
  onDarkMuted: '#93A7BA',
  onDarkFaint: '#C9D6E2',
  surface: '#FFF6E9', // brand cream card surface on navy
  surfaceMuted: '#FAF3E7',
  border: '#EAD9C2',
  backdrop: 'rgba(8, 26, 42, 0.72)',
} as const;

/** Shift-state colours: working green, driving sky, break/leave mustard,
 *  stopped navy, danger coral. `fill` is the colour-block background,
 *  `onFill` the text/icon colour that sits on it, `soft`/`softText` the
 *  tinted-pill pair for light surfaces. */
export const stateColors = {
  working: { fill: colors.green, onFill: colors.cream, soft: colors.greenSoft, softText: '#0A5C37', dot: colors.greenBright },
  driving: { fill: colors.sky, onFill: colors.navy, soft: colors.skySoft, softText: colors.skyDeep, dot: colors.sky },
  break: { fill: colors.mustard, onFill: colors.navy, soft: colors.mustardSoft, softText: '#8A5A10', dot: colors.mustard },
  leave: { fill: colors.mustard, onFill: colors.navy, soft: colors.mustardSoft, softText: '#8A5A10', dot: colors.mustard },
  stopped: { fill: colors.navy, onFill: colors.cream, soft: colors.surfaceMuted, softText: colors.inkSoft, dot: colors.inkFaint },
  danger: { fill: colors.coral, onFill: colors.cream, soft: colors.coralSoft, softText: '#A82F2F', dot: colors.coral },
} as const;

export type ShiftStateName = keyof typeof stateColors;

/** Heavy end of Poppins for display type; loaded in src/app/_layout.tsx. */
export const fonts = {
  regular: 'Poppins_400Regular',
  medium: 'Poppins_500Medium',
  semibold: 'Poppins_600SemiBold',
  bold: 'Poppins_700Bold',
  extrabold: 'Poppins_800ExtraBold',
  black: 'Poppins_900Black',
} as const;

/** Chunky radii: cards 24–32, controls pill. */
export const radius = {
  sm: 12,
  md: 16,
  lg: 20,
  card: 24,
  chunk: 32,
  pill: 999,
} as const;

export const shadow = {
  card: {
    shadowColor: colors.navyDeep,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.16,
    shadowRadius: 28,
    elevation: 6,
  },
  chunk: {
    shadowColor: colors.navyDeep,
    shadowOffset: { width: 0, height: 18 },
    shadowOpacity: 0.22,
    shadowRadius: 40,
    elevation: 10,
  },
} as const;
