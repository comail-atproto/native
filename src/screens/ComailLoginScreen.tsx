import React from 'react';
import { ActivityIndicator, Keyboard, Pressable, StyleSheet, Text, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import Button from '../components/Button';
import SenderAvatar from '../components/SenderAvatar';
import { useAccountStore } from '../stores/account-store';
import ComailArtwork from '../components/ComailArtwork';
import type { Rect } from '../lib/comail-particles';
import Input from '../components/Input';
import LoginShell from './login/LoginShell';
import { StatusBar } from 'expo-status-bar';
import { useColors, useResolvedTheme } from '../theme/colors';
import type { Typography } from '../theme/tokens';
import { useTypography } from '../theme/dynamic';
import { loginToComail, prepareComailLogin } from '../lib/comail-login';
import { searchHandleSuggestions, type HandleSuggestion } from '../lib/handle-typeahead';
import { HandoffCancelledError } from '../lib/oauth';
import { useAuthStore } from '../stores/auth-store';

export default function ComailLoginScreen({
  onLogin,
  isAddMode = false,
  onCancel,
}: {
  onLogin?: () => void;
  isAddMode?: boolean;
  onCancel?: () => void;
}) {
  React.useEffect(() => { void prepareComailLogin().catch(() => undefined); }, []);
  const colors = useColors();
  const scheme = useResolvedTheme();
  const typography = useTypography();
  const styles = React.useMemo(() => makeStyles(typography), [typography]);
  // A keyboard can reduce window height; it must not switch the form layout.
  const { width } = useWindowDimensions();
  const compact = width < 360;
  const [regions, setRegions] = React.useState<Record<string, Rect>>({});
  const rememberRegion = (name: string) => (event: LayoutChangeEvent) => {
    const rect = event.nativeEvent.layout;
    setRegions(previous => ({ ...previous, [name]: rect }));
  };
  const quietRects = React.useMemo(() => [
    ...(compact ? ['title'] : ['title', 'subtitle']).flatMap(name => regions[name]
      ? [{ ...regions[name], x: regions[name].x + (regions.brand?.x ?? 0), y: regions[name].y + (regions.brand?.y ?? 0) }]
      : []),
    ...(regions.form ? [regions.form] : []),
    ...(!compact && regions.hint ? [regions.hint] : []),
  ].map(rect => ({ ...rect, x: rect.x + (regions.content?.x ?? 0), y: rect.y + (regions.content?.y ?? 0) })), [regions, compact]);
  const [handle, setHandle] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const submitting = React.useRef(false);
  const [error, setError] = React.useState<string>();
  const [focused, setFocused] = React.useState(false);
  const [suggestions, setSuggestions] = React.useState<HandleSuggestion[]>([]);
  const [searching, setSearching] = React.useState(false);
  const recentProfiles = useAccountStore(state => state.recentComailProfiles);
  const forgetProfile = useAccountStore(state => state.forgetComailProfile);
  const selectProfile = (profile: HandleSuggestion) => {
    setHandle(profile.handle);
    setError(undefined);
    setFocused(false);
    setSuggestions([]);
    Keyboard.dismiss();
  };
  const profileRow = (profile: HandleSuggestion, saved = false) => (
    <View key={profile.did + profile.handle} style={[styles.profileRow, { backgroundColor: colors.background }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Use ${profile.handle.startsWith('did:') ? '' : '@'}${profile.handle}${profile.displayName ? `, ${profile.displayName}` : ''}`}
        style={({ pressed }) => [styles.suggestion, { backgroundColor: pressed ? colors.border : colors.background }]}
        onPress={() => selectProfile(profile)}>
        <SenderAvatar name={profile.displayName || profile.handle} photoUri={profile.avatar} size={36} />
        <View style={styles.profileText}>
          <Text numberOfLines={1} style={[styles.actorName, { color: colors.text }]}>{profile.displayName || profile.handle}</Text>
          <Text numberOfLines={1} style={[typography.body, { color: colors.textSecondary }]}>{profile.handle.startsWith('did:') ? '' : '@'}{profile.handle}</Text>
        </View>
      </Pressable>
      {saved && <Pressable accessibilityRole="button" accessibilityLabel={`Forget ${profile.handle}`} onPress={() => forgetProfile(profile.did)} hitSlop={8} style={styles.forgetProfile}>
        <Text style={[typography.caption, { color: colors.textMuted }]}>Forget</Text>
      </Pressable>}
    </View>
  );

  React.useEffect(() => {
    setSuggestions([]);
    setSearching(false);
    if (!focused || busy || handle.trim().replace(/^@/, '').length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      void searchHandleSuggestions(handle, controller.signal).then((actors) => {
        if (controller.signal.aborted) return;
        setSuggestions(actors.slice(0, 4));
        setSearching(false);
      });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [handle, focused, busy]);

  const signIn = async (identity = handle) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setFocused(false);
    Keyboard.dismiss();
    setError(undefined);
    try {
      const result = await loginToComail(identity, isAddMode);
      await useAuthStore
        .getState()
        .login(result.serverUrl, result.username, result.password, {
          addAccount: isAddMode,
          comail: result.comail,
        });
      onLogin?.();
    } catch (cause) {
      if (!(cause instanceof HandoffCancelledError))
        setError(cause instanceof Error ? cause.message : 'Sign-in failed. Please try again.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  return (
    <LoginShell
      showFooter ambient quietRects={quietRects} scrollEnabled={false} centerContent
      onClose={isAddMode && !busy ? onCancel : undefined}
    >
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <View style={[styles.content, compact && styles.compactContent]} onLayout={rememberRegion('content')}>
        <View style={[styles.brand, compact && styles.compactBrand]} onLayout={rememberRegion('brand')}>
          <View style={styles.brandRow}>
            <View>
              <ComailArtwork kind={scheme === 'dark' ? 'wordmark-dark' : 'wordmark-light'} animate={false} style={styles.wordmark} accessibilityLabel="comail" />
            </View>
            <ComailArtwork kind="cammie" animate={false} style={[styles.logo, compact && styles.compactLogo]} />
          </View>
          <Text onLayout={rememberRegion('title')} style={[styles.title, { color: colors.text }]}>
            {isAddMode ? 'Add an account' : 'Sign in'}
          </Text>
          {!compact && <Text onLayout={rememberRegion('subtitle')} style={[styles.subtitle, { color: colors.textSecondary }]}>
            Continue with your Atmosphere account.
          </Text>}
        </View>
        <View onLayout={rememberRegion('form')} style={[styles.form, compact && styles.compactForm]}>
          <View style={styles.handle}>
            <Input
              accessibilityLabel="Your atproto handle"
              accessibilityHint="Type for account suggestions, or leave blank to use web sign-in."
              placeholder="you.bsky.social"
              value={handle}
              onChangeText={(value) => { setHandle(value); setError(undefined); }}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              spellCheck={false}
              keyboardType="url"
              textContentType="none"
              maxLength={253}
              editable={!busy}
              returnKeyType="go"
              style={styles.input}
              rightIcon={searching ? <ActivityIndicator color={colors.textMuted} accessibilityLabel="Finding accounts" /> : undefined}
              onSubmitEditing={event => void signIn(event.nativeEvent.text)}
            />
            {suggestions.length > 0 && focused && !busy ? (
              <View style={[styles.suggestions, { borderColor: colors.border }]} accessibilityLabel="Account suggestions">
                {suggestions.slice(0, compact ? 1 : 4).map(actor => profileRow(actor))}
              </View>
            ) : null}
          </View>
          {!focused && !busy && recentProfiles.length > 0 && <View accessibilityLabel="Remembered accounts" style={[styles.rememberedProfiles, { borderColor: colors.border }]}>
            {recentProfiles.slice(0, compact ? 1 : 2).map(profile => profileRow(profile, true))}
          </View>}
          <Button size="lg" loading={busy} disabled={busy} onPress={() => void signIn()}>
            {busy ? 'Connecting…' : 'Continue'}
          </Button>
          {error ? (
            <Text accessibilityRole="alert" style={[styles.error, { color: colors.error }]}>{error}</Text>
          ) : null}
        </View>
        {!compact && <Text onLayout={rememberRegion('hint')} style={[styles.hint, { color: colors.textMuted }]}>
          Web sign-in will bring you back here.
        </Text>}
      </View>
    </LoginShell>
  );
}

function makeStyles(typography: Typography) {
  return StyleSheet.create({
  content: { width: '100%', maxWidth: 360, alignSelf: 'center', gap: 12, paddingVertical: 20 },
  compactContent: { gap: 12, paddingVertical: 8 },
  compactBrand: { gap: 8, marginBottom: 0 },
  compactLogo: { width: 64, height: 64 },
  compactForm: { gap: 12 },
  brand: { gap: 8 },
  brandRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 24, flexWrap: 'wrap' },
  wordmark: { width: 144, height: 46 },
  logo: { width: 96, height: 100 },
  title: { ...typography.h1, textAlign: 'center' },
  subtitle: { ...typography.base, lineHeight: 23, textAlign: 'center' },
  form: { gap: 16 },
  input: { fontSize: 17, minHeight: 48 },
  handle: { zIndex: 1 },
  suggestions: { position: 'absolute', top: '100%', left: 0, right: 0, borderWidth: 1, borderRadius: 8, marginTop: 8, overflow: 'hidden' },
  profileRow: { flexDirection: 'row', alignItems: 'center' },
  profileText: { flex: 1, minWidth: 0, gap: 2 },
  suggestion: { flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: 58, paddingHorizontal: 12, paddingVertical: 8, gap: 10 },
  rememberedProfiles: { borderWidth: 1, borderRadius: 8, overflow: 'hidden' },
  forgetProfile: { padding: 12 },
  actorName: { ...typography.bodyMedium, fontSize: 15 },
  error: { ...typography.body },
  hint: { ...typography.caption, textAlign: 'center' },
  });
}
