import React, { type ReactElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  const hooks = {
    useState: <T,>(initial: T | (() => T)) => [typeof initial === 'function' ? (initial as () => T)() : initial, vi.fn()],
    useMemo: <T,>(fn: () => T) => fn(), useCallback: <T,>(fn: T) => fn,
    useRef: <T,>(current: T) => ({ current }), useEffect: () => undefined,
  };
  return { ...actual, ...hooks, default: { ...actual, ...hooks } };
});
vi.mock('react-native', () => ({
  ActivityIndicator: 'ActivityIndicator', Keyboard: { dismiss: vi.fn() }, Pressable: 'Pressable',
  Text: 'Text', TextInput: 'TextInput', View: 'View', ScrollView: 'ScrollView', KeyboardAvoidingView: 'KeyboardAvoidingView',
  Platform: { OS: 'ios' }, useWindowDimensions: () => ({ width: 390, height: 844 }),
  StyleSheet: { create: <T,>(styles: T) => styles },
}));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
vi.mock('../../stores/settings-store', () => ({ useSettingsStore: (select: (s: { fontSize: string }) => unknown) => select({ fontSize: 'medium' }) }));
vi.mock('../../theme/colors', () => ({
  useColors: () => ({ text: '#111', background: '#fff' }),
  useResolvedTheme: () => 'light', useThemeId: () => null,
}));
vi.mock('../SenderAvatar', () => ({ default: 'ProfileAvatar' }));
vi.mock('../../stores/account-store', () => ({ useAccountStore: (select: (s: unknown) => unknown) => select({ recentComailProfiles: [], forgetComailProfile: vi.fn() }) }));
vi.mock('../ComailArtwork', () => ({ default: 'Artwork' }));
vi.mock('../ComailBackdrop', () => ({ default: 'Backdrop' }));
vi.mock('../icons', () => ({ ArrowLeft: 'ArrowLeft', X: 'X' }));
vi.mock('../../lib/comail-login', () => ({ loginToComail: vi.fn() }));
vi.mock('../../lib/handle-typeahead', () => ({ searchHandleSuggestions: vi.fn() }));
vi.mock('../../lib/oauth', () => ({ HandoffCancelledError: class extends Error {} }));
vi.mock('../../stores/auth-store', () => ({ useAuthStore: { getState: vi.fn() } }));
vi.mock('../../stores/locale-store', () => ({
  useLocaleStore: (select: (s: { t: (key: string, fallback: string) => string }) => unknown) => select({ t: (_, fallback) => fallback }),
}));

import ComailLoginScreen from '../../screens/ComailLoginScreen';
import LoginShell from '../../screens/login/LoginShell';

function nodes(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (!React.isValidElement<{ children?: ReactNode }>(node)) return [];
  return [node, ...React.Children.toArray(node.props.children).flatMap(nodes)];
}
it('enables the interactive background while keeping sign-in artwork still', () => {
  const screen = ComailLoginScreen({});
  const backdrop = nodes(LoginShell(screen.props)).find(node => node.type === 'Backdrop')!;
  expect(backdrop).toBeDefined();
  expect(backdrop.props.active ?? true).toBe(true);
  const artwork = nodes(screen).filter(node => node.type === 'Artwork');
  expect(artwork.length).toBeGreaterThan(0);
  expect(artwork.every(node => node.props.animate === false)).toBe(true);
});
