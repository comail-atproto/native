import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../lib/client-cert', () => ({ secureFetch: vi.fn(), mayFollowRedirect: vi.fn() }));
import { secureFetch } from '../../lib/client-cert';
import { jmapClient } from '../jmap-client';

const did = 'did:plc:abcdefghijklmnopqrstuvwx';
const raw = Buffer.from('Content-Type: text/plain; charset=iso-8859-1\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nCaf=E9 d=E9j=E0 vu.');
const state = { logicalMessageId: 'mail-1', version: 'version-1', snapshotId: 'snapshot-1', mailboxIds: ['inbox'], keywords: [],
  deletePending: false, tombstone: false, heads: ['head'], headsDigest: 'heads', stateDigest: 'state', height: 1, revisionCount: 1 };
const message = { uri: `at://did:plc:spaceauthority/space/email.atmos.mailbox/primary/${did}/email.atmos.message/mail`, rkey: 'mail', fingerprint: state.version,
  logicalMessageId: state.logicalMessageId, sourceKey: 'fixture', sha256: 'a'.repeat(64), size: raw.length, raw: raw.toString('base64') };
const parsed = { subject: 'Native projection', messageId: [], inReplyTo: [], references: [], from: [{ email: 'sender@example.test' }],
  to: [{ email: 'reader@comail.at' }], cc: [], bcc: [], replyTo: [], headers: [], text: 'Café déjà vu.',
  attachments: [{ name: 'binary.bin', type: 'application/octet-stream', disposition: 'attachment', content: 'AAF/gP8=', size: 5 }] };
let available = true;
let projection: Record<string, unknown>;
const fetch = vi.mocked(secureFetch);
beforeEach(() => {
  available = true; projection = { parsed };
  fetch.mockImplementation(async (url, init) => {
    const route = String(url).split('/webmail/native/mail/')[1];
    if (route === 'bootstrap') return Response.json({ did, mailbox: 'reader@comail.at', identities: ['reader@comail.at'], capabilities: {
      messageCreate: true, draftReplace: true, messageRead: true, inventory: true, submission: false, parsedMessageRead: available,
    } });
    if (route === 'inventory') return Response.json({ snapshotId: state.snapshotId, folders: [], entries: [{ state, message }], total: 1 });
    if (route === 'messages/read') {
      const body = JSON.parse(String(init?.body));
      return Response.json({ snapshotId: state.snapshotId, state, message, folders: [], ...(body.includeParsed ? projection : {}) });
    }
    throw new Error(`Unexpected fixture route: ${url}`);
  });
});
afterEach(() => { jmapClient.reset(); vi.resetAllMocks(); vi.unstubAllGlobals(); });
const connect = () => jmapClient.connect('https://inbox.comail.at', 'reader@comail.at', 'synthetic', undefined,
  { inboxUrl: 'https://inbox.comail.at', did, sessionToken: 'native-session', groupwareEnabled: false, mailMode: 'pds' });

it('uses the verified bridge view without native Blob or legacy charset decoding', async () => {
  const NativeBlob = globalThis.Blob;
  vi.stubGlobal('Blob', class extends NativeBlob {
    constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
      if (parts.some(part => part instanceof ArrayBuffer || ArrayBuffer.isView(part)))
        throw new Error("Creating blobs from 'ArrayBuffer' and 'ArrayBufferView' are not supported");
      super(parts, options);
    }
  });
  await connect();
  const result = await jmapClient.request([['Email/get', { accountId: did, ids: ['mail-1'] }, 'read']]);
  const email = (result.methodResponses[0][1] as { list: { bodyValues: { text: { value: string } }; blobId: string; attachments: { blobId: string }[] }[] }).list[0];
  expect(email.bodyValues.text.value).toBe('Café déjà vu.');
  expect(new Uint8Array(await jmapClient.fetchBlobArrayBuffer(email.attachments[0].blobId))).toEqual(Uint8Array.from([0, 1, 127, 128, 255]));
  expect(new Uint8Array(await jmapClient.fetchBlobArrayBuffer(email.blobId))).toEqual(Uint8Array.from(raw));
  expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/messages/read')).some(([, init]) => JSON.parse(String(init?.body)).includeParsed === true)).toBe(true);
});

it('keeps exact raw source available when the bridge cannot parse MIME', async () => {
  projection = { parsedError: 'invalid_mime' };
  await connect();
  const result = await jmapClient.request([['Email/get', { accountId: did, ids: ['mail-1'] }, 'read']]);
  const email = (result.methodResponses[0][1] as { list: Record<string, unknown>[] }).list[0];
  expect(email).toMatchObject({ id: state.logicalMessageId, size: raw.length, displayError: 'invalid_mime' });
  expect(email.subject).toBeUndefined();
  expect(email.bodyValues).toBeUndefined();
  const query = await jmapClient.request([['Email/query', { accountId: did, filter: { inMailbox: 'inbox' } }, 'query']]);
  expect(query.methodResponses[0][1].ids).toEqual(['mail-1']);
  const blobId = `space-mail:${state.logicalMessageId}:${state.version}`;
  const first = new Uint8Array(await jmapClient.fetchBlobArrayBuffer(blobId));
  expect(first).toEqual(Uint8Array.from(raw));
  first.fill(0);
  expect(new Uint8Array(await jmapClient.fetchBlobArrayBuffer(blobId))).toEqual(Uint8Array.from(raw));
  const adapter = jmapClient.snapshot().spaceMailAdapter!;
  jmapClient.reset();
  await expect(adapter.blob(blobId)).rejects.toThrow('account_changed');
});

it('requires the parsed-read capability instead of using a native MIME fallback', async () => {
  available = false;
  await expect(connect()).rejects.toThrow('mail_unavailable');
  expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/messages/read'))).toBe(false);
});

it.each([
  { parsed: { ...parsed, text: null } },
  { parsed: { ...parsed, to: null } },
  { parsed: { ...parsed, attachments: [{ ...parsed.attachments[0], size: 4 }] } },
  { parsed, parsedError: 'invalid_mime' },
  { parsed, state: { ...state, version: 'wrong-version' } },
  { parsed, message: { ...message, uri: message.uri.replace(did, 'did:plc:bcdefghijklmnopqrstuvwxy') } },
])('rejects an invalid or differently owned parsed response %#', async (value) => {
  projection = value;
  await connect();
  await expect(jmapClient.request([['Email/get', { accountId: did, ids: ['mail-1'] }, 'read']])).rejects.toThrow('mail_unavailable');
});

it('reports incomplete content search instead of omitting malformed messages', async () => {
  projection = { parsedError: 'invalid_mime' };
  await connect();
  await expect(jmapClient.request([['Email/query', { accountId: did, filter: { text: 'café' } }, 'query']])).rejects.toThrow('Search is incomplete');
});

it('retains the display flag and source identity in a limited property request', async () => {
  projection = { parsedError: 'invalid_mime' };
  await connect();
  const result = await jmapClient.request([['Email/get', { accountId: did, ids: ['mail-1'], properties: ['id', 'size'] }, 'read']]);
  expect(result.methodResponses[0][1].list).toEqual([{ id: 'mail-1', size: raw.length, displayError: 'invalid_mime', blobId: 'space-mail:mail-1:version-1' }]);
});

it('reports an unavailable snippet when a message has no parsed content', async () => {
  projection = { parsedError: 'invalid_mime' };
  await connect();
  await expect(jmapClient.request([['SearchSnippet/get', { accountId: did, emailIds: ['mail-1'] }, 'snippet']])).rejects.toThrow('Search is incomplete');
});

it('maps PDS Email/parse from a retained embedded projection and exact attachment bytes', async () => {
  const nested = { ...parsed, subject: 'Nested projection' };
  projection = { parsed: { ...parsed, attachments: [{ name: 'forward.eml', type: 'message/rfc822', disposition: 'attachment',
    content: raw.toString('base64'), size: raw.length, embedded: nested }] } };
  await connect();
  const outer = await jmapClient.request([['Email/get', { accountId: did, ids: ['mail-1'] }, 'read']]);
  const email = (outer.methodResponses[0][1] as { list: { attachments: { blobId: string; embedded?: unknown }[] }[] }).list[0];
  expect(email.attachments[0].embedded).toEqual(nested);
  const blobId = email.attachments[0].blobId;
  const result = await jmapClient.request([['Email/parse', { accountId: did, blobIds: [blobId], fetchAllBodyValues: true }, 'parse']]);
  const data = result.methodResponses[0][1] as { parsed: Record<string, { subject: string; bodyValues: { text: { value: string } }; attachments: { blobId: string }[] }> };
  expect(data.parsed[blobId].subject).toBe('Nested projection');
  expect(data.parsed[blobId].bodyValues.text.value).toBe('Café déjà vu.');
  expect(new Uint8Array(await jmapClient.fetchBlobArrayBuffer(data.parsed[blobId].attachments[0].blobId))).toEqual(Uint8Array.from([0, 1, 127, 128, 255]));
});

it('rejects a null embedded projection instead of falling back to local MIME parsing', async () => {
  projection = { parsed: { ...parsed, attachments: [{ ...parsed.attachments[0], embedded: null }] } };
  await connect();
  await expect(jmapClient.request([['Email/get', { accountId: did, ids: ['mail-1'] }, 'read']])).rejects.toThrow('mail_unavailable');
});

it('requests only a verified TNEF source slice and binds the echoed selector', async () => {
  const selector = { index: 0, offset: 7, length: 12 };
  projection = { parsed, parsedAttachment: selector };
  await connect();
  expect((await jmapClient.parsePrivateAttachment('space-mail:mail-1:version-1:attachment-0', 7, 12)).text).toBe('Café déjà vu.');
  const call = fetch.mock.calls.find(([url]) => String(url).endsWith('/messages/read'));
  expect(JSON.parse(String(call?.[1]?.body))).toEqual({ logicalMessageId: 'mail-1', fingerprint: 'version-1', includeParsed: true, parsedAttachment: selector });
});

it('rejects a parsed attachment response for another source range', async () => {
  projection = { parsed, parsedAttachment: { index: 0, offset: 8, length: 12 } };
  await connect();
  await expect(jmapClient.parsePrivateAttachment('space-mail:mail-1:version-1:attachment-0', 7, 12)).rejects.toThrow('mail_unavailable');
});

it('rejects invalid source ranges before requesting PDS bytes', async () => {
  await connect();
  await expect(jmapClient.parsePrivateAttachment('space-mail:mail-1:version-1:attachment-0', -1, 12)).rejects.toThrow('Invalid attachment source range');
  await expect(jmapClient.parsePrivateAttachment('space-mail:mail-1:version-1:attachment-0', 0, 0)).rejects.toThrow('Invalid attachment source range');
  await expect(jmapClient.parsePrivateAttachment('space-mail:mail-1:version-1:attachment-0', 10 * 1024 * 1024, 1)).rejects.toThrow('Invalid attachment source range');
  expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/messages/read'))).toBe(false);
});

it('retains verified original bytes when a selected embedded slice is malformed', async () => {
  projection = { parsedError: 'invalid_mime', parsedAttachment: { index: 0, offset: 7, length: 12 } };
  await connect();
  await expect(jmapClient.parsePrivateAttachment('space-mail:mail-1:version-1:attachment-0', 7, 12)).rejects.toThrow('original source is still available');
  fetch.mockRejectedValue(new Error('offline'));
  expect(new Uint8Array(await jmapClient.fetchBlobArrayBuffer('space-mail:mail-1:version-1'))).toEqual(Uint8Array.from(raw));
});
