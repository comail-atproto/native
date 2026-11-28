import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';

const client = vi.hoisted(() => ({ isConnected: true, username: 'alice', serverUrl: 'https://inbox.example.org' }));
const save = vi.hoisted(() => vi.fn(async () => ({ id: 'recovered', attachments: [] })));
vi.mock('../../api/jmap-client', () => ({ jmapClient: client }));
vi.mock('../../api/email', () => ({
  saveDraftVersion: save, patchKeywordsForEmails: vi.fn(), setEmailMailboxes: vi.fn(),
  destroyEmails: vi.fn(), archiveEmails: vi.fn(),
}));
vi.mock('@react-native-community/netinfo', () => ({ default: {
  addEventListener: () => () => undefined, fetch: async () => ({ isConnected: true }),
} }));
vi.mock('../locale-store', () => ({ useLocaleStore: { getState: () => ({ t: (_: string, fallback: string) => fallback }) } }));
vi.mock('../toast-store', () => ({ toast: { info: vi.fn() } }));

import { generateAccountId } from '../../lib/account-utils';
import { rescueDraft, rescuedDrafts } from '../../lib/compose-rescue';
import { useOutboxStore } from '../outbox-store';
import { useNetworkStore } from '../network-store';

const accountId = generateAccountId('alice', 'https://inbox.example.org');
beforeEach(async () => {
  vi.clearAllMocks();
  await AsyncStorage.clear();
  client.username = 'alice';
  client.isConnected = true;
  useNetworkStore.setState({ online: true });
  await useOutboxStore.getState().setAccount(null);
  await useOutboxStore.getState().setAccount(accountId);
  await rescueDraft(accountId, {
    id: 'closed-composer', savedAt: 1, draftsMailboxId: 'drafts', previousDraftId: 'old',
    outgoing: { from: [{ email: 'alice@example.org' }], to: [], subject: 'Keep me', textBody: 'Text' },
  });
});

describe('outbox draft recovery', () => {
  it('recovers a draft even when no mail mutations are queued', async () => {
    await useOutboxStore.getState().flush();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ subject: 'Keep me' }), 'drafts', 'old', undefined);
    expect(await rescuedDrafts(accountId)).toEqual([]);
  });

  it('keeps the draft while offline or when the client serves another login', async () => {
    useNetworkStore.setState({ online: false });
    await useOutboxStore.getState().flush();
    useNetworkStore.setState({ online: true });
    client.username = 'bob';
    await useOutboxStore.getState().flush();
    expect(save).not.toHaveBeenCalled();
    expect(await rescuedDrafts(accountId)).toHaveLength(1);
  });

  it('keeps rejected drafts available for the next reconnect', async () => {
    save.mockRejectedValueOnce(new Error('Session expired'));
    await useOutboxStore.getState().flush();
    expect(save).toHaveBeenCalledOnce();
    expect(await rescuedDrafts(accountId)).toHaveLength(1);
    await useOutboxStore.getState().flush();
    expect(await rescuedDrafts(accountId)).toEqual([]);
  });
});
