import React, { type ReactNode, type ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => void)[], cleanups: [] as (() => void)[] }));
const auth = vi.hoisted(() => ({ activeAccountId: 'alice' }));
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  const { hookOverrides } = await import('./hook-simulator');
  const overrides = hookOverrides(hooks);
  return { ...actual, ...overrides, default: { ...actual, ...overrides } };
});
vi.mock('react-native', () => ({ Text: 'Text', View: 'View', Pressable: 'Pressable', Modal: 'Modal', ScrollView: 'ScrollView', TextInput: 'TextInput', ActivityIndicator: 'ActivityIndicator',
  Alert: { alert: vi.fn() }, Keyboard: { dismiss: vi.fn(), addListener: () => ({ remove: vi.fn() }) }, Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }), StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1, absoluteFillObject: {} } }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('@react-navigation/native', () => ({ usePreventRemove: vi.fn() }));
vi.mock('@react-native-community/datetimepicker', () => ({ default: 'DateTimePicker' }));
vi.mock('expo-image-picker', () => ({}));
vi.mock('expo-document-picker', () => ({}));
vi.mock('expo-file-system/legacy', () => ({}));
vi.mock('expo-sharing', () => ({}));
vi.mock('expo-clipboard', () => ({}));
vi.mock('../RichTextEditor', () => ({ RichTextEditor: 'RichTextEditor' }));
vi.mock('../TemplateSheet', () => ({ TemplateSheet: 'TemplateSheet' }));
vi.mock('../icons', () => Object.fromEntries('X Send Maximize2 Paperclip ChevronDown Bold Italic Underline Strikethrough List ListOrdered Link2 Link2Off Image Quote Heading1 Heading2 AlignLeft AlignCenter AlignRight RemoveFormatting Undo2 Redo2 FileText Clock Check Palette Table LayoutTemplate MailCheck Users Tag Type Highlighter'.split(' ').map(name => [name, name])));
vi.mock('../index', () => ({ Button: 'Button', IdentitySheet: 'IdentitySheet' }));
vi.mock('../../theme/colors', () => ({ useColors: () => ({}) }));
vi.mock('../../theme/dynamic', () => ({ useTypography: () => ({}) }));
vi.mock('../../lib/use-keyboard-obstruction', () => ({ useKeyboardObstruction: () => 0 }));
vi.mock('../../lib/use-layout', () => ({ useLayout: () => ({ isSplit: false }) }));
vi.mock('../../lib/capabilities', () => ({ useHasContacts: () => false }));
vi.mock('../../stores/locale-store', () => ({ useLocaleStore: (select: (s: unknown) => unknown) => select({ locale: 'en', t: (_: string, fallback: string) => fallback }) }));
const settings = vi.hoisted(() => ({ identities: [{ id: 'primary', email: 'alice@example.test', name: 'Alice', mayDelete: false }], plainTextMode: true, preferredIdentityIds: {}, attachmentReminderKeywords: [], signaturePosition: 'bottom', autoSaveDraftInterval: 0, isSenderTrusted: () => false, addTrustedSender: vi.fn() }));
vi.mock('../../stores/settings-store', () => ({ useSettingsStore: Object.assign((select: (state: typeof settings) => unknown) => select(settings), { getState: () => settings }) }));
vi.mock('../../stores/auth-store', () => ({ useAuthStore: Object.assign((select: (state: typeof auth) => unknown) => select(auth), { getState: () => auth }) }));
vi.mock('../../stores/account-store', () => ({ useAccountStore: { getState: () => ({ getActiveAccount: () => ({ email: 'alice@example.test' }), getAccountById: () => ({}) }) } }));
const mailboxes = vi.hoisted(() => [{ id: 'sent', role: 'sent' }, { id: 'drafts', role: 'drafts' }]);
vi.mock('../../stores/email-store', () => ({ useEmailStore: Object.assign((select: (s: unknown) => unknown) => select({ mailboxes }), { getState: () => ({ mailboxes }) }) }));
const contacts = vi.hoisted(() => ({ getAutocomplete: () => [], getGroupRecipients: () => [], loadRecentRecipients: vi.fn(), trustedSenderEmails: [] }));
vi.mock('../../stores/contacts-store', () => ({ useContactsStore: Object.assign((select: (s: typeof contacts) => unknown) => select(contacts), { getState: () => contacts }) }));
vi.mock('../../stores/outbox-store', () => ({ useOutboxStore: { getState: () => ({ flush: async () => undefined }) } }));
vi.mock('../../stores/send-undo-store', () => ({ useSendUndoStore: { getState: () => ({ recordHeldSend: vi.fn() }) } }));
vi.mock('../../stores/toast-store', () => ({ toast: { success: vi.fn(), info: vi.fn() } }));
vi.mock('../../lib/compose-rescue', () => ({ composerOpened: vi.fn(), composerClosed: vi.fn(), forgetRescuedDraft: vi.fn(async () => undefined), saveDraftWithRecovery: vi.fn(), DraftKeptOnDeviceError: class extends Error {} }));
vi.mock('../../api/jmap-client', () => ({ jmapClient: { comailAccount: { did: 'did:plc:alice' }, accountId: 'did:plc:alice', username: 'alice@example.test', hasDelayedSend: () => false, getMaxDelayedSend: () => 0, undoSendHold: () => undefined, latestHoldDate: () => undefined }, AuthenticationError: class extends Error {}, RequestTimeoutError: class extends Error {}, ScheduleTooLateError: class extends Error {} }));
vi.mock('../../api/identity', () => ({ getIdentities: vi.fn() }));
vi.mock('../../api/comail-account', () => ({ getComailInboxSummary: vi.fn() }));
vi.mock('../../api/email', () => ({ sendEmail: vi.fn(), saveDraftVersion: vi.fn(), destroyEmails: vi.fn(), patchKeywordsForEmails: vi.fn(async () => undefined), PrivateDeliveryOutcomeError: class extends Error {} }));
vi.mock('../../api/blob', () => ({ uploadBlob: vi.fn(), uploadBytes: vi.fn() }));
vi.mock('../ToggleSwitch', () => ({ default: 'ToggleSwitch' }));

import ComposeScreen from '../../screens/ComposeScreen';
import { QuickReplyBox } from '../email/QuickReplyBox';
import { replyComposeParams } from '../../lib/reply-compose';
import { saveDraftWithRecovery } from '../../lib/compose-rescue';
import type { Email } from '../../api/types';
import { getComailInboxSummary } from '../../api/comail-account';
import { getIdentities } from '../../api/identity';
import { sendEmail } from '../../api/email';
import { jmapClient } from '../../api/jmap-client';
import { Alert } from 'react-native';
import type { RootStackParamList } from '../../navigation/types';

type Props = Parameters<typeof ComposeScreen>[0];
const navigation = { goBack: vi.fn(), addListener: () => vi.fn() } as unknown as Props['navigation'];
const summary = () => ({ did: 'did:plc:alice', plan: { address: 'alice@example.test', plan: 'pro', status: 'active', domainLimit: 1 }, limits: { aliasesPerDomain: 25 }, usage: { domains: 1, addresses: 3 }, domains: [], addresses: [
  { address: 'alice@example.test', displayName: 'Alice', kind: 'primary', canReceive: true, canSend: true },
  { address: 'team@custom.test', displayName: 'Team', kind: 'alias', canReceive: true, canSend: true },
  { address: 'old@custom.test', displayName: '', kind: 'alias', canReceive: true, canSend: false },
], defaultFrom: 'alice@example.test' });
const params = (email?: string): RootStackParamList['Compose'] => ({ prefillTo: [{ email: 'recipient@example.test' }], prefillSubject: 'Hello', prefillBody: 'Local test message', ...(email ? { mode: 'reply', replyTo: { from: { email: 'recipient@example.test' }, to: [{ email }], subject: 'Hello', body: 'Local reply fixture' } } : {}) });
function render(value = params()) {
  hooks.cursor = 0;
  const view = ComposeScreen({ route: { params: value } as Props['route'], navigation });
  for (const effect of hooks.effects.splice(0)) effect();
  return view;
}
function nodes(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (!React.isValidElement<{ children?: ReactNode }>(node)) return [];
  return [node as ReactElement<Record<string, unknown>>, ...React.Children.toArray(node.props.children).flatMap(nodes)];
}
const sheet = (view: ReactNode) => nodes(view).find(node => node.type === 'IdentitySheet')!.props;
const send = (view: ReactNode) => nodes(view).find(node => node.type === 'Button' && node.props.children === 'Send')!.props;
async function settle(value = params()) {
  let view = render(value);
  for (let i = 0; i < 5; i++) { await Promise.resolve(); view = render(value); }
  return view;
}
async function finishSend() { for (let i = 0; i < 12; i++) await Promise.resolve(); }
beforeEach(() => {
  vi.useFakeTimers(); vi.resetAllMocks(); hooks.slots = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups = [];
  auth.activeAccountId = 'alice';
  Object.defineProperty(jmapClient, 'comailAccount', { value: { did: 'did:plc:alice' }, configurable: true });
  vi.mocked(getIdentities).mockResolvedValue([{ id: 'primary', email: 'alice@example.test', name: 'Alice', mayDelete: false }]);
  vi.mocked(getComailInboxSummary).mockResolvedValue(summary());
  vi.mocked(sendEmail).mockResolvedValue({ emailId: 'saved', emailSubmissionId: 'sent', scheduled: false });
  vi.mocked(saveDraftWithRecovery).mockResolvedValue({ id: 'draft-1', attachments: [] });
});
afterEach(() => { for (const cleanup of hooks.cleanups) cleanup?.(); vi.useRealTimers(); });

it('loads the server default and offers only send-capable addresses', async () => {
  const view = await settle();
  expect(sheet(view).selectedIdentityId).toBe('primary');
  expect((sheet(view).identities as { email: string }[]).map(identity => identity.email)).toEqual(['alice@example.test', 'team@custom.test']);
  expect(send(view).disabled).toBe(false);
  (send(view).onPress as () => void)(); await finishSend();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ from: [{ name: 'Alice', email: 'alice@example.test' }] }), 'primary', 'sent', undefined, expect.anything());
});
it.each(['team@custom.test', 'old@custom.test', 'removed@custom.test'])('chooses an eligible reply sender for %s', async email => {
  const view = await settle(params(email));
  expect(sheet(view).selectedIdentityId).toBe(email === 'team@custom.test' ? email : 'primary');
});
it('sends a selected alias through the existing send path', async () => {
  let view = await settle();
  const alias = (sheet(view).identities as { id: string }[])[1];
  (sheet(view).onPick as (identity: typeof alias) => void)(alias);
  view = render(); (send(view).onPress as () => void)(); await finishSend();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ from: [{ name: 'Team', email: 'team@custom.test' }], envelopeMailFrom: undefined }), alias.id, 'sent', undefined, expect.anything());
});
it('blocks an alias removed before send and refreshes the available senders', async () => {
  const value = params('team@custom.test'); const view = await settle(value);
  const changed = summary(); changed.addresses = changed.addresses.filter(address => address.address !== 'team@custom.test');
  vi.mocked(getComailInboxSummary).mockResolvedValue(changed);
  (send(view).onPress as () => void)(); await finishSend();
  expect(sendEmail).not.toHaveBeenCalled(); expect(Alert.alert).toHaveBeenCalledWith('Send failed', expect.stringContaining('From address'));
  expect((sheet(render(value)).identities as { email: string }[]).map(identity => identity.email)).toEqual(['alice@example.test']);
});
it('hides old identities and blocks a stale send callback after switching accounts', async () => {
  const view = await settle(); auth.activeAccountId = 'bob';
  expect(sheet(render()).identities).toEqual([]); expect(send(render()).disabled).toBe(true);
  (send(view).onPress as () => void)(); await finishSend(); expect(sendEmail).not.toHaveBeenCalled();
});
it('blocks an account switch during the final eligibility check', async () => {
  const view = await settle();
  vi.mocked(getComailInboxSummary).mockImplementationOnce(async () => { auth.activeAccountId = 'bob'; return summary(); });
  (send(view).onPress as () => void)(); await finishSend(); expect(sendEmail).not.toHaveBeenCalled();
});
it.each([undefined, 'alice@example.test'])('keeps main compose and reply behavior when the summary route returns 404 (%s)', async email => {
  vi.mocked(getComailInboxSummary).mockResolvedValue(null);
  const value = params(email);
  expect(send(render(value)).disabled).toBe(true);
  const view = await settle(value);
  expect(sheet(view).identities).toEqual(settings.identities);
  expect(send(view).disabled).toBe(false);
  (send(view).onPress as () => void)(); await finishSend();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({
    from: [{ name: 'Alice', email: 'alice@example.test' }], to: [{ email: 'recipient@example.test' }],
    subject: email ? 'Re: Hello' : 'Hello',
  }), 'primary', 'sent', undefined, expect.anything());
});
it('keeps configured reply aliases when the summary route is unsupported', async () => {
  const alias = { id: 'cached-team', email: 'team@custom.test', name: 'Team', mayDelete: false };
  vi.mocked(getIdentities).mockResolvedValue([...settings.identities, alias]);
  vi.mocked(getComailInboxSummary).mockResolvedValue(null);
  const value = params(alias.email); const view = await settle(value);
  expect(sheet(view).selectedIdentityId).toBe(alias.id);
  (send(view).onPress as () => void)(); await finishSend();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ from: [{ name: 'Team', email: alias.email }] }), alias.id, 'sent', undefined, expect.anything());
});
function retry(view: ReactNode) {
  const button = nodes(view).find(node => node.props.accessibilityLabel === 'Retry loading identities');
  expect(button).toBeDefined();
  (button!.props.onPress as () => void)();
}
it('retries an initial summary failure without losing the composed message', async () => {
  vi.mocked(getComailInboxSummary).mockRejectedValueOnce(new Error('Request timed out'));
  let view = await settle();
  expect(send(view).disabled).toBe(true);
  expect(nodes(view).some(node => node.type === 'Text' && node.props.children === 'Request timed out')).toBe(true);
  const body = nodes(view).find(node => node.type === 'TextInput' && node.props.multiline)!;
  (body.props.onChangeText as (text: string) => void)('Keep this edited message.');
  retry(render()); view = await settle();
  expect(send(view).disabled).toBe(false);
  expect(nodes(view).some(node => node.props.children === 'Request timed out')).toBe(false);
  await vi.advanceTimersByTimeAsync(2000);
  expect(saveDraftWithRecovery).toHaveBeenCalledWith('alice', expect.objectContaining({
    outgoing: expect.objectContaining({ textBody: 'Keep this edited message.', subject: 'Hello', to: [{ email: 'recipient@example.test' }] }),
  }), expect.any(Function), expect.any(Function));
  (send(view).onPress as () => void)(); await finishSend();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ textBody: 'Keep this edited message.', subject: 'Hello', to: [{ email: 'recipient@example.test' }] }), 'primary', 'sent', undefined, expect.anything());
});
it('does not apply a retry result after switching accounts', async () => {
  vi.mocked(getComailInboxSummary).mockRejectedValueOnce(new Error('offline'));
  const view = await settle();
  let finish!: (value: ReturnType<typeof summary>) => void;
  vi.mocked(getComailInboxSummary).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  retry(view); await settle(); auth.activeAccountId = 'bob';
  finish(summary());
  const changed = await settle();
  expect(sheet(changed).identities).toEqual([]); expect(send(changed).disabled).toBe(true);
});
it('blocks a summary for the wrong owner on initial load', async () => {
  const data = summary(); data.did = 'did:plc:bob';
  vi.mocked(getComailInboxSummary).mockResolvedValue(data);
  const view = await settle();
  expect(sheet(view).identities).toEqual([]); expect(send(view).disabled).toBe(true);
});
it('uses defaultFrom even when it differs from the login identity', async () => {
  const data = summary(); data.defaultFrom = 'team@custom.test';
  vi.mocked(getComailInboxSummary).mockResolvedValueOnce(data);
  expect(sheet(await settle()).selectedIdentityId).toBe('team@custom.test');
});
it.each(['offline', 'receive-only'])('blocks sending after the final check reports %s', async reason => {
  const view = await settle();
  if (reason === 'offline') vi.mocked(getComailInboxSummary).mockRejectedValueOnce(new Error('offline'));
  else { const data = summary(); data.addresses[0].canSend = false; vi.mocked(getComailInboxSummary).mockResolvedValueOnce(data); }
  (send(view).onPress as () => void)(); await finishSend();
  expect(sendEmail).not.toHaveBeenCalled(); expect(Alert.alert).toHaveBeenCalled();
});
it('hides identities when the session changes for the same account', async () => {
  const view = await settle();
  Object.defineProperty(jmapClient, 'comailAccount', { value: { did: 'did:plc:alice' }, configurable: true });
  expect(sheet(render()).identities).toEqual([]);
  (send(view).onPress as () => void)(); await finishSend(); expect(sendEmail).not.toHaveBeenCalled();
});

const received = (): Email => ({
  id: 'received', threadId: 'thread', mailboxIds: {}, keywords: {}, size: 1, hasAttachment: false,
  receivedAt: '2026-11-29T10:00:00Z', subject: 'Hello',
  from: [{ email: 'recipient@example.test' }], to: [{ email: 'team@custom.test' }],
  textBody: [{ partId: '1', type: 'text/plain' }], bodyValues: { 1: { value: 'Please confirm.' } },
});
function renderQuick(email = received()) {
  hooks.cursor = 0;
  const view = QuickReplyBox({ email, onMoreOptions: vi.fn() });
  for (const effect of hooks.effects.splice(0)) effect();
  return view;
}
const quickSend = (view: ReactNode) => nodes(view).find(node => node.type === 'Pressable' && node.props.accessibilityState)!.props;
async function typeQuick(email = received()) {
  let view = renderQuick(email);
  for (let i = 0; i < 5; i++) { await Promise.resolve(); view = renderQuick(email); }
  (nodes(view).find(node => node.type === 'TextInput')!.props.onChangeText as (text: string) => void)('Confirmed.');
  return renderQuick(email);
}
it('keeps a Bcc-only alias through reply navigation and sends from it', async () => {
  const email = { ...received(), to: [{ email: 'other@example.test' }], bcc: [{ email: 'team@custom.test' }] };
  const value = replyComposeParams('reply', email, undefined, 'Confirmed.')!;
  const view = await settle(value);
  expect(sheet(view).selectedIdentityId).toBe('team@custom.test');
  (send(view).onPress as () => void)(); await finishSend();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ from: [{ name: 'Team', email: 'team@custom.test' }], bcc: undefined }), 'team@custom.test', 'sent', undefined, expect.anything());
});
it('full compose preserves the eligible sender when replying to a sent message', async () => {
  const email = { ...received(), from: [{ email: 'team@custom.test' }], to: [{ email: 'customer@other.test' }], cc: [{ email: 'alice@example.test' }] };
  const value = replyComposeParams('reply', email, undefined, 'Confirmed.')!;
  const view = await settle(value);
  expect(sheet(view).selectedIdentityId).toBe('team@custom.test');
  (send(view).onPress as () => void)(); await finishSend();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ from: [{ name: 'Team', email: 'team@custom.test' }] }), 'team@custom.test', 'sent', undefined, expect.anything());
});
it('quick reply preserves the eligible sender when replying to a sent message', async () => {
  const email = { ...received(), from: [{ email: 'team@custom.test' }], to: [{ email: 'customer@other.test' }], cc: [{ email: 'alice@example.test' }] };
  const view = await typeQuick(email);
  await (quickSend(view).onPress as () => Promise<void>)();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ from: [{ name: 'Team', email: 'team@custom.test' }], to: [{ email: 'customer@other.test' }] }), 'team@custom.test', 'sent', undefined, expect.anything());
});
it.each(['to', 'cc', 'bcc'] as const)('quick reply sends from an eligible alias received in %s', async field => {
  const email = { ...received(), to: [], [field]: [{ email: 'team@custom.test' }] };
  const view = await typeQuick(email);
  expect(quickSend(view).disabled).toBe(false);
  await (quickSend(view).onPress as () => Promise<void>)();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ from: [{ name: 'Team', email: 'team@custom.test' }] }), 'team@custom.test', 'sent', undefined, expect.anything());
  expect(getComailInboxSummary).toHaveBeenCalledTimes(2);
});
it.each(['removed', 'receive-only', 'offline', 'wrong-owner'])('quick reply blocks an alias that becomes %s before send', async reason => {
  const view = await typeQuick();
  const data = summary();
  if (reason === 'removed') data.addresses = data.addresses.filter(address => address.address !== 'team@custom.test');
  if (reason === 'receive-only') data.addresses[1].canSend = false;
  if (reason === 'wrong-owner') data.did = 'did:plc:bob';
  if (reason === 'offline') vi.mocked(getComailInboxSummary).mockRejectedValueOnce(new Error('offline'));
  else vi.mocked(getComailInboxSummary).mockResolvedValueOnce(data);
  await (quickSend(view).onPress as () => Promise<void>)();
  expect(sendEmail).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalled();
  expect(nodes(renderQuick()).find(node => node.type === 'TextInput')!.props.value).toBe('Confirmed.');
});
it('quick reply uses the server default when the received alias cannot send', async () => {
  const data = summary(); data.addresses[1].canSend = false;
  vi.mocked(getComailInboxSummary).mockResolvedValue(data);
  const view = await typeQuick();
  await (quickSend(view).onPress as () => Promise<void>)();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ from: [{ name: 'Alice', email: 'alice@example.test' }] }), 'primary', 'sent', undefined, expect.anything());
});
it('quick reply uses a custom server default when no received address matches', async () => {
  const data = summary(); data.defaultFrom = 'team@custom.test';
  vi.mocked(getComailInboxSummary).mockResolvedValue(data);
  const view = await typeQuick({ ...received(), to: [{ email: 'other@example.test' }] });
  await (quickSend(view).onPress as () => Promise<void>)();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ from: [{ name: 'Team', email: 'team@custom.test' }] }), 'team@custom.test', 'sent', undefined, expect.anything());
});
it.each(['offline', 'no-senders', 'wrong-owner'])('quick reply cannot send when the summary is %s', async reason => {
  if (reason === 'offline') vi.mocked(getComailInboxSummary).mockRejectedValue(new Error('offline'));
  if (reason === 'no-senders') { const data = summary(); data.addresses.forEach(address => { address.canSend = false; }); vi.mocked(getComailInboxSummary).mockResolvedValue(data); }
  if (reason === 'wrong-owner') { const data = summary(); data.did = 'did:plc:bob'; vi.mocked(getComailInboxSummary).mockResolvedValue(data); }
  const view = await typeQuick();
  expect(quickSend(view).disabled).toBe(true);
  await (quickSend(view).onPress as () => Promise<void>)();
  expect(sendEmail).not.toHaveBeenCalled();
});
it('keeps main quick reply behavior when the summary route returns 404', async () => {
  vi.mocked(getComailInboxSummary).mockResolvedValue(null);
  const view = await typeQuick();
  expect(quickSend(view).disabled).toBe(false);
  await (quickSend(view).onPress as () => Promise<void>)();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ from: [{ name: 'Alice', email: 'alice@example.test' }], to: [{ email: 'recipient@example.test' }], textBody: expect.stringContaining('Confirmed.') }), 'primary', 'sent', undefined, expect.anything());
});
it('does not use cached senders while the first summary is still loading', async () => {
  let finish!: (value: ReturnType<typeof summary>) => void;
  vi.mocked(getComailInboxSummary).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = await typeQuick();
  expect(quickSend(view).disabled).toBe(true);
  await (quickSend(view).onPress as () => Promise<void>)();
  expect(sendEmail).not.toHaveBeenCalled();
  finish(summary());
  for (let i = 0; i < 5; i++) { await Promise.resolve(); renderQuick(); }
  expect(quickSend(renderQuick()).disabled).toBe(false);
});
it('retries an initial quick reply failure without losing the reply', async () => {
  vi.mocked(getComailInboxSummary).mockRejectedValueOnce(new Error('Request timed out'));
  let view = await typeQuick();
  expect(quickSend(view).disabled).toBe(true);
  expect(nodes(view).some(node => node.type === 'Text' && node.props.children === 'Request timed out')).toBe(true);
  retry(view);
  for (let i = 0; i < 5; i++) { await Promise.resolve(); view = renderQuick(); }
  expect(nodes(view).find(node => node.type === 'TextInput')!.props.value).toBe('Confirmed.');
  expect(quickSend(view).disabled).toBe(false);
  await (quickSend(view).onPress as () => Promise<void>)();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ textBody: expect.stringContaining('Confirmed.') }), 'team@custom.test', 'sent', undefined, expect.anything());
});
it('full compose replies to the customer when the original sender is now receive-only', async () => {
  const email = { ...received(), from: [{ email: 'old@custom.test' }], to: [{ email: 'customer@other.test' }] };
  const value = replyComposeParams('reply', email, undefined, 'Confirmed.')!;
  const view = await settle(value);
  expect(sheet(view).selectedIdentityId).toBe('primary');
  (send(view).onPress as () => void)(); await finishSend();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ from: [{ name: 'Alice', email: 'alice@example.test' }], to: [{ email: 'customer@other.test' }] }), 'primary', 'sent', undefined, expect.anything());
});
it('quick reply targets the customer when the original sender is now receive-only', async () => {
  const view = await typeQuick({ ...received(), from: [{ email: 'old@custom.test' }], to: [{ email: 'customer@other.test' }] });
  await (quickSend(view).onPress as () => Promise<void>)();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ from: [{ name: 'Alice', email: 'alice@example.test' }], to: [{ email: 'customer@other.test' }] }), 'primary', 'sent', undefined, expect.anything());
});
it('reply-all excludes receive-only owned aliases', async () => {
  const email = { ...received(), to: [{ email: 'old@custom.test' }, { email: 'customer@other.test' }], cc: [{ email: 'old@custom.test' }] };
  const value = replyComposeParams('replyAll', email, undefined, 'Confirmed.')!;
  const view = await settle(value);
  (send(view).onPress as () => void)(); await finishSend();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: [{ email: 'recipient@example.test' }, { email: 'customer@other.test' }], cc: undefined }), 'primary', 'sent', undefined, expect.anything());
});
it('quick reply blocks stale callbacks after switching accounts', async () => {
  const view = await typeQuick(); auth.activeAccountId = 'bob';
  expect(quickSend(renderQuick()).disabled).toBe(true);
  await (quickSend(view).onPress as () => Promise<void>)();
  expect(sendEmail).not.toHaveBeenCalled();
});
it('quick reply blocks stale callbacks after the account session changes', async () => {
  const view = await typeQuick();
  Object.defineProperty(jmapClient, 'comailAccount', { value: { did: 'did:plc:alice' }, configurable: true });
  expect(quickSend(renderQuick()).disabled).toBe(true);
  await (quickSend(view).onPress as () => Promise<void>)();
  expect(sendEmail).not.toHaveBeenCalled();
});
it('quick reply blocks an account switch during the eligibility check', async () => {
  const view = await typeQuick();
  vi.mocked(getComailInboxSummary).mockImplementationOnce(async () => { auth.activeAccountId = 'bob'; return summary(); });
  await (quickSend(view).onPress as () => Promise<void>)();
  expect(sendEmail).not.toHaveBeenCalled();
});
it('quick reply submits once when Send is tapped twice', async () => {
  const view = await typeQuick();
  await Promise.all([(quickSend(view).onPress as () => Promise<void>)(), (quickSend(view).onPress as () => Promise<void>)()]);
  expect(sendEmail).toHaveBeenCalledOnce();
});
it('quick reply keeps cached JMAP identities without requesting an Inbox summary', async () => {
  Object.defineProperty(jmapClient, 'comailAccount', { value: null, configurable: true });
  const view = await typeQuick();
  await (quickSend(view).onPress as () => Promise<void>)();
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ from: [{ name: 'Alice', email: 'alice@example.test' }] }), 'primary', 'sent', undefined, expect.anything());
  expect(getComailInboxSummary).not.toHaveBeenCalled();
});
