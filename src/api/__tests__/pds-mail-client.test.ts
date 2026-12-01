import { afterEach, expect, it, vi } from 'vitest';
import PostalMime, { type Address } from 'postal-mime';
import type { SelectedMail } from '../../lib/space-mail/wire';

vi.mock('expo-secure-store', () => ({ setItemAsync: vi.fn(), getItemAsync: vi.fn(), deleteItemAsync: vi.fn() }));
vi.mock('../../lib/client-cert', () => ({ secureFetch: vi.fn(), mayFollowRedirect: vi.fn() }));
import { secureFetch } from '../../lib/client-cert';
import { JMAPClient, jmapClient } from '../jmap-client';
import { sendEmail, saveDraftVersion, cancelScheduledSend, rescheduleScheduledSend, listScheduledEmails } from '../email';
import { SpaceMailAdapter } from '../../lib/space-mail/adapter';

const fixtureAddresses = (values: Address[] = []): { email: string; name?: string }[] => values.flatMap(value => value.group
  ? fixtureAddresses(value.group) : value.address ? [{ email: value.address, name: value.name }] : []);
const fixtureIds = (value?: string) => value?.match(/<[^<>]+>/g)?.map(id => id.slice(1, -1)) ?? (value ? value.trim().split(/\s+/) : []);
async function selectedResponse(value: SelectedMail): Promise<Response> {
  const mime = await PostalMime.parse(Buffer.from(value.message.raw, 'base64'), { forceRfc822Attachments: true });
  const message = value.message.uri === 'synthetic' ? { ...value.message,
    uri: `at://did:plc:spaceauthority/space/email.atmos.mailbox/primary/did:plc:abcdefghijklmnopqrstuvwx/email.atmos.message/${value.message.rkey}` } : value.message;
  return Response.json({ ...value, message, parsed: { subject: mime.subject ?? '', sentAt: mime.date,
    messageId: fixtureIds(mime.messageId), inReplyTo: fixtureIds(mime.inReplyTo), references: fixtureIds(mime.references),
    from: mime.from ? fixtureAddresses([mime.from]) : [], to: fixtureAddresses(mime.to), cc: fixtureAddresses(mime.cc), bcc: fixtureAddresses(mime.bcc), replyTo: fixtureAddresses(mime.replyTo),
    headers: mime.headers.map(header => ({ name: header.originalKey, value: header.value })), text: mime.text, html: mime.html,
    attachments: mime.attachments.map(part => { if (typeof part.content === 'string') throw new Error('Unexpected fixture encoding');
      const bytes = new Uint8Array(part.content); return { name: part.filename ?? undefined, type: part.mimeType,
        cid: part.contentId?.replace(/^<|>$/g, ''), disposition: part.related || part.disposition === 'inline' ? 'inline' : 'attachment',
        content: Buffer.from(bytes).toString('base64'), size: bytes.length }; }),
  } });
}

afterEach(() => { jmapClient.reset(); vi.resetAllMocks(); });

it('keeps scheduled mail readable and cancellable while new sends are disabled', async () => {
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  const state = { logicalMessageId: 'mail-1', version: 'version-1', snapshotId: 'snapshot-1', mailboxIds: ['sent'], keywords: [],
    deletePending: false, tombstone: false, heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 };
  const status = { id: 'submission-1', operationId: 'operation-1', status: 'queued', logicalMessageId: state.logicalMessageId,
    fingerprint: state.version, sender: 'reader@comail.at', recipients: [{ address: 'to@other.test', status: 'queued' }],
    dsnNotify: ['FAILURE'], notBefore: Math.ceil(Date.now() / 1000) + 3600 };
  const calls: string[] = [];
  const fetcher = vi.fn(async (url: string) => {
    const operation = url.split('/api/mail/')[1].split('?')[0]; calls.push(operation);
    if (operation === 'bootstrap') return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: false, nativeSubmission: false } });
    if (operation === 'inventory') return Response.json({ snapshotId: state.snapshotId,
      folders: [{ folderId: 'sent', snapshotId: state.snapshotId, name: 'Sent', role: 'sent', tombstone: false,
        heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 }],
      entries: [{ state, message: { uri: 'synthetic', rkey: 'mail', fingerprint: state.version, logicalMessageId: state.logicalMessageId,
        sha256: 'a'.repeat(64), size: 100 } }], total: 1 });
    if (operation === 'submissions/inventory') return Response.json({ snapshotId: state.snapshotId, entries: [status], total: 1 });
    if (operation === 'submissions/status') return Response.json(status);
    if (operation === 'submissions/cancel') return Response.json({ cancelled: true });
    throw new Error(`Unexpected route: ${url}`);
  });
  const adapter = new SpaceMailAdapter(() => 0, { accountId: 'actor', did, username: 'reader@comail.at' }, fetcher);
  await adapter.bootstrap();
  expect(adapter.canSubmit).toBe(false);
  expect((await adapter.scheduledSubmissions()).map(item => item.id)).toEqual(['submission-1']);
  expect((await adapter.submissionStatus('submission-1')).recipients).toEqual(status.recipients);
  await adapter.cancelSubmission('submission-1');
  await expect(adapter.rescheduleSubmission('submission-1', status.notBefore + 60)).rejects.toThrow('Mail submission is unavailable');
  expect(calls).not.toContain('submissions');
});

it('rejects a response decoded after the active account changes', async () => {
  let slot = 0;
  let release!: (value: unknown) => void;
  const decoding = new Promise<unknown>(resolve => { release = resolve; });
  const fetcher = vi.fn(async () => ({ ok: true, json: () => decoding }) as Response);
  const adapter = new SpaceMailAdapter(() => slot, { accountId: 'actor', did: 'did:plc:abcdefghijklmnopqrstuvwx', username: 'reader@comail.at' }, fetcher);
  const pending = adapter.post('bootstrap', {});
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalled());
  slot = 1;
  release({ did: 'did:plc:abcdefghijklmnopqrstuvwx' });
  await expect(pending).rejects.toThrow('account_changed');
});

it('keeps account B connected when account A bootstrap finishes late', async () => {
  const fetch = vi.mocked(secureFetch);
  const didA = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
  const didB = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb';
  let releaseA!: (response: Response) => void;
  const delayedA = new Promise<Response>(resolve => { releaseA = resolve; });
  let bootstraps = 0;
  fetch.mockImplementation(async url => {
    const path = String(url).split('/webmail/native/mail/')[1];
    if (path === 'bootstrap') {
      bootstraps++;
      if (bootstraps === 1) return delayedA;
      return Response.json({ did: didB, mailbox: 'b@comail.at', identities: ['b@comail.at'],
        capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: false } });
    }
    if (path === 'inventory') return Response.json({ snapshotId: 'snapshot-b', folders: [], entries: [], total: 0 });
    throw new Error(`Unexpected route: ${url}`);
  });
  const client = new JMAPClient();
  const accountA = { inboxUrl: 'https://inbox.comail.at', did: didA, sessionToken: 'session-a', groupwareEnabled: false, mailMode: 'pds' as const };
  const accountB = { inboxUrl: 'https://inbox.comail.at', did: didB, sessionToken: 'session-b', groupwareEnabled: false, mailMode: 'pds' as const };
  const pendingA = client.connect('https://inbox.comail.at', 'a@comail.at', 'password-a', undefined, accountA);
  await vi.waitFor(() => expect(bootstraps).toBe(1));
  await client.connect('https://inbox.comail.at', 'b@comail.at', 'password-b', undefined, accountB);
  releaseA(Response.json({ did: didA, mailbox: 'a@comail.at', identities: ['a@comail.at'],
    capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: false } }));
  await expect(pendingA).rejects.toThrow();
  expect(client.accountId).toBe(didB);
  expect((await client.request([['Mailbox/get', { accountId: didB }, 'folders']])).methodResponses[0][1].list).toEqual([]);
});

it('does not join account A scheduled results to account B after a switch', async () => {
  const fetch = vi.mocked(secureFetch);
  const didA = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
  const didB = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb';
  let releaseA!: (value: Array<{ id: string; operationId: string; status: string; logicalMessageId: string; fingerprint: string; sender: string; recipients: Array<{ address: string; status: string }>; dsnNotify: string[]; notBefore: number }>) => void;
  const delayedA = new Promise<Parameters<typeof releaseA>[0]>(resolve => { releaseA = resolve; });
  let bootstraps = 0;
  fetch.mockImplementation(async url => {
    const operation = String(url).split('/webmail/native/mail/')[1];
    if (operation === 'bootstrap') {
      bootstraps++;
      const did = bootstraps === 1 ? didA : didB;
      const mailbox = did === didA ? 'a@comail.at' : 'b@comail.at';
      return Response.json({ did, mailbox, identities: [mailbox],
        capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: false } });
    }
    if (operation === 'submissions/inventory') {
      return Response.json({ snapshotId: 'snapshot-b', entries: [], total: 0 });
    }
    if (operation === 'inventory') return Response.json({ snapshotId: 'snapshot-b', folders: [], entries: [], total: 0 });
    throw new Error(`Unexpected route: ${url}`);
  });
  const accountA = { inboxUrl: 'https://inbox.comail.at', did: didA, sessionToken: 'session-a', groupwareEnabled: false, mailMode: 'pds' as const };
  const accountB = { inboxUrl: 'https://inbox.comail.at', did: didB, sessionToken: 'session-b', groupwareEnabled: false, mailMode: 'pds' as const };
  await jmapClient.connect('https://inbox.comail.at', 'a@comail.at', 'password-a', undefined, accountA);
  const inventorySpy = vi.spyOn(jmapClient, 'privateScheduledSubmissions').mockImplementationOnce(() => delayedA);
  const pendingA = listScheduledEmails();
  await vi.waitFor(() => expect(inventorySpy).toHaveBeenCalledOnce());
  await jmapClient.connect('https://inbox.comail.at', 'b@comail.at', 'password-b', undefined, accountB);
  releaseA([{ id: 'submission-a', operationId: 'operation-a', status: 'queued',
    logicalMessageId: 'mail-a', fingerprint: 'version-a', sender: 'a@comail.at', recipients: [{ address: 'to@other.test', status: 'queued' }],
    dsnNotify: [], notBefore: 0 }]);
  await expect(pendingA).rejects.toThrow('account_changed');
  inventorySpy.mockRestore();
  expect(await listScheduledEmails()).toEqual([]);
});

it('retries a delayed send with its original deadline after the clock advances', async () => {
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  const requests: string[] = [];
  let creates = 0;
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const operation = url.split('/api/mail/')[1].split('?')[0];
    if (operation === 'bootstrap') return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: true, nativeSubmission: true } });
    if (operation === 'messages') {
      creates++;
      return Response.json({ logicalMessageId: 'sent-1', version: 'version-1', snapshotId: 'snapshot-1', mailboxIds: ['sent'], keywords: ['$seen'] });
    }
    if (operation === 'submissions') {
      requests.push(String(init?.body));
      return requests.length === 1 ? Response.json({ error: 'mail_unavailable' }, { status: 503 })
        : Response.json({ id: 'submission-1', status: 'queued', recipients: [{ address: 'to@other.test', status: 'queued' }] });
    }
    if (operation === 'submissions/status') return Response.json({ error: 'mail_unavailable' }, { status: 503 });
    throw new Error(`Unexpected request: ${url}`);
  });
  const adapter = new SpaceMailAdapter(() => 0, { accountId: did, did, username: 'reader@comail.at' }, fetcher);
  await adapter.bootstrap();
  const data = { from: [{ email: 'reader@comail.at' }], to: [{ email: 'to@other.test' }], subject: 'Later' };
  const options = { sender: 'reader@comail.at', recipients: ['to@other.test'], sentMailboxId: 'sent',
    delayedUntil: '2026-11-10T22:00:00Z', delaySeconds: 60 };
  await expect(adapter.sendComposed(data, options)).rejects.toThrow('status is unknown');
  expect((await adapter.sendComposed(data, { ...options, delayedUntil: '2026-11-10T22:00:05Z' })).submission.id).toBe('submission-1');
  expect(creates).toBe(1);
  expect(requests[1]).toBe(requests[0]);
  expect(JSON.parse(requests[1]).notBefore).toBe(Math.ceil(new Date(options.delayedUntil).getTime() / 1000));
});

it('keeps a pending intent visible when its Sent message is missing', async () => {
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  const now = Math.ceil(Date.now() / 1000) + 3600;
  const state = { logicalMessageId: 'mail-1', version: 'version-1', snapshotId: 'snapshot-1', mailboxIds: ['sent'], keywords: [],
    deletePending: false, tombstone: false, heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 };
  const statuses = ['missing', 'mail-1'].map((id, index) => ({ id: `submission-${index}`, operationId: `operation-${index}`,
    status: 'queued', logicalMessageId: id, fingerprint: state.version, sender: 'reader@comail.at',
    recipients: [{ address: 'to@other.test', status: 'queued' }], dsnNotify: [], notBefore: now }));
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('/bootstrap?')) return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: true, nativeSubmission: true } });
    if (url.includes('/submissions/inventory?')) return Response.json({ snapshotId: state.snapshotId, entries: statuses, total: 2 });
    if (url.includes('/submissions/status?')) return Response.json(statuses[0]);
    if (url.includes('/inventory?')) return Response.json({ snapshotId: state.snapshotId,
      folders: [{ folderId: 'sent', snapshotId: state.snapshotId, name: 'Sent', role: 'sent', tombstone: false,
        heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 }],
      entries: [{ state, message: { uri: 'synthetic', rkey: 'mail', fingerprint: state.version, logicalMessageId: state.logicalMessageId,
        sha256: 'a'.repeat(64), size: 100 } }], total: 1 });
    throw new Error(`Unexpected route: ${url}`);
  });
  const adapter = new SpaceMailAdapter(() => 0, { accountId: 'actor', did, username: 'reader@comail.at' }, fetcher);
  await adapter.bootstrap();
  expect((await adapter.scheduledSubmissions()).map(item => item.id)).toEqual(['submission-0', 'submission-1']);
  await expect(adapter.rescheduleSubmission('submission-0', now + 60)).rejects.toThrow('Sent message is unavailable');
  expect(fetcher.mock.calls.some(([url]) => url.includes('/submissions/cancel?'))).toBe(false);
});

it('shows a missing Sent copy alongside a healthy scheduled message in the app list', async () => {
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  const now = Math.ceil(Date.now() / 1000) + 3600;
  const state = { logicalMessageId: 'present', version: 'version-1', snapshotId: 'snapshot-1', mailboxIds: ['sent'], keywords: [],
    deletePending: false, tombstone: false, heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 };
  const raw = Buffer.from('From: reader@comail.at\r\nTo: to@other.test\r\nSubject: Present\r\n\r\nBody');
  const statuses = ['missing', 'present'].map((logicalMessageId, index) => ({ id: `submission-${index}`, operationId: `operation-${index}`,
    status: index === 0 ? 'ambiguous' : 'queued', logicalMessageId, fingerprint: state.version, sender: 'reader@comail.at',
    recipients: [{ address: 'to@other.test', status: index === 0 ? 'ambiguous' : 'queued' }], dsnNotify: [], notBefore: index === 0 ? 0 : now }));
  const fetch = vi.mocked(secureFetch);
  fetch.mockImplementation(async (url) => {
    const path = String(url).split('/webmail/native/mail/')[1];
    if (path === 'bootstrap') return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: false } });
    if (path === 'submissions/inventory') return Response.json({ snapshotId: state.snapshotId, entries: statuses, total: 2 });
    if (path === 'submissions/cancel') return Response.json({ cancelled: true });
    if (path === 'inventory') return Response.json({ snapshotId: state.snapshotId, folders: [], entries: [{ state,
      message: { uri: 'synthetic', rkey: 'present', fingerprint: state.version, logicalMessageId: state.logicalMessageId,
        sha256: 'a'.repeat(64), size: raw.length } }], total: 1 });
    if (path === 'messages/read') return selectedResponse({ snapshotId: state.snapshotId, state, folders: [], message: {
      uri: 'synthetic', rkey: 'present', fingerprint: state.version, logicalMessageId: state.logicalMessageId,
      sha256: 'a'.repeat(64), size: raw.length, raw: raw.toString('base64') } });
    throw new Error(`Unexpected route: ${url}`);
  });
  await jmapClient.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
    { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });
  const scheduled = await listScheduledEmails();
  expect(scheduled.map(item => [item.subject, item.messageUnavailable, item.immediatePending, item.deliveryUncertain]))
    .toEqual([['Message unavailable', true, true, true], ['Present', false, false, false]]);
  await cancelScheduledSend('submission-0');
  expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/submissions/cancel'))).toBe(true);
});

it('connects a signed PDS Comail account and reads mail without a Stalwart session', async () => {
  const fetch = vi.mocked(secureFetch);
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  fetch.mockImplementation(async (url) => {
    if (String(url).endsWith('/webmail/native/mail/bootstrap')) return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: false, nativeSubmission: false, submissionReauthorizationRequired: true } });
    if (String(url).endsWith('/webmail/native/mail/inventory')) return Response.json({ snapshotId: 'snapshot', folders: [{ folderId: 'inbox', snapshotId: 'snapshot', name: 'Inbox', role: 'inbox', tombstone: false,
      heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 }], entries: [], total: 0 });
    throw new Error(`Stalwart request: ${url}`);
  });
  const client = new JMAPClient();
  await client.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
    { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });
  const response = await client.request([['Mailbox/get', { accountId: client.accountId }, 'folders']]);
  expect(client.privateMailReauthorizationRequired).toBe(true);
  expect(response.methodResponses[0][1].list).toMatchObject([{ id: 'inbox', role: 'inbox' }]);
  expect(fetch.mock.calls.every(([url]) => String(url).includes('/webmail/native/mail/'))).toBe(true);
});

it('reads the stored delivery time without replacing the sender Date', async () => {
  const fetch = vi.mocked(secureFetch);
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  const deliveredAt = '2026-11-10T13:00:00.123456789Z';
  const raw = Buffer.from('From: sender@example.test\r\nDate: Tue, 10 Nov 2026 12:00:00 +0000\r\nSubject: Times\r\n\r\nBody');
  const state = { logicalMessageId: 'mail-1', version: 'version-1', snapshotId: 'snapshot-1', mailboxIds: ['inbox'], keywords: [],
    deletePending: false, tombstone: false, heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 };
  const message = { uri: 'synthetic', rkey: 'mail', fingerprint: state.version, logicalMessageId: state.logicalMessageId,
    sha256: 'a'.repeat(64), size: raw.length };
  fetch.mockImplementation(async (url) => {
    const path = String(url).split('/webmail/native/mail/')[1];
    if (path === 'bootstrap') return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: false } });
    if (path === 'inventory') return Response.json({ snapshotId: state.snapshotId, folders: [], entries: [{ state, message, deliveredAt }], total: 1 });
    if (path === 'messages/read') return selectedResponse({ snapshotId: state.snapshotId, state, folders: [], message: { ...message,
      uri: `at://did:plc:spaceauthority/space/email.atmos.mailbox/primary/${did}/email.atmos.message/mail`, raw: raw.toString('base64') }, deliveredAt });
    throw new Error(`Unexpected route: ${url}`);
  });
  await jmapClient.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
    { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });
  const result = await jmapClient.request([['Email/get', { accountId: did, ids: ['mail-1'] }, 'get']]);
  expect(result.methodResponses[0][1].list[0]).toMatchObject({ sentAt: '2026-11-10T12:00:00.000Z', receivedAt: deliveredAt });
});

it('keeps a PDS account on its native bridge when inventory fails', async () => {
  const fetch = vi.mocked(secureFetch);
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  fetch.mockImplementation(async (url) => {
    if (String(url).endsWith('/webmail/native/mail/bootstrap')) return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: false, nativeSubmission: false } });
    if (String(url).endsWith('/webmail/native/mail/inventory')) return Response.json({ error: 'mail_unavailable' }, { status: 503 });
    throw new Error(`Stalwart request: ${url}`);
  });
  const client = new JMAPClient();
  await client.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
    { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });
  await expect(client.request([['Mailbox/get', { accountId: did }, 'folders']])).rejects.toThrow('Comail service request failed');
  expect(fetch.mock.calls.every(([url]) => String(url).includes('/webmail/native/mail/'))).toBe(true);
});

it('creates a PDS root folder when parentId is null', async () => {
  const fetch = vi.mocked(secureFetch);
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  fetch.mockImplementation(async (url, init) => {
    const path = String(url).split('/webmail/native/mail/')[1];
    if (path === 'bootstrap') return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: false } });
    if (path === 'inventory') return Response.json({ snapshotId: 'snapshot-1', folders: [], entries: [], total: 0 });
    if (path === 'folders') {
      expect(JSON.parse(String(init?.body))).toMatchObject({ name: 'Projects', snapshotId: 'snapshot-1' });
      return Response.json({ folderId: 'projects', snapshotId: 'snapshot-2', name: 'Projects', tombstone: false,
        heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 });
    }
    throw new Error(`Unexpected route: ${url}`);
  });
  await jmapClient.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
    { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });
  const result = await jmapClient.request([['Mailbox/set', { accountId: did, create: { root: { name: 'Projects', parentId: null } } }, 'set']]);
  expect(result.methodResponses[0][1].created).toEqual({ root: { id: 'projects' } });
});

it('keeps successful PDS updates and deletes visible after a middle conflict', async () => {
  const fetch = vi.mocked(secureFetch);
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  const entries = ['first', 'middle', 'gone', 'last'].map(id => ({ state: { logicalMessageId: id, snapshotId: 'snapshot-1', version: `version-${id}`,
    mailboxIds: ['inbox'], keywords: [], deletePending: false, tombstone: false, heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 },
    message: { uri: 'synthetic', rkey: id, fingerprint: `version-${id}`, logicalMessageId: id, sha256: 'a'.repeat(64), size: 100 } }));
  let snapshotId = 'snapshot-1';
  const writes: Record<string, unknown>[] = [];
  fetch.mockImplementation(async (url, init) => {
    const path = String(url).split('/webmail/native/mail/')[1];
    if (path === 'bootstrap') return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: false } });
    if (path === 'inventory') return Response.json({ snapshotId, folders: [], entries, total: entries.length });
    if (path === 'state') {
      const input = JSON.parse(String(init?.body)); writes.push(input);
      if (input.logicalMessageId === 'middle') return Response.json({ error: 'conflict' }, { status: 409 });
      if (input.logicalMessageId === 'gone') return Response.json({ error: 'not_found' }, { status: 404 });
      expect(input.snapshotId).toBe(snapshotId);
      snapshotId = input.logicalMessageId === 'first' ? 'snapshot-2' : 'snapshot-3';
      return Response.json({ ...entries.find(entry => entry.state.logicalMessageId === input.logicalMessageId)!.state, ...input, snapshotId });
    }
    throw new Error(`Unexpected route: ${url}`);
  });
  await jmapClient.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
    { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });
  const result = await jmapClient.request([['Email/set', { accountId: did, update: { first: { 'keywords/$seen': true }, middle: { 'keywords/$seen': true }, gone: { 'keywords/$seen': true }, missing: { 'keywords/$seen': true } }, destroy: ['last', 'missing-delete'] }, 'set']]);
  expect(result.methodResponses[0][1]).toMatchObject({ oldState: 'snapshot-1', newState: 'snapshot-3',
    updated: { first: null }, notUpdated: { middle: { type: 'stateMismatch' }, gone: { type: 'notFound' }, missing: { type: 'notFound' } },
    destroyed: ['last'], notDestroyed: { 'missing-delete': { type: 'notFound' } } });
  expect(writes.map(write => write.snapshotId)).toEqual(['snapshot-1', 'snapshot-2', 'snapshot-2', 'snapshot-2']);
});

it('sends native composer MIME and Bcc envelope only through the PDS bridge', async () => {
  const fetch = vi.mocked(secureFetch);
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  let saved: Record<string, unknown> | undefined;
  let submitted: Record<string, unknown> | undefined;
  fetch.mockImplementation(async (url, init) => {
    if (String(url).endsWith('/webmail/native/inbox-summary')) return Response.json({ error: 'not_found' }, { status: 404 });
    if (String(url).endsWith('/webmail/native/mail/bootstrap')) return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: true, nativeSubmission: true } });
    if (String(url).endsWith('/webmail/native/mail/messages')) {
      saved = JSON.parse(String(init?.body));
      return Response.json({ logicalMessageId: 'sent-1', version: 'version-1', snapshotId: 'snapshot-2', mailboxIds: ['sent'], keywords: ['$seen'] });
    }
    if (String(url).endsWith('/webmail/native/mail/submissions')) {
      submitted = JSON.parse(String(init?.body));
      return Response.json({ id: 'submit-1', status: 'queued', recipients: [{ address: 'to@other.test', status: 'queued' }, { address: 'hidden@other.test', status: 'queued' }] });
    }
    throw new Error(`Stalwart request: ${url}`);
  });
  await jmapClient.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
    { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });
  const result = await sendEmail({ from: [{ email: 'reader@comail.at' }], to: [{ email: 'to@other.test' }], cc: [{ email: 'TO@other.test' }], bcc: [{ email: 'hidden@other.test' }],
    subject: 'Private', textBody: 'Body' }, did, 'sent');
  expect(result).toMatchObject({ emailId: 'sent-1', emailSubmissionId: 'submit-1' });
  expect(submitted?.recipients).toEqual(['to@other.test', 'hidden@other.test']);
  expect(Buffer.from(saved!.raw as string, 'base64').toString()).toContain('Bcc: <hidden@other.test>');
  expect(submitted).toMatchObject({ logicalMessageId: 'sent-1', fingerprint: 'version-1', sender: 'reader@comail.at', recipients: ['to@other.test', 'hidden@other.test'] });
  expect(fetch.mock.calls.every(([url]) => String(url).includes('/webmail/native/mail/') || String(url).endsWith('/webmail/native/inbox-summary'))).toBe(true);
});

it.each(['failed', 'ambiguous', 'partial'] as const)('keeps the draft and reports a recovered %s delivery result', async status => {
  const fetch = vi.mocked(secureFetch);
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  let submitted: Record<string, unknown> | undefined;
  fetch.mockImplementation(async (url, init) => {
    if (String(url).endsWith('/webmail/native/inbox-summary')) return Response.json({ error: 'not_found' }, { status: 404 });
    const operation = String(url).split('/webmail/native/mail/')[1];
    if (operation === 'bootstrap') return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: true, nativeSubmission: true } });
    if (operation === 'messages') return Response.json({ logicalMessageId: 'sent-1', version: 'version-1', snapshotId: 'snapshot-2', mailboxIds: ['sent'], keywords: ['$seen'] });
    if (operation === 'submissions') {
      submitted = JSON.parse(String(init?.body));
      return Response.json({ error: 'mail_unavailable' }, { status: 503 });
    }
    if (operation === 'submissions/status') return Response.json({ id: 'submission-1', operationId: submitted?.operationId,
      logicalMessageId: 'sent-1', fingerprint: 'version-1', sender: 'reader@comail.at', recipients: [{ address: 'to@other.test', status: status === 'partial' ? 'ambiguous' : status }],
      notBefore: 0, dsnNotify: [], status });
    throw new Error(`Unexpected route: ${url}`);
  });
  await jmapClient.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
    { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });
  await expect(sendEmail({ from: [{ email: 'reader@comail.at' }], to: [{ email: 'to@other.test' }], subject: 'Private', textBody: 'Body' },
    did, 'sent', undefined, { draftId: 'draft-1' })).rejects.toThrow(status === 'failed' ? 'failed' : 'uncertain');
  expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/state'))).toBe(false);
});

it('saves a native composer draft and reads its PDS attachment parts', async () => {
  const fetch = vi.mocked(secureFetch);
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  const raw = new TextEncoder().encode('Subject: Draft\r\n\r\nBody');
  let saved: Record<string, unknown> | undefined;
  const state = { logicalMessageId: 'draft-1', version: 'version-1', snapshotId: 'snapshot-1', mailboxIds: ['drafts'], keywords: ['$draft', '$seen'],
    deletePending: false, tombstone: false, heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 };
  fetch.mockImplementation(async (url, init) => {
    if (String(url).endsWith('/webmail/native/mail/bootstrap')) return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: false, nativeSubmission: false } });
    if (String(url).endsWith('/webmail/native/mail/inventory')) return Response.json({ snapshotId: 'snapshot-1', folders: [], entries: saved ? [{ state, message: {
      uri: 'synthetic', rkey: 'draft', fingerprint: state.version, logicalMessageId: state.logicalMessageId, sourceKey: 'draft', sha256: 'a'.repeat(64), size: raw.byteLength,
    } }] : [], total: saved ? 1 : 0 });
    if (String(url).endsWith('/webmail/native/mail/messages')) {
      saved = JSON.parse(String(init?.body));
      return Response.json(state);
    }
    if (String(url).endsWith('/webmail/native/mail/messages/read')) return selectedResponse({ state, snapshotId: state.snapshotId, folders: [], message: {
      uri: `at://did:plc:spaceauthority/space/email.atmos.mailbox/primary/${did}/email.atmos.message/draft`, rkey: 'draft', fingerprint: state.version,
      logicalMessageId: state.logicalMessageId, sourceKey: 'draft', sha256: 'a'.repeat(64), size: Buffer.from(saved!.raw as string, 'base64').length, raw: String(saved!.raw),
    } });
    throw new Error(`Stalwart request: ${url}`);
  });
  await jmapClient.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
    { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });
  const result = await saveDraftVersion({ from: [{ email: 'reader@comail.at' }], to: [{ email: 'to@other.test' }], subject: 'Draft', textBody: 'Body' }, 'drafts');
  expect(result.id).toBe('draft-1');
  expect(Buffer.from(saved!.raw as string, 'base64').toString()).toContain(Buffer.from('Body').toString('base64'));
  expect(fetch.mock.calls.every(([url]) => String(url).includes('/webmail/native/mail/'))).toBe(true);
});

it('cancels a scheduled PDS send through Inbox instead of JMAP', async () => {
  const fetch = vi.mocked(secureFetch);
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  fetch.mockImplementation(async (url, init) => {
    if (String(url).endsWith('/webmail/native/mail/bootstrap')) return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: true, nativeSubmission: true } });
    if (String(url).endsWith('/webmail/native/mail/submissions/cancel')) {
      expect(JSON.parse(String(init?.body))).toEqual({ submissionId: 'submit-1' });
      return Response.json({ cancelled: true });
    }
    throw new Error(`Stalwart request: ${url}`);
  });
  await jmapClient.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
    { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });
  await cancelScheduledSend('submit-1');
  expect(fetch.mock.calls.every(([url]) => String(url).includes('/webmail/native/mail/'))).toBe(true);
});

it('reschedules only after Inbox confirms durable cancellation', async () => {
  const fetch = vi.mocked(secureFetch);
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  const calls: string[] = [];
  let canceled = false;
  fetch.mockImplementation(async (url, init) => {
    const path = String(url).split('/webmail/native/mail/')[1];
    calls.push(path);
    if (path === 'bootstrap') return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: true, nativeSubmission: true, maxDelayedSendSeconds: 2592000 } });
    if (path === 'inventory') return Response.json({ snapshotId: 'snapshot-1',
      folders: [{ folderId: 'sent', snapshotId: 'snapshot-1', name: 'Sent', role: 'sent', tombstone: false,
        heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 }],
      entries: [{ state: { logicalMessageId: 'mail-1', version: 'fingerprint-1', snapshotId: 'snapshot-1', mailboxIds: ['sent'], keywords: [],
        deletePending: false, tombstone: false, heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 },
      message: { uri: 'synthetic', rkey: 'mail', fingerprint: 'fingerprint-1', logicalMessageId: 'mail-1', sha256: 'a'.repeat(64), size: Buffer.byteLength('From: reader@comail.at\r\nTo: to@other.test\r\nSubject: Schedule\r\n\r\nBody') } }], total: 1 });
    if (path === 'messages/read') return selectedResponse({ snapshotId: 'snapshot-1', state: { logicalMessageId: 'mail-1', version: 'fingerprint-1', snapshotId: 'snapshot-1', mailboxIds: ['sent'], keywords: [],
      deletePending: false, tombstone: false, heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 },
      folders: [], message: { uri: 'synthetic', rkey: 'mail', fingerprint: 'fingerprint-1', logicalMessageId: 'mail-1', sha256: 'a'.repeat(64), size: Buffer.byteLength('From: reader@comail.at\r\nTo: to@other.test\r\nSubject: Schedule\r\n\r\nBody'),
        raw: Buffer.from('From: reader@comail.at\r\nTo: to@other.test\r\nSubject: Schedule\r\n\r\nBody').toString('base64') } });
    if (path === 'submissions/status') return Response.json({ id: 'old', status: canceled ? 'cancelled' : 'partial', logicalMessageId: 'mail-1', fingerprint: 'fingerprint-1',
      sender: 'reader@comail.at', recipients: [{ address: 'to@other.test', status: canceled ? 'canceled' : 'retry' },
        { address: 'already@other.test', status: 'accepted' }, { address: 'uncertain@other.test', status: 'ambiguous' }], dsnNotify: ['SUCCESS', 'FAILURE', 'DELAY'], notBefore: 100 });
    if (path === 'submissions/cancel') { canceled = true; return Response.json({ cancelled: true }); }
    if (path === 'submissions') {
      const input = JSON.parse(String(init?.body));
      expect(input).toMatchObject({ logicalMessageId: 'mail-1', fingerprint: 'fingerprint-1', sender: 'reader@comail.at', recipients: ['to@other.test'],
        dsnNotify: ['SUCCESS', 'FAILURE', 'DELAY'] });
      return Response.json({ id: 'new', status: 'queued', ...input, recipients: [{ address: 'to@other.test', status: 'queued' }] });
    }
    throw new Error(`Unexpected route: ${url}`);
  });
  await jmapClient.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
    { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });
  const result = await rescheduleScheduledSend({ emailSubmissionId: 'old', emailId: 'mail-1', identityId: did }, 3600);
  expect(result.emailSubmissionId).toBe('new');
  expect(calls).toEqual(['bootstrap', 'submissions/status', 'inventory', 'messages/read', 'submissions/cancel', 'submissions/status', 'submissions']);
});

it('restores a replacement schedule from Inbox inventory after restart', async () => {
  const fetch = vi.mocked(secureFetch);
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  const state = { logicalMessageId: 'mail-1', version: 'version-1', snapshotId: 'snapshot-1', mailboxIds: ['sent'], keywords: ['$seen'],
    deletePending: false, tombstone: false, heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 };
  fetch.mockImplementation(async (url) => {
    const path = String(url).split('/webmail/native/mail/')[1];
    if (path === 'bootstrap') return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: true, nativeSubmission: true, maxDelayedSendSeconds: 2592000 } });
    if (path === 'inventory') return Response.json({ snapshotId: state.snapshotId,
      folders: [{ folderId: 'sent', snapshotId: state.snapshotId, name: 'Sent', role: 'sent', tombstone: false,
        heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 }],
      entries: [{ state, message: { uri: 'synthetic', rkey: 'mail', fingerprint: state.version, logicalMessageId: state.logicalMessageId,
        sourceKey: 'webmail-send:original', sha256: 'a'.repeat(64), size: 100 } }], total: 1 });
    if (path === 'submissions/inventory') return Response.json({ snapshotId: state.snapshotId, total: 1, entries: [{
      id: 'replacement', operationId: 'reschedule:original:200', status: 'queued', logicalMessageId: state.logicalMessageId,
      fingerprint: state.version, sender: 'reader@comail.at', recipients: [{ address: 'to@other.test', status: 'queued' }],
      dsnNotify: ['FAILURE'], notBefore: Math.ceil(Date.now() / 1000) + 3600 }] });
    throw new Error(`Unexpected route: ${url}`);
  });
  await jmapClient.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
    { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });
  expect((await jmapClient.privateScheduledSubmissions()).map(item => item.id)).toEqual(['replacement']);
});

it('recovers a Sent copy only after a verified missing intent, without resubmitting it', async () => {
  const fetch = vi.mocked(secureFetch);
  const did = 'did:plc:abcdefghijklmnopqrstuvwx';
  const raw = Buffer.from('From: <reader@comail.at>\r\nTo: <to@other.test>\r\nSubject: Unsent\r\n\r\nBody');
  const state = { logicalMessageId: 'mail-1', version: 'version-1', snapshotId: 'snapshot-1', mailboxIds: ['sent'], keywords: ['$seen'],
    deletePending: false, tombstone: false, heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 };
  let unknown = false;
  fetch.mockImplementation(async (url) => {
    const path = String(url).split('/webmail/native/mail/')[1];
    if (path === 'bootstrap') return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: true, nativeSubmission: true } });
    if (path === 'inventory') return Response.json({ snapshotId: state.snapshotId, folders: [], entries: [{ state, message: {
      uri: 'synthetic', rkey: 'mail', fingerprint: state.version, logicalMessageId: state.logicalMessageId, sourceKey: 'webmail-send:operation-1', sha256: 'a'.repeat(64), size: raw.length,
    } }], total: 1 });
    if (path === 'submissions/status') return Response.json({ error: unknown ? 'mail_unavailable' : 'not_found' }, { status: unknown ? 503 : 404 });
    if (path === 'messages/read') return selectedResponse({ state, snapshotId: state.snapshotId, folders: [], message: {
      uri: `at://did:plc:spaceauthority/space/email.atmos.mailbox/primary/${did}/email.atmos.message/mail`, rkey: 'mail', fingerprint: state.version,
      logicalMessageId: state.logicalMessageId, sourceKey: 'webmail-send:operation-1', sha256: 'a'.repeat(64), size: raw.length, raw: raw.toString('base64'),
    } });
    throw new Error(`Unexpected route: ${url}`);
  });
  await jmapClient.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
    { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });
  expect((await jmapClient.unsubmittedPrivateMail()).map(email => email.subject)).toEqual(['Unsent']);
  unknown = true;
  await expect(jmapClient.unsubmittedPrivateMail()).rejects.toThrow('Comail service request failed');
  expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/submissions'))).toBe(false);
});

it('stages and exports owned binary bytes without a React Native Blob conversion', async () => {
  const BrowserBlob = globalThis.Blob;
  vi.stubGlobal('Blob', class extends BrowserBlob {
    constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
      if (parts.some(part => part instanceof ArrayBuffer || ArrayBuffer.isView(part)))
        throw new Error("Creating blobs from 'ArrayBuffer' and 'ArrayBufferView' are not supported");
      super(parts, options);
    }
  });
  try {
    const did = 'did:plc:abcdefghijklmnopqrstuvwx';
    vi.mocked(secureFetch).mockResolvedValue(Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'],
      capabilities: { messageCreate: true, draftReplace: true, messageRead: true, parsedMessageRead: true, inventory: true, submission: false } }));
    await jmapClient.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
      { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });
    const bytes = Uint8Array.from([0, 1, 127, 128, 255]);
    const expected = Uint8Array.from(bytes);
    const uploaded = await jmapClient.uploadPrivateBlob(bytes, 'Application/Octet-Stream');
    expect(uploaded.type).toBe('application/octet-stream');
    expect(await jmapClient.uploadPrivateBlob(bytes, 'application/octet-stream')).toEqual(uploaded);
    bytes.fill(0);
    const returned = new Uint8Array(await jmapClient.fetchBlobArrayBuffer(uploaded.blobId));
    expect(returned).toEqual(expected);
    returned.fill(0);
    expect(new Uint8Array(await jmapClient.fetchBlobArrayBuffer(uploaded.blobId))).toEqual(expected);
    const adapter = jmapClient.snapshot().spaceMailAdapter!;
    jmapClient.reset();
    await expect(adapter.blob(uploaded.blobId)).rejects.toThrow('account_changed');
  } finally { vi.unstubAllGlobals(); }
});
