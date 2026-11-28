import { beforeEach, expect, it, vi } from 'vitest';
const read = vi.hoisted(() => vi.fn());
vi.mock('../../lib/atmo-calendar/public-reader', () => ({ readPublicAtmoCalendar: read }));
vi.mock('../jmap-client', () => ({ jmapClient: {
  accountId: 'mail', comailAccount: { inboxUrl: 'https://inbox.comail.at', did: 'did:plc:alice', groupwareEnabled: true }, request: vi.fn(),
} }));
import { jmapClient } from '../jmap-client';
import { getAtmoCalendar, getAtmoEvents } from '../comail-atmo-calendar';
import { createEvent, updateEvent, deleteEvents, getCalendars } from '../calendar';
import { canCreateEventsIn, getEventEditability } from '../../lib/calendar-editability';
const after = '2026-11-01T00:00:00Z';
const before = '2026-12-01T00:00:00Z';
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(jmapClient, { accountId: 'mail', comailAccount: { inboxUrl: 'https://inbox.comail.at', did: 'did:plc:alice', groupwareEnabled: true } });
});
it('offers the Comail owner calendar for new events while keeping Atmosphere read-only', async () => {
  vi.mocked(jmapClient.request).mockResolvedValue({ methodResponses: [['Calendar/get', { list: [{
    id: 'personal', name: 'My calendar', isDefault: true,
    myRights: { mayReadItems: true, mayAddItems: true, mayUpdateAll: true, mayUpdateOwn: true, mayRemoveAll: true, mayRemoveOwn: true },
  }] }, '0']] });
  const calendars = await getCalendars();
  expect(calendars.filter(calendar => canCreateEventsIn(calendar)).map(calendar => calendar.id)).toEqual(['personal']);
  expect(getEventEditability({ id: 'event', uid: 'event', title: 'Private event', start: '2026-11-13T16:30:00', calendarIds: { personal: true } }, {
    calendarsById: new Map(calendars.map(calendar => [calendar.id, calendar])),
    userCalendarAddresses: [], isSubscriptionCalendar: () => false,
  })).toBe('editable');
});
it.each([
  { mayReadItems: true, mayAddItems: false, mayUpdateAll: false, mayUpdateOwn: true, mayRemoveAll: false, mayRemoveOwn: false, mayRSVP: true },
  { mayReadItems: true, mayAddItems: false, mayUpdateAll: false, mayUpdateOwn: false, mayRemoveAll: false, mayRemoveOwn: false, mayRSVP: false },
  { mayWriteAll: false, mayWriteOwn: false, mayAddItems: true, mayUpdateAll: true, mayUpdateOwn: true, mayRemoveAll: true, mayRemoveOwn: true },
])('keeps RSVP-only, viewer and explicitly denied calendars read-only: %j', async rights => {
  vi.mocked(jmapClient.request).mockResolvedValue({ methodResponses: [['Calendar/get', { list: [{ id: 'personal', myRights: rights }] }, '0']] });
  const [calendar] = (await getCalendars()).filter(calendar => calendar.source !== 'atproto-public');
  expect(canCreateEventsIn(calendar)).toBe(false);
  expect(calendar.myRights?.mayRSVP).toBe(rights.mayRSVP);
});
it('maps public records to read-only events with their original link and timezone', async () => {
  read.mockResolvedValue({ complete: false, events: [{ uri: 'at://did:plc:host/community.lexicon.calendar.event/3m3z2a2b3c4d5', name: 'Community meetup', startsAt: '2026-11-10T13:00:00-05:00', endsAt: '2026-11-10T14:00:00-05:00', status: 'scheduled', atmoUrl: 'https://atmo.rsvp/p/host/e/event' }] });
  const result = await getAtmoEvents(after, before);
  expect(read).toHaveBeenCalledWith({ actorDid: 'did:plc:alice', after, before });
  expect(result.events[0]).toMatchObject({ source: 'atproto-public', title: 'Community meetup', utcStart: '2026-11-10T18:00:00.000Z', utcEnd: '2026-11-10T19:00:00.000Z', duration: 'PT3600S', links: { atmo: { href: 'https://atmo.rsvp/p/host/e/event' } } });
  expect(result.warning).toContain('Some Atmosphere');
  expect(getAtmoCalendar()?.myRights).toMatchObject({ mayWriteAll: false, mayRSVP: false });
});
it.each(['going', 'interested', 'hosting'] as const)('preserves %s attendance on public events', async attendance => {
  read.mockResolvedValue({ complete: true, events: [{ uri: 'at://did:plc:host/community.lexicon.calendar.event/3m3z2a2b3c4d5', name: 'Community meetup', startsAt: '2026-11-10T18:00:00Z', status: 'scheduled', attendance, atmoUrl: 'https://atmo.rsvp/p/host/e/event' }] });
  const result = await getAtmoEvents(after, before);
  expect(result.events[0]).toMatchObject({ source: 'atproto-public', atmoAttendance: attendance });
});
it('rejects a public read completed after switching accounts', async () => {
  let finish!: (value: unknown) => void;
  read.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const pending = getAtmoEvents(after, before);
  await vi.waitFor(() => expect(read).toHaveBeenCalled());
  Object.assign(jmapClient, { accountId: 'another', comailAccount: { ...jmapClient.comailAccount } });
  finish({ complete: true, events: [] });
  await expect(pending).rejects.toThrow('account changed');
});
it('does not load a public source when Groupware is disabled', async () => {
  Object.assign(jmapClient.comailAccount!, { groupwareEnabled: false });
  expect(getAtmoCalendar()).toBeUndefined();
  expect(await getAtmoEvents(after, before)).toEqual({ events: [] });
  expect(read).not.toHaveBeenCalled();
});
it('rejects writes to public source events before issuing JMAP requests', async () => {
  await expect(createEvent({ title: 'Edited' }, 'atmo:did:plc:alice')).rejects.toThrow('read-only');
  await expect(updateEvent('atmo:event', { title: 'Edited' })).rejects.toThrow('read-only');
  await expect(deleteEvents(['atmo:event'])).rejects.toThrow('read-only');
  expect(jmapClient.request).not.toHaveBeenCalled();
});
it('keeps RSVP events when the schedule grows beyond the public reader window', async () => {
  const record = { uri: 'at://did:plc:host/community.lexicon.calendar.event/3m3z2a2b3c4d5', name: 'Community meetup', startsAt: '2027-11-10T18:00:00Z', status: 'scheduled', attendance: 'going', atmoUrl: 'https://atmo.rsvp/p/host/e/event' };
  read.mockResolvedValue({ complete: true, events: [record] });
  const before = '2027-12-13T00:00:00Z';
  const result = await getAtmoEvents(after, before);
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls[0][0].after).toBe(after);
  expect(read.mock.calls[1][0].before).toBe(before);
  expect(read.mock.calls[0][0].before).toBe(read.mock.calls[1][0].after);
  for (const [window] of read.mock.calls) {
    expect(Date.parse(window.before) - Date.parse(window.after)).toBeLessThanOrEqual(366 * 86_400_000);
  }
  expect(result.events).toHaveLength(1);
  expect(result.events[0].atmoAttendance).toBe('going');
  expect(result.warning).toBeUndefined();
});
it('bounds public reads for date ranges larger than the calendar can display', async () => {
  read.mockResolvedValue({ complete: true, events: [] });
  await expect(getAtmoEvents(after, '2030-12-01T00:00:00Z')).rejects.toThrow('Calendar range');
  expect(read).not.toHaveBeenCalled();
});
it('keeps an incomplete-source warning when another window succeeds', async () => {
  read.mockResolvedValueOnce({ complete: false, events: [] }).mockResolvedValueOnce({ complete: true, events: [] });
  expect((await getAtmoEvents(after, '2027-12-13T00:00:00Z')).warning).toContain('Some Atmosphere');
  expect(read).toHaveBeenCalledTimes(2);
});
