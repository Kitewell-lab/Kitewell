/** @vitest-environment jsdom */
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import OperationComposer from "./OperationComposer";
import { renderFlow } from "./test-harness/renderFlow";

const { buildEnvelopeMock, submitMock } = vi.hoisted(() => ({
  buildEnvelopeMock: vi.fn(async () => "AAAA_unsigned_xdr"),
  submitMock: vi.fn(async () => ({ hash: "a".repeat(64), ledger: 12 })),
}));

vi.mock("./freighter", () => ({
  buildComposedEnvelope: buildEnvelopeMock,
  submitComposedOperations: submitMock,
}));

const SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const DEST = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
const NETWORK = { id: "TESTNET", passphrase: "Test SDF Network ; September 2015" };

let view;

afterEach(() => {
  view?.unmount();
  view = undefined;
  vi.clearAllMocks();
});

function renderComposer(props = {}) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  view = renderFlow(OperationComposer, {
    publicKey: SOURCE,
    balances: [{ isNative: false, code: "USDC", issuer: DEST }],
    showToast: vi.fn(),
    network: NETWORK,
    ...props,
  });
  return view;
}

async function addPayment(amount = "10") {
  await view.type("Destination", DEST);
  await view.type("Amount", amount);
  await view.click("Add operation");
}

describe("OperationComposer", () => {
  it("adds, moves, duplicates and removes operations", async () => {
    renderComposer();
    expect(view.host.textContent).toContain("Multi-operation composer");
    expect(view.host.textContent).toContain("0 / 100");

    await addPayment();
    expect(view.host.textContent).toContain("1 / 100");
    expect(view.host.textContent).toContain("Payment · 10");

    await view.click("Duplicate");
    expect(view.host.textContent).toContain("2 / 100");
    await act(async () => {
      view.host.querySelector('[aria-label="Move operation 2 up"]').click();
    });
    await act(async () => {
      view.host.querySelector('[aria-label="Move operation 2 down"]').click();
    });

    await act(async () => {
      view.host.querySelector('[aria-label="Remove operation 1"]').click();
    });
    expect(view.host.textContent).toContain("1 / 100");

    await view.select("Operation type", "changeTrust");
    await view.type("Asset code (asset trustline)", "USDC");
    await view.type("Issuer (asset trustline)", DEST);
    await view.click("Add operation");
    expect(view.host.textContent).toContain("2 / 100");
    expect(view.host.textContent).toContain("Change trust");
  });

  it("exports, copies and imports a composition", async () => {
    const showToast = vi.fn();
    renderComposer({ showToast });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn(async () => {}) },
    });

    await addPayment("2");
    await view.click("Export as JSON");
    const exported = view.host.querySelector("#compose-export").value;
    expect(exported).toContain('"format": "kitewell-composition"');
    expect(exported).toContain('"networkId": "TESTNET"');
    await view.click("Copy JSON");
    expect(showToast).toHaveBeenCalledWith("Composition JSON copied.", "success");

    await view.type("Import composition JSON or envelope XDR", exported);
    await view.click("Import");
    expect(showToast).toHaveBeenCalledWith(
      expect.stringContaining("Imported 1 operation"),
      "success"
    );

    await view.type("Import composition JSON or envelope XDR", "{broken");
    await view.click("Import");
    expect(view.host.textContent).toContain("Composition JSON could not be read.");
  });

  it("builds the unsigned envelope with a SEP-7 link and submits", async () => {
    const showToast = vi.fn();
    renderComposer({ showToast });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn(async () => {}) },
    });

    await addPayment("1");
    await view.click("Build unsigned XDR");
    expect(buildEnvelopeMock).toHaveBeenCalledWith(SOURCE, expect.any(Array));
    expect(view.host.textContent).toContain("Unsigned envelope XDR");
    expect(view.host.querySelector("#compose-sep7-link").value).toContain(
      "web+stellar:tx?xdr="
    );
    await view.click("Copy unsigned XDR");
    await view.click("Copy SEP-7 link");
    expect(showToast).toHaveBeenCalledWith("SEP-7 link copied.", "success");

    await view.click("Sign & submit all");
    expect(submitMock).toHaveBeenCalledWith(SOURCE, expect.any(Array));
    expect(view.host.textContent).toContain("a".repeat(64));
    expect(view.host.textContent).toContain("0 / 100");
  });

  it("reports empty, invalid and failed actions without throwing", async () => {
    const showToast = vi.fn();
    renderComposer({ showToast });

    await view.click("Import");
    expect(showToast).toHaveBeenCalledWith(
      "Paste composition JSON or an envelope XDR first.",
      "error"
    );
    await view.click("Export as JSON");
    expect(showToast).toHaveBeenCalledWith(
      "Add at least one operation before exporting.",
      "error"
    );
    await view.click("Add operation");
    expect(showToast).toHaveBeenCalledWith("Destination is required.", "error");

    await addPayment("1");
    submitMock.mockRejectedValueOnce(new Error("Submit failed badly"));
    await view.click("Sign & submit all");
    expect(view.host.textContent).toContain("Submit failed badly");
  });

  it("asks for a wallet before building or signing", async () => {
    const showToast = vi.fn();
    renderComposer({ showToast, publicKey: "" });
    await addPayment("1");
    expect(
      [...view.host.querySelectorAll("button")].find(
        (item) => item.textContent.trim() === "Build unsigned XDR"
      ).disabled
    ).toBe(true);
    expect(
      [...view.host.querySelectorAll("button")].find(
        (item) => item.textContent.trim() === "Sign & submit all"
      ).disabled
    ).toBe(true);
  });
});
