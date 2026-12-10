// cloud-pi-web-ui: adapted copy of deepseek-harness packages/client/store/src/client/index.ts
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Replaces zustand/immer with a plain observable snapshot engine.
// See PATCHES.md.
import type {
  ActionsDecl,
  BakedActions,
  ObservableSnapshot,
  StoreHandle,
  StoreInstance,
  StoreSpec,
} from "./contract.ts";

export type {
  ActionsDecl,
  BakedActions,
  BoundActions,
  DefineStore,
  HandleOf,
  MaybeSnapshotSelectorHook,
  ObservableSnapshot,
  PropsStore,
  SnapshotSelectorHook,
  StoreDecl,
  StoreFactory,
  StoreHandle,
  StoreInstance,
  StoreSpec,
} from "./contract.ts";

export interface SnapshotStore<T> extends ObservableSnapshot<T> {
  update(mutator: (draft: T) => void): void;
  set(next: T): void;
}

export function notifySubscribers<Args extends readonly unknown[]>(
  listeners: Iterable<(...args: Args) => void>,
  label: string,
  ...args: Args
): void {
  for (const listener of [...listeners]) {
    try {
      listener(...args);
    } catch (error) {
      console.error(`${label} subscriber failed:`, error);
    }
  }
}

export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) return false;
  const tag = Object.prototype.toString.call(a);
  if (tag === Object.prototype.toString.call(b)) {
    if (tag === "[object Map]")
      return mapsEqual(a as ReadonlyMap<unknown, unknown>, b as ReadonlyMap<unknown, unknown>);
    if (tag === "[object Set]") return setsEqual(a as ReadonlySet<unknown>, b as ReadonlySet<unknown>);
  }
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(key => Object.hasOwn(b, key) && Object.is(Reflect.get(a, key), Reflect.get(b, key)));
}

function mapsEqual(a: ReadonlyMap<unknown, unknown>, b: ReadonlyMap<unknown, unknown>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    if (!b.has(key) || !Object.is(value, b.get(key))) return false;
  }
  return true;
}

function setsEqual(a: ReadonlySet<unknown>, b: ReadonlySet<unknown>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}

function rafBatch(notify: () => void): () => void {
  const schedule: (fn: () => void) => void =
    typeof requestAnimationFrame === "function"
      ? fn => {
          requestAnimationFrame(() => fn());
        }
      : fn => {
          queueMicrotask(fn);
        };
  let scheduled = false;
  return () => {
    if (scheduled) return;
    scheduled = true;
    schedule(() => {
      scheduled = false;
      notify();
    });
  };
}

function cloneState<T>(value: T): T {
  return typeof structuredClone === "function" ? structuredClone(value) : (JSON.parse(JSON.stringify(value)) as T);
}

export function createSnapshotStore<T>(
  init: T,
  opts?: { flush?: "raf" | "sync"; persist?: { name: string } },
): SnapshotStore<T> {
  let state = init;
  const listeners = new Set<() => void>();
  const persistKey = opts?.persist?.name;
  let subscribe = (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  };
  if (opts?.flush === "raf") {
    const direct = listeners;
    const notify = rafBatch(() => notifySubscribers(direct, "[client-store]"));
    subscribe = fn => {
      direct.add(fn);
      notify();
      return () => {
        direct.delete(fn);
      };
    };
  }
  if (persistKey !== undefined && typeof localStorage !== "undefined") {
    try {
      const raw = localStorage.getItem(persistKey);
      if (raw !== null) state = JSON.parse(raw) as T;
    } catch (error) {
      console.error(`snapshot store '${persistKey}' rehydration failed:`, error);
    }
  }
  const persist = (): void => {
    if (persistKey === undefined || typeof localStorage === "undefined") return;
    try {
      localStorage.setItem(persistKey, JSON.stringify(state));
    } catch (error) {
      console.error(`snapshot store '${persistKey}' persistence failed:`, error);
    }
  };
  return {
    getSnapshot: () => state,
    subscribe,
    update: mutator => {
      const draft = cloneState(state);
      mutator(draft);
      state = draft;
      persist();
      notifySubscribers(listeners, "[client-store]");
    },
    set: next => {
      state = next;
      persist();
      notifySubscribers(listeners, "[client-store]");
    },
  };
}

export interface EngineStoreInstance<T, A extends ActionsDecl<T>> extends StoreInstance<T, A> {
  readonly store: SnapshotStore<T>;
}

export interface EngineStoreHandle<T, A extends ActionsDecl<T>> extends StoreHandle<T, A> {
  create(scopeKey?: string): EngineStoreInstance<T, A>;
}

export function defineStore<T, A extends ActionsDecl<T>>(
  decl: StoreSpec<T, A> & { actions: A & ActionsDecl<T> },
): EngineStoreHandle<T, A> {
  return {
    spec: decl,
    create(scopeKey?: string): EngineStoreInstance<T, A> {
      const persistKey =
        decl.persist === undefined ? undefined : scopeKey === undefined ? decl.persist : `${decl.persist}.${scopeKey}`;
      const store = createSnapshotStore<T>(
        decl.init(),
        persistKey !== undefined ? { persist: { name: persistKey } } : undefined,
      );
      const actions: Record<string, (...params: unknown[]) => void> = {};
      for (const key of Object.keys(decl.actions)) {
        const mutate = decl.actions[key] as (draft: T, ...params: unknown[]) => void;
        actions[key] = (...params: unknown[]) =>
          store.update(draft => {
            mutate(draft, ...params);
          });
      }
      return {
        actions: actions as BakedActions<T, A>,
        getSnapshot: () => store.getSnapshot(),
        subscribe: fn => store.subscribe(fn),
        store,
        clearPersisted: () => {
          if (persistKey === undefined || typeof localStorage === "undefined") return;
          try {
            localStorage.removeItem(persistKey);
          } catch {
            // Storage failures only skip cleanup.
          }
        },
      };
    },
  };
}
