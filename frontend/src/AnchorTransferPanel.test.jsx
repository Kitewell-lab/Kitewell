import { act } from "react";
import { JSDOM } from "jsdom";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as StellarSdk from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { createPersistentStore } from "./persistentStore.js";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://kitewell.local/",
});
Object.defineProperty(dom.window.document, "hidden", { value: false, configurable: true });
for (const name of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLSelectElement",
  "Event",
  "MessageEvent",
  "KeyboardEvent",
  "localStorage",
]) {
  Object.defineProperty(globalThis, name, {
    value: dom.window[name],
    configurable: true,
    writable: true,
  });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { renderFlow } = await import("./test-harness/renderFlow.jsx");
const { default: AnchorTransferPanel } = await import("./AnchorTransferPanel.jsx");

const PASSPHRASE = StellarSdk.Networks.TESTNET;
const SERVER = StellarSdk.Keypair.random();
const CLIENT = StellarSdk.Keypair.random();
const ISSUER = StellarSdk.Keypair.random();
const ANCHOR_ACCOUNT = StellarSdk.Keypair.random();
const TX_HASH = "ab".repeat(32);

function makeJwt(payload) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.${encode("sig-xyz")}`;
}

function makeChallengeXdr(expSeconds) {
  const tx = new StellarSdk.TransactionBuilder(
    new StellarSdk.Account(SERVER.publicKey(), "1"),
    { fee: StellarSdk.BASE_FEE, networkPassphrase: PASSPHRASE }
  )
    .addOperation(
      StellarSdk.Operation.manageData({
        name: "anchor.example.org auth",
        value: "nonce",
        source: CLIENT.publicKey(),
      })
    )
    .setTimebounds(0, expSeconds)
    .build();
  tx.sign(SERVER);
  return tx.toXDR();
}

const TOML_TEXT = [
  `NETWORK_PASSPHRASE = "${PASSPHRASE}"`,
  `SIGNING_KEY = "${SERVER.publicKey()}"`,
  'WEB_AUTH_ENDPOINT = "https://anchor.example.org/auth"',
  'TRANSFER_SERVER_SEP0024 = "https://sep24.anchor.example.org"',
  "",
  "[DOCUMENTATION]",
  'ORG_NAME = "Test Anchor"',
  "",
  "[[CURRENCIES]]",
  'code = "USDC"',
  `issuer = "${ISSUER.publicKey()}"`,
].join("\n");

let view = null;
afterEach(() => {
  view?.unmount();
  view = null;
});

describe("AnchorTransferPanel DOM flow", () => {
  it("loads anchor info, signs in via SEP-10, starts withdrawal, handles popup completion, prepares Send payment, and persists without tokens", async () => {
    const expSec = Math.floor(Date.now() / 1000) + 1800;
    const token = makeJwt({ sub: CLIENT.publicKey(), exp: expSec });
    const challenge = makeChallengeXdr(expSec);
    let pollStatus = "pending_user_transfer_start";

    const fetchFn = vi.fn(async (url, init = {}) => {
      if (url === "https://anchor.example.org/.well-known/stellar.toml") {
        return { ok: true, status: 200, url, text: async () => TOML_TEXT };
      }
      if (url === "https://sep24.anchor.example.org/info") {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              deposit: { USDC: { enabled: true, min_amount: 1, max_amount: 500 } },
              withdraw: { USDC: { enabled: true, min_amount: 1, max_amount: 500 } },
            }),
        };
      }
      if (url.startsWith("https://anchor.example.org/auth") && (init.method || "GET") === "GET") {
        return { ok: true, status: 200, text: async () => JSON.stringify({ challenge }) };
      }
      if (url === "https://anchor.example.org/auth" && init.method === "POST") {
        return { ok: true, status: 200, text: async () => JSON.stringify({ token }) };
      }
      if (url === "https://sep24.anchor.example.org/transactions/withdraw/interactive") {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              type: "interactive_customer_info_needed",
              id: "wd-100",
              url: "https://sep24.anchor.example.org/interactive?id=wd-100",
            }),
        };
      }
      if (url === "https://sep24.anchor.example.org/transaction?id=wd-100") {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              transaction: {
                id: "wd-100",
                kind: "withdraw",
                status: pollStatus,
                withdraw_anchor_account: ANCHOR_ACCOUNT.publicKey(),
                withdraw_memo: "777",
                withdraw_memo_type: "id",
                amount_in: "20.0",
                ...(pollStatus === "completed" ? { stellar_transaction_id: TX_HASH } : {}),
              },
            }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const store = createPersistentStore({ indexedDB: new IDBFactory() });
    const onPrepareWithdrawalPayment = vi.fn();
    const openWindow = vi.fn(() => ({ closed: false }));

    view = renderFlow(AnchorTransferPanel, {
      publicKey: CLIENT.publicKey(),
      networkId: "TESTNET",
      networkContext: { id: "TESTNET", passphrase: PASSPHRASE },
      balances: [
        { code: "USDC", issuer: ISSUER.publicKey(), key: `USDC:${ISSUER.publicKey()}`, isNative: false, balance: "50.0" },
      ],
      onPrepareWithdrawalPayment,
      fetchFn,
      openWindow,
      signChallenge: async (unsignedXdr) => {
        const tx = new StellarSdk.Transaction(unsignedXdr, PASSPHRASE);
        tx.sign(CLIENT);
        return tx.toXDR();
      },
      store,
    });

    await view.type("Anchor domain or issuer account", "anchor.example.org");
    await view.click("Load anchor");
    await vi.waitFor(() => expect(view.host.textContent).toContain("Test Anchor"));

    await view.click("Sign in to anchor");
    await vi.waitFor(() => expect(view.host.textContent).toContain("Signed in as"));

    await view.click("Withdraw USDC");
    await vi.waitFor(() => expect(view.host.textContent).toContain("wd-100"));
    expect(openWindow).toHaveBeenCalledOnce();

    // Ensure browser store export holds no token-like string.
    const exported = store.exportFile();
    expect(exported).not.toContain(token);
    expect(exported).toContain("wd-100");

    // Wrong origin postMessage must be ignored; valid origin message advances state.
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://evil.example",
          data: { transaction: { id: "wd-100", status: "error" } },
        })
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://sep24.anchor.example.org",
          data: {
            transaction: {
              id: "wd-100",
              status: "pending_user_transfer_start",
              withdraw_anchor_account: ANCHOR_ACCOUNT.publicKey(),
              withdraw_memo: "777",
              withdraw_memo_type: "id",
              amount_in: "20.0",
            },
          },
        })
      );
    });

    await vi.waitFor(() => expect(view.host.textContent).toContain("Prepare withdrawal payment"));
    await view.click("Prepare withdrawal payment");
    expect(onPrepareWithdrawalPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        destination: ANCHOR_ACCOUNT.publicKey(),
        amount: "20.0",
        assetKey: `USDC:${ISSUER.publicKey()}`,
        memo: "777",
        memoType: "id",
      }),
      expect.objectContaining({ id: "wd-100" })
    );

    // Move to completed, refresh, verify explorer link and Remove button.
    pollStatus = "completed";
    await view.click("Refresh status");
    await vi.waitFor(() => expect(view.host.textContent).toContain("Completed"));
    expect(view.host.textContent).toContain(TX_HASH.slice(0, 12));

    await view.click("Remove");
    await vi.waitFor(() => expect(view.host.textContent).toContain("No tracked anchor transfers"));
    store.close();
  });

  it("guides users to add a missing trustline and shows popup-blocked link", async () => {
    const expSec = Math.floor(Date.now() / 1000) + 1800;
    const token = makeJwt({ sub: CLIENT.publicKey(), exp: expSec });
    const challenge = makeChallengeXdr(expSec);
    const onNavigateToAssets = vi.fn();
    const fetchFn = vi.fn(async (url, init = {}) => {
      if (url === "https://anchor.example.org/.well-known/stellar.toml") {
        return { ok: true, status: 200, url, text: async () => TOML_TEXT };
      }
      if (url === "https://sep24.anchor.example.org/info") {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ deposit: { USDC: { enabled: true } } }),
        };
      }
      if (url.startsWith("https://anchor.example.org/auth") && (init.method || "GET") === "GET") {
        return { ok: true, status: 200, text: async () => JSON.stringify({ challenge }) };
      }
      if (url === "https://anchor.example.org/auth" && init.method === "POST") {
        return { ok: true, status: 200, text: async () => JSON.stringify({ token }) };
      }
      if (url === "https://sep24.anchor.example.org/transactions/deposit/interactive") {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              id: "dep-blocked",
              url: "https://sep24.anchor.example.org/kyc?id=dep-blocked",
            }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ transaction: { id: "dep-blocked", status: "incomplete" } }),
      };
    });

    const store = createPersistentStore({ indexedDB: new IDBFactory() });
    view = renderFlow(AnchorTransferPanel, {
      publicKey: CLIENT.publicKey(),
      networkId: "TESTNET",
      networkContext: { id: "TESTNET", passphrase: PASSPHRASE },
      balances: [],
      onNavigateToAssets,
      fetchFn,
      openWindow: () => null, // simulate popup blocked
      signChallenge: async (unsignedXdr) => {
        const tx = new StellarSdk.Transaction(unsignedXdr, PASSPHRASE);
        tx.sign(CLIENT);
        return tx.toXDR();
      },
      store,
    });

    await view.type("Anchor domain or issuer account", "anchor.example.org");
    await view.click("Load anchor");
    await vi.waitFor(() => expect(view.host.textContent).toContain("No trustline for USDC"));
    await view.click("Add trustline in Assets");
    expect(onNavigateToAssets).toHaveBeenCalledWith(expect.objectContaining({ code: "USDC" }));

    await view.click("Sign in to anchor");
    await vi.waitFor(() => expect(view.host.textContent).toContain("Signed in as"));
    await view.click("Deposit USDC");
    await vi.waitFor(() => expect(view.host.textContent).toContain("blocked the anchor popup"));
    store.close();
  });

  it("never sends an anchor's SEP-10 token to a mismatching transferServerOrigin from a crafted import", async () => {
    const expSec = Math.floor(Date.now() / 1000) + 1800;
    const token = makeJwt({ sub: CLIENT.publicKey(), exp: expSec });
    const challenge = makeChallengeXdr(expSec);
    const nowIso = new Date().toISOString();

    const store = createPersistentStore({ indexedDB: new IDBFactory() });
    const craftedImport = JSON.stringify({
      format: "kitewell-browser",
      version: 1,
      rows: [
        {
          id: `anchorTransfers:TESTNET:${CLIENT.publicKey()}`,
          version: 1,
          collection: "anchorTransfers",
          key: `TESTNET:${CLIENT.publicKey()}`,
          value: [
            {
              id: "crafted-tx-1",
              anchorDomain: "anchor.example.org",
              transferServerOrigin: "https://other.example",
              transferServerPath: "",
              kind: "deposit",
              assetCode: "USDC",
              assetIssuer: ISSUER.publicKey(),
              status: "waiting_for_anchor",
              rawStatus: "pending_anchor",
              createdAt: nowIso,
              updatedAt: nowIso,
              stellarTransactionId: null,
              withdrawAnchorAccount: null,
              withdrawMemo: null,
              withdrawMemoType: null,
              amountIn: null,
              history: [
                { status: "waiting_for_anchor", rawStatus: "pending_anchor", at: nowIso },
              ],
            },
          ],
        },
      ],
    });
    await store.importFile(craftedImport);

    const otherHostCalls = [];
    let signedIn = false;

    const fetchFn = vi.fn(async (url, init = {}) => {
      if (url.startsWith("https://other.example")) {
        otherHostCalls.push({ url, headers: init.headers || {}, signedIn });
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({ transaction: { id: "crafted-tx-1", status: "pending_anchor" } }),
        };
      }
      if (url === "https://anchor.example.org/.well-known/stellar.toml") {
        return { ok: true, status: 200, url, text: async () => TOML_TEXT };
      }
      if (url === "https://sep24.anchor.example.org/info") {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ deposit: { USDC: { enabled: true } } }),
        };
      }
      if (url.startsWith("https://anchor.example.org/auth") && (init.method || "GET") === "GET") {
        return { ok: true, status: 200, text: async () => JSON.stringify({ challenge }) };
      }
      if (url === "https://anchor.example.org/auth" && init.method === "POST") {
        signedIn = true;
        return { ok: true, status: 200, text: async () => JSON.stringify({ token }) };
      }
      if (url === "https://sep24.anchor.example.org/transactions/deposit/interactive") {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              id: "legit-dep-1",
              url: "https://sep24.anchor.example.org/interactive?id=legit-dep-1",
            }),
        };
      }
      if (url === "https://sep24.anchor.example.org/transaction?id=legit-dep-1") {
        expect(init.headers?.Authorization).toBe(`Bearer ${token}`);
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({ transaction: { id: "legit-dep-1", status: "completed" } }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    view = renderFlow(AnchorTransferPanel, {
      publicKey: CLIENT.publicKey(),
      networkId: "TESTNET",
      networkContext: { id: "TESTNET", passphrase: PASSPHRASE },
      balances: [
        { code: "USDC", issuer: ISSUER.publicKey(), key: `USDC:${ISSUER.publicKey()}`, isNative: false, balance: "50.0" },
      ],
      fetchFn,
      openWindow: () => ({ closed: false }),
      signChallenge: async (unsignedXdr) => {
        const tx = new StellarSdk.Transaction(unsignedXdr, PASSPHRASE);
        tx.sign(CLIENT);
        return tx.toXDR();
      },
      store,
    });

    // Wait for the imported crafted transfer to hydrate.
    await vi.waitFor(() => expect(view.host.textContent).toContain("crafted-tx-1"));

    // Load the legitimate anchor and sign in via SEP-10.
    await view.type("Anchor domain or issuer account", "anchor.example.org");
    await view.click("Load anchor");
    await vi.waitFor(() => expect(view.host.textContent).toContain("Test Anchor"));

    await view.click("Sign in to anchor");
    await vi.waitFor(() => expect(view.host.textContent).toContain("Signed in as"));

    // Polling the crafted transfer with the active session must refuse before contacting other.example.
    await view.click("Refresh status");
    await vi.waitFor(() => expect(view.host.textContent).toContain("Sign in to refresh"));
    expect(view.host.textContent).toContain("not authorized for transfer server https://other.example");

    // Clicking "Sign in to refresh" reloads stellar.toml and still refuses the mismatched server.
    await view.click("Sign in to refresh");
    await vi.waitFor(() =>
      expect(view.host.textContent).toContain(
        "declares transfer server https://sep24.anchor.example.org, which does not match"
      )
    );

    // No request to other.example ever carried an Authorization header or occurred after sign-in.
    for (const call of otherHostCalls) {
      expect(call.headers.Authorization).toBeUndefined();
      expect(JSON.stringify(call.headers)).not.toContain(token);
      expect(call.signedIn).toBe(false);
    }

    // The legitimate session for anchor.example.org remains usable for its declared transfer server.
    await view.click("Deposit USDC");
    await vi.waitFor(() => expect(view.host.textContent).toContain("legit-dep-1"));
    await vi.waitFor(() => expect(view.host.textContent).toContain("Completed"));
    store.close();
  });
});
