// Dynamic theme hooks that read settings the user can change at runtime.
// The static tokens in `./tokens` cover the baseline; these hooks return
// scaled / preference-driven variants so screens can react to settings
// without a relaunch.

import { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import { useFonts } from 'expo-font';
import { COMAIL_FONTS } from './comail-fonts';
import { getAppTheme } from './comail-themes';
import { useThemeId } from './colors';
import { motionAllowed } from '../lib/comail-particles';
import { useSettingsStore } from '../stores/settings-store';
import { typography as baseTypography, spacing as baseSpacing, type Typography } from './tokens';

export type FontScale = 'small' | 'medium' | 'large';
export type DensityKind = 'extra-compact' | 'compact' | 'regular' | 'comfortable';

const FONT_SCALE: Record<FontScale, number> = {
  small: 0.92,
  medium: 1,
  large: 1.12,
};

// How tall an email-list-style row should be. Mirrors the webmail
// `--density-item-py` token, halved for the per-side padding.
const ROW_PADY: Record<DensityKind, number> = {
  'extra-compact': 4,
  compact: 8,
  regular: 12,
  comfortable: 16,
};

// Vertical gap between rows (used for the FlatList separator strength too).
const ROW_GAP: Record<DensityKind, number> = {
  'extra-compact': 2,
  compact: 6,
  regular: 10,
  comfortable: 14,
};

function scaleStyle(
  style: { fontFamily?: string; fontSize: number; lineHeight: number; fontWeight: '400' | '500' | '600' | '700' },
  factor: number,
) {
  return {
    ...style,
    fontSize: Math.round(style.fontSize * factor),
    lineHeight: Math.round(style.lineHeight * factor),
  };
}

export function useTypography(): Typography {
  const fontSize = useSettingsStore((s) => s.fontSize);
  const theme = getAppTheme(useThemeId());
  const [fontsLoaded] = useFonts(COMAIL_FONTS);
  const selectedTypography = fontsLoaded ? theme.typography ?? baseTypography : baseTypography;
  return useMemo(() => {
    const f = FONT_SCALE[fontSize] ?? 1;
    if (f === 1) return selectedTypography;
    return {
      h1: scaleStyle(selectedTypography.h1, f),
      h2: scaleStyle(selectedTypography.h2, f),
      h3: scaleStyle(selectedTypography.h3, f),
      body: scaleStyle(selectedTypography.body, f),
      bodyMedium: scaleStyle(selectedTypography.bodyMedium, f),
      bodySemibold: scaleStyle(selectedTypography.bodySemibold, f),
      bodyBold: scaleStyle(selectedTypography.bodyBold, f),
      base: scaleStyle(selectedTypography.base, f),
      baseMedium: scaleStyle(selectedTypography.baseMedium, f),
      caption: scaleStyle(selectedTypography.caption, f),
      captionMedium: scaleStyle(selectedTypography.captionMedium, f),
      small: scaleStyle(selectedTypography.small, f),
      tabLabel: scaleStyle(selectedTypography.tabLabel, f),
    };
  }, [fontSize, selectedTypography]);
}

export function useDensity() {
  const density = useSettingsStore((s) => s.density);
  return useMemo(
    () => ({
      kind: density,
      rowPaddingVertical: ROW_PADY[density] ?? ROW_PADY.regular,
      rowGap: ROW_GAP[density] ?? ROW_GAP.regular,
      // Compact modes hide secondary content so rows breathe less. The
      // webmail uses extra-compact to drop preview lines entirely.
      showPreview: density !== 'extra-compact' && density !== 'compact',
      showAvatar: density !== 'extra-compact',
      verticalSpacing: Math.max(2, baseSpacing.sm - (4 - ROW_PADY[density] / 4)),
    }),
    [density],
  );
}

// OS-level "reduce motion" (Android: Remove animations / iOS: Reduce Motion).
// Read once and kept fresh via the change event; defaults to false until the
// first answer arrives.
let reduceMotionCache: boolean | null = null;
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState<boolean>(reduceMotionCache ?? false);
  useEffect(() => {
    let mounted = true;
    const info = AccessibilityInfo as typeof AccessibilityInfo | undefined;
    if (!info?.isReduceMotionEnabled) return undefined;
    void info.isReduceMotionEnabled().then((value) => {
      reduceMotionCache = value;
      if (mounted) setReduce(value);
    }).catch(() => undefined);
    const sub = info.addEventListener?.('reduceMotionChanged', (value: boolean) => {
      reduceMotionCache = value;
      if (mounted) setReduce(value);
    });
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);
  return reduce;
}

// Returns whether the user has opted into in-app animations. When false,
// callers should pass duration=0 to `Animated.timing` so transitions snap.
// Honours the OS reduce-motion preference as well (webmail:
// prefers-reduced-motion).
export function useShouldAnimate() {
  const enabled = useSettingsStore((s) => s.animationsEnabled);
  const reduceMotion = useReduceMotion();
  return enabled && !reduceMotion;
}

// Convenience: returns `requested` when animations are on, otherwise 0.
// Use as `Animated.timing(v, { duration: useAnimDuration(240), ... })`.
export function useAnimDuration(requested: number): number {
  const enabled = useShouldAnimate();
  return enabled ? requested : 0;
}

// Decorative image playback and particle drift share the same motion policy.
export function useArtworkMotion(active = true): boolean {
  const enabled = useSettingsStore(s => s.animationsEnabled);
  const reduced = useReduceMotion();
  const [state, setState] = useState(AppState.currentState);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', setState);
    return () => subscription.remove();
  }, []);
  return motionAllowed(enabled && active, reduced, state);
}
