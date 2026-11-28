import React, { type ReactElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  const hooks = { useState: <T,>(value: T) => [value, vi.fn()], useRef: <T,>(current: T) => ({ current }), useMemo: <T,>(read: () => T) => read(), useEffect: () => undefined };
  return { ...actual, ...hooks, default: { ...actual, ...hooks } };
});
vi.mock('react-native', () => ({ Animated: { Value: class {}, View: 'AnimatedView' }, Dimensions: { get: () => ({ height: 844 }) }, Easing: {}, Modal: 'Modal', Platform: { OS: 'ios' }, Pressable: 'Pressable', ScrollView: 'ScrollView', StyleSheet: { create: <T,>(styles: T) => styles }, Text: 'Text', View: 'View' }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }));
vi.mock('../ToastHost', () => ({ ToastHost: 'ToastHost' }));
vi.mock('../../theme/colors', () => ({ useColors: () => ({ text: '#111', primary: '#429eb9' }) }));
vi.mock('../../theme/dynamic', () => ({ useTypography: () => ({ bodyMedium: { lineHeight: 20 } }) }));
vi.mock('../../lib/use-sheet-drag', () => ({ useSheetDrag: () => ({}) }));
vi.mock('../../lib/use-layout', () => ({ useSheetInsets: () => ({}) }));
vi.mock('../../lib/contact-name-resolver', () => ({ useContactNameResolver: () => (address: string) => address }));
vi.mock('../../lib/calendar-locale', async () => { const { enUS } = await import('date-fns/locale'); return { useCalendarLocale: () => ({ locale: enUS, t: (_key: string, fallback: string) => fallback }) }; });
vi.mock('../icons', () => Object.fromEntries('AlignLeft Bell Calendar Check Clock Copy HelpCircle MapPin Link2 Pencil Repeat Share2 Trash2 Users Video X'.split(' ').map(name => [name, name])));
import { EventDetailSheet } from '../calendar/EventDetailSheet';
import { EventCard } from '../calendar/EventCard';
import type { CalendarEvent } from '../../api/types';
function nodes(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (!React.isValidElement<{ children?: ReactNode }>(node)) return [];
  return [node, ...React.Children.toArray(node.props.children).flatMap(nodes)];
}
it('shows the original Atmo link without edit, delete, or duplicate actions', () => {
  const href = 'https://atmo.rsvp/p/did%3Aplc%3Ahost/e/3m3z2a2b3c4d5';
  const event: CalendarEvent = { id: 'atmo:event', uid: 'public', source: 'atproto-public', calendarIds: { atmo: true }, title: 'Meetup', start: '2026-11-07T18:00:00', timeZone: 'UTC', duration: 'PT1H', links: { atmo: { href } } };
  const tree = nodes(EventDetailSheet({ event, calendars: [{ id: 'atmo', name: 'Atmosphere', myRights: { mayReadItems: true } }], onClose: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn(), onDuplicate: vi.fn() }));
  expect(tree.some(node => node.props.text === href && node.props.linkify === true)).toBe(true);
  for (const label of ['Edit', 'Delete', 'Duplicate']) expect(tree.map(node => node.props.label)).not.toContain(label);
});

it.each([
  ['going', 'Going'],
  ['interested', 'Interested'],
  ['hosting', 'Hosting'],
] as const)('shows %s attendance in the agenda and read-only event details', (atmoAttendance, label) => {
  const event: CalendarEvent = { id: 'atmo:event', uid: 'public', source: 'atproto-public', atmoAttendance, calendarIds: { atmo: true }, title: 'Meetup', start: '2026-11-07T18:00:00', timeZone: 'UTC', duration: 'PT1H' };
  const calendars = [{ id: 'atmo', name: 'Atmosphere', myRights: { mayReadItems: true } }];
  const details = nodes(EventDetailSheet({ event, calendars, onClose: vi.fn(), onRsvp: vi.fn() }));
  expect(details.some(node => node.props.text === `Your status: ${label}`)).toBe(true);
  for (const action of ['Accepted', 'Tentative', 'Declined']) expect(details.map(node => node.props.label)).not.toContain(action);
  const agenda = nodes(EventCard({ event, calendars }));
  expect(agenda.some(node => node.props.children === label)).toBe(true);
});

it('does not use public attendance metadata for a private calendar event', () => {
  const event: CalendarEvent = { id: 'private', uid: 'private', atmoAttendance: 'going', calendarIds: { personal: true }, title: 'Private appointment', start: '2026-11-07T18:00:00', timeZone: 'UTC', duration: 'PT1H' };
  const calendars = [{ id: 'personal', name: 'Personal' }];
  const details = nodes(EventDetailSheet({ event, calendars, onClose: vi.fn() }));
  expect(details.some(node => node.props.text === 'Your status: Going')).toBe(false);
  expect(nodes(EventCard({ event, calendars })).some(node => node.props.children === 'Going')).toBe(false);
});
