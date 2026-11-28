import { expect, it } from 'vitest';
import PostalMime from 'postal-mime';
import { buildMime } from '../mime-build';

it('keeps Bcc, Unicode headers, and attachment bytes in the saved Sent message', async () => {
  const bytes = Uint8Array.from([0, 1, 2, 127, 128, 255]);
  const raw = buildMime({ from: { email: 'sender@example.test', name: 'Renée' }, to: [{ email: 'to@example.test' }], cc: [],
    bcc: [{ email: 'hidden@example.test' }], subject: 'Résumé', text: 'Plain body', html: '<p>HTML body</p>',
    attachments: [{ filename: 'résumé.bin', mimeType: 'application/octet-stream', data: bytes }],
    date: new Date('2026-11-10T12:00:00Z'), messageId: 'saved@example.test' });
  const parsed = await PostalMime.parse(raw);
  expect(parsed.bcc?.[0].address).toBe('hidden@example.test');
  expect(parsed.subject).toBe('Résumé');
  expect(parsed.text).toContain('Plain body');
  expect(parsed.html).toContain('HTML body');
  expect(parsed.attachments[0].filename).toBe('résumé.bin');
  const content = parsed.attachments[0].content;
  if (typeof content === 'string') throw new Error('Attachment was decoded as text');
  expect(new Uint8Array(content)).toEqual(bytes);
});
