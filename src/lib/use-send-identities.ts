import React from 'react';
import { getComailInboxSummary, type ComailInboxSummary } from '../api/comail-account';
import { getIdentities } from '../api/identity';
import { jmapClient } from '../api/jmap-client';
import type { Identity } from '../api/types';
import { useAuthStore } from '../stores/auth-store';
import { assertComailSender, comailSendIdentities } from './reply-identity';

export function useSendIdentities(configured?: Identity[]) {
  const activeAccountId = useAuthStore(state => state.activeAccountId);
  const owner = React.useRef({ accountId: activeAccountId, comailAccount: jmapClient.comailAccount }).current;
  const isCurrent = () => useAuthStore.getState().activeAccountId === owner.accountId &&
    jmapClient.comailAccount === owner.comailAccount;
  const accountCurrent = activeAccountId === owner.accountId && jmapClient.comailAccount === owner.comailAccount;
  const [loadedIdentities, setIdentities] = React.useState<Identity[]>([]);
  const [inboxSummary, setInboxSummary] = React.useState<ComailInboxSummary | null | undefined>(undefined);
  const [identityError, setIdentityError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const identities = React.useMemo(() => {
    if (!accountCurrent) return [];
    const list = configured ?? loadedIdentities;
    return owner.comailAccount && inboxSummary !== null
      ? comailSendIdentities(inboxSummary ?? null, owner.comailAccount.did, list) : list;
  }, [accountCurrent, owner, inboxSummary, configured, loadedIdentities]);
  const ownEmails = React.useMemo(() => {
    if (!accountCurrent) return [];
    if (owner.comailAccount && inboxSummary === undefined) return [];
    if (owner.comailAccount && inboxSummary && inboxSummary.did !== owner.comailAccount.did) return [];
    return Array.from(new Set([
      ...(configured ?? loadedIdentities).map(identity => identity.email),
      ...(inboxSummary?.addresses.map(address => address.address) ?? []),
    ]));
  }, [accountCurrent, owner, inboxSummary, configured, loadedIdentities]);

  React.useEffect(() => {
    let cancelled = false;
    setInboxSummary(undefined);
    setIdentityError(null);
    void (async () => {
      try {
        const list = configured ?? await getIdentities();
        if (cancelled || !isCurrent()) return;
        const summary = owner.comailAccount ? await getComailInboxSummary() : null;
        if (cancelled || !isCurrent()) return;
        setInboxSummary(summary);
        setIdentities(list);
        if (owner.comailAccount && summary && !comailSendIdentities(summary, owner.comailAccount.did).length)
          setIdentityError('No From address is available for this account.');
      } catch (e) {
        if (!cancelled && isCurrent())
          setIdentityError(e instanceof Error ? e.message : 'Failed to load identities');
      }
    })();
    return () => { cancelled = true; };
  }, [attempt]);

  const checkSender = async (email: string) => {
    const checkAccount = () => {
      if (!isCurrent()) throw new Error('Return to the original account to send this message.');
    };
    checkAccount();
    if (owner.comailAccount) {
      const summary = await getComailInboxSummary();
      checkAccount();
      setInboxSummary(summary);
      if (summary) assertComailSender(summary, owner.comailAccount.did, email);
    }
  };

  return { identities, ownEmails, inboxSummary, identityError, accountCurrent, checkSender,
    retryIdentities: () => setAttempt(previous => previous + 1),
    ownerAccountId: owner.accountId, comailAccount: owner.comailAccount };
}
