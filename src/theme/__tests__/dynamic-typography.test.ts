import { beforeEach, expect, it, vi } from 'vitest';
import { typography } from '../tokens';

const state = vi.hoisted(() => ({ theme: 'builtin-nord' as string | null, loaded: true }));
vi.mock('../colors', () => ({ useThemeId: () => state.theme }));
vi.mock('expo-font', () => ({ useFonts: () => [state.loaded, null] }));

vi.mock('react', () => ({ useMemo: (build: () => unknown) => build() }));
vi.mock('../../stores/settings-store', () => ({
  useSettingsStore: (select: (settings: { fontSize: string }) => unknown) => select({ fontSize: 'large' }),
}));

beforeEach(() => { state.theme = 'builtin-nord'; state.loaded = true; });

it('preserves system typography when larger app text is selected', async () => {
  const { useTypography } = await import('../dynamic');
  const scaled = useTypography();
  expect(scaled.h1).not.toHaveProperty('fontFamily');
  expect(scaled.body).not.toHaveProperty('fontFamily');
  expect(scaled.bodyBold).not.toHaveProperty('fontFamily');
  expect(scaled.body.fontSize).toBeGreaterThan(typography.body.fontSize);
});

it('switches all typography roles with the selected theme and keeps text scaling', async () => {
  const { useTypography } = await import('../dynamic');
  state.theme = null;
  const branded = useTypography();
  expect(branded.h1.fontFamily).toBe('YoungSerif');
  expect(branded.h1.fontWeight).toBe('400');
  expect(branded.body.fontFamily).toBe('AtkinsonHyperlegible');
  expect(branded.bodyBold.fontFamily).toBe('AtkinsonHyperlegibleBold');
  expect(branded.body.fontSize).toBeGreaterThan(typography.body.fontSize);
  state.theme = 'builtin-nord';
  const standard = useTypography();
  expect(standard.h1).not.toHaveProperty('fontFamily');
  expect(standard.body).not.toHaveProperty('fontFamily');
  expect(standard.h1.fontWeight).toBe('700');
});

it('keeps a usable system font until bundled theme fonts load', async () => {
  const { useTypography } = await import('../dynamic');
  state.theme = null;
  state.loaded = false;
  expect(useTypography().body).not.toHaveProperty('fontFamily');
  state.loaded = true;
  expect(useTypography().body.fontFamily).toBe('AtkinsonHyperlegible');
});
