import { beforeEach, expect, it, vi } from 'vitest';
const observed = vi.hoisted(() => ({ updates: [] as unknown[] }));
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  const hooks = { useState: <T,>(value: T) => [value, (next: unknown) => observed.updates.push(next)],
    useMemo: <T,>(read: () => T) => read(), useEffect: (effect: () => unknown) => { effect(); } };
  return { ...actual, ...hooks, default: { ...actual, ...hooks } };
});
vi.mock('../../../api/email', () => ({ parseEmailBlob: vi.fn() }));
vi.mock('../../../lib/email-export', () => ({ fetchBlobBytes: vi.fn(), bytesToBase64: (value: Uint8Array) => Buffer.from(value).toString('base64') }));
import { fetchBlobBytes } from '../../../lib/email-export';
import { useBodyOverride } from '../use-body-override';
import type { Email } from '../../../api/types';
const view = { subject: 'Café', messageId: [], inReplyTo: [], references: [], from: [], to: [], cc: [], bcc: [], replyTo: [], headers: [],
  text: 'Café déjà vu.', html: '<p>Café<img src="cid:picture"></p>', attachments: [
    { name: 'picture.png', type: 'image/png', cid: 'picture', disposition: 'inline' as const, content: 'iVBORw0KGgo=', size: 8 },
    { name: 'binary.bin', type: 'application/octet-stream', disposition: 'attachment' as const, content: 'AAF/gP8=', size: 5 },
  ] };
beforeEach(() => { observed.updates = []; vi.resetAllMocks(); vi.mocked(fetchBlobBytes).mockRejectedValue(new Error('A cached projection must not be downloaded or parsed again')); });
it('renders a cached embedded view offline without MIME parsing or another body fetch', async () => {
  const attachment = { blobId: 'space-mail:mail-1:version-1:attachment-0', name: 'forward.eml', type: 'message/rfc822', size: 100, embedded: view };
  const email: Email = { id: 'mail-1', threadId: 'mail-1', mailboxIds: { inbox: true }, keywords: {}, size: 100, receivedAt: '', hasAttachment: true, attachments: [attachment] };
  useBodyOverride(email);
  await vi.waitFor(() => expect(observed.updates.at(-1)).toMatchObject({ override: { text: 'Café déjà vu.', html: expect.stringContaining('data:image/png;base64,iVBORw0KGgo=') },
    extracted: [{ name: 'binary.bin', type: 'application/octet-stream', size: 5, bytes: Uint8Array.from([0, 1, 127, 128, 255]) }], loading: false }));
  expect(fetchBlobBytes).not.toHaveBeenCalled();
});
