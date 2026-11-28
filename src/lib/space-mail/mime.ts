import { toByteArray } from 'base64-js';
import type { Attachment, BodyPart, Email } from '../../api/types';
import type { MailState, ParsedMail } from './wire';

export interface MailPartBytes { bytes: Uint8Array<ArrayBuffer>; type: string }

export function formatPrivateMail(raw: Uint8Array, state: MailState, parsed: ParsedMail, deliveredAt?: string, prefix = `space-mail:${state.logicalMessageId}:${state.version}`): { email: Email; blobs: Map<string, MailPartBytes> } {
  const bytes = Uint8Array.from(raw);
  const blobs = new Map<string, MailPartBytes>([[prefix, { bytes, type: 'message/rfc822' }]]);
  const bodyValues: NonNullable<Email['bodyValues']> = {};
  const bodyPart = (id: string, value: string | undefined, type: string): BodyPart[] => {
    if (value === undefined) return [];
    const bytes = new TextEncoder().encode(value);
    const blobId = `${prefix}:${id}`;
    blobs.set(blobId, { bytes, type });
    bodyValues[id] = { value, isEncodingProblem: false, isTruncated: false };
    return [{ partId: id, blobId, size: bytes.byteLength, type }];
  };
  const textBody = bodyPart('text', parsed.text, 'text/plain');
  const htmlBody = bodyPart('html', parsed.html, 'text/html');
  const attachments: Attachment[] = parsed.attachments.map((attachment, index) => {
    const data = Uint8Array.from(toByteArray(attachment.content));
    const blobId = `${prefix}:attachment-${index}`;
    blobs.set(blobId, { bytes: data, type: attachment.type });
    return { blobId, size: data.byteLength, name: attachment.name, type: attachment.type,
      cid: attachment.cid, disposition: attachment.disposition, embedded: attachment.embedded, embeddedError: attachment.embeddedError };
  });
  const inReplyTo = parsed.inReplyTo;
  const references = parsed.references;
  const email: Email = {
    id: state.logicalMessageId, threadId: references[0] ?? inReplyTo[0] ?? parsed.messageId[0] ?? state.logicalMessageId,
    blobId: prefix, size: raw.byteLength, mailboxIds: Object.fromEntries(state.mailboxIds.map(id => [id, true])),
    keywords: Object.fromEntries(state.keywords.map(key => [key, true])), receivedAt: deliveredAt ?? '', sentAt: parsed.sentAt,
    from: parsed.from, to: parsed.to, cc: parsed.cc, bcc: parsed.bcc, replyTo: parsed.replyTo,
    subject: parsed.subject, messageId: parsed.messageId, inReplyTo, references,
    headers: parsed.headers,
    preview: (parsed.text ?? '').replace(/\s+/g, ' ').slice(0, 256), textBody, htmlBody, bodyValues, attachments,
    hasAttachment: attachments.some(part => part.disposition !== 'inline'),
  };
  return { email, blobs };
}
