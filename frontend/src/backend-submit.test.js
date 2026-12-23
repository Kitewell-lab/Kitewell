import { describe, it, expect, vi, beforeEach } from "vitest";
import * as StellarSdk from "@stellar/stellar-sdk";

import {
  isBackendSubmitEnabled,
  loadBackendSubmitSetting,
  saveBackendSubmitSetting,
} from "./submitModeSetting";
import { persistentStore } from "./persistentStore";
import { submitTransactionViaApi } from "./api";
import { submitSignedTransaction, HORIZON_FAILURE_CODE } from "./freighter";
import { createKitewellClient } from "./kitewellClient";

function buildSignedPayment() {
  const kp = StellarSdk.Keypair.random();
  const dest = StellarSdk.Keypair.random().publicKey();
  const tx = new StellarSdk.TransactionBuilder(
    new StellarSdk.Account(kp.publicKey(), "10"),
    { fee: StellarSdk.BASE_FEE, networkPassphrase: StellarSdk.Networks.TESTNET }
  )
    .addOperation(
      StellarSdk.Operation.payment({
        destination: dest,
        asset: StellarSdk.Asset.native(),
        amount: "5.0000000",
      })
    )
    .setTimeout(0)
    .build();
  tx.sign(kp);
  return tx;
}

describe("backend transaction submission setting", () => {
  beforeEach(async () => {
    await persistentStore.clear("backendSubmit");
  });

  it("defaults to off and persists toggles", () => {
    expect(isBackendSubmitEnabled()).toBe(false);
    expect(loadBackendSubmitSetting()).toBe(false);

    expect(saveBackendSubmitSetting(true)).toBe(true);
    expect(isBackendSubmitEnabled()).toBe(true);

    expect(saveBackendSubmitSetting(false)).toBe(false);
    expect(isBackendSubmitEnabled()).toBe(false);
  });
});

describe("submitSignedTransaction backend routing and fallback", () => {
  beforeEach(async () => {
    await persistentStore.clear("backendSubmit");
  });

  it("submits directly to Horizon when the backend setting is off", async () => {
    const signedTx = buildSignedPayment();
    const fetchFn = vi.fn();
    const server = {
      submitTransaction: vi.fn().mockResolvedValue({ hash: signedTx.hash().toString("hex"), ledger: 12 }),
    };

    const result = await submitSignedTransaction(signedTx, { server, fetchFn });

    expect(fetchFn).not.toHaveBeenCalled();
    expect(server.submitTransaction).toHaveBeenCalledTimes(1);
    expect(result.ledger).toBe(12);
  });

  it("submits through POST /api/transactions when enabled without calling Horizon", async () => {
    saveBackendSubmitSetting(true);
    const signedTx = buildSignedPayment();
    const hash = signedTx.hash().toString("hex");
    const server = { submitTransaction: vi.fn() };
    const fetchFn = vi.fn().mockResolvedValue({
      status: 200,
      json: async () => ({
        hash,
        network: "TESTNET",
        kind: "classic",
        state: "applied",
        ledger: 420,
      }),
    });

    const result = await submitSignedTransaction(signedTx, { server, fetchFn });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0][0]).toMatch(/\/api\/transactions$/);
    expect(server.submitTransaction).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      hash,
      ledger: 420,
      state: "applied",
      pending: false,
      via: "backend",
    });
  });

  it("falls back to direct Horizon submission when the backend is unreachable before acceptance", async () => {
    saveBackendSubmitSetting(true);
    const signedTx = buildSignedPayment();
    const hash = signedTx.hash().toString("hex");
    const fetchFn = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const server = {
      submitTransaction: vi.fn().mockResolvedValue({ hash, ledger: 99 }),
    };

    const result = await submitSignedTransaction(signedTx, { server, fetchFn });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(server.submitTransaction).toHaveBeenCalledTimes(1);
    expect(result.ledger).toBe(99);
  });

  it("does not fall back when the backend rejects and preserves Horizon result codes", async () => {
    saveBackendSubmitSetting(true);
    const signedTx = buildSignedPayment();
    const server = { submitTransaction: vi.fn() };
    const fetchFn = vi.fn().mockResolvedValue({
      status: 400,
      json: async () => ({
        error: {
          code: "TRANSACTION_REJECTED",
          message: "Transaction Failed",
          resultCodes: {
            transaction: "tx_failed",
            operations: ["op_underfunded"],
          },
        },
      }),
    });

    await expect(
      submitSignedTransaction(signedTx, { server, fetchFn })
    ).rejects.toMatchObject({
      code: HORIZON_FAILURE_CODE,
      transactionFailure: {
        transactionCode: "tx_failed",
        operationCodes: ["op_underfunded"],
      },
    });
    expect(server.submitTransaction).not.toHaveBeenCalled();
  });

  it("does not fall back when the backend answers 500 after receiving the request", async () => {
    saveBackendSubmitSetting(true);
    const signedTx = buildSignedPayment();
    const server = { submitTransaction: vi.fn() };
    const fetchFn = vi.fn().mockResolvedValue({
      status: 500,
      json: async () => ({
        error: { code: "INTERNAL_ERROR", message: "Unexpected backend error" },
      }),
    });

    await expect(
      submitSignedTransaction(signedTx, { server, fetchFn })
    ).rejects.toThrow("Unexpected backend error");
    expect(server.submitTransaction).not.toHaveBeenCalled();
  });

  it("returns pending metadata on 202 without falling back to Horizon", async () => {
    saveBackendSubmitSetting(true);
    const signedTx = buildSignedPayment();
    const hash = signedTx.hash().toString("hex");
    const server = { submitTransaction: vi.fn() };
    const fetchFn = vi.fn().mockResolvedValue({
      status: 202,
      json: async () => ({
        hash,
        network: "TESTNET",
        kind: "classic",
        state: "pending",
        ledger: null,
      }),
    });

    const result = await submitSignedTransaction(signedTx, { server, fetchFn });

    expect(result).toMatchObject({
      hash,
      state: "pending",
      pending: true,
      via: "backend",
    });
    expect(server.submitTransaction).not.toHaveBeenCalled();
  });
});

describe("submitTransactionViaApi", () => {
  it("marks network failures as backendUnreachable and HTTP errors as accepted/handled", async () => {
    await expect(
      submitTransactionViaApi({
        xdr: "AAAA",
        network: "TESTNET",
        fetchFn: vi.fn().mockRejectedValue(new TypeError("connect ECONNREFUSED")),
      })
    ).rejects.toMatchObject({ backendUnreachable: true });

    await expect(
      submitTransactionViaApi({
        xdr: "AAAA",
        network: "TESTNET",
        fetchFn: vi.fn().mockResolvedValue({
          status: 409,
          json: async () => ({
            error: { code: "IDEMPOTENCY_CONFLICT", message: "Key reused" },
          }),
        }),
      })
    ).rejects.toMatchObject({
      backendUnreachable: false,
      status: 409,
      code: "IDEMPOTENCY_CONFLICT",
    });
  });
});

describe("createKitewellClient invoke backend submission and fallback", () => {
  const contractId = StellarSdk.StrKey.encodeContract(new Uint8Array(32).fill(7));

  function makeRpcStub() {
    return {
      getAccount: vi.fn().mockImplementation(async (pk) => new StellarSdk.Account(pk, "5")),
      prepareTransaction: vi.fn().mockImplementation(async (tx) => tx),
      sendTransaction: vi.fn().mockResolvedValue({ status: "PENDING", hash: "direct-hash" }),
      getTransaction: vi.fn().mockResolvedValue({ status: "SUCCESS", returnValue: null }),
    };
  }

  it("routes Soroban invoke through backend when enabled and polls until applied", async () => {
    const kp = StellarSdk.Keypair.random();
    const rpcStub = makeRpcStub();
    let signedHash = "";
    const signer = vi.fn().mockImplementation(async (xdr) => {
      const tx = StellarSdk.TransactionBuilder.fromXDR(xdr, StellarSdk.Networks.TESTNET);
      tx.sign(kp);
      signedHash = tx.hash().toString("hex");
      return tx;
    });

    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce({
        status: 202,
        json: async () => ({ hash: signedHash, state: "pending" }),
      })
      .mockResolvedValueOnce({
        status: 200,
        json: async () => ({ hash: signedHash, state: "applied", ledger: 500 }),
      });

    const client = createKitewellClient({
      contractId,
      server: rpcStub,
      submitViaBackend: true,
      fetchFn,
      pollIntervalMs: 1,
    });

    const result = await client.register(kp.publicKey(), "Alice", signer);

    expect(result).toMatchObject({ hash: signedHash, confirmed: true, via: "backend" });
    expect(rpcStub.sendTransaction).not.toHaveBeenCalled();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("falls back to direct RPC when backend is unreachable before acceptance", async () => {
    const kp = StellarSdk.Keypair.random();
    const rpcStub = makeRpcStub();
    const signer = vi.fn().mockImplementation(async (xdr) => {
      const tx = StellarSdk.TransactionBuilder.fromXDR(xdr, StellarSdk.Networks.TESTNET);
      tx.sign(kp);
      return tx;
    });

    const fetchFn = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const client = createKitewellClient({
      contractId,
      server: rpcStub,
      submitViaBackend: true,
      fetchFn,
      pollIntervalMs: 1,
    });

    const result = await client.register(kp.publicKey(), "Alice", signer);

    expect(result).toMatchObject({ hash: "direct-hash", confirmed: true });
    expect(rpcStub.sendTransaction).toHaveBeenCalledTimes(1);
  });

  it("does not fall back to direct RPC when backend returns 400 rejection", async () => {
    const kp = StellarSdk.Keypair.random();
    const rpcStub = makeRpcStub();
    const signer = vi.fn().mockImplementation(async (xdr) => {
      const tx = StellarSdk.TransactionBuilder.fromXDR(xdr, StellarSdk.Networks.TESTNET);
      tx.sign(kp);
      return tx;
    });

    const fetchFn = vi.fn().mockResolvedValue({
      status: 400,
      json: async () => ({
        error: { code: "TRANSACTION_REJECTED", message: "Rejected by RPC" },
      }),
    });

    const client = createKitewellClient({
      contractId,
      server: rpcStub,
      submitViaBackend: true,
      fetchFn,
      pollIntervalMs: 1,
    });

    await expect(client.register(kp.publicKey(), "Alice", signer)).rejects.toThrow(
      "Rejected by RPC"
    );
    expect(rpcStub.sendTransaction).not.toHaveBeenCalled();
  });
});
