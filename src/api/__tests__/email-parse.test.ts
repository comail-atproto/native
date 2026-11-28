import { beforeEach, expect, it, vi } from 'vitest';
const context = vi.hoisted(() => ({ credentials: {}, accountId: 'owner' }));
vi.mock('../jmap-client', () => ({ jmapClient: { accountId: 'owner', request: vi.fn(), snapshot: () => ({ ...context }) } }));
import { jmapClient } from '../jmap-client';
import { parseEmailBlob } from '../email';
const request = vi.mocked(jmapClient.request);
beforeEach(() => { context.credentials = {}; vi.resetAllMocks(); });
it('uses stock Email/parse for an existing blob without importing or uploading a message', async () => {
  const parsed = { subject: 'Forward', textBody: [{ partId: 'text', type: 'text/plain' }], bodyValues: { text: { value: 'Café' } }, attachments: [] };
  request.mockResolvedValue({ methodResponses: [['Email/parse', { accountId: 'shared', parsed: { source: parsed } }, 'parse']] });
  expect(await parseEmailBlob('source', 'shared')).toEqual(parsed);
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.calls[0][0]).toEqual([['Email/parse', { accountId: 'shared', blobIds: ['source'],
    properties: ['subject', 'from', 'sentAt', 'textBody', 'htmlBody', 'bodyValues', 'attachments'], fetchAllBodyValues: true }, 'parse']]);
});
it('reports an unparseable blob without fabricating body contents', async () => {
  request.mockResolvedValue({ methodResponses: [['Email/parse', { accountId: 'owner', parsed: null, notParsable: ['source'] }, 'parse']] });
  await expect(parseEmailBlob('source')).rejects.toThrow('cannot be displayed');
});
it('rejects a result from a changed account context', async () => {
  request.mockImplementation(async () => { context.credentials = {}; return { methodResponses: [['Email/parse', { accountId: 'owner', parsed: { source: { subject: 'Other' } } }, 'parse']] }; });
  await expect(parseEmailBlob('source')).rejects.toThrow('active account changed');
});
