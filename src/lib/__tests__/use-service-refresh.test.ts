import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let blur: (() => void) | void;
let state = 'active';
const listeners = new Set<(state: string) => void>();
const auth = { session: {} as object | null, activeAccountId: 'alice' };
const network = { online: true };
let refreshRef = { current: null as unknown };
vi.mock('react', () => ({ useCallback: <T,>(fn: T) => fn, useRef: () => refreshRef }));
vi.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => (() => void) | void) => { blur = effect(); },
}));
vi.mock('react-native', () => ({ AppState: {
  get currentState() { return state; },
  addEventListener: (_: string, fn: (state: string) => void) => {
    listeners.add(fn);
    return { remove: () => listeners.delete(fn) };
  },
} }));
vi.mock('../../stores/auth-store', () => ({
  useAuthStore: Object.assign((select: (s: typeof auth) => unknown) => select(auth), { getState: () => auth }),
}));
vi.mock('../../stores/network-store', () => ({
  useNetworkStore: Object.assign((select: (s: typeof network) => unknown) => select(network), { getState: () => network }),
}));

import { useServiceRefresh } from '../use-service-refresh';

function appState(next: string) {
  state = next;
  for (const fn of listeners) fn(next);
}

beforeEach(() => {
  vi.useFakeTimers();
  state = 'active';
  auth.session = {};
  auth.activeAccountId = 'alice';
  network.online = true;
  refreshRef = { current: null };
});
afterEach(() => {
  blur?.();
  blur = undefined;
  listeners.clear();
  vi.useRealTimers();
});

describe('visible service refresh', () => {
  it('reuses a recent refresh when switching back, then refreshes after 30 seconds', async () => {
    const refresh = vi.fn(async () => undefined);
    useServiceRefresh(refresh);
    await vi.advanceTimersByTimeAsync(0);
    blur?.();
    await vi.advanceTimersByTimeAsync(10_000);
    useServiceRefresh(refresh);
    expect(refresh).toHaveBeenCalledOnce();
    blur?.();
    await vi.advanceTimersByTimeAsync(20_000);
    useServiceRefresh(refresh);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('shares a pending refresh across a quick blur and focus', async () => {
    let finish!: () => void;
    const refresh = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    useServiceRefresh(refresh);
    blur?.();
    useServiceRefresh(refresh);
    expect(refresh).toHaveBeenCalledOnce();
    finish();
    await vi.advanceTimersByTimeAsync(0);
  });

  it('retries a rejected refresh on focus without waiting for freshness', async () => {
    const refresh = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(undefined);
    useServiceRefresh(refresh);
    await vi.advanceTimersByTimeAsync(0);
    blur?.();
    useServiceRefresh(refresh);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('retries a handled service error on focus', async () => {
    const refresh = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(undefined);
    useServiceRefresh(refresh);
    await vi.advanceTimersByTimeAsync(0);
    blur?.();
    useServiceRefresh(refresh);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('refreshes on reconnect even when the last load was recent', async () => {
    const refresh = vi.fn(async () => undefined);
    useServiceRefresh(refresh);
    await vi.advanceTimersByTimeAsync(0);
    blur?.();
    network.online = false;
    useServiceRefresh(refresh);
    network.online = true;
    useServiceRefresh(refresh);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('starts a restored account session without waiting for an old pending request', async () => {
    let finish!: () => void;
    const refresh = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }))
      .mockResolvedValue(undefined);
    useServiceRefresh(refresh);
    blur?.();
    auth.session = {};
    useServiceRefresh(refresh);
    expect(refresh).toHaveBeenCalledTimes(2);
    finish();
    await vi.advanceTimersByTimeAsync(0);
  });

  it('refreshes on focus and once a minute while visible', async () => {
    const refresh = vi.fn(async () => undefined);
    useServiceRefresh(refresh);
    expect(refresh).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('pauses in the background and catches up on resume', async () => {
    const refresh = vi.fn(async () => undefined);
    useServiceRefresh(refresh);
    await vi.advanceTimersByTimeAsync(0);
    appState('background');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(refresh).toHaveBeenCalledOnce();
    appState('active');
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('stops refreshing after leaving the screen', async () => {
    const refresh = vi.fn(async () => undefined);
    useServiceRefresh(refresh);
    blur?.();
    await vi.advanceTimersByTimeAsync(120_000);
    appState('active');
    expect(refresh).toHaveBeenCalledOnce();
    expect(listeners.size).toBe(0);
  });

  it('waits for connectivity and a restored session', () => {
    const refresh = vi.fn(async () => undefined);
    network.online = false;
    useServiceRefresh(refresh);
    expect(refresh).not.toHaveBeenCalled();
    network.online = true;
    auth.session = null;
    useServiceRefresh(refresh);
    expect(refresh).not.toHaveBeenCalled();
    auth.session = {};
    useServiceRefresh(refresh);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('does not overlap requests, and retries a failed refresh', async () => {
    let finish!: () => void;
    const refresh = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }))
      .mockRejectedValueOnce(new Error('Network request failed')).mockResolvedValue(undefined);
    useServiceRefresh(refresh);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(refresh).toHaveBeenCalledOnce();
    finish();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('ignores timers from an old account or session', async () => {
    const refresh = vi.fn(async () => undefined);
    useServiceRefresh(refresh);
    auth.activeAccountId = 'bob';
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refresh).toHaveBeenCalledOnce();
    auth.activeAccountId = 'alice';
    auth.session = {};
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refresh).toHaveBeenCalledOnce();
  });
});
