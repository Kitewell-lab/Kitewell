import { describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { isOfflineError } from "./connectivity";
import {
  OFFLINE_ACTION_REASON,
  RECONCILING_ACTION_REASON,
  assertActionAllowed,
  evaluateOfflineActionGuard,
  formatSnapshotAge,
  isSnapshotMatchingScope,
  reconcilePendingSubmissions,
} from "./offlineGuard";

describe("offline action guard", () => {
  it("disables build/sign/submit actions with a clear reason while offline", () => {
    const verdict = evaluateOfflineActionGuard({ online: false, reconciling: false });
    expect(verdict).toEqual({
      allowed: false,
      disabled: true,
      state: "offline",
      reason: OFFLINE_ACTION_REASON,
    });

    const named = evaluateOfflineActionGuard({ online: false }, "Send payment");
    expect(named.allowed).toBe(false);
    expect(named.reason).toContain("Send payment");
    expect(named.reason).toMatch(/offline/i);

    let thrown;
    try {
      assertActionAllowed({ online: false }, "Sign & register");
    } catch (err) {
      thrown = err;
    }
    expect(isOfflineError(thrown)).toBe(true);
  });

  it("keeps actions disabled while reconciling pending submissions after reconnect", () => {
    const verdict = evaluateOfflineActionGuard({ online: true, reconciling: true });
    expect(verdict).toEqual({
      allowed: false,
      disabled: true,
      state: "reconciling",
      reason: RECONCILING_ACTION_REASON,
    });

    expect(() =>
      assertActionAllowed({ online: true, reconciling: true }, "Send payment")
    ).toThrow(/reconciles pending submissions/i);
  });

  it("allows actions when online and reconciled", () => {
    expect(
      evaluateOfflineActionGuard({ online: true, reconciling: false })
    ).toEqual({
      allowed: true,
      disabled: false,
      state: "online",
      reason: null,
    });
    expect(
      assertActionAllowed({ online: true, reconciling: false }).allowed
    ).toBe(true);
  });
});

describe("snapshot scope & age formatting", () => {
  it("matches snapshots strictly by both network and address", () => {
    const addrA = Keypair.random().publicKey();
    const addrB = Keypair.random().publicKey();
    const snapshot = { network: "TESTNET", address: addrA, balances: [] };

    expect(isSnapshotMatchingScope(snapshot, "TESTNET", addrA)).toBe(true);
    expect(isSnapshotMatchingScope(snapshot, "FUTURENET", addrA)).toBe(false);
    expect(isSnapshotMatchingScope(snapshot, "TESTNET", addrB)).toBe(false);
    expect(isSnapshotMatchingScope(null, "TESTNET", addrA)).toBe(false);
  });

  it("formats snapshot age across seconds, minutes, hours, and days", () => {
    const now = Date.parse("2026-12-23T12:00:00Z");
    expect(formatSnapshotAge("2026-12-23T11:59:35Z", now)).toBe("just now");
    expect(formatSnapshotAge("2026-12-23T11:55:00Z", now)).toBe("5m ago");
    expect(formatSnapshotAge("2026-12-23T10:00:00Z", now)).toBe("2h ago");
    expect(formatSnapshotAge("2026-12-23T09:45:00Z", now)).toBe("2h 15m ago");
    expect(formatSnapshotAge("2026-12-20T12:00:00Z", now)).toBe("3d ago");
    expect(formatSnapshotAge(null, now)).toBe("unknown age");
  });
});

describe("pending submission reconciliation", () => {
  it("reconciles settled, failed, pending, and errored hashes cleanly", async () => {
    const hSuccess = "a".repeat(64);
    const hFailed = "b".repeat(64);
    const hPending = "c".repeat(64);
    const hError = "d".repeat(64);

    const loadTransaction = vi.fn(async (hash) => {
      if (hash === hSuccess) return { successful: true, result_codes: { transaction: "tx_success" } };
      if (hash === hFailed) {
        return {
          successful: false,
          result_codes: { transaction: "tx_failed", operations: ["op_underfunded"] },
        };
      }
      if (hash === hPending) {
        const err = new Error("Not found");
        err.response = { status: 404 };
        throw err;
      }
      throw new Error("Horizon 503");
    });

    const result = await reconcilePendingSubmissions({
      hashes: [hSuccess, hSuccess.toUpperCase(), hFailed, hPending, hError, "not-a-hash"],
      loadTransaction,
      explorerUrlFor: (h) => `https://example.invalid/tx/${h}`,
    });

    expect(result.checked).toBe(4);
    expect(loadTransaction).toHaveBeenCalledTimes(4);
    expect(result.settled).toEqual([
      {
        hash: hSuccess,
        status: "success",
        code: "tx_success",
        operationCodes: [],
        explorerUrl: `https://example.invalid/tx/${hSuccess}`,
      },
      {
        hash: hFailed,
        status: "failed",
        code: "tx_failed",
        operationCodes: ["op_underfunded"],
        explorerUrl: `https://example.invalid/tx/${hFailed}`,
      },
    ]);
    expect(result.stillPending).toEqual([hPending]);
    expect(result.errors).toEqual([{ hash: hError, message: "Horizon 503" }]);
  });
});
