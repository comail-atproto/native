import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CalendarEvent } from '../../api/types';

const effects = vi.hoisted(() => [] as Array<() => void>);
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  const hooks = {
    useMemo: <T,>(fn: () => T) => fn(), useCallback: <T,>(fn: T) => fn,
    useRef: <T,>(current: T) => ({ current }),
    useEffect: (fn: () => void | (() => void)) => { const cleanup = fn(); if (cleanup) effects.push(cleanup); },
  };
  return { ...actual, ...hooks, default: { ...actual, ...hooks } };
});
vi.mock('react-native', () => ({ ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable',
  SectionList: 'SectionList', Text: 'Text', View: 'View', StyleSheet: { create: <T,>(styles: T) => styles } }));
vi.mock('../../stores/settings-store', () => ({ useSettingsStore: (select: (s: { fontSize: string }) => unknown) => select({ fontSize: 'medium' }) }));
vi.mock('../../theme/colors', () => ({ useColors: () => ({}), useThemeId: () => 'builtin-nord' }));
vi.mock('../../lib/calendar-locale', async () => {
  const { enUS } = await import('date-fns/locale');
  return { useCalendarLocale: () => ({ locale: enUS, t: (_: string, fallback: string) => fallback }) };
});
vi.mock('../../stores/locale-store', () => ({
  useLocaleStore: (select: (s: { t: (key: string, fallback: string) => string }) => unknown) => select({ t: (_, fallback) => fallback }),
}));
vi.mock('../calendar/EventCard', () => ({ EventCard: 'EventCard' }));

import { AgendaView } from '../calendar/AgendaView';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-07T12:00:00Z')); });
afterEach(() => { for (const cleanup of effects.splice(0)) cleanup(); vi.useRealTimers(); });

function render(events: CalendarEvent[]) {
  const onExtendEnd = vi.fn();
  const window = { start: new Date('2026-11-01T00:00:00Z'), end: new Date('2026-11-30T23:59:59Z') };
  const view = AgendaView({ focus: { date: new Date('2026-11-07T12:00:00Z'), nonce: 0 }, window, loaded: window,
    events, calendars: [], onExtendEnd });
  view.props.onLayout({ nativeEvent: { layout: { height: 700 } } });
  view.props.onContentSizeChange(390, 100);
  return { view, onExtendEnd };
}

it('settles an empty calendar instead of automatically scanning later date windows', async () => {
  const { view, onExtendEnd } = render([]);
  view.props.onEndReached();
  await vi.advanceTimersByTimeAsync(300);
  expect(onExtendEnd).not.toHaveBeenCalled();
  view.props.ListFooterComponent.props.children.props.onPress();
  expect(onExtendEnd).toHaveBeenCalledOnce();
});

it('still fills a short agenda that contains events', async () => {
  const { onExtendEnd } = render([{ id: 'event', uid: 'event', title: 'Meeting', start: '2026-11-07T09:00:00', duration: 'PT1H',
    calendarIds: { personal: true } } as CalendarEvent]);
  await vi.advanceTimersByTimeAsync(300);
  expect(onExtendEnd).toHaveBeenCalledOnce();
});
