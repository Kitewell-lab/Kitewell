import { JSDOM } from "jsdom";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockWallet } from "./test-harness/mockWallet";
import {
  createRpcTransport,
  createScriptedNetwork,
} from "./test-harness/scriptedNetwork";

const injected = vi.hoisted(() => ({ wallet: null, rpc: null }));
vi.mock("@stellar/freighter-api", () => ({
  isConnected: (...args) => injected.wallet.api.isConnected(...args),
  setAllowed: (...args) => injected.wallet.api.setAllowed(...args),
  getAddress: (...args) => injected.wallet.api.getAddress(...args),
  getNetwork: (...args) => injected.wallet.api.getNetwork(...args),
  getNetworkDetails: (...args) => injected.wallet.api.getNetworkDetails(...args),
  signTransaction: (...args) => injected.wallet.api.signTransaction(...args),
  signAuthEntry: (...args) => injected.wallet.api.signAuthEntry(...args),
}));
vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const sdk = await importOriginal();
  return {
    ...sdk,
    rpc: {
      ...sdk.rpc,
      Server: function MockRpcServer() {
        return injected.rpc;
      },
    },
  };
});

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/",
});
for (const name of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "Event",
  "KeyboardEvent",
  "localStorage",
]) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: dom.window[name],
  });
}

const { renderFlow } = await import("./test-harness/renderFlow");
const App = (await import("./App.jsx")).default;
const { persistentStore } = await import("./persistentStore.js");
const { setActiveNetwork } = await import("./network");
const { resetHorizon429BackoffForTests } = await import("./stellar");

const flush = async (ms = 25) => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
};

/** The feature views are separate chunks; the App must hand them wallet state through the store. */
describe("feature views inside the App", () => {
  let restoreFetch;
  let view;

  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    setActiveNetwork("TESTNET");
    resetHorizon429BackoffForTests();
    const memory = new Map();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key) => memory.get(key) ?? null,
        setItem: (key, value) => memory.set(key, String(value)),
        removeItem: (key) => memory.delete(key),
        clear: () => memory.clear(),
      },
    });
    injected.wallet = createMockWallet();
    await persistentStore.open();
    restoreFetch = createScriptedNetwork().install();
    injected.rpc = createRpcTransport();
    view = renderFlow(App);
    await flush();
  });

  afterEach(() => {
    view?.unmount();
    restoreFetch?.();
  });

  async function openTab(name) {
    const tab = [...view.host.querySelectorAll('[role="tab"]')].find(
      (item) => item.textContent.trim() === name
    );
    expect(tab, `tab ${name}`).toBeTruthy();
    await act(async () => tab.click());
    await flush(80);
    return view.host.querySelector('[role="tabpanel"]');
  }

  it("shows the pending queue only once the wallet is connected", async () => {
    let panel = await openTab("Pending");
    expect(panel.textContent).toContain("Pending transactions");
    expect(panel.textContent).toContain("Connect Freighter to read the pending transaction queue.");
    expect(view.button("Refresh").disabled).toBe(true);

    await openTab("Wallet");
    await view.click("Connect Freighter");
    await flush(80);
    panel = await openTab("Pending");
    expect(panel.textContent).not.toContain("Connect Freighter to read the pending transaction queue.");
    expect(view.button("Refresh").disabled).toBe(false);
  });

  it("keeps the muxed form state in the App across a tab switch", async () => {
    await openTab("Muxed");
    await view.type("Base account (G…)", injected.wallet.address());
    await view.type("Id (unsigned 64-bit)", "7");
    await view.click("Build M address");
    await flush();
    let panel = view.host.querySelector('[role="tabpanel"]');
    const muxed = panel.querySelector(".info-box code")?.textContent ?? "";
    expect(muxed).toMatch(/^M[A-Z2-7]{68}$/);

    await openTab("Fees");
    expect(view.host.querySelector('[role="tabpanel"]').textContent).toContain("Network fee");
    panel = await openTab("Muxed");
    expect(view.field("Id (unsigned 64-bit)").value).toBe("7");
    expect(panel.textContent).toContain(muxed);

    await view.type("Muxed address (M…)", muxed);
    await view.click("Split M address");
    await flush();
    expect(view.host.querySelector('[role="tabpanel"]').textContent).toContain(injected.wallet.address());
  });

  it("opens the trade history view", async () => {
    const panel = await openTab("Trades");
    expect(panel.textContent).toContain("Trade history");
    expect(view.button("Refresh").disabled).toBe(true);
  });
});
