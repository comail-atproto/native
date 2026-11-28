import React, { type ReactElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ theme: null as string | null, handle: '', profiles: [] as import('../../lib/handle-typeahead').HandleSuggestion[] }));
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  const hooks = {
    useState: <T,>(initial: T | (() => T)) => [initial === '' ? state.handle : typeof initial === 'function' ? (initial as () => T)() : initial, vi.fn()],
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
  useResolvedTheme: () => 'light', useThemeId: () => state.theme,
}));
vi.mock('../SenderAvatar', () => ({ default: 'ProfileAvatar' }));
vi.mock('../../stores/account-store', () => ({ useAccountStore: (select: (s: unknown) => unknown) => select({ recentComailProfiles: state.profiles, forgetComailProfile: vi.fn() }) }));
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
import Input from '../Input';
import { loginToComail } from '../../lib/comail-login';

function nodes(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (!React.isValidElement<{ children?: ReactNode }>(node)) return [];
  return [node, ...React.Children.toArray(node.props.children).flatMap(nodes)];
}
function style(value: unknown): Record<string, unknown> {
  return Array.isArray(value) ? Object.assign({}, ...value.map(style)) : value && typeof value === 'object' ? value as Record<string, unknown> : {};
}
beforeEach(() => { state.theme = null; state.profiles = []; state.handle = ''; });

it('keeps Comail sign-in unscrollable while other login steps can scroll', () => {
  const screen = ComailLoginScreen({});
  const shell = LoginShell(screen.props);
  expect(nodes(shell).find(node => node.type === 'ScrollView')?.props.scrollEnabled).toBe(false);
  expect(nodes(LoginShell({ children: null })).find(node => node.type === 'ScrollView')?.props.scrollEnabled).toBe(true);
});

it('keeps an accessible handle input without the visible optional label', () => {
  const input = nodes(ComailLoginScreen({})).find(node => node.type === Input)!;
  expect(input.props.label).toBeUndefined();
  expect(input.props.accessibilityLabel).toBe('Your atproto handle');
  expect(input.props.placeholder).toBe('you.bsky.social');
});

it('uses static Comail fonts on the Comail page without overriding another theme', () => {
  let screen = nodes(ComailLoginScreen({}));
  expect(style(screen.find(node => node.props.children === 'Sign in')?.props.style).fontFamily).toBe('YoungSerif');
  expect(style(nodes(Input(screen.find(node => node.type === Input)!.props)).find(node => node.type === 'TextInput')?.props.style).fontFamily).toBe('AtkinsonHyperlegible');
  state.theme = 'builtin-nord';
  screen = nodes(ComailLoginScreen({}));
  expect(style(screen.find(node => node.props.children === 'Sign in')?.props.style).fontFamily).toBeUndefined();
  expect(style(nodes(Input(screen.find(node => node.type === Input)!.props)).find(node => node.type === 'TextInput')?.props.style).fontFamily).toBeUndefined();
});

it('centers the sign-in composition without centering other login steps', () => {
  const screen = ComailLoginScreen({});
  const scroll = nodes(LoginShell(screen.props)).find(node => node.type === 'ScrollView')!;
  expect(style(scroll.props.contentContainerStyle).justifyContent).toBe('center');
  expect(style(nodes(LoginShell({ children: null })).find(node => node.type === 'ScrollView')!.props.contentContainerStyle).justifyContent).not.toBe('center');
});

it('offers remembered public profiles with their Bluesky photos without automatically signing in', () => {
  state.profiles = [{ did: 'did:plc:alice', handle: 'alice.example.test', displayName: 'Alice', avatar: 'https://cdn.bsky.app/img/avatar/plain/did:plc:alice/photo@jpeg' }];
  const screen = nodes(ComailLoginScreen({}));
  expect(screen.find(node => node.type === 'ProfileAvatar')?.props.photoUri).toBe(state.profiles[0].avatar);
  expect(screen.some(node => node.props.accessibilityLabel === 'Use @alice.example.test, Alice')).toBe(true);
  expect(screen.some(node => node.props.accessibilityLabel === 'Forget alice.example.test')).toBe(true);
});

it('keeps remembered profile photos visible after selecting a handle, without moving the form', () => {
  state.profiles = [{ did: 'did:plc:alice', handle: 'alice.example.test', displayName: 'Alice' }];
  state.handle = 'alice.example.test';
  expect(nodes(ComailLoginScreen({})).some(node => node.props.accessibilityLabel === 'Remembered accounts')).toBe(true);
});

it('submits the native input text even when React state has not caught up with the last edit', async () => {
  vi.mocked(loginToComail).mockRejectedValueOnce(new Error('cancelled fixture'));
  const input = nodes(ComailLoginScreen({})).find(node => node.type === Input)!;
  const submit = input.props.onSubmitEditing as (event: { nativeEvent: { text: string } }) => void;
  submit({ nativeEvent: { text: 'alice.example.test' } });
  await Promise.resolve();
  expect(loginToComail).toHaveBeenCalledWith('alice.example.test', false);
});
