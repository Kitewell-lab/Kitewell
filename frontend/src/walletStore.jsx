import { AppError } from "./i18n/core.js";
import {
  createContext,
  useCallback,
  useContext,
  useState,
  useSyncExternalStore,
} from "react";
import { getActiveNetworkId } from "./network";

export function createWalletStore(initial) {
  let snapshot = { ...initial };
  const listeners = new Set();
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
      for (const listener of listeners) listener();
    },
  };
}

const WalletContext = createContext(null);

export function WalletStoreProvider({ children }) {
  const [store] = useState(() =>
    createWalletStore({
      publicKey: null,
      networkId: getActiveNetworkId(),
      balances: [],
      accountDetails: null,
      loading: "",
      toast: null,
    }),
  );
  return (
    <WalletContext.Provider value={store}>{children}</WalletContext.Provider>
  );
}

function useWalletStore() {
  const store = useContext(WalletContext);
  if (!store) throw new AppError("WALLETSTOREPROVIDER_IS_REQUIRED");
  return store;
}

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
