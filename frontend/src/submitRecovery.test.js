import { beforeEach, describe, expect, it, vi } from "vitest";
import * as StellarSdk from "@stellar/stellar-sdk";
import {
  SUBMIT_EXPIRED_CODE,
  submitFailureResult,
} from "./submitFailure";
import {
  submitClassicTransaction,
  subscribeSubmissionEvents,
} from "./submitRecovery";
import { resetHorizon429BackoffForTests } from "./stellar";
import { setActiveNetwork } from "./network";

const PASSHRASE = StellarSdk.Networks.TESTNET;
const CLIENT = StellarSdk.Keypair.random();
const DESTINATION = StellarSdk.Keypair.random();
const START_MS = 1_000_000;

function clock() {
  let now = START_MS;
  const sleeps = [];
  return {
    nowMs: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
    sleeps,
  };
}

function transaction({ timeoutSeconds = 180, infinite = false } = {}) {
  const builder = new StellarSdk.TransactionBuilder(
    new StellarSdk.Account(CLIENT.publicKey(), "7"),
    { fee: StellarSdk.BASE_FEE, networkPassphrase: PASSHRASE }
  ).addOperation(
    StellarSdk.Operation.payment({
      destination: DESTINATION.publicKey(),
      asset: StellarSdk.Asset.native(),
      amount: "25.0000000",
    })
  );
  if (infinite) builder.setTimeout(StellarSdk.TimeoutInfinite);
  else builder.setTimebounds(0, Math.floor(START_MS / 1000) + timeoutSeconds);
  const tx = builder.build();
  tx.sign(CLIENT);
  return tx;
}

function notFound() {
  const error = new Error("Request failed with status code 404");
  error.response = { status: 404, data: {} };
  return error;
}

function httpError(status, data = {}, extra = {}) {
  const error = new Error(`Request failed with status code ${status}`);
  error.response = { status, data, ...extra };
  return error;
}

function successRecord(hash) {
  return {
    hash,
    successful: true,
    result_codes: { transaction: "txSuccess" },
  };
}

function reads(values) {
  let index = 0;
  return async () => {
    const value = values[Math.min(index, values.length - 1)];
    index += 1;
    if (value instanceof Error) throw value;
    return value;
  };
}

function events() {
  const seen = [];
  const unsubscribe = subscribeSubmissionEvents((event) => seen.push(event));
  return { seen, unsubscribe };
}

beforeEach(() => {
  resetHorizon429BackoffForTests();
  setActiveNetwork("TESTNET");
});

describe("submitClassicTransaction recovery", () => {
  it("watches the hash after a timeout and returns applied when it lands", async () => {
    const signed = transaction();
    const hash = signed.hash().toString("hex");
    const time = clock();
    const tracker = events();
    const submit = vi
      .fn()
      .mockRejectedValueOnce(httpError(504, { detail: "Gateway Timeout" }));
    const loadTransaction = vi.fn(
      reads([notFound(), successRecord(hash)])
    );

    const result = await submitClassicTransaction(signed, {
      submit,
      loadTransaction,
      networkId: "TESTNET",
      networkPassphrase: PASSHRASE,
      ...time,
      intervalMs: 2000,
    });

    expect(result).toMatchObject({
      hash,
      successful: true,
      outcome: "applied",
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(loadTransaction.mock.calls.map(([value]) => value)).toEqual([
      hash,
      hash,
    ]);
    expect(tracker.seen.map((event) => event.type)).toContain("pending");
    expect(tracker.seen.at(-1).type).toBe("applied");
    tracker.unsubscribe();
  });

  it("uses the hash from a timeout body when Horizon includes one", async () => {
    const signed = transaction();
    const bodyHash = "a".repeat(64);
    const time = clock();
    const submit = vi
      .fn()
      .mockRejectedValueOnce(httpError(504, { extras: { hash: bodyHash } }));
    const loadTransaction = vi.fn(reads([successRecord(bodyHash)]));

    const result = await submitClassicTransaction(signed, {
      submit,
      loadTransaction,
      networkId: "TESTNET",
      networkPassphrase: PASSHRASE,
      ...time,
    });

    expect(loadTransaction).toHaveBeenCalledWith(bodyHash);
    expect(result.hash).toBe(bodyHash);
  });

  it("falls back to the envelope hash when a timeout body has no hash", async () => {
    const signed = transaction();
    const hash = signed.hash().toString("hex");
    const time = clock();
    const submit = vi
      .fn()
      .mockRejectedValueOnce(httpError(504, { detail: "Gateway Timeout" }));
    const loadTransaction = vi.fn(reads([successRecord(hash)]));

    const result = await submitClassicTransaction(signed, {
      submit,
      loadTransaction,
      networkId: "TESTNET",
      networkPassphrase: PASSHRASE,
      ...time,
    });

    expect(loadTransaction).toHaveBeenCalledWith(hash);
    expect(result.hash).toBe(hash);
  });

  it("watches a timeout until the time bound passes and records expired", async () => {
    const signed = transaction({ timeoutSeconds: 60 });
    const hash = signed.hash().toString("hex");
    const time = clock();
    const tracker = events();
    const submit = vi
      .fn()
      .mockRejectedValue(httpError(504, { detail: "Gateway Timeout" }));
    const loadTransaction = vi.fn(async () => {
      throw notFound();
    });

    let failure;
    try {
      await submitClassicTransaction(signed, {
        submit,
        loadTransaction,
        networkId: "TESTNET",
        networkPassphrase: PASSHRASE,
        ...time,
        intervalMs: 20000,
        maxResubmits: 2,
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toMatchObject({
      code: SUBMIT_EXPIRED_CODE,
      outcome: "expired",
      hash,
    });
    expect(submitFailureResult(failure)).toBe("expired");
    expect(tracker.seen.map((event) => event.type)).toEqual([
      "pending",
      "expired",
    ]);
    const submittedEnvelopes = submit.mock.calls.map(([tx]) => tx.toXDR());
    expect(new Set(submittedEnvelopes).size).toBe(1);
    tracker.unsubscribe();
  });

  it("resolves a bad sequence after an earlier unknown outcome by hash lookup", async () => {
    const signed = transaction();
    const hash = signed.hash().toString("hex");
    const time = clock();
    const badSeq = httpError(400, {
      type: "https://stellar.org/horizon-errors/transaction_failed",
      extras: {
        result_codes: { transaction: "tx_bad_seq", operations: [] },
      },
    });
    const submit = vi
      .fn()
      .mockRejectedValueOnce(httpError(504, { detail: "Gateway Timeout" }))
      .mockRejectedValueOnce(badSeq);
    const loadTransaction = vi.fn(
      reads([notFound(), notFound(), successRecord(hash)])
    );

    const result = await submitClassicTransaction(signed, {
      submit,
      loadTransaction,
      networkId: "TESTNET",
      networkPassphrase: PASSHRASE,
      ...time,
      intervalMs: 2000,
      resubmitDelayMs: 2000,
    });

    expect(result).toMatchObject({ hash, successful: true, outcome: "applied" });
    expect(submit).toHaveBeenCalledTimes(2);
    expect(loadTransaction.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("retries a 429 before acceptance with the existing backoff rules", async () => {
    const signed = transaction();
    const hash = signed.hash().toString("hex");
    const time = clock();
    const submit = vi
      .fn()
      .mockRejectedValueOnce(httpError(429, { detail: "Too Many Requests" }))
      .mockResolvedValueOnce({ hash, successful: true });

    const result = await submitClassicTransaction(signed, {
      submit,
      loadTransaction: vi.fn(),
      networkId: "TESTNET",
      networkPassphrase: PASSHRASE,
      ...time,
    });

    expect(result).toEqual({ hash, successful: true });
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[0][0]).toBe(submit.mock.calls[1][0]);
    expect(time.sleeps).toEqual([2000]);
  });

  it("retries a 503 before acceptance with backoff", async () => {
    const signed = transaction();
    const hash = signed.hash().toString("hex");
    const time = clock();
    const submit = vi
      .fn()
      .mockRejectedValueOnce(httpError(503, { detail: "Service Unavailable" }))
      .mockResolvedValueOnce({ hash, successful: true });

    const result = await submitClassicTransaction(signed, {
      submit,
      loadTransaction: vi.fn(),
      networkId: "TESTNET",
      networkPassphrase: PASSHRASE,
      ...time,
    });

    expect(result.hash).toBe(hash);
    expect(time.sleeps).toEqual([2000]);
  });

  it("resubmits only the same signed envelope after an unknown outcome", async () => {
    const signed = transaction();
    const hash = signed.hash().toString("hex");
    const time = clock();
    const timeout = () => httpError(504, { detail: "Gateway Timeout" });
    const submit = vi
      .fn()
      .mockRejectedValueOnce(timeout())
      .mockRejectedValueOnce(timeout())
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce({ hash, successful: true });
    const loadTransaction = vi.fn(async () => {
      throw notFound();
    });

    const result = await submitClassicTransaction(signed, {
      submit,
      loadTransaction,
      networkId: "TESTNET",
      networkPassphrase: PASSHRASE,
      ...time,
      intervalMs: 2000,
      resubmitDelayMs: 2000,
    });

    expect(result.successful).toBe(true);
    expect(submit.mock.calls.length).toBe(4);
    expect(submit.mock.calls.every(([tx]) => tx === signed)).toBe(true);
    expect(new Set(submit.mock.calls.map(([tx]) => tx.toXDR())).size).toBe(1);
  });

  it("bounds a transaction with no upper time bound by the watch window", async () => {
    const signed = transaction({ infinite: true });
    const hash = signed.hash().toString("hex");
    const time = clock();
    const submit = vi
      .fn()
      .mockRejectedValueOnce(httpError(504, { detail: "Gateway Timeout" }));
    const loadTransaction = vi.fn(async () => {
      throw notFound();
    });

    await expect(
      submitClassicTransaction(signed, {
        submit,
        loadTransaction,
        networkId: "TESTNET",
        networkPassphrase: PASSHRASE,
        ...time,
        intervalMs: 2000,
        windowMs: 4000,
        maxResubmits: 0,
      })
    ).rejects.toMatchObject({
      code: SUBMIT_EXPIRED_CODE,
      outcome: "expired",
      hash,
    });
  });

  it("still reports a Horizon transaction failure as rejected with result codes", async () => {
    const signed = transaction();
    const submit = vi.fn().mockRejectedValueOnce(
      httpError(400, {
        type: "https://stellar.org/horizon-errors/transaction_failed",
        extras: {
          result_codes: {
            transaction: "tx_failed",
            operations: ["op_underfunded"],
          },
        },
      })
    );

    await expect(
      submitClassicTransaction(signed, {
        submit,
        loadTransaction: vi.fn(),
        networkId: "TESTNET",
        networkPassphrase: PASSHRASE,
      })
    ).rejects.toMatchObject({
      message: "Transaction failed on the network.",
      outcome: "rejected",
      transactionFailure: {
        transactionCode: "tx_failed",
        operations: [{ index: 0, code: "op_underfunded" }],
      },
    });
  });

  it("propagates an unrelated error unchanged", async () => {
    const signed = transaction();
    const submitError = new Error("Horizon submit failed");
    const submit = vi.fn().mockRejectedValueOnce(submitError);

    await expect(
      submitClassicTransaction(signed, {
        submit,
        loadTransaction: vi.fn(),
        networkId: "TESTNET",
        networkPassphrase: PASSHRASE,
      })
    ).rejects.toBe(submitError);
  });
});
