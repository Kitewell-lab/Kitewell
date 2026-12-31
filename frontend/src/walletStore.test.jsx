// @vitest-environment jsdom
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderFlow } from "./test-harness/renderFlow";
import {
  createWalletStore,
  useWalletField,
  useWalletSelector,
  WalletStoreProvider,
} from "./walletStore.jsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function Key() {
  const publicKey = useWalletSelector((state) => state.publicKey);
  return <output>{publicKey ?? "none"}</output>;
}

function Counter() {
  const [count, setCount] = useWalletField("count");
  return (
    <button type="button" onClick={() => setCount((value) => value + 1)}>
      {`count ${count}`}
    </button>
  );
}

describe("createWalletStore", () => {
  it("replaces the snapshot and tells subscribers only on a change", () => {
    const store = createWalletStore({ publicKey: null, loading: "" });
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    const first = store.getSnapshot();

    store.set("publicKey", null);
    expect(store.getSnapshot()).toBe(first);
    expect(listener).not.toHaveBeenCalled();

    store.set("publicKey", "GABC");
    expect(store.getSnapshot()).toEqual({ publicKey: "GABC", loading: "" });
    expect(store.getSnapshot()).not.toBe(first);
    expect(listener).toHaveBeenCalledTimes(1);

    store.set("loading", (value) => `${value}trades`);
    expect(store.getSnapshot().loading).toBe("trades");

    unsubscribe();
    store.set("publicKey", "GXYZ");
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("publishes several fields with one notification", () => {
    const store = createWalletStore({ publicKey: null, networkId: "TESTNET", loading: "" });
    const listener = vi.fn();
    store.subscribe(listener);

    store.publish({ publicKey: null, networkId: "TESTNET", loading: "" });
    expect(listener).not.toHaveBeenCalled();

    store.publish({ publicKey: "GABC", networkId: "FUTURENET", loading: "" });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toEqual({ publicKey: "GABC", networkId: "FUTURENET", loading: "" });
  });

  it("does not share the initial object with the caller", () => {
    const initial = { publicKey: null };
    const store = createWalletStore(initial);
    store.set("publicKey", "GABC");
    expect(initial.publicKey).toBeNull();
  });
});

describe("wallet store hooks", () => {
  let view;
  afterEach(() => {
    view?.unmount();
    view = undefined;
  });

  it("re-renders a subscriber when its field changes", () => {
    const store = createWalletStore({ publicKey: null });
    view = renderFlow(() => (
      <WalletStoreProvider store={store}>
        <Key />
      </WalletStoreProvider>
    ));
    expect(view.host.textContent).toBe("none");
    act(() => store.publish({ publicKey: "GABC" }));
    expect(view.host.textContent).toBe("GABC");
  });

  it("writes through useWalletField", async () => {
    const store = createWalletStore({ count: 1 });
    view = renderFlow(() => (
      <WalletStoreProvider store={store}>
        <Counter />
      </WalletStoreProvider>
    ));
    await view.click("count 1");
    expect(store.getSnapshot().count).toBe(2);
    expect(view.host.textContent).toBe("count 2");
  });

  it("refuses to render outside a provider", () => {
    expect(() => renderToStaticMarkup(<Key />)).toThrow("WalletStoreProvider is required");
  });
});
