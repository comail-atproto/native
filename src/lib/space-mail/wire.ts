export const MAX_MAIL_BYTES = 10 * 1024 * 1024;
export interface MailBootstrap {
  did: string; mailbox: string; identities: string[];
  capabilities: { messageCreate: boolean; draftReplace: boolean; messageRead: boolean; inventory: boolean; submission: boolean; nativeSubmission?: boolean; parsedMessageRead?: boolean; maxDelayedSendSeconds?: number; submissionReauthorizationRequired?: boolean };
}
export interface MailSubmissionInventory {
  snapshotId: string; total: number; entries: {
    id: string; operationId: string; status: string; logicalMessageId: string; fingerprint: string; sender: string;
    recipients: { address: string; status: string }[]; notBefore: number; dsnNotify: string[];
  }[]; nextAfter?: string;
}
export function isMailBootstrap(value: unknown, did: string, mailbox: string): value is MailBootstrap {
  if (!object(value) || value.did !== did || value.mailbox !== mailbox || !strings(value.identities)
    || !(value.identities as string[]).includes(mailbox) || !object(value.capabilities)) return false;
  const capabilities = value.capabilities as Record<string, unknown>;
  return ['messageCreate', 'draftReplace', 'messageRead', 'inventory', 'submission']
    .every(key => typeof capabilities[key] === 'boolean')
    && (capabilities.parsedMessageRead === undefined || typeof capabilities.parsedMessageRead === 'boolean')
    && (capabilities.nativeSubmission === undefined || typeof capabilities.nativeSubmission === 'boolean')
    && (capabilities.submissionReauthorizationRequired === undefined || typeof capabilities.submissionReauthorizationRequired === 'boolean')
    && (capabilities.maxDelayedSendSeconds === undefined || Number.isSafeInteger(capabilities.maxDelayedSendSeconds) && (capabilities.maxDelayedSendSeconds as number) > 0);
}
export interface MailState {
  logicalMessageId: string; snapshotId: string; version: string;
  mailboxIds: string[]; keywords: string[]; deletePending: boolean; tombstone: boolean;
  heads: string[]; headsDigest: string; stateDigest: string; height: number; revisionCount: number;
}
export interface ParsedAttachmentSelector { index: number; offset: number; length: number }
export interface SelectedMail {
  snapshotId: string; state: MailState; deliveredAt?: string;
  message: { uri: string; rkey: string; fingerprint: string; logicalMessageId: string; sourceKey?: string; sha256: string; size: number; raw: string };
  folders: unknown[];
  parsed?: ParsedMail; parsedError?: 'invalid_mime'; parsedAttachment?: ParsedAttachmentSelector;
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(v => typeof v === 'string');

export interface MailFolder {
  folderId: string; snapshotId: string; name: string; role?: string; tombstone: boolean;
  heads: string[]; headsDigest: string; stateDigest: string; height: number; revisionCount: number;
}
export type MailMetadata = Omit<SelectedMail['message'], 'raw'>;
export interface MailInventory {
  snapshotId: string; folders: MailFolder[]; entries: { message: MailMetadata; state: MailState; deliveredAt?: string }[];
  total: number; nextAfter?: string;
}

export interface ParsedMail {
  subject: string; sentAt?: string;
  messageId: string[]; inReplyTo: string[]; references: string[];
  from: { email: string; name?: string }[]; to: { email: string; name?: string }[];
  cc: { email: string; name?: string }[]; bcc: { email: string; name?: string }[]; replyTo: { email: string; name?: string }[];
  headers: { name: string; value: string }[]; text?: string; html?: string;
  attachments: { name?: string; type: string; cid?: string; disposition: 'inline' | 'attachment'; content: string; size: number; embedded?: ParsedMail; embeddedError?: 'invalid_mime' }[];
}
const base64Size = (value: unknown): number => typeof value === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(value) && value.length % 4 === 0
  ? value.length / 4 * 3 - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0) : -1;
function isParsedMailPart(value: unknown): value is ParsedMail {
  return object(value) && typeof value.subject === 'string'
    && (value.sentAt === undefined || typeof value.sentAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value.sentAt) && Number.isFinite(Date.parse(value.sentAt)))
    && ['messageId', 'inReplyTo', 'references'].every(key => strings(value[key]))
    && ['from', 'to', 'cc', 'bcc', 'replyTo'].every(key => Array.isArray(value[key]) && value[key].every((address: unknown) => object(address)
      && typeof address.email === 'string' && (address.name === undefined || typeof address.name === 'string')))
    && Array.isArray(value.headers) && value.headers.every((header: unknown) => object(header) && typeof header.name === 'string' && typeof header.value === 'string')
    && (value.text === undefined || typeof value.text === 'string') && (value.html === undefined || typeof value.html === 'string')
    && Array.isArray(value.attachments) && value.attachments.every((part: unknown) => object(part) && typeof part.type === 'string'
      && (part.name === undefined || typeof part.name === 'string') && (part.cid === undefined || typeof part.cid === 'string')
      && (part.embeddedError === undefined || part.embeddedError === 'invalid_mime')
      && !(part.embedded !== undefined && part.embeddedError !== undefined)
      && (part.disposition === 'inline' || part.disposition === 'attachment') && Number.isSafeInteger(part.size) && (part.size as number) >= 0
      && (part.size as number) <= MAX_MAIL_BYTES && base64Size(part.content) === part.size);
}
export function isSelectedMail(value: unknown, did: string, state: Pick<MailState, 'logicalMessageId' | 'version'>): value is SelectedMail {
  if (!object(value) || !object(value.message) || !object(value.state) || !Array.isArray(value.folders)) return false;
  const message = value.message;
  return strings(value.state.mailboxIds) && strings(value.state.keywords)
    && value.state.tombstone === false && value.state.deletePending === false
    && value.state.logicalMessageId === state.logicalMessageId && value.state.version === state.version
    && message.logicalMessageId === state.logicalMessageId && message.fingerprint === state.version
    && value.state.snapshotId === value.snapshotId && typeof message.rkey === 'string' && typeof message.uri === 'string'
    && message.uri.startsWith('at://') && message.uri.endsWith(`/${did}/email.atmos.message/${message.rkey}`)
    && Number.isSafeInteger(message.size) && (message.size as number) > 0 && (message.size as number) <= MAX_MAIL_BYTES
    && base64Size(message.raw) === message.size;
}

export function isParsedMail(value: unknown): value is ParsedMail {
  const pending: unknown[] = [value];
  const seen = new Set<unknown>();
  while (pending.length) {
    const part = pending.pop();
    if (seen.has(part) || !isParsedMailPart(part)) return false;
    seen.add(part);
    for (const attachment of part.attachments) if (attachment.embedded !== undefined) pending.push(attachment.embedded);
  }
  return true;
}
