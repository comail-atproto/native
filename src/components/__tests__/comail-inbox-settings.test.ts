import React, { type ReactNode, type ReactElement } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => void)[], cleanups: [] as (() => void)[] }));
const auth = vi.hoisted(() => ({ activeAccountId: 'alice' }));
const network = vi.hoisted(() => ({ online: true }));
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  const { hookOverrides } = await import('./hook-simulator');
  const overrides = hookOverrides(hooks);
  return { ...actual, ...overrides, default: { ...actual, ...overrides } };
});
vi.mock('react-native', () => ({ Text: 'Text', View: 'View' }));
vi.mock('../settings/settings-section', () => ({ SettingsSection: 'Section' }));
vi.mock('../Button', () => ({ default: 'Button' }));
vi.mock('../../theme/colors', () => ({ useColors: () => ({}) }));
vi.mock('../../stores/auth-store', () => ({ useAuthStore: Object.assign((select: (state: typeof auth) => unknown) => select(auth), { getState: () => auth }) }));
vi.mock('../../stores/network-store', () => ({ useNetworkStore: (select: (state: typeof network) => unknown) => select(network) }));
vi.mock('../../api/jmap-client', () => ({ jmapClient: { comailAccount: { did: 'did:plc:alice' } } }));
vi.mock('../../api/comail-account', () => ({ getComailInboxSummary: vi.fn() }));

import { ComailInboxSettings } from '../settings/ComailInboxSettings';
import { getComailInboxSummary } from '../../api/comail-account';

const summary = () => ({ did: 'did:plc:alice', plan: { address: 'alice@example.test', plan: 'pro', status: 'grace', domainLimit: 1, periodEnd: '2030-01-01T00:00:00Z', graceEnd: '2030-01-31T00:00:00Z' },
  limits: { aliasesPerDomain: 25 }, usage: { domains: 1, addresses: 1 },
  domains: [{ domain: 'custom.test', state: 'receive_only', ownership: 'verified', mx: 'matched', sending: 'pending' }],
  addresses: [{ address: 'alice@custom.test', displayName: '', kind: 'alias', canReceive: true, canSend: false }], defaultFrom: 'alice@example.test' });
function render() { hooks.cursor = 0; const view = ComailInboxSettings(); for (const effect of hooks.effects.splice(0)) effect(); return view; }
function nodes(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (!React.isValidElement<{ children?: ReactNode }>(node)) return [];
  return [node as ReactElement<Record<string, unknown>>, ...React.Children.toArray(node.props.children).flatMap(nodes)];
}
function text(node: ReactNode): string {
  if (!React.isValidElement<{ children?: ReactNode; title?: string }>(node)) return String(node ?? '');
  return (node.props.title ?? '') + React.Children.toArray(node.props.children).map(text).join(' ');
}
async function settle() { await Promise.resolve(); await Promise.resolve(); return render(); }
function refresh(view: ReactNode) { (nodes(view).find(node => node.type === 'Button')!.props.onPress as () => void)(); }
beforeEach(() => { for (const cleanup of hooks.cleanups) cleanup?.(); hooks.slots = []; hooks.cleanups = []; hooks.effects = []; auth.activeAccountId = 'alice'; network.online = true; vi.resetAllMocks(); });

it('shows loading then read-only plan periods, usage, DNS and receive-only addresses', async () => {
  vi.mocked(getComailInboxSummary).mockResolvedValueOnce(summary());
  expect(text(render())).toContain('Loading');
  const view = await settle();
  for (const label of ['Plan', 'Addresses', 'pro', 'grace', '2030', 'Domains: 1 / 1', 'custom.test', 'receive only', 'verified', 'matched', 'pending', 'alice@custom.test', 'Send: unavailable', 'Default From: alice@example.test']) expect(text(view)).toContain(label);
  expect(nodes(view).filter(node => node.type === 'Button')).toHaveLength(1);
  expect(text(view)).not.toMatch(/price|upgrade|purchase|https?:/i);
});
it('keeps same-account stale data on failure, retries, and hides everything on 404', async () => {
  vi.mocked(getComailInboxSummary).mockResolvedValueOnce(summary()).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(null);
  render(); let view = await settle(); refresh(view); view = await settle();
  expect(text(view)).toContain('alice@custom.test'); expect(text(view)).toContain('Saved data'); expect(text(view)).toContain('offline');
  refresh(view); view = await settle(); expect(view).toBeNull();
});
it('shows an initial error with retry and marks offline data as stale', async () => {
  vi.mocked(getComailInboxSummary).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(summary());
  render(); let view = await settle(); expect(text(view)).toContain('offline'); refresh(view); view = await settle();
  network.online = false; expect(text(render())).toContain('Saved data');
});
it('hides the old account before effects and ignores late replies after a switch', async () => {
  let finish!: (value: ReturnType<typeof summary>) => void;
  vi.mocked(getComailInboxSummary).mockResolvedValueOnce(summary()).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(null);
  render(); const view = await settle(); refresh(view);
  auth.activeAccountId = 'bob';
  expect(text(render())).not.toContain('alice');
  finish(summary()); expect(text(await settle())).not.toContain('alice');
});
