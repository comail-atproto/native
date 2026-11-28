import type { Calendar, CalendarEvent } from './types';
import { jmapClient } from './jmap-client';
import { COMAIL_INBOX_URL } from '../lib/comail-config';

const MAX_ATMO_WINDOW_MS = 366 * 24 * 60 * 60 * 1000;
// A view can grow 365 days on both sides of its base month.
const MAX_ATMO_WINDOWS = 3;

export function getAtmoCalendar(): Calendar | undefined {
  const account = jmapClient.comailAccount;
  if (!account?.groupwareEnabled || account.inboxUrl !== COMAIL_INBOX_URL || !account.did) return;
  return {
    id: `atmo:${account.did}`, name: 'Atmosphere', color: '#429eb9',
    description: 'Public events you host or have marked Going or Interested. Visibility is saved on this device.',
    isSubscribed: true, isDefault: false, source: 'atproto-public',
    myRights: { mayReadItems: true, mayWriteAll: false, mayWriteOwn: false, mayRSVP: false, mayUpdatePrivate: false, mayShare: false, mayDelete: false },
  };
}

export async function getAtmoEvents(after: string, before: string): Promise<{ events: CalendarEvent[]; warning?: string }> {
  const account = jmapClient.comailAccount;
  const calendar = getAtmoCalendar();
  if (!calendar || !account) return { events: [] };
  const accountId = jmapClient.accountId;
  const { readPublicAtmoCalendar } = await import('../lib/atmo-calendar/public-reader');
  const start = Date.parse(after);
  const span = Date.parse(before) - start;
  if (span > MAX_ATMO_WINDOW_MS * MAX_ATMO_WINDOWS) throw new Error('Calendar range is too large.');
  const windows = span > MAX_ATMO_WINDOW_MS
    ? Array.from({ length: Math.ceil(span / MAX_ATMO_WINDOW_MS) }, (_, index) => ({
      after: index === 0 ? after : new Date(start + index * MAX_ATMO_WINDOW_MS).toISOString(),
      before: (index + 1) * MAX_ATMO_WINDOW_MS >= span ? before : new Date(start + (index + 1) * MAX_ATMO_WINDOW_MS).toISOString(),
    }))
    : [{ after, before }];
  const results = await Promise.all(windows.map(window => readPublicAtmoCalendar({ actorDid: account.did, ...window })));
  if (jmapClient.comailAccount !== account || jmapClient.accountId !== accountId)
    throw new Error('The active account changed. Reopen Calendar.');
  const events = [...new Map(results.flatMap(result => result.events).map(event => [event.uri, event])).values()];
  return {
    warning: results.every(result => result.complete) ? undefined : 'Some Atmosphere events could not be loaded. Pull to refresh.',
    events: events.map(record => {
      const start = new Date(record.startsAt).toISOString();
      const end = record.endsAt ? new Date(record.endsAt).toISOString() : start;
      return {
        id: `atmo:${record.uri}`, uid: record.uri, source: 'atproto-public',
        atmoAttendance: record.attendance,
        '@type': 'Event', calendarIds: { [calendar.id]: true },
        title: record.name, description: record.description,
        start: start.slice(0, -1), timeZone: 'UTC', utcStart: start, utcEnd: end,
        duration: `PT${(Date.parse(end) - Date.parse(start)) / 1000}S`,
        status: record.status === 'cancelled' ? 'cancelled' : ['planned', 'postponed'].includes(record.status) ? 'tentative' : 'confirmed',
        freeBusyStatus: 'free', useDefaultAlerts: false,
        locations: record.location ? { atmo: { name: record.location } } : undefined,
        links: { atmo: { href: record.atmoUrl, rel: 'describedby' } },
      };
    }),
  };
}
