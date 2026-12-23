import { describe, expect, it, vi } from "vitest";
import * as StellarSdk from "@stellar/stellar-sdk";
import {
  SorobanRunnerError,
  runSorobanTransaction,
} from "./sorobanRunner";

const CONTRACT_ID =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const USER = StellarSdk.Keypair.random().publicKey();

function buildTx(timeout = 60, sequence = "1") {
  const contract = new StellarSdk.Contract(CONTRACT_ID);
  return new StellarSdk.TransactionBuilder(
    new StellarSdk.Account(USER, sequence),
    {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: StellarSdk.Networks.TESTNET,
    }
  )
    .addOperation(
      contract.call(
        "register",
        StellarSdk.nativeToScVal(USER, { type: "address" }),
        StellarSdk.nativeToScVal("alice", { type: "string" })
      )
    )
    .setTimeout(timeout)
    .build();
}

function simulation(overrides = {}) {
  return {
    _parsed: true,
    transactionData: new StellarSdk.SorobanDataBuilder(),
    minResourceFee: "0",
    result: {
      auth: [],
      retval: StellarSdk.nativeToScVal(undefined, { type: "void" }),
    },
    ...overrides,
  };
}

async function signAsIs(xdr) {
  return StellarSdk.TransactionBuilder.fromXDR(
    xdr,
    StellarSdk.Networks.TESTNET
  );
}

function scriptedRpc(overrides = {}) {
  const status = {
    status: "SUCCESS",
    ledger: 42,
    returnValue: StellarSdk.nativeToScVal(7, { type: "u32" }),
    feeCharged: "123",
  };
  return {
    simulateTransaction: vi.fn().mockResolvedValue(simulation()),
    sendTransaction: vi.fn().mockResolvedValue({
      status: "PENDING",
      hash: "abc123",
    }),
    getTransaction: vi.fn().mockResolvedValue(status),
    ...overrides,
  };
}

/** Clock that starts one minute before a transaction's own time bound. */
function clockFor(tx, leadMs = 60_000) {
  const deadlineMs = Number(tx.timeBounds.maxTime) * 1000;
  let now = deadlineMs - leadMs;
  return {
    nowMs: () => now,
    sleep: vi.fn(async (ms) => {
      now += ms;
    }),
    deadlineMs,
  };
}

function failedResultXdr() {
  return new StellarSdk.xdr.TransactionResult({
    feeCharged: StellarSdk.xdr.Int64.fromString("100"),
    result: StellarSdk.xdr.TransactionResultResult.txFailed([]),
    ext: new StellarSdk.xdr.TransactionResultExt(0),
  }).toXDR("base64");
}

describe("runSorobanTransaction", () => {
  it("simulates, signs, sends, confirms, and returns the structured result", async () => {
    const rpc = scriptedRpc();
    const phases = [];
    const progress = [];

    const result = await runSorobanTransaction(buildTx(), signAsIs, {
      server: rpc,
      onProgress: (phase, detail) => {
        phases.push(phase);
        progress.push(detail);
      },
    });

    expect(result).toMatchObject({
      hash: "abc123",
      status: "SUCCESS",
      ledger: 42,
      returnValue: 7,
      feeCharged: "123",
      confirmed: true,
    });
    expect(result.raw).toMatchObject({ status: "SUCCESS", ledger: 42 });
    expect(phases).toEqual(["simulate", "sign", "send", "confirm"]);
    expect(progress[0]).toMatchObject({ label: "Transaction" });
    expect(rpc.simulateTransaction).toHaveBeenCalledTimes(1);
    expect(rpc.sendTransaction).toHaveBeenCalledTimes(1);
    expect(rpc.getTransaction).toHaveBeenCalledWith("abc123");
  });

  it("decodes feeCharged from resultXdr when the status omits it", async () => {
    const rpc = scriptedRpc({
      getTransaction: vi.fn().mockResolvedValue({
        status: "SUCCESS",
        ledger: 9,
        resultXdr: failedResultXdr(),
      }),
    });

    const result = await runSorobanTransaction(buildTx(), signAsIs, {
      server: rpc,
    });

    expect(result.feeCharged).toBe("100");
    expect(result.returnValue).toBeNull();
  });

  it("accepts an operation plus source instead of a built transaction", async () => {
    const rpc = scriptedRpc();
    const contract = new StellarSdk.Contract(CONTRACT_ID);
    const operation = contract.call(
      "register",
      StellarSdk.nativeToScVal(USER, { type: "address" }),
      StellarSdk.nativeToScVal("alice", { type: "string" })
    );
    const source = new StellarSdk.Account(USER, "4");

    const result = await runSorobanTransaction(
      { operation, source },
      signAsIs,
      { server: rpc }
    );

    expect(result.confirmed).toBe(true);
    expect(rpc.simulateTransaction).toHaveBeenCalledTimes(1);
    const simulatedTx = rpc.simulateTransaction.mock.calls[0][0];
    expect(simulatedTx.operations[0].type).toBe("invokeHostFunction");
  });

  it("retries TRY_AGAIN_LATER with exponential backoff", async () => {
    const tx = buildTx();
    const clock = clockFor(tx);
    const rpc = scriptedRpc({
      sendTransaction: vi
        .fn()
        .mockResolvedValueOnce({ status: "TRY_AGAIN_LATER" })
        .mockResolvedValueOnce({ status: "TRY_AGAIN_LATER" })
        .mockResolvedValue({ status: "PENDING", hash: "retried" }),
    });

    const result = await runSorobanTransaction(tx, signAsIs, {
      server: rpc,
      nowMs: clock.nowMs,
      sleep: clock.sleep,
    });

    expect(result.confirmed).toBe(true);
    expect(rpc.sendTransaction).toHaveBeenCalledTimes(3);
    expect(clock.sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000]);
  });

  it("throws a send-phase error when TRY_AGAIN_LATER never clears", async () => {
    const tx = buildTx();
    const clock = clockFor(tx);
    const rpc = scriptedRpc({
      sendTransaction: vi.fn().mockResolvedValue({ status: "TRY_AGAIN_LATER" }),
    });

    await expect(
      runSorobanTransaction(tx, signAsIs, {
        server: rpc,
        nowMs: clock.nowMs,
        sleep: clock.sleep,
        maxSendRetries: 1,
      })
    ).rejects.toMatchObject({
      phase: "send",
      result: { status: "TRY_AGAIN_LATER" },
    });
    expect(rpc.sendTransaction).toHaveBeenCalledTimes(2);
    expect(rpc.getTransaction).not.toHaveBeenCalled();
  });

  it("treats DUPLICATE as already sent and proceeds to waiting", async () => {
    const rpc = scriptedRpc({
      sendTransaction: vi.fn().mockResolvedValue({
        status: "DUPLICATE",
        hash: "duplicate123",
      }),
      getTransaction: vi.fn().mockResolvedValue({
        status: "SUCCESS",
        ledger: 12,
        feeCharged: "50",
      }),
    });

    const result = await runSorobanTransaction(buildTx(), signAsIs, {
      server: rpc,
    });

    expect(result).toMatchObject({
      hash: "duplicate123",
      status: "SUCCESS",
      ledger: 12,
      confirmed: true,
    });
    expect(rpc.sendTransaction).toHaveBeenCalledTimes(1);
    expect(rpc.getTransaction).toHaveBeenCalledTimes(1);
  });

  it("throws on ERROR with the decoded error result", async () => {
    const rpc = scriptedRpc({
      sendTransaction: vi.fn().mockResolvedValue({
        status: "ERROR",
        hash: "deadbeef",
        errorResultXdr: failedResultXdr(),
      }),
    });

    let thrown;
    try {
      await runSorobanTransaction(buildTx(), signAsIs, { server: rpc });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(SorobanRunnerError);
    expect(thrown).toMatchObject({
      phase: "send",
      hash: "deadbeef",
      errorResult: { code: "txFailed", feeCharged: "100" },
    });
    expect(thrown.message).toBe(
      "Transaction rejected by the network. Tx hash: deadbeef"
    );
    expect(rpc.getTransaction).not.toHaveBeenCalled();
  });

  it("throws on an on-chain FAILED transaction during confirm", async () => {
    const failed = {
      status: "FAILED",
      ledger: 77,
      resultXdr: failedResultXdr(),
    };
    const rpc = scriptedRpc({
      getTransaction: vi.fn().mockResolvedValue(failed),
    });

    await expect(
      runSorobanTransaction(buildTx(), signAsIs, {
        server: rpc,
        label: "Contract invoke",
      })
    ).rejects.toMatchObject({
      phase: "confirm",
      hash: "abc123",
      result: failed,
    });

    await expect(
      runSorobanTransaction(buildTx(), signAsIs, {
        server: rpc,
        label: "Contract invoke",
      })
    ).rejects.toThrow("Contract invoke failed on-chain. Tx hash: abc123");
  });

  it("waits only until the transaction's own time bound passes", async () => {
    const tx = buildTx(10);
    const clock = clockFor(tx, 10_000);
    const rpc = scriptedRpc({
      getTransaction: vi.fn().mockResolvedValue({ status: "NOT_FOUND" }),
    });

    const result = await runSorobanTransaction(tx, signAsIs, {
      server: rpc,
      nowMs: clock.nowMs,
      sleep: clock.sleep,
      pollIntervalMs: 2000,
    });

    expect(result).toMatchObject({
      hash: "abc123",
      status: "NOT_FOUND",
      returnValue: null,
      confirmed: false,
    });
    expect(rpc.getTransaction).toHaveBeenCalledTimes(5);
    expect(clock.nowMs()).toBe(clock.deadlineMs);
  });

  it("stops waiting when the abort signal fires", async () => {
    const controller = new AbortController();
    const rpc = scriptedRpc({
      getTransaction: vi.fn().mockImplementation(async () => {
        controller.abort();
        return { status: "NOT_FOUND" };
      }),
    });

    const error = await runSorobanTransaction(buildTx(), signAsIs, {
      server: rpc,
      signal: controller.signal,
    }).catch((cause) => cause);

    expect(error).toBeInstanceOf(SorobanRunnerError);
    expect(error).toMatchObject({
      name: "AbortError",
      phase: "confirm",
      hash: "abc123",
      aborted: true,
    });
  });

  it("surfaces a signer rejection as a sign-phase error with its cause", async () => {
    const cancelled = Object.assign(new Error("user declined"), {
      code: "FREIGHTER_CANCELLED",
    });
    const rpc = scriptedRpc();
    const signer = vi.fn().mockRejectedValue(cancelled);

    const error = await runSorobanTransaction(buildTx(), signer, {
      server: rpc,
    }).catch((cause) => cause);

    expect(error).toBeInstanceOf(SorobanRunnerError);
    expect(error.phase).toBe("sign");
    expect(error.cause).toBe(cancelled);
    expect(rpc.sendTransaction).not.toHaveBeenCalled();
  });

  it("rejects a signer transaction whose hash differs from the prepared one", async () => {
    const prepared = buildTx(60, "1");
    const other = buildTx(60, "2");
    const rpc = scriptedRpc();
    const signer = vi
      .fn()
      .mockResolvedValue(
        StellarSdk.TransactionBuilder.fromXDR(
          other.toXDR(),
          StellarSdk.Networks.TESTNET
        )
      );

    const error = await runSorobanTransaction(prepared, signer, {
      server: rpc,
    }).catch((cause) => cause);

    expect(error).toBeInstanceOf(SorobanRunnerError);
    expect(error.phase).toBe("sign");
    expect(error.hash).toBe(other.hash().toString("hex"));
    expect(error.message).toContain("instead of the prepared hash");
    expect(rpc.sendTransaction).not.toHaveBeenCalled();
  });

  it("throws a confirm-phase error when the RPC fails during the wait", async () => {
    const rpc = scriptedRpc({
      getTransaction: vi.fn().mockRejectedValue(new Error("RPC down")),
    });

    const error = await runSorobanTransaction(buildTx(), signAsIs, {
      server: rpc,
    }).catch((cause) => cause);

    expect(error).toBeInstanceOf(SorobanRunnerError);
    expect(error).toMatchObject({
      phase: "confirm",
      hash: "abc123",
      cause: expect.objectContaining({ message: "RPC down" }),
    });
  });

  it("maps simulation exceptions to simulate-phase errors", async () => {
    const rpc = scriptedRpc({
      simulateTransaction: vi
        .fn()
        .mockRejectedValue(new Error("HostError: Error(Contract, #3)")),
    });
    const signer = vi.fn();

    const error = await runSorobanTransaction(buildTx(), signer, {
      server: rpc,
    }).catch((cause) => cause);

    expect(error).toBeInstanceOf(SorobanRunnerError);
    expect(error.phase).toBe("simulate");
    expect(error.message).toBe(
      "Only the lab admin can do that. The transaction was not submitted."
    );
    expect(signer).not.toHaveBeenCalled();
  });

  it("handles a simulation that succeeds but is stale at send time", async () => {
    const rpc = scriptedRpc({
      simulateTransaction: vi.fn().mockResolvedValue(simulation()),
      sendTransaction: vi.fn().mockResolvedValue({
        status: "ERROR",
        hash: "stale123",
        errorResultXdr: failedResultXdr(),
      }),
    });

    const error = await runSorobanTransaction(buildTx(), signAsIs, {
      server: rpc,
    }).catch((cause) => cause);

    expect(error).toBeInstanceOf(SorobanRunnerError);
    expect(error.phase).toBe("send");
    expect(error.hash).toBe("stale123");
    expect(error.errorResult.code).toBe("txFailed");
  });
});
