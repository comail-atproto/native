import React from 'react';
import { expect, it, vi } from 'vitest';
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  const hooks = { useState: <T,>(value: T) => [value, vi.fn()], useEffect: () => undefined, useCallback: <T,>(fn: T) => fn };
  return { ...actual, ...hooks, default: { ...actual, ...hooks } };
});
vi.mock('react-native', () => ({ View: 'View', Text: 'Text', Image: 'Image', StyleSheet: { create: <T,>(value: T) => value } }));
vi.mock('../../stores/settings-store', () => ({ useSettingsStore: (select: (state: { senderFavicons: boolean }) => unknown) => select({ senderFavicons: true }) }));
vi.mock('../../stores/contacts-store', () => ({ useContactsStore: (select: (state: { contacts: [] }) => unknown) => select({ contacts: [] }) }));
import SenderAvatar from '../SenderAvatar';

const photoUri = 'https://cdn.bsky.app/img/avatar/plain/did:plc:alice/photo@jpeg';
it('shows an explicit profile photo even without an address-book contact', () => {
  const node = SenderAvatar({ name: 'Alice', photoUri });
  expect(React.Children.toArray(node.props.children).some(child => React.isValidElement<{ source?: { uri: string } }>(child) && child.props.source?.uri === photoUri)).toBe(true);
});
it('keeps the image privacy guard when an explicit photo is supplied', () => {
  const node = SenderAvatar({ name: 'Alice', photoUri, disableImages: true });
  expect(React.Children.toArray(node.props.children).some(child => React.isValidElement<{ source?: unknown }>(child) && child.props.source)).toBe(false);
});
