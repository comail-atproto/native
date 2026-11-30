import { expect, it, vi } from 'vitest';
vi.mock('../jmap-client', () => ({
  jmapClient: {
    comailAccount: {
      did: 'did:plc:owner',
      inboxUrl: 'https://inbox.comail.at',
      groupwareEnabled: false,
      sessionToken: 'synthetic-native-session',
    },
  },
}));
vi.mock('../comail', () => ({ comailFetch: vi.fn() }));
import { comailFetch } from '../comail';
import {
  decideComailAccessRequest,
  listComailAccessRequests,
} from '../comail-account';

it('keeps the authoritative device label and number match in access requests', async () => {
  vi.mocked(comailFetch).mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        authoritative: true,
        accessRequests: [
          {
            id: 12,
            clientName: 'Desktop',
            deviceLabel: 'Laptop',
            numberMatch: '42',
            scopes: ['mail:read'],
            status: 'pending',
            expiresAt: '2099-01-01T00:00:00Z',
            authoritative: true,
          },
        ],
      }),
    ),
  );
  const rows = await listComailAccessRequests();
  expect(rows[0].numberMatch).toBe('42');
});

it('uses Inbox decision values and converges when a request was already decided elsewhere', async () => {
  vi.mocked(comailFetch).mockResolvedValueOnce(
    new Response('{"id":12,"authoritative":true,"status":"denied"}'),
  );
  await expect(decideComailAccessRequest(12, 'deny')).resolves.toBeUndefined();
  expect(
    JSON.parse(String(vi.mocked(comailFetch).mock.calls.at(-1)![2]?.body))
      .decision,
  ).toBe('denied');
});

it('validates the inbox summary and makes unknown address kinds unavailable', async () => {
  const { getComailInboxSummary } = await import('../comail-account');
  const summary = {
    did: 'did:plc:owner',
    plan: { address: 'me@example.test', plan: 'free', domainLimit: 0, status: 'free' },
    limits: { aliasesPerDomain: 25 }, usage: { domains: 0, addresses: 1 }, domains: [],
    addresses: [{ address: 'me@example.test', displayName: '', kind: 'future', canReceive: true, canSend: true }],
    defaultFrom: 'me@example.test',
  };
  vi.mocked(comailFetch).mockResolvedValueOnce(new Response(JSON.stringify(summary)));
  const result = await getComailInboxSummary();
  expect(result?.addresses[0]).toMatchObject({ kind: 'unavailable', canSend: false, canReceive: false });
  vi.mocked(comailFetch).mockResolvedValueOnce(new Response(JSON.stringify({ ...summary, did: 'did:plc:other' })));
  await expect(getComailInboxSummary()).rejects.toThrow();
  vi.mocked(comailFetch).mockResolvedValueOnce(new Response(JSON.stringify({ ...summary, addresses: [{}] })));
  await expect(getComailInboxSummary()).rejects.toThrow();
});

it('hides the summary on older servers and rejects an account switch', async () => {
  const { getComailInboxSummary } = await import('../comail-account');
  const { jmapClient } = await import('../jmap-client');
  vi.mocked(comailFetch).mockRejectedValueOnce(Object.assign(new Error('not found'), { status: 404 }));
  await expect(getComailInboxSummary()).resolves.toBeNull();
  const account = jmapClient.comailAccount;
  vi.mocked(comailFetch).mockImplementationOnce(async () => {
    Object.defineProperty(jmapClient, 'comailAccount', { value: { ...account, did: 'did:plc:other' }, configurable: true });
    return new Response('{}');
  });
  try {
    await expect(getComailInboxSummary()).rejects.toThrow('active account changed');
  } finally {
    Object.defineProperty(jmapClient, 'comailAccount', { value: account, configurable: true });
  }
});

const inboxSummary = () => ({
  did: 'did:plc:owner',
  plan: { address: 'me@example.test', plan: 'pro', status: 'active', domainLimit: 1,
    periodEnd: '2030-01-01T00:00:00Z', graceEnd: '2030-01-31T00:00:00Z' },
  limits: { aliasesPerDomain: 25 }, usage: { domains: 1, addresses: 1 },
  domains: [{ domain: 'custom.test', state: 'pending', ownership: 'pending',
    sending: { status: 'pending' }, catchAll: false, canReceive: false, canSend: false, aliasCount: 0 }],
  addresses: [{ address: 'me@example.test', displayName: '', kind: 'primary', canReceive: true, canSend: false }],
  defaultFrom: 'me@example.test',
});

it('reads free and paid plans, pending domains and disabled sending without enabling offers', async () => {
  const { getComailInboxSummary } = await import('../comail-account');
  vi.mocked(comailFetch).mockResolvedValueOnce(new Response(JSON.stringify(inboxSummary())));
  const result = await getComailInboxSummary();
  expect(result?.domains[0]).toMatchObject({ state: 'pending', mx: 'unavailable', sending: 'pending' });
  expect(result?.addresses[0].canSend).toBe(false);
  expect(comailFetch).toHaveBeenLastCalledWith(expect.anything(), '/inbox-summary', undefined);
});

it('validates domain fields and fails closed for unknown readiness values', async () => {
  const { getComailInboxSummary } = await import('../comail-account');
  for (const change of [
    { catchAll: 'yes' }, { canSend: 1 }, { aliasCount: -1 },
    { mx: { status: 'matched', host: 3, priority: 10 } },
    { sending: { status: 'available', records: [{ kind: 'TXT', name: 'x', value: 'v', status: 3 }] } },
  ]) {
    const data = inboxSummary();
    Object.assign(data.domains[0], change);
    vi.mocked(comailFetch).mockResolvedValueOnce(new Response(JSON.stringify(data)));
    await expect(getComailInboxSummary()).rejects.toThrow('Invalid');
  }
  const data = inboxSummary();
  Object.assign(data.domains[0], { state: 'future', ownership: 'future', mx: { host: '', priority: 0, status: 'future' }, sending: { status: 'future' } });
  vi.mocked(comailFetch).mockResolvedValueOnce(new Response(JSON.stringify(data)));
  expect((await getComailInboxSummary())?.domains[0]).toMatchObject({ state: 'unavailable', ownership: 'unavailable', mx: 'unavailable', sending: 'unavailable' });
});

it('rejects malformed counts, periods, address flags and duplicate addresses', async () => {
  const { getComailInboxSummary } = await import('../comail-account');
  for (const mutate of [
    (data: ReturnType<typeof inboxSummary>) => { data.usage.domains = -1; },
    (data: ReturnType<typeof inboxSummary>) => { data.plan.periodEnd = 'bad date'; },
    (data: ReturnType<typeof inboxSummary>) => { Object.assign(data.addresses[0], { canSend: 'true' }); },
    (data: ReturnType<typeof inboxSummary>) => { data.addresses.push({ ...data.addresses[0] }); },
    (data: ReturnType<typeof inboxSummary>) => { data.addresses[0].address = 'bad\r\nFrom: other@example.test'; },
  ]) {
    const data = inboxSummary();
    mutate(data);
    vi.mocked(comailFetch).mockResolvedValueOnce(new Response(JSON.stringify(data)));
    await expect(getComailInboxSummary()).rejects.toThrow('Invalid');
  }
});
