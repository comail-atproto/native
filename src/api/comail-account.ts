import { jmapClient } from './jmap-client';
import { comailFetch } from './comail';

export interface ComailAppPassword {
  id: string;
  label: string;
}
export interface ComailAccessRequest {
  id: number;
  clientName: string;
  deviceLabel: string;
  numberMatch: string;
  scopes: string[];
  expiresAt: string;
  status: string;
}

async function request(path: string, init?: RequestInit): Promise<unknown> {
  const identity = jmapClient.comailAccount;
  const response = await comailFetch(jmapClient, path, init);
  const value: unknown = await response.json();
  if (jmapClient.comailAccount !== identity)
    throw new Error('The active account changed. Reopen Account.');
  return value;
}

export async function getComailIdentity(): Promise<{
  did: string;
  groupware_enabled: boolean;
}> {
  const value = await request('/access-approvals/identity');
  if (
    !value ||
    typeof value !== 'object' ||
    !('did' in value) ||
    value.did !== jmapClient.comailAccount?.did ||
    !('groupware_enabled' in value) ||
    typeof value.groupware_enabled !== 'boolean'
  )
    throw new Error('Comail account identity could not be verified.');
  return value as { did: string; groupware_enabled: boolean };
}

export async function listComailAppPasswords(): Promise<ComailAppPassword[]> {
  const value = await request('/app-passwords');
  if (
    !Array.isArray(value) ||
    value.length > 100 ||
    value.some(
      (row) =>
        !row ||
        typeof row.id !== 'string' ||
        !/^[A-Za-z0-9_-]+$/.test(row.id) ||
        typeof row.label !== 'string',
    )
  )
    throw new Error('Invalid Comail mail-client response.');
  return value;
}

export async function createComailAppPassword(
  label: string,
): Promise<{ id: string; password: string }> {
  const value = await request('/app-passwords', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label: label.trim().slice(0, 64) }),
  });
  if (
    !value ||
    typeof value !== 'object' ||
    !('id' in value) ||
    typeof value.id !== 'string' ||
    !('password' in value) ||
    typeof value.password !== 'string' ||
    !value.password
  )
    throw new Error('Comail did not return a mail-client password.');
  return value as { id: string; password: string };
}

export async function revokeComailAppPassword(id: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]+$/.test(id))
    throw new Error('Invalid mail-client password ID.');
  const response = await comailFetch(jmapClient, `/app-passwords/${id}`, {
    method: 'DELETE',
  });
  if (response.status !== 200 && response.status !== 204)
    throw new Error('Comail did not confirm revocation.');
}

export async function listComailAccessRequests(): Promise<
  ComailAccessRequest[]
> {
  const value = await request('/access-approvals');
  if (
    !value ||
    typeof value !== 'object' ||
    !('authoritative' in value) ||
    value.authoritative !== true ||
    !('accessRequests' in value) ||
    !Array.isArray(value.accessRequests) ||
    value.accessRequests.length > 100 ||
    value.accessRequests.some(
      (row) =>
        !row ||
        row.authoritative !== true ||
        !Number.isSafeInteger(row.id) ||
        row.id <= 0 ||
        typeof row.clientName !== 'string' ||
        typeof row.deviceLabel !== 'string' ||
        typeof row.numberMatch !== 'string' ||
        typeof row.expiresAt !== 'string' ||
        !Number.isFinite(Date.parse(row.expiresAt)) ||
        row.status !== 'pending' ||
        !Array.isArray(row.scopes) ||
        row.scopes.some((scope: unknown) => typeof scope !== 'string'),
    )
  )
    throw new Error('Invalid Comail access requests.');
  return value.accessRequests;
}

export async function decideComailAccessRequest(
  id: number,
  decision: 'approve' | 'deny',
): Promise<void> {
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new Error('Invalid access request.');
  const value = await request(`/access-approvals/${id}/decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      decision: decision === 'approve' ? 'approved' : 'denied',
    }),
  });
  if (
    !value ||
    typeof value !== 'object' ||
    !('authoritative' in value) ||
    value.authoritative !== true ||
    !('id' in value) ||
    value.id !== id ||
    !('status' in value) ||
    !['approved', 'denied', 'expired'].includes(String(value.status))
  )
    throw new Error('Comail did not confirm the access decision.');
}

export interface ComailInboxSummary {
  did: string;
  plan: {
    address: string;
    plan: string;
    status: string;
    domainLimit: number;
    periodEnd?: string;
    graceEnd?: string;
  };
  limits: { aliasesPerDomain: number };
  usage: { domains: number; addresses: number };
  domains: {
    domain: string;
    state: string;
    ownership: string;
    mx: string;
    sending: string;
  }[];
  addresses: {
    address: string;
    displayName: string;
    kind: string;
    canReceive: boolean;
    canSend: boolean;
  }[];
  defaultFrom: string;
}

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const count = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const choice = (value: string, allowed: string[]) =>
  allowed.includes(value) ? value : 'unavailable';
const mailbox = (value: unknown): value is string =>
  typeof value === 'string' && /^[^\s<>@]+@[^\s<>@]+$/.test(value);
const date = (value: unknown) => value === undefined ||
  (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value)));

export async function getComailInboxSummary(): Promise<ComailInboxSummary | null> {
  const account = jmapClient.comailAccount;
  let value: unknown;
  try {
    value = await request('/inbox-summary');
  } catch (error) {
    if (object(error) && error.status === 404 && jmapClient.comailAccount === account) return null;
    throw error;
  }
  const invalid = () => new Error('Invalid Comail inbox summary.');
  if (
    !object(value) || !account || value.did !== account.did || !object(value.plan) ||
    !object(value.limits) || !object(value.usage) || !Array.isArray(value.domains) ||
    !Array.isArray(value.addresses) || value.domains.length > 1000 || value.addresses.length > 10000 ||
    !mailbox(value.defaultFrom)
  ) throw invalid();
  const p = value.plan;
  if (
    !mailbox(p.address) || typeof p.plan !== 'string' || typeof p.status !== 'string' ||
    !count(p.domainLimit) || !count(value.limits.aliasesPerDomain) || !count(value.usage.domains) ||
    !count(value.usage.addresses) || !date(p.periodEnd) || !date(p.graceEnd)
  ) throw invalid();
  const domains = value.domains.map((row: unknown) => {
    if (
      !object(row) || typeof row.domain !== 'string' || !row.domain || typeof row.state !== 'string' ||
      typeof row.catchAll !== 'boolean' || typeof row.canReceive !== 'boolean' ||
      typeof row.canSend !== 'boolean' || !count(row.aliasCount) ||
      typeof row.ownership !== 'string' || !object(row.sending) || typeof row.sending.status !== 'string' ||
      (row.mx !== undefined && (!object(row.mx) || typeof row.mx.status !== 'string' ||
        typeof row.mx.host !== 'string' || !count(row.mx.priority) || row.mx.priority > 65535)) ||
      (row.sending.records !== undefined && (!Array.isArray(row.sending.records) || row.sending.records.some((record: unknown) =>
        !object(record) || typeof record.kind !== 'string' || typeof record.name !== 'string' ||
        typeof record.value !== 'string' || (record.status !== undefined && typeof record.status !== 'string'))))
    ) throw invalid();
    return {
      domain: row.domain,
      state: choice(row.state, ['active', 'receive_only', 'retained', 'expired', 'no_plan', 'pending']),
      ownership: choice(row.ownership, ['verified', 'pending', 'unavailable']),
      mx: object(row.mx) ? choice(row.mx.status as string, ['matched', 'missing', 'different_provider', 'unavailable']) : 'unavailable',
      sending: choice(row.sending.status, ['available', 'pending', 'unavailable']),
    };
  });
  const seen = new Set<string>();
  const addresses = value.addresses.map((row: unknown) => {
    if (
      !object(row) || !mailbox(row.address) || typeof row.displayName !== 'string' ||
      typeof row.kind !== 'string' || typeof row.canReceive !== 'boolean' || typeof row.canSend !== 'boolean'
    ) throw invalid();
    const key = row.address.toLowerCase();
    if (seen.has(key)) throw invalid();
    seen.add(key);
    const kind = choice(row.kind, ['primary', 'alias', 'reserved']);
    return {
      address: row.address, displayName: row.displayName, kind,
      canReceive: kind !== 'unavailable' && row.canReceive,
      canSend: kind !== 'unavailable' && row.canSend,
    };
  });
  return {
    did: account.did,
    plan: {
      address: p.address, plan: choice(p.plan, ['free', 'pro', 'ultimate']),
      status: choice(p.status, ['free', 'active', 'grace', 'expired']), domainLimit: p.domainLimit,
      periodEnd: p.periodEnd as string | undefined, graceEnd: p.graceEnd as string | undefined,
    },
    limits: { aliasesPerDomain: value.limits.aliasesPerDomain },
    usage: { domains: value.usage.domains, addresses: value.usage.addresses },
    domains, addresses, defaultFrom: value.defaultFrom,
  };
}
