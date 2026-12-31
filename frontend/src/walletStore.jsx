/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useSyncExternalStore,
} from "react";

/**
 * The shared wallet and network state that feature modules read.
 *
 * The store is a plain external store: `App` owns the state and publishes it
 * here after each commit, and a feature view subscribes to the fields it shows
 * through `useWalletSelector`. A view therefore does not need every wallet
 * value threaded through props, and it re-renders only when a field it selects
 * changes.
 */
export function createWalletStore(initial) {
  let snapshot = { ...initial };
  const listeners = new Set();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(key, action) {
      const value =
        typeof action === "function" ? action(snapshot[key]) : action;
      if (Object.is(value, snapshot[key])) return;
      snapshot = { ...snapshot, [key]: value };
      notify();
    },
    /** Replace several fields at once; subscribers are told once, and only on a change. */
    publish(values) {
      let next = snapshot;
      for (const [key, value] of Object.entries(values)) {
        if (Object.is(value, next[key])) continue;
        if (next === snapshot) next = { ...snapshot };
        next[key] = value;
      }
      if (next === snapshot) return;
      snapshot = next;
      notify();
    },
  };
}

const WalletContext = createContext(null);

export function WalletStoreProvider({ store, children }) {
  return (
    <WalletContext.Provider value={store}>{children}</WalletContext.Provider>
  );
}

function useWalletStore() {
  const store = useContext(WalletContext);
  if (!store) throw new Error("WalletStoreProvider is required");
  return store;
}

/** Read one value derived from the store. `select` must return a stable value for an unchanged snapshot. */
export function useWalletSelector(select) {
  const store = useWalletStore();
  const getSnapshot = () => select(store.getSnapshot());
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

export function useWalletField(key) {
  const store = useWalletStore();
  const value = useWalletSelector((state) => state[key]);
  const setValue = useCallback(
    (action) => store.set(key, action),
    [store, key],
  );
  return [value, setValue];
}
