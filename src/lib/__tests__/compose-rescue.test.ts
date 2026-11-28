import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  clearRescuedDrafts, composerClosed, composerOpened, flushRescuedDrafts,
  rescueDraft, rescuedDrafts, saveDraftWithRecovery, DraftKeptOnDeviceError, type RescuedDraft,
} from '../compose-rescue';

const draft: RescuedDraft = {
  id: 'composer', savedAt: 1, draftsMailboxId: 'drafts', previousDraftId: 'old-version',
  outgoing: { from: [{ email: 'alice@example.org' }], to: [], subject: 'Unsaved text', textBody: 'Keep this text' },
};
beforeEach(async () => {
  vi.clearAllMocks();
  await AsyncStorage.clear();
  composerClosed('composer');
});

describe('draft recovery', () => {
  it('keeps a failed save durably and recovers it after a module reload', async () => {
    const failure = Object.assign(new Error('Session expired'), { name: 'AuthenticationError' });
    await expect(saveDraftWithRecovery('alice', draft, async () => { throw failure; }))
      .rejects.toBeInstanceOf(DraftKeptOnDeviceError);
    vi.resetModules();
    const reopened = await import('../compose-rescue');
    expect(await reopened.rescuedDrafts('alice')).toEqual([draft]);
    expect(await reopened.rescuedDrafts('bob')).toEqual([]);
  });

  it('keeps only the latest version and drops it after a successful save', async () => {
    await rescueDraft('alice', draft);
    await rescueDraft('alice', { ...draft, savedAt: 2 });
    expect(await rescuedDrafts('alice')).toHaveLength(1);
    const saved = { id: 'new-version', attachments: [] };
    await expect(saveDraftWithRecovery('alice', draft, async () => saved)).resolves.toBe(saved);
    expect(await rescuedDrafts('alice')).toEqual([]);
  });

  it('does not claim recovery when device storage fails', async () => {
    vi.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('Disk full'));
    await expect(saveDraftWithRecovery('alice', draft, async () => {
      throw Object.assign(new Error('Network request failed'), { name: 'NetworkError' });
    })).rejects.toThrow('Disk full');
    expect(await rescuedDrafts('alice')).toEqual([]);
  });

  it('does not treat rejected input as a connection failure', async () => {
    await expect(saveDraftWithRecovery('alice', draft, async () => { throw new Error('Invalid recipient'); }))
      .rejects.toThrow('Invalid recipient');
    expect(await rescuedDrafts('alice')).toEqual([]);
  });

  it('does not recreate a discarded or signed-out draft after a late save failure', async () => {
    let fail!: (error: Error) => void;
    let canRecover = true;
    const pending = saveDraftWithRecovery('alice', draft, () => new Promise((_, reject) => { fail = reject; }), () => canRecover);
    canRecover = false;
    await clearRescuedDrafts('alice');
    fail(Object.assign(new Error('Session expired'), { name: 'AuthenticationError' }));
    await expect(pending).rejects.toThrow('Session expired');
    expect(await rescuedDrafts('alice')).toEqual([]);
  });

  it('skips open composers and retries failed recovery without deleting the draft', async () => {
    await rescueDraft('alice', draft);
    const save = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({ id: 'new' });
    const deps = { save, isCurrent: () => true };
    composerOpened('composer');
    expect(await flushRescuedDrafts('alice', deps)).toBe(0);
    expect(save).not.toHaveBeenCalled();
    composerClosed('composer');
    expect(await flushRescuedDrafts('alice', deps)).toBe(0);
    expect(await rescuedDrafts('alice')).toEqual([draft]);
    expect(await flushRescuedDrafts('alice', deps)).toBe(1);
    expect(await rescuedDrafts('alice')).toEqual([]);
  });

  it('does not upload with another account, and clears only the signed-out account', async () => {
    await rescueDraft('alice', draft);
    await rescueDraft('bob', draft);
    const save = vi.fn();
    expect(await flushRescuedDrafts('alice', { save, isCurrent: () => false })).toBe(0);
    expect(save).not.toHaveBeenCalled();
    await clearRescuedDrafts('alice');
    expect(await rescuedDrafts('alice')).toEqual([]);
    expect(await rescuedDrafts('bob')).toEqual([draft]);
  });
});
