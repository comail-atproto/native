import React from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, refresh: undefined as (() => Promise<void | boolean>) | undefined }));
vi.mock('react', async original => {
  const actual = await original<typeof import('react')>();
  const mocked = {
    useState: <T,>(initial: T) => {
      const slot = hooks.cursor++;
      if (!(slot in hooks.values)) hooks.values[slot] = initial;
      return [hooks.values[slot], (next: T) => { hooks.values[slot] = next; }];
    },
    useRef: <T,>(current: T) => {
      const slot = hooks.cursor++;
      if (!(slot in hooks.values)) hooks.values[slot] = { current };
      return hooks.values[slot];
    },
    useEffect: () => undefined,
    useCallback: <T,>(fn: T) => fn,
  };
  return { ...actual, ...mocked, default: { ...actual, ...mocked } };
});
vi.mock('react-native', () => ({ Alert: { alert: vi.fn() }, ActivityIndicator: 'ActivityIndicator', FlatList: 'FlatList', Text: 'Text', View: 'View', StyleSheet: { create: <T,>(styles: T) => styles } }));
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('../../components/Button', () => ({ default: 'Button' }));
vi.mock('../../components/ComailServiceAccess', () => ({ default: 'ComailServiceAccess' }));
vi.mock('../../theme/colors', () => ({ useColors: () => ({}) }));
vi.mock('../../theme/dynamic', () => ({ useTypography: () => ({ h1: {}, body: {}, caption: {} }) }));
vi.mock('../../stores/auth-store', () => ({ useAuthStore: (select: (state: unknown) => unknown) => select({ activeAccountId: 'alice', session: {} }) }));
vi.mock('../../api/jmap-client', () => ({ jmapClient: { comailAccount: {} } }));
vi.mock('../../lib/use-service-refresh', () => ({ useServiceRefresh: (refresh: () => Promise<void | boolean>) => { hooks.refresh = refresh; } }));
vi.mock('../../api/comail-files', () => ({ listComailFiles: vi.fn(), MAX_COMAIL_FILE_BYTES: 35 * 1024 * 1024, COMAIL_DIRECTORY_MIME_TYPE: 'inode/directory' }));

import ComailFilesScreen from '../ComailFilesScreen';
import { listComailFiles } from '../../api/comail-files';

function render() {
  hooks.cursor = 0;
  return ComailFilesScreen();
}
function find(node: unknown, type: string): React.ReactElement<Record<string, any>> {
  if (React.isValidElement<Record<string, any>>(node)) {
    if (node.type === type) return node;
    for (const child of React.Children.toArray(node.props.children)) {
      try { return find(child, type); } catch { /* Search the next child. */ }
    }
  }
  throw new Error(`Missing ${type}`);
}
beforeEach(() => { hooks.values = []; hooks.cursor = 0; vi.clearAllMocks(); });

it('keeps loaded files and their controls available during an inventory refresh', async () => {
  const file = { fileId: 'one', name: 'Notes.txt', mimeType: 'text/plain', size: 30 };
  vi.mocked(listComailFiles).mockResolvedValueOnce([file as never]);
  render();
  await hooks.refresh!();
  let finish!: (files: never[]) => void;
  vi.mocked(listComailFiles).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const pending = hooks.refresh!();
  const screen = render();
  const list = find(screen, 'FlatList');
  expect(list.props.data).toEqual([file]);
  expect(list.props.refreshing).toBe(true);
  expect(find(screen, 'Button').props.disabled).toBe(false);
  expect(find(list.props.renderItem({ item: file }), 'Button').props.disabled).toBe(false);
  finish([]);
  await pending;
});
