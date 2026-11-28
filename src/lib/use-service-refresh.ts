import { useCallback, useRef } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuthStore } from '../stores/auth-store';
import { useNetworkStore } from '../stores/network-store';

/** PDS contacts and calendars do not receive the mail server's live events. */
export function useServiceRefresh(refresh: () => Promise<void | boolean>): void {
  const session = useAuthStore(s => s.session);
  const accountId = useAuthStore(s => s.activeAccountId);
  const online = useNetworkStore(s => s.online);
  const refreshState = useRef<{
    session: typeof session;
    accountId: typeof accountId;
    pending: boolean;
    completedAt?: number;
  } | null>(null);
  if (!online) refreshState.current = null;

  useFocusEffect(useCallback(() => {
    if (!session || !accountId || !online) return;
    if (refreshState.current?.session !== session || refreshState.current.accountId !== accountId)
      refreshState.current = { session, accountId, pending: false };
    const current = refreshState.current;
    let disposed = false;
    let appState = AppState.currentState;
    const reload = async (ifStale = false) => {
      const auth = useAuthStore.getState();
      if (disposed || current.pending || appState !== 'active' || !useNetworkStore.getState().online
        || auth.activeAccountId !== accountId || auth.session !== session) return;
      if (ifStale && current.completedAt !== undefined && Date.now() - current.completedAt < 30_000) return;
      current.pending = true;
      current.completedAt = undefined;
      try {
        if (await refresh() !== false) current.completedAt = Date.now();
      } catch {
        // The stores retain the error for the screen; the next refresh retries.
      } finally {
        current.pending = false;
      }
    };
    void reload(true);
    const timer = setInterval(() => { void reload(); }, 60_000);
    const subscription = AppState.addEventListener('change', next => {
      const resumed = next === 'active' && appState !== 'active';
      appState = next;
      if (resumed) void reload();
    });
    return () => {
      disposed = true;
      clearInterval(timer);
      subscription.remove();
    };
  }, [accountId, online, refresh, session]));
}
