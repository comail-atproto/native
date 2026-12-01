interface Hooks {
  slots: unknown[];
  cursor: number;
  effects: (() => void)[];
  cleanups: (() => void)[];
}

export function hookOverrides(hooks: Hooks) {
  return {
    useState: <T,>(initial: T) => {
      const index = hooks.cursor++;
      if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? (initial as () => T)() : initial;
      return [hooks.slots[index], (next: T | ((previous: T) => T)) => {
        hooks.slots[index] = typeof next === 'function' ? (next as (previous: T) => T)(hooks.slots[index] as T) : next;
      }];
    },
    useReducer: <T,>(reducer: (state: T) => T, initial: T) => {
      const index = hooks.cursor++;
      if (!(index in hooks.slots)) hooks.slots[index] = initial;
      return [hooks.slots[index], () => { hooks.slots[index] = reducer(hooks.slots[index] as T); }];
    },
    useRef: <T,>(current: T) => {
      const index = hooks.cursor++;
      return hooks.slots[index] ?? (hooks.slots[index] = { current });
    },
    useMemo: <T,>(fn: () => T, deps: unknown[]) => {
      const index = hooks.cursor++;
      const previous = hooks.slots[index] as { value: T; deps: unknown[] } | undefined;
      if (!previous || deps.some((dep, i) => dep !== previous.deps[i])) hooks.slots[index] = { value: fn(), deps };
      return (hooks.slots[index] as { value: T }).value;
    },
    useCallback: <T,>(fn: T, deps: unknown[]) => {
      const index = hooks.cursor++;
      const previous = hooks.slots[index] as { fn: T; deps: unknown[] } | undefined;
      if (!previous || deps.some((dep, i) => dep !== previous.deps[i])) hooks.slots[index] = { fn, deps };
      return (hooks.slots[index] as { fn: T }).fn;
    },
    useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
      const index = hooks.cursor++;
      const previous = hooks.slots[index] as unknown[] | undefined;
      if (!previous || deps.some((dep, i) => dep !== previous[i])) {
        hooks.slots[index] = deps;
        hooks.effects.push(() => { hooks.cleanups[index]?.(); const cleanup = effect(); if (cleanup) hooks.cleanups[index] = cleanup; });
      }
    },
  };
}
