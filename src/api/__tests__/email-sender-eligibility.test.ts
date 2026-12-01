import { beforeEach, expect, it, vi } from 'vitest';
import type { ComailAccount } from '../../lib/comail-config';

vi.mock('../jmap-client', () => ({
  jmapClient: {
    accountId: 'acc-1',
    authHeader: 'Basic local-fixture',
    comailAccount: null as ComailAccount | null,
    isPDSMail: false,
    request: vi.fn(),
    sendPrivateEmail: vi.fn(),
    hasDelayedSend: () => true,
  },
}));
vi.mock('../../lib/client-cert', () => ({ secureFetch: vi.fn() }));
vi.mock('../blob', () => ({ uploadBytes: vi.fn() }));

import { jmapClient } from '../jmap-client';
import { sendEmail, sendReadReceipt } from '../email';
import { uploadBytes } from '../blob';
import { secureFetch } from '../../lib/client-cert';
import { COMAIL_INBOX_URL } from '../../lib/comail-config';

const summary = () => ({
  did: 'did:plc:alice',
  plan: { address: 'alice@example.test', plan: 'pro', status: 'active', domainLimit: 1 },
  limits: { aliasesPerDomain: 25 }, usage: { domains: 0, addresses: 2 }, domains: [],
  addresses: [
    { address: 'alice@example.test', displayName: 'Alice', kind: 'primary', canReceive: true, canSend: true },
    { address: 'team@custom.test', displayName: 'Team', kind: 'alias', canReceive: true, canSend: true },
  ],
  defaultFrom: 'alice@example.test',
});
const outgoing = () => ({
  from: [{ email: 'team@custom.test' }], to: [{ email: 'unsubscribe@other.test' }],
  subject: 'Unsubscribe', textBody: 'Unsubscribe',
});

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(jmapClient, {
    accountId: 'acc-1',
    comailAccount: { inboxUrl: COMAIL_INBOX_URL, did: 'did:plc:alice', sessionToken: 'local-session', groupwareEnabled: false },
    isPDSMail: false,
  });
  vi.mocked(secureFetch).mockImplementation(async () => Response.json(summary()));
  vi.mocked(jmapClient.request).mockResolvedValue({ methodResponses: [
    ['Email/set', { created: { draft: { id: 'email-1' } } }, '0'],
    ['EmailSubmission/set', { created: { 'sub-1': { id: 'submission-1' } } }, '1'],
  ] });
  vi.mocked(jmapClient.sendPrivateEmail).mockResolvedValue({
    emailId: 'email-1', submission: { id: 'submission-1', status: 'queued', recipients: [{ address: 'unsubscribe@other.test', status: 'queued' }] },
  });
});

it.each([false, true])('checks eligibility before sending through PDS=%s', async pds => {
  Object.assign(jmapClient, { isPDSMail: pds });
  await expect(sendEmail(outgoing(), 'cached-team', 'sent')).resolves.toMatchObject({ emailSubmissionId: 'submission-1' });
  expect(secureFetch).toHaveBeenCalledWith(`${COMAIL_INBOX_URL}/webmail/native/inbox-summary`, expect.objectContaining({
    headers: expect.objectContaining({ Authorization: 'Basic local-fixture', 'X-Comail-Native-Session': 'local-session' }),
  }));
  expect(pds ? jmapClient.sendPrivateEmail : jmapClient.request).toHaveBeenCalledOnce();
});

it.each([false, true])('blocks a cached unsubscribe sender that becomes receive-only through PDS=%s', async pds => {
  Object.assign(jmapClient, { isPDSMail: pds });
  const data = summary(); data.addresses[1].canSend = false;
  vi.mocked(secureFetch).mockResolvedValue(Response.json(data));
  await expect(sendEmail(outgoing(), 'cached-team', 'sent')).rejects.toThrow('From address');
  expect(jmapClient.request).not.toHaveBeenCalled();
  expect(jmapClient.sendPrivateEmail).not.toHaveBeenCalled();
});

it.each(['removed', 'wrong-owner', 'invalid', 'offline', 'unauthorized'])('blocks sending when the summary is %s', async reason => {
  const data = summary();
  if (reason === 'removed') data.addresses.pop();
  if (reason === 'wrong-owner') data.did = 'did:plc:bob';
  if (reason === 'offline') vi.mocked(secureFetch).mockRejectedValue(new Error('offline'));
  else vi.mocked(secureFetch).mockResolvedValue(reason === 'unauthorized'
    ? Response.json({ error: 'unauthorized' }, { status: 401 })
    : Response.json(reason === 'invalid' ? {} : data));
  await expect(sendEmail(outgoing(), 'cached-team', 'sent')).rejects.toThrow();
  expect(jmapClient.request).not.toHaveBeenCalled();
  expect(jmapClient.sendPrivateEmail).not.toHaveBeenCalled();
});

it('checks every From address and an explicit envelope sender', async () => {
  for (const email of [
    { ...outgoing(), from: [] },
    { ...outgoing(), from: [...outgoing().from, { email: 'removed@custom.test' }] },
    { ...outgoing(), envelopeMailFrom: 'removed@custom.test' },
  ]) {
    await expect(sendEmail(email, 'cached-team', 'sent')).rejects.toThrow('From address');
  }
  expect(jmapClient.request).not.toHaveBeenCalled();
});

it('refreshes eligibility for every send', async () => {
  await sendEmail(outgoing(), 'cached-team', 'sent');
  const data = summary(); data.addresses[1].canSend = false;
  vi.mocked(secureFetch).mockResolvedValue(Response.json(data));
  await expect(sendEmail(outgoing(), 'cached-team', 'sent')).rejects.toThrow('From address');
  expect(jmapClient.request).toHaveBeenCalledOnce();
});

it('blocks an account switch while reading the summary', async () => {
  vi.mocked(secureFetch).mockImplementation(async () => {
    Object.assign(jmapClient, { accountId: 'acc-2' });
    return Response.json(summary());
  });
  await expect(sendEmail(outgoing(), 'cached-team', 'sent')).rejects.toThrow('account changed');
  expect(jmapClient.request).not.toHaveBeenCalled();
});

it.each([false, true])('keeps existing send behavior when the summary route returns 404 through PDS=%s', async pds => {
  Object.assign(jmapClient, { isPDSMail: pds });
  vi.mocked(secureFetch).mockResolvedValue(Response.json({ error: 'not_found' }, { status: 404 }));
  await expect(sendEmail(outgoing(), 'cached-team', 'sent')).resolves.toMatchObject({ emailSubmissionId: 'submission-1' });
});

it('keeps JMAP sending without Comail account services', async () => {
  Object.assign(jmapClient, { comailAccount: null });
  await expect(sendEmail(outgoing(), 'cached-team', 'sent')).resolves.toMatchObject({ emailSubmissionId: 'submission-1' });
  expect(secureFetch).not.toHaveBeenCalled();
});

it('blocks a read receipt from a cached receive-only sender before uploading it', async () => {
  const data = summary(); data.addresses[1].canSend = false;
  vi.mocked(secureFetch).mockResolvedValue(Response.json(data));
  vi.mocked(uploadBytes).mockResolvedValue({ blobId: 'blob-1', size: 1, type: 'message/rfc822' });
  vi.mocked(jmapClient.request)
    .mockResolvedValueOnce({ methodResponses: [['Email/import', { created: { 'import-0': { id: 'receipt-1' } } }, '0']] })
    .mockResolvedValueOnce({ methodResponses: [['EmailSubmission/set', { created: { mdn: { id: 'submission-1' } } }, '0']] });
  await expect(sendReadReceipt({
    fromEmail: 'team@custom.test', to: 'sender@other.test', identityId: 'cached-team', sentMailboxId: 'sent',
  })).rejects.toThrow('From address');
  expect(uploadBytes).not.toHaveBeenCalled();
  expect(jmapClient.request).not.toHaveBeenCalled();
});
