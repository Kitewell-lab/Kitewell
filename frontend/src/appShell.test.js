// @vitest-environment jsdom
import { act, createElement, Fragment, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureBoundary } from "./FeatureBoundary.jsx";
import { tabFromHash, tabSlug, TABS, useHashTab } from "./tabRouting.js";
import {
  WalletStoreProvider,
  useWalletField,
  useWalletSelector,
} from "./walletStore.jsx";

let container;
let root;
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, "", "/kitewell/");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("routed application shell", () => {
  it("round-trips every tab, and falls back to Wallet for unrecognized hashes", () => {
    for (const tab of TABS) expect(tabFromHash("#" + tabSlug(tab))).toBe(tab);
    expect(tabFromHash("#/web-auth")).toBe("Web auth");
    expect(tabFromHash("#typo")).toBe("Wallet");
    expect(tabFromHash("")).toBe("Wallet");
  });

  it("opens a deep link and reacts to hash navigation", async () => {
    window.history.replaceState(null, "", "#send");
    function Probe() {
      const [tab, navigate] = useHashTab();
      return createElement("button", { onClick: () => navigate("Fees") }, tab);
    }
    await act(() => root.render(createElement(Probe)));
    expect(container.textContent).toBe("Send");
    await act(async () => {
      container.querySelector("button").click();
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(window.location.hash).toBe("#fees");
    expect(container.textContent).toBe("Fees");
    await act(async () => {
      window.history.replaceState(null, "", "#send");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(container.textContent).toBe("Send");
  });

  it("isolates a failed feature and permits a different feature to render", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    function Broken() {
      throw new Error("fixture failure");
    }
    function Shell() {
      const [tab, setTab] = useState("Broken");
      return createElement(
        Fragment,
        null,
        createElement("button", { onClick: () => setTab("Healthy") }, "Switch"),
        createElement(
          FeatureBoundary,
          { key: tab },
          tab === "Broken"
            ? createElement(Broken)
            : createElement("p", null, "Healthy"),
        ),
      );
    }
    await act(() => root.render(createElement(Shell)));
    expect(container.querySelector("[role=alert]").textContent).toContain(
      "This section could not load",
    );
    await act(() => container.querySelector("button").click());
    expect(container.textContent).toContain("Healthy");
  });

  it("a wallet address subscriber does not render on an unrelated toast update", async () => {
    const renders = vi.fn();
    function AddressFeature() {
      const address = useWalletSelector((state) => state.publicKey);
      renders();
      return createElement("p", null, address ?? "Disconnected");
    }
    function ToastControl() {
      const [, setToast] = useWalletField("toast");
      return createElement(
        "button",
        { onClick: () => setToast({ message: "Updated" }) },
        "Toast",
      );
    }
    await act(() =>
      root.render(
        createElement(
          WalletStoreProvider,
          null,
          createElement(AddressFeature),
          createElement(ToastControl),
        ),
      ),
    );
    expect(renders).toHaveBeenCalledTimes(1);
    await act(() => container.querySelector("button").click());
    expect(renders).toHaveBeenCalledTimes(1);
  });
});
