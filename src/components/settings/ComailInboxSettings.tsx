import React from 'react';
import { Text, View } from 'react-native';
import { SettingsSection } from './settings-section';
import Button from '../Button';
import { useColors } from '../../theme/colors';
import { useAuthStore } from '../../stores/auth-store';
import { useNetworkStore } from '../../stores/network-store';
import { jmapClient } from '../../api/jmap-client';
import { getComailInboxSummary, type ComailInboxSummary } from '../../api/comail-account';

export function ComailInboxSettings() {
  const colors = useColors();
  const accountId = useAuthStore(state => state.activeAccountId);
  const online = useNetworkStore(state => state.online);
  const account = jmapClient.comailAccount;
  const [state, setState] = React.useState<{
    accountId: typeof accountId;
    account: typeof account;
    summary?: ComailInboxSummary | null;
    loading: boolean;
    error?: string;
    updatedAt?: string;
  }>({ accountId, account, loading: true });
  const generation = React.useRef(0);
  const reload = React.useCallback(async () => {
    const version = ++generation.current;
    setState(previous => ({
      ...(previous.accountId === accountId && previous.account === account ? previous : { accountId, account }),
      loading: true, error: undefined,
    }));
    const current = () => version === generation.current &&
      useAuthStore.getState().activeAccountId === accountId && jmapClient.comailAccount === account;
    try {
      const summary = await getComailInboxSummary();
      if (current()) setState({ accountId, account, summary, loading: false, updatedAt: new Date().toLocaleString() });
    } catch (cause) {
      if (current()) setState(previous => ({ ...previous, loading: false,
        error: cause instanceof Error ? cause.message : 'Comail is unavailable.' }));
    }
  }, [accountId, account]);
  React.useEffect(() => {
    void reload();
    return () => { generation.current += 1; };
  }, [reload]);

  // Check ownership during render, before the account-change effect runs.
  const current = state.accountId === accountId && state.account === account;
  const summary = current ? state.summary : undefined;
  if (current && summary === null) return null;
  const label = (value: string) => value.replace(/_/g, ' ');
  const line = (value: string) => <Text selectable style={{ color: colors.text }}>{value}</Text>;
  return (
    <View style={{ gap: 20 }}>
      <SettingsSection title="Plan">
        {!current || state.loading ? line('Loading account details…') : null}
        {current && state.error ? <Text accessibilityRole="alert" style={{ color: colors.error }}>{state.error}</Text> : null}
        {summary ? (
          <View style={{ gap: 8 }}>
            {line(`Plan: ${summary.plan.plan} · ${label(summary.plan.status)}`)}
            {summary.plan.periodEnd ? line(`Period ends: ${new Date(summary.plan.periodEnd).toLocaleString()}`) : null}
            {summary.plan.graceEnd ? line(`Receive-only period ends: ${new Date(summary.plan.graceEnd).toLocaleString()}`) : null}
            {line(`Domains: ${summary.usage.domains} / ${summary.plan.domainLimit}`)}
            {line(`Addresses: ${summary.usage.addresses}`)}
            {line(`Aliases per domain: ${summary.limits.aliasesPerDomain}`)}
            {state.updatedAt ? line(`Last updated: ${state.updatedAt}`) : null}
            {!online || state.error || state.loading ? line('Saved data. Refresh to check the current status.') : null}
          </View>
        ) : null}
        <Button variant="outline" disabled={current && state.loading} onPress={() => void reload()}>Refresh account details</Button>
      </SettingsSection>
      {summary ? (
        <SettingsSection title="Addresses">
          {line(`Default From: ${summary.defaultFrom}`)}
          {summary.domains.map(domain => (
            <View key={domain.domain} style={{ gap: 8 }}>
              {line(`${domain.domain}: ${label(domain.state)}`)}
              {line(`Ownership: ${label(domain.ownership)} · MX: ${label(domain.mx)} · Sending DNS: ${label(domain.sending)}`)}
            </View>
          ))}
          {summary.addresses.map(address => (
            <View key={address.address} style={{ gap: 8 }}>
              {line(`${address.address} · ${label(address.kind)}`)}
              {line(`Receive: ${address.canReceive ? 'available' : 'unavailable'} · Send: ${address.canSend ? 'available' : 'unavailable'}`)}
            </View>
          ))}
        </SettingsSection>
      ) : null}
    </View>
  );
}
