import { describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import * as StellarSdk from "@stellar/stellar-sdk";
import { createPersistentStore } from "./persistentStore.js";
import {
  ANCHOR_TRANSFER_STATUSES,
  anchorTransferExplorerUrl,
  createAnchorTransferPoller,
  createAnchorTransferRecord,
  fetchAnchorTransactionStatus,
  isTerminalAnchorStatus,
  loadAnchorTransfers,
  mergeAnchorTransferUpdate,
  normalizeAnchorStatus,
  removeAnchorTransfer,
  sessionMatchesTransferServer,
  transferServerUrlsMatch,
  upsertAnchorTransfer,
} from "./anchorTransferTracker.js";

const ACCOUNT = StellarSdk.Keypair.random().publicKey();
const ANCHOR_ACCOUNT = StellarSdk.Keypair.random().publicKey();
const ISSUER = StellarSdk.Keypair.random().publicKey();
const TX_HASH = "a1b2c3d4".repeat(8);
const NOW = Date.parse("2026-12-22T12:00:00Z");

describe("normalizeAnchorStatus", () => {
  it("maps documented SEP-24 statuses and preserves unknown raw statuses", () => {
    expect(normalizeAnchorStatus("incomplete")).toMatchObject({
      status: "waiting_for_user",
      label: ANCHOR_TRANSFER_STATUSES.waiting_for_user,
      rawStatus: "incomplete",
      terminal: false,
    });
    expect(normalizeAnchorStatus("pending_user_transfer_start")).toMatchObject({
      status: "waiting_for_payment",
      terminal: false,
    });
    expect(normalizeAnchorStatus("pending_anchor")).toMatchObject({
      status: "waiting_for_anchor",
      terminal: false,
    });
    expect(normalizeAnchorStatus("pending_stellar")).toMatchObject({
      status: "waiting_for_anchor",
      terminal: false,
    });
    expect(normalizeAnchorStatus("completed")).toMatchObject({
      status: "completed",
      terminal: true,
    });
    expect(normalizeAnchorStatus("error")).toMatchObject({
      status: "failed",
      terminal: true,
    });
    expect(normalizeAnchorStatus("expired")).toMatchObject({
      status: "expired",
      terminal: true,
    });
    expect(normalizeAnchorStatus("custom_kyc_review")).toMatchObject({
      status: "unknown",
      rawStatus: "custom_kyc_review",
      terminal: false,
    });
    expect(isTerminalAnchorStatus("completed")).toBe(true);
    expect(isTerminalAnchorStatus("waiting_for_anchor")).toBe(false);
  });
});

describe("persistent anchor transfer store and secret safety", () => {
  it("persists per network/wallet, survives reload, exports without tokens, and removes only finished transfers", async () => {
    const indexedDB = new IDBFactory();
    const storeA = createPersistentStore({ indexedDB, now: () => NOW });

    const record = createAnchorTransferRecord({
      id: "sep24-tx-100",
      anchorDomain: "anchor.example.org",
      transferServerUrl: "https://sep24.anchor.example.org/v1",
      kind: "withdraw",
      assetCode: "USDC",
      assetIssuer: ISSUER,
      rawStatus: "incomplete",
      nowMs: NOW,
    });

    await upsertAnchorTransfer("TESTNET", ACCOUNT, record, storeA);
    const exported = storeA.exportFile();
    expect(exported).not.toMatch(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
    expect(exported).not.toMatch(/"(?:token|signedXdr|secret|seed)"/i);

    // Simulate closing and reopening the Lab between polls.
    storeA.close();
    const storeB = createPersistentStore({ indexedDB, now: () => NOW + 10_000 });
    const reloaded = await loadAnchorTransfers("TESTNET", ACCOUNT, storeB);
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0]).toMatchObject({
      id: "sep24-tx-100",
      anchorDomain: "anchor.example.org",
      transferServerOrigin: "https://sep24.anchor.example.org",
      transferServerPath: "/v1",
      kind: "withdraw",
      assetCode: "USDC",
      status: "waiting_for_user",
    });

    // Unfinished transfer cannot be removed by default.
    await expect(
      removeAnchorTransfer("TESTNET", ACCOUNT, "sep24-tx-100", { store: storeB })
    ).rejects.toThrow(/finished/i);

    // Advance to completed with Stellar hash and verify timeline + explorer link + removal.
    const completed = mergeAnchorTransferUpdate(
      reloaded[0],
      { rawStatus: "completed", stellarTransactionId: TX_HASH },
      NOW + 20_000
    );
    await upsertAnchorTransfer("TESTNET", ACCOUNT, completed, storeB);
    expect(completed.history).toHaveLength(2);
    expect(anchorTransferExplorerUrl("TESTNET", completed)).toContain(TX_HASH);

    // Export/import round-trip into a fresh browser store.
    const exportedCompleted = storeB.exportFile();
    const storeC = createPersistentStore({ indexedDB: new IDBFactory(), now: () => NOW + 30_000 });
    await storeC.importFile(exportedCompleted);
    expect(await loadAnchorTransfers("TESTNET", ACCOUNT, storeC)).toHaveLength(1);
    storeC.close();

    const remaining = await removeAnchorTransfer("TESTNET", ACCOUNT, "sep24-tx-100", {
      store: storeB,
    });
    expect(remaining).toEqual([]);
    storeB.close();
  });

  it("refuses token-shaped values or secret keys in anchorTransfers storage", async () => {
    const store = createPersistentStore({ indexedDB: new IDBFactory(), now: () => NOW });
    const base = createAnchorTransferRecord({
      id: "sep24-tx-safe",
      anchorDomain: "anchor.example.org",
      transferServerUrl: "https://sep24.anchor.example.org",
      kind: "deposit",
      assetCode: "USDC",
      rawStatus: "incomplete",
      nowMs: NOW,
    });

    const jwtValue = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJHQUFBIn0.c2lnbmF0dXJlMTIz";
    await expect(
      store.writeAnchorTransfers(`TESTNET:${ACCOUNT}`, [{ ...base, token: jwtValue }])
    ).rejects.toThrow(/Sensitive/i);

    await expect(
      store.writeAnchorTransfers(`TESTNET:${ACCOUNT}`, [{ ...base, id: jwtValue }])
    ).rejects.toThrow(/Sensitive/i);

    await expect(
      store.writeAnchorTransfers(`TESTNET:${ACCOUNT}`, [
        { ...base, transferServerOrigin: "http://insecure.example.org" },
      ])
    ).rejects.toThrow(/origin/i);

    await expect(
      store.writeAnchorTransfers(`TESTNET:${ACCOUNT}`, [
        { ...base, transferServerOrigin: "https://anchor.example.org/extra-path" },
      ])
    ).rejects.toThrow(/origin/i);

    await expect(
      store.writeAnchorTransfers(`TESTNET:${ACCOUNT}`, [
        { ...base, anchorDomain: "not-a-domain" },
      ])
    ).rejects.toThrow(/domain/i);

    await expect(
      store.writeAnchorTransfers(`TESTNET:${ACCOUNT}`, [
        { ...base, transferServerPath: "no-leading-slash" },
      ])
    ).rejects.toThrow(/path/i);

    await expect(
      store.writeAnchorTransfers(`TESTNET:${ACCOUNT}`, [
        { ...base, kind: "swap" },
      ])
    ).rejects.toThrow(/Invalid anchor transfer/);

    await expect(
      store.writeAnchorTransfers(`TESTNET:${ACCOUNT}`, [
        { ...base, assetIssuer: "NOT_A_KEY" },
      ])
    ).rejects.toThrow(/Invalid anchor transfer/);

    await expect(
      store.writeAnchorTransfers(`TESTNET:${ACCOUNT}`, [
        { ...base, history: [{ status: "bad", rawStatus: "x", at: base.createdAt }] },
      ])
    ).rejects.toThrow(/timeline/i);

    await expect(
      store.writeAnchorTransfers(`TESTNET:${ACCOUNT}`, [
        { ...base, createdAt: "not-a-date" },
      ])
    ).rejects.toThrow(/timestamp/i);

    await expect(
      store.writeAnchorTransfers(`TESTNET:${ACCOUNT}`, [base, base])
    ).rejects.toThrow(/id/i);

    store.close();
  });
});

describe("fetchAnchorTransactionStatus and createAnchorTransferPoller", () => {
  it("polls across status transitions with backoff, stops on terminal status, and stops on tab hide", async () => {
    let clock = NOW;
    const scheduled = [];
    let nextTimerId = 1;
    const visibilityListeners = new Set();
    const fakeDocument = {
      hidden: false,
      addEventListener: (event, fn) => {
        if (event === "visibilitychange") visibilityListeners.add(fn);
      },
      removeEventListener: (event, fn) => {
        if (event === "visibilitychange") visibilityListeners.delete(fn);
      },
    };

    const responses = [
      { id: "tx-poll-1", status: "pending_user_transfer_start", withdraw_anchor_account: ANCHOR_ACCOUNT, withdraw_memo: "42", withdraw_memo_type: "id" },
      { id: "tx-poll-1", status: "pending_user_transfer_start" }, // unchanged -> triggers backoff
      { id: "tx-poll-1", status: "pending_anchor" },
      { id: "tx-poll-1", status: "completed", stellar_transaction_id: TX_HASH },
    ];
    let callIndex = 0;
    const fetchFn = vi.fn(async (url, init) => {
      expect(url).toBe("https://sep24.anchor.example.org/transaction?id=tx-poll-1");
      expect(init.headers.Authorization).toBe("Bearer valid-token");
      const tx = responses[Math.min(callIndex, responses.length - 1)];
      callIndex += 1;
      return { ok: true, status: 200, text: async () => JSON.stringify({ transaction: tx }) };
    });

    const initial = createAnchorTransferRecord({
      id: "tx-poll-1",
      anchorDomain: "anchor.example.org",
      transferServerUrl: "https://sep24.anchor.example.org",
      kind: "withdraw",
      assetCode: "USDC",
      rawStatus: "incomplete",
      nowMs: clock,
    });

    const updates = [];
    const poller = createAnchorTransferPoller({
      transfer: initial,
      getSession: () => ({
        transferServerUrl: "https://sep24.anchor.example.org",
        isExpired: () => false,
        getAuthorizationHeader: () => "Bearer valid-token",
      }),
      fetchFn,
      nowMs: () => clock,
      onUpdate: (updated) => updates.push(updated),
      baseDelayMs: 1000,
      maxDelayMs: 8000,
      backoffFactor: 2,
      documentTarget: fakeDocument,
      setTimeoutFn: (fn, ms) => {
        const id = nextTimerId++;
        scheduled.push({ id, fn, ms, cleared: false });
        return id;
      },
      clearTimeoutFn: (id) => {
        const item = scheduled.find((entry) => entry.id === id);
        if (item) item.cleared = true;
      },
    });

    poller.start();
    await vi.waitFor(() => expect(updates).toHaveLength(1));
    expect(updates[0].status).toBe("waiting_for_payment");
    expect(scheduled[0].ms).toBe(1000);

    // Fire 2nd poll (unchanged status -> backoff doubles to 2000ms)
    clock += 1000;
    scheduled[0].fn();
    await vi.waitFor(() => expect(updates).toHaveLength(2));
    expect(scheduled[1].ms).toBe(2000);

    // Hide the tab: pending timer must be cleared and no poll runs while hidden.
    fakeDocument.hidden = true;
    visibilityListeners.forEach((fn) => fn());
    expect(scheduled[1].cleared).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    // Show the tab again: resumes polling -> pending_anchor resets backoff to 1000ms.
    clock += 5000;
    fakeDocument.hidden = false;
    visibilityListeners.forEach((fn) => fn());
    await vi.waitFor(() => expect(updates).toHaveLength(3));
    expect(updates[2].status).toBe("waiting_for_anchor");
    expect(scheduled[2].ms).toBe(1000);

    // Final poll reaches terminal completed status and stops automatically.
    clock += 1000;
    scheduled[2].fn();
    await vi.waitFor(() => expect(updates).toHaveLength(4));
    expect(updates[3].status).toBe("completed");
    expect(updates[3].stellarTransactionId).toBe(TX_HASH);
    expect(updates[3].history.map((h) => h.status)).toEqual([
      "waiting_for_user",
      "waiting_for_payment",
      "waiting_for_anchor",
      "completed",
    ]);
    expect(poller.isRunning()).toBe(false);
    expect(visibilityListeners.size).toBe(0);
  });

  it("stops and requests fresh web-auth when anchor replies 401 or session is expired", async () => {
    const transfer = createAnchorTransferRecord({
      id: "tx-auth-1",
      anchorDomain: "anchor.example.org",
      transferServerUrl: "https://sep24.anchor.example.org",
      kind: "deposit",
      assetCode: "USDC",
      rawStatus: "pending_anchor",
      nowMs: NOW,
    });

    const cleared = vi.fn();
    const fetch401 = vi.fn(async () => ({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error: "Token expired" }),
    }));
    await expect(
      fetchAnchorTransactionStatus({
        transfer,
        session: {
          transferServerUrl: "https://sep24.anchor.example.org",
          isExpired: () => false,
          getAuthorizationHeader: () => "Bearer old",
          clear: cleared,
        },
        fetchFn: fetch401,
        nowMs: NOW,
      })
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(cleared).toHaveBeenCalledOnce();

    const authRequests = [];
    const poller = createAnchorTransferPoller({
      transfer,
      getSession: () => ({
        transferServerUrl: "https://sep24.anchor.example.org",
        isExpired: () => true,
      }),
      fetchFn: vi.fn(),
      onAuthRequired: (item, err) => authRequests.push({ item, err }),
      documentTarget: { hidden: false, addEventListener: () => {}, removeEventListener: () => {} },
    });
    poller.start();
    await vi.waitFor(() => expect(authRequests).toHaveLength(1));
    expect(poller.isRunning()).toBe(false);
  });

  it("refuses to send Authorization to a mismatching transfer server origin or path and treats it as AUTH_REQUIRED", async () => {
    const craftedTransfer = createAnchorTransferRecord({
      id: "tx-crafted-origin",
      anchorDomain: "good-anchor.example",
      transferServerUrl: "https://other.example",
      kind: "deposit",
      assetCode: "USDC",
      rawStatus: "pending_anchor",
      nowMs: NOW,
    });
    const wrongPathTransfer = createAnchorTransferRecord({
      id: "tx-crafted-path",
      anchorDomain: "good-anchor.example",
      transferServerUrl: "https://sep24.good-anchor.example/other",
      kind: "deposit",
      assetCode: "USDC",
      rawStatus: "pending_anchor",
      nowMs: NOW,
    });

    const getAuthorizationHeader = vi.fn(() => "Bearer secret-jwt");
    const clear = vi.fn();
    const fetchFn = vi.fn();
    const boundSession = {
      transferServerUrl: "https://sep24.good-anchor.example/v1",
      isExpired: () => false,
      getAuthorizationHeader,
      clear,
    };

    expect(transferServerUrlsMatch("https://sep24.good-anchor.example/v1/", "https://sep24.good-anchor.example/v1")).toBe(true);
    expect(transferServerUrlsMatch("https://sep24.good-anchor.example/v1", "https://other.example")).toBe(false);
    expect(sessionMatchesTransferServer(boundSession, craftedTransfer)).toBe(false);
    expect(sessionMatchesTransferServer(boundSession, wrongPathTransfer)).toBe(false);

    // Mismatching origin must reject with AUTH_REQUIRED without reading token, calling fetch, or clearing the valid session.
    await expect(
      fetchAnchorTransactionStatus({
        transfer: craftedTransfer,
        session: boundSession,
        fetchFn,
        nowMs: NOW,
      })
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });

    // Mismatching path on the same origin must also reject.
    await expect(
      fetchAnchorTransactionStatus({
        transfer: wrongPathTransfer,
        session: boundSession,
        fetchFn,
        nowMs: NOW,
      })
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });

    // Unbound session (no transferServerUrl) must also reject.
    await expect(
      fetchAnchorTransactionStatus({
        transfer: craftedTransfer,
        session: {
          isExpired: () => false,
          getAuthorizationHeader,
          clear,
        },
        fetchFn,
        nowMs: NOW,
      })
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });

    expect(getAuthorizationHeader).not.toHaveBeenCalled();
    expect(fetchFn).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();

    // Poller stops and notifies onAuthRequired without contacting the mismatched origin.
    const authRequests = [];
    const poller = createAnchorTransferPoller({
      transfer: craftedTransfer,
      getSession: () => boundSession,
      fetchFn,
      onAuthRequired: (item, err) => authRequests.push({ item, err }),
      documentTarget: { hidden: false, addEventListener: () => {}, removeEventListener: () => {} },
    });
    poller.start();
    await vi.waitFor(() => expect(authRequests).toHaveLength(1));
    expect(poller.isRunning()).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(getAuthorizationHeader).not.toHaveBeenCalled();
  });
});
