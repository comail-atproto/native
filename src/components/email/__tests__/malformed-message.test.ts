import React, { type ReactElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  const hooks = { useMemo: <T,>(read: () => T) => read(), useEffect: () => undefined };
  return { ...actual, ...hooks, default: { ...actual, ...hooks } };
});
vi.mock('react-native', () => ({ View: 'View', Text: 'Text', ActivityIndicator: 'ActivityIndicator', StyleSheet: { create: <T,>(styles: T) => styles } }));
vi.mock('../../../theme/colors', () => ({ useColors: () => ({ error: '#c00' }) }));
vi.mock('../../../stores/settings-store', () => ({ useSettingsStore: (read: (value: unknown) => unknown) => read({ attachmentPosition: 'below-header', calendarInvitationParsingEnabled: false }) }));
vi.mock('../../../stores/locale-store', () => ({ useLocaleStore: (read: (value: unknown) => unknown) => read({ t: (_key: string, fallback: string) => fallback }) }));
vi.mock('../../EmailBodyView', () => ({ default: 'EmailBodyView' }));
vi.mock('../MessageHeader', () => ({ MessageHeader: 'MessageHeader' }));
vi.mock('../AttachmentChips', () => ({ AttachmentChips: 'AttachmentChips' }));
vi.mock('../CalendarInvitationBanner', () => ({ CalendarInvitationBanner: 'CalendarInvitationBanner' }));
vi.mock('../UnsubscribeBanner', () => ({ UnsubscribeBanner: 'UnsubscribeBanner' }));
vi.mock('../ReadReceiptBanner', () => ({ ReadReceiptBanner: 'ReadReceiptBanner' }));
vi.mock('../use-body-override', () => ({ useBodyOverride: () => ({ override: null, extracted: [], tnefUnpacked: false, loading: false }) }));
import { MessageContent } from '../MessageContent';
import type { Email } from '../../../api/types';
function nodes(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (!React.isValidElement<{ children?: ReactNode }>(node)) return [];
  return [node, ...React.Children.toArray(node.props.children).flatMap(nodes)];
}
it('shows a display error while retaining the real message header and source identity', () => {
  const email: Email & { displayError: 'invalid_mime' } = { id: 'mail-1', threadId: 'mail-1', mailboxIds: { inbox: true }, keywords: {},
    size: 12, receivedAt: '', hasAttachment: false, blobId: 'space-mail:mail-1:version-1', displayError: 'invalid_mime' };
  const tree = nodes(MessageContent({ email, identities: [], active: true, onAddressPress: vi.fn(), onEmailPatched: vi.fn() }));
  expect(tree.some(node => node.props.children === 'This message cannot be displayed. Its original source is still available.')).toBe(true);
  expect(tree.some(node => node.type === 'EmailBodyView')).toBe(false);
  expect(tree.some(node => node.type === 'MessageHeader' && node.props.email === email)).toBe(true);
  expect(email.subject).toBeUndefined();
  expect(email.bodyValues).toBeUndefined();
});
