import { beforeEach, expect, it, vi } from 'vitest';
vi.mock('../jmap-client', () => ({ jmapClient: {
  accountId: 'mail', comailAccount: { inboxUrl: 'https://inbox.comail.at' }, request: vi.fn(),
} }));
import { jmapClient } from '../jmap-client';
import { getEvents, getCalendars, queryEvents, queryExpandedEvents, scanCalendarObjects, hydrateExpandedOccurrences } from '../calendar';
import type { CalendarEvent, JMAPMethodCall, JMAPResponseBody } from '../types';
const request = vi.mocked(jmapClient.request);
const event: Partial<CalendarEvent> = {
  id: 'event-one', title: 'Recurring event', start: '2026-10-18T09:00:00', duration: 'PT1H',
  utcStart: '2026-10-18T16:00:00Z', utcEnd: '2026-10-18T17:00:00Z',
  recurrenceOverrides: { '2026-10-19T09:00:00': { title: 'Moved event', start: '2026-10-19T10:00:00' } },
};
beforeEach(() => vi.clearAllMocks());

function response(calls: JMAPMethodCall[], changed = false): JMAPResponseBody {
  return { methodResponses: calls.map(([name, args, tag], index): [string, Record<string, unknown>, string] => {
    const properties = args.properties as string[] | undefined;
    // Comail deliberately rejects UTC projections combined with recurrence overrides.
    if (properties?.includes('recurrenceOverrides') && properties.some(p => p === 'utcStart' || p === 'utcEnd'))
      return ['error', { type: 'invalidArguments' }, tag];
    const selected = properties ? Object.fromEntries(Object.entries(event).filter(([key]) => key === 'id' || properties.includes(key))) : Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'utcStart' && key !== 'utcEnd'));
    return [name, { accountId: 'mail', state: changed && index ? 'new-state' : 'state', list: [selected] }, tag];
  }) };
}

it('loads UTC times and recurrence overrides through valid Comail projections', async () => {
  request.mockImplementation(async calls => response(calls));
  expect(await getEvents(['event-one'])).toMatchObject([event]);
});

it('does not combine recurrence data from a different calendar revision', async () => {
  request.mockImplementation(async calls => response(calls, true));
  await expect(getEvents(['event-one'])).rejects.toThrow('Calendar changed while loading');
});

it.each([queryEvents, async (_ids: string[], after: string, before: string) => queryExpandedEvents(after, before)])('reads every Comail page when the server caps results at 64', async read => {
  request.mockImplementation(async calls => ({ methodResponses: calls.map(([name, args, tag]) => [name, {
    ids: Array.from({ length: args.position === 0 ? 64 : 1 }, (_, i) => `event-${Number(args.position) + i}`),
  }, tag]) }));
  const ids = await read([], '2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z');
  expect(ids).toHaveLength(65);
  expect(request.mock.calls[1][0][0][1].position).toBe(64);
});

it('falls back to local recurrence expansion for a range beyond Comail’s limit', async () => {
  request.mockResolvedValue({ methodResponses: [['error', { type: 'expandDurationTooLarge' }, '0']] });
  expect(await queryExpandedEvents('2026-01-01T00:00:00Z', '2028-01-01T00:00:00Z')).toBeNull();
});

it('scans subsequent Comail pages when task scanning is explicitly requested', async () => {
  request.mockImplementation(async calls => ({ methodResponses: calls.map(([name, args, tag]) => [name,
    name === 'CalendarEvent/query' ? {
      ids: Array.from({ length: args.position === 0 ? 64 : 1 }, (_, i) => `event-${Number(args.position) + i}`),
    } : { list: (args.ids as string[]).map(id => ({ id })) }, tag]) }));
  expect(await scanCalendarObjects()).toHaveLength(65);
});

it('keeps the existing 20,000-event safety bound when Comail pages are smaller', async () => {
  request.mockImplementation(async calls => ({ methodResponses: calls.map(([name, args, tag]) => [name, {
    ids: Array.from({ length: Math.min(64, 1300 - Number(args.position)) }, (_, i) => `event-${Number(args.position) + i}`),
  }, tag]) }));
  expect(await queryEvents([], '2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z')).toHaveLength(1300);
});

// Inbox rejects a requested property absent from an event (including optional
// fields). Its full projection carries recurrence data; UTC is a separate get.
it('loads nonempty and recurring Comail calendars without requesting absent properties', async () => {
  const stored = { id: 'event-one', '@type': 'Event', title: 'Recurring event', start: '2026-11-07T09:00:00',
    calendarIds: { personal: true }, recurrenceRule: { frequency: 'daily' },
    recurrenceOverrides: event.recurrenceOverrides, showWithoutTime: false, timeZone: 'America/Los_Angeles', duration: 'PT1H' };
  request.mockImplementation(async calls => ({ methodResponses: calls.map(([name, args, tag]) => {
    const full = { ...stored, ...(args.properties ? { utcStart: event.utcStart, utcEnd: event.utcEnd } : {}) };
    const properties = args.properties as string[] | undefined;
    if (properties?.some(property => !(property in full))) return ['error', { type: 'invalidArguments' }, tag];
    if (properties?.includes('recurrenceOverrides') && properties.some(p => p === 'utcStart' || p === 'utcEnd'))
      return ['error', { type: 'invalidArguments' }, tag];
    const selected = properties ? Object.fromEntries(Object.entries(full).filter(([key]) => key === 'id' || properties.includes(key))) : full;
    return [name, { state: 'revision', list: [selected] }, tag];
  }) }));
  const { recurrenceRule, ...expected } = stored;
  expect(await getEvents(['event-one'])).toMatchObject([{ ...expected, recurrenceRules: [recurrenceRule], utcStart: event.utcStart, utcEnd: event.utcEnd }]);
});

it('hydrates a Comail occurrence when the base has no excluded rule or optional timezone fields', async () => {
  request.mockImplementation(async calls => ({ methodResponses: calls.map(([name, args, tag]) => {
    const full = { id: 'event-one', recurrenceRule: { frequency: 'daily' }, recurrenceOverrides: null, showWithoutTime: false, duration: 'PT1H' };
    const properties = args.properties as string[] | undefined;
    if (properties?.some(property => !(property in full))) return ['error', { type: 'invalidArguments' }, tag];
    return [name, { state: 'revision', list: [full] }, tag];
  }) }));
  const occurrence = { ...event, id: 'event-one@2026-11-07', baseEventId: 'event-one', recurrenceId: '2026-11-07T09:00:00' };
  expect(await hydrateExpandedOccurrences([occurrence as import('../types').CalendarEvent])).toMatchObject([{ id: occurrence.id, recurrenceRules: [{ frequency: 'daily' }] }]);
});

it('lists the read-only Atmosphere source without probing an event mutation', async () => {
  Object.assign(jmapClient.comailAccount!, { did: 'did:plc:abcdefghijklmnopqrstuvwx', groupwareEnabled: true });
  request.mockResolvedValue({ methodResponses: [['Calendar/get', { list: [{ id: 'personal', name: 'Personal' }] }, '0']] });
  const calendars = await getCalendars();
  expect(calendars).toContainEqual(expect.objectContaining({ id: 'atmo:did:plc:abcdefghijklmnopqrstuvwx', name: 'Atmosphere', myRights: expect.objectContaining({ mayWriteAll: false }) }));
  expect(request.mock.calls[0][0].map(call => call[0])).toEqual(['Calendar/get']);
});

it('loads a Comail range in one query/get batch per page, including all UTC projections', async () => {
  const { getComailEventsInRange } = await import('../calendar');
  request.mockImplementation(async calls => {
    const position = Number(calls[0][1].position);
    const ids = Array.from({ length: position === 0 ? 64 : 1 }, (_, index) => `event-${position + index}`);
    return { methodResponses: calls.map(([name, args, tag]) => [name, name === 'CalendarEvent/query'
      ? { ids, queryState: 'revision' }
      : { state: 'revision', list: ids.map(id => args.properties ? { id, utcStart: event.utcStart, utcEnd: event.utcEnd } : { ...event, id }) }, tag]) };
  });
  const events = await getComailEventsInRange(['personal'], '2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z');
  expect(events).toHaveLength(65);
  expect(events[64].utcStart).toBe(event.utcStart);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[0][0][1][1]['#ids']).toEqual({ resultOf: 'range', name: 'CalendarEvent/query', path: '/ids' });
});
