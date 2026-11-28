import { fromByteArray } from 'base64-js';

// Adapted from Comail Bulwark's lib/mail-import/pst/mime.ts for native Sent copies.

interface MailAddress { name?: string; email: string }
interface MimeAttachment { filename: string; mimeType: string; contentId?: string; data: Uint8Array }
interface MimeMail {
  subject: string; from?: MailAddress; to: MailAddress[]; cc: MailAddress[]; bcc: MailAddress[];
  date?: Date; messageId?: string; text?: string; html?: string; attachments: MimeAttachment[];
}
interface Part { headers: string[]; body: string }

const CRLF = '\r\n';
const encoder = new TextEncoder();
const PRINTABLE = /^[\x20-\x7e]*$/;

function base64Lines(bytes: Uint8Array): string {
  const value = fromByteArray(bytes);
  const lines: string[] = [];
  for (let i = 0; i < value.length; i += 76) lines.push(value.slice(i, i + 76));
  return lines.join(CRLF);
}

function encodeHeaderText(text: string): string {
  const clean = text.replace(/[\r\n]+/g, ' ');
  if (PRINTABLE.test(clean)) return clean;
  const words: string[] = [];
  let chunk = '';
  for (const char of clean) {
    if (encoder.encode(chunk + char).length > 45) {
      words.push(chunk);
      chunk = '';
    }
    chunk += char;
  }
  if (chunk) words.push(chunk);
  return words.map(word => `=?UTF-8?B?${fromByteArray(encoder.encode(word))}?=`).join(`${CRLF} `);
}

function formatAddress(address: MailAddress): string {
  const name = (address.name ?? '').trim().replace(/^['"]+|['"]+$/g, '');
  if (!name || name.toLowerCase() === address.email.toLowerCase()) return `<${address.email}>`;
  if (PRINTABLE.test(name)) return `"${name.replace(/(["\\])/g, '\\$1')}" <${address.email}>`;
  return `${encodeHeaderText(name)} <${address.email}>`;
}

function fileParams(name: string): string {
  const safe = name.replace(/[\r\n"\\]/g, '_');
  if (PRINTABLE.test(safe)) return `; name="${safe}"`;
  const percent = Array.from(encoder.encode(safe), byte =>
    /[A-Za-z0-9!#$&+.^_`|~-]/.test(String.fromCharCode(byte))
      ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`).join('');
  return `; name="${encodeHeaderText(safe).replace(/\r\n /g, ' ')}"; name*=UTF-8''${percent}`;
}

function leaf(contentType: string, data: Uint8Array, extra: string[] = []): Part {
  return { headers: [`Content-Type: ${contentType}`, 'Content-Transfer-Encoding: base64', ...extra], body: base64Lines(data) };
}

function textPart(text: string, subtype: 'plain' | 'html'): Part {
  return leaf(`text/${subtype}; charset=utf-8`, encoder.encode(text.replace(/\r?\n/g, CRLF)));
}

function messageId(value?: string): string | undefined {
  const id = (value ?? '').replace(/[\r\n]/g, '').trim().replace(/^<|>$/g, '');
  return /^[^<>\s]+$/.test(id) ? `<${id}>` : undefined;
}

function rfc5322Date(date: Date): string {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${days[date.getUTCDay()]}, ${date.getUTCDate()} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()} `
    + `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} +0000`;
}

export function buildMime(mail: MimeMail): Uint8Array {
  const seed = Math.random().toString(36).slice(2, 12);
  let next = 0;
  const multipart = (subtype: string, parts: Part[]): Part => {
    const boundary = `=_comail_${seed}_${next++}`;
    return { headers: [`Content-Type: multipart/${subtype};${CRLF} boundary="${boundary}"`],
      body: parts.map(part => `--${boundary}${CRLF}${part.headers.join(CRLF)}${CRLF}${CRLF}${part.body}${CRLF}`).join('') + `--${boundary}--` };
  };

  const html = mail.html?.trim() ? mail.html : undefined;
  const text = mail.text ?? '';
  let body: Part = html && text.trim() ? multipart('alternative', [textPart(text, 'plain'), textPart(html, 'html')])
    : html ? textPart(html, 'html') : textPart(text, 'plain');
  const inline = mail.attachments.filter(attachment => attachment.contentId && html?.includes(`cid:${attachment.contentId}`));
  const attached = mail.attachments.filter(attachment => !inline.includes(attachment));
  if (inline.length) body = multipart('related', [body, ...inline.map(attachment => leaf(
    `${attachment.mimeType}${fileParams(attachment.filename)}`, attachment.data,
    [`Content-ID: <${attachment.contentId!.replace(/[<>\s]/g, '')}>`,
      `Content-Disposition: inline${fileParams(attachment.filename).replace(/; name/g, '; filename')}`],
  ))]);
  if (attached.length) body = multipart('mixed', [body, ...attached.map(attachment => leaf(
    `${attachment.mimeType}${fileParams(attachment.filename)}`, attachment.data,
    [`Content-Disposition: attachment${fileParams(attachment.filename).replace(/; name/g, '; filename')}`],
  ))]);

  const addresses = (items: MailAddress[]) => items.map(formatAddress).join(`,${CRLF} `);
  const headers: string[] = [];
  if (mail.date) headers.push(`Date: ${rfc5322Date(mail.date)}`);
  if (mail.from) headers.push(`From: ${formatAddress(mail.from)}`);
  if (mail.to.length) headers.push(`To: ${addresses(mail.to)}`);
  if (mail.cc.length) headers.push(`Cc: ${addresses(mail.cc)}`);
  if (mail.bcc.length) headers.push(`Bcc: ${addresses(mail.bcc)}`);
  headers.push(`Subject: ${encodeHeaderText(mail.subject)}`);
  const id = messageId(mail.messageId);
  if (id) headers.push(`Message-ID: ${id}`);
  headers.push('MIME-Version: 1.0', ...body.headers);
  return encoder.encode(`${headers.join(CRLF)}${CRLF}${CRLF}${body.body}${CRLF}`);
}
