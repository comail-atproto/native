import { beforeEach, expect, it } from 'vitest';
import { useAccountStore } from '../account-store';
import { MAX_ACCOUNTS } from '../../lib/account-utils';
import AsyncStorage from '@react-native-async-storage/async-storage';

const profile = { did: 'did:plc:alice', handle: 'alice.example.test', displayName: 'Alice',
  avatar: 'https://cdn.bsky.app/img/avatar/plain/did:plc:alice/photo@jpeg' };
beforeEach(() => useAccountStore.setState({ accounts: [], activeAccountId: null, defaultAccountId: null, recentComailProfiles: [] }));

it('keeps a public profile suggestion after removing account access and lets the user forget it', async () => {
  const id = useAccountStore.getState().addAccount({ serverUrl: 'https://inbox.comail.at', username: 'alice@comail.at',
    displayName: 'Alice', email: 'alice@comail.at', isConnected: true, hasError: false, lastLoginAt: 1 });
  useAccountStore.getState().rememberComailProfile({ ...profile, password: 'never-save', sessionToken: 'never-save' }, id);
  expect(useAccountStore.getState().getAccountById(id)?.profile).toEqual(profile);
  useAccountStore.getState().removeAccount(id);
  expect(useAccountStore.getState().recentComailProfiles).toEqual([profile]);
  expect(useAccountStore.getState().accounts).toEqual([]);
  await Promise.resolve();
  expect(await AsyncStorage.getItem('account-registry')).not.toContain('never-save');
  useAccountStore.getState().forgetComailProfile(profile.did);
  expect(useAccountStore.getState().recentComailProfiles).toEqual([]);
});

it('deduplicates by verified DID and bounds remembered profiles', () => {
  for (let i = 0; i < 20; i++) useAccountStore.getState().rememberComailProfile({ ...profile, did: `did:plc:actor${i}` });
  useAccountStore.getState().rememberComailProfile({ ...profile, did: 'did:plc:actor19', handle: 'renamed.example.test' });
  const profiles = useAccountStore.getState().recentComailProfiles;
  expect(profiles).toHaveLength(MAX_ACCOUNTS);
  expect(profiles[0].handle).toBe('renamed.example.test');
  expect(profiles.filter(p => p.did === 'did:plc:actor19')).toHaveLength(1);
});
