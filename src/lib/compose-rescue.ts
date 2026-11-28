import AsyncStorage from '@react-native-async-storage/async-storage';
import type { OutgoingEmail } from '../api/email';
import { isAuthError, isTransientNetworkError } from './network-error';

// Keep failed drafts per login;
// recovery saves to Drafts and never submits a message for delivery.
const KEY_PREFIX = 'compose-rescue:v1:';
export interface RescuedDraft {
  id: string;
  savedAt: number;
  outgoing: OutgoingEmail;
  draftsMailboxId: string;
  previousDraftId?: string;
  jmapAccountId?: string;
}

export class DraftKeptOnDeviceError extends Error {
  constructor() {
    super('Draft saved on this device');
    this.name = 'DraftKeptOnDeviceError';
  }
}

const queues = new Map<string, Promise<unknown>>();
function serial<T>(accountId: string, action: () => Promise<T>): Promise<T> {
  const run = (queues.get(accountId) ?? Promise.resolve()).catch(() => undefined).then(action);
  queues.set(accountId, run);
  const clean = () => { if (queues.get(accountId) === run) queues.delete(accountId); };
  void run.then(clean, clean);
  return run;
}

async function read(accountId: string): Promise<RescuedDraft[]> {
  const raw = await AsyncStorage.getItem(KEY_PREFIX + accountId);
  const drafts: unknown = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(drafts)) throw new Error('Saved draft recovery data is invalid');
  return drafts as RescuedDraft[];
}

async function write(accountId: string, drafts: RescuedDraft[]): Promise<void> {
  if (drafts.length) await AsyncStorage.setItem(KEY_PREFIX + accountId, JSON.stringify(drafts));
  else await AsyncStorage.removeItem(KEY_PREFIX + accountId);
}

export function rescuedDrafts(accountId: string): Promise<RescuedDraft[]> {
  return serial(accountId, () => read(accountId));
}

export function rescueDraft(accountId: string, draft: RescuedDraft): Promise<void> {
  return serial(accountId, async () => {
    const drafts = (await read(accountId)).filter(d => d.id !== draft.id);
    await write(accountId, [...drafts, draft]);
  });
}

export function forgetRescuedDraft(accountId: string, id: string): Promise<void> {
  return serial(accountId, async () => {
    const drafts = await read(accountId);
    await write(accountId, drafts.filter(d => d.id !== id));
  });
}

export function clearRescuedDrafts(accountId: string): Promise<void> {
  return serial(accountId, () => AsyncStorage.removeItem(KEY_PREFIX + accountId));
}

export async function saveDraftWithRecovery<T>(
  accountId: string, draft: RescuedDraft, save: () => Promise<T>, canRecover: () => boolean = () => true,
): Promise<T> {
  let saved: T;
  try {
    saved = await save();
  } catch (error) {
    if (canRecover() && (isAuthError(error) || isTransientNetworkError(error))) {
      await rescueDraft(accountId, draft);
      throw new DraftKeptOnDeviceError();
    }
    throw error;
  }
  await forgetRescuedDraft(accountId, draft.id);
  return saved;
}

const openComposers = new Set<string>();
export function composerOpened(id: string): void { openComposers.add(id); }
export function composerClosed(id: string): void { openComposers.delete(id); }

const flushing = new Set<string>();
export async function flushRescuedDrafts(accountId: string, deps: {
  save: (draft: RescuedDraft) => Promise<unknown>;
  isCurrent: () => boolean;
}): Promise<number> {
  if (flushing.has(accountId)) return 0;
  flushing.add(accountId);
  let saved = 0;
  try {
    for (const draft of await rescuedDrafts(accountId)) {
      if (!deps.isCurrent()) break;
      if (openComposers.has(draft.id)) continue;
      try {
        await deps.save(draft);
        await forgetRescuedDraft(accountId, draft.id);
        saved += 1;
      } catch {
        // Retain the draft for the next connection/resume attempt.
      }
    }
  } finally {
    flushing.delete(accountId);
  }
  return saved;
}
