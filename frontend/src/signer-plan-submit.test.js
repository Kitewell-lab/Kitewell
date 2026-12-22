import { beforeEach, describe, expect, it, vi } from "vitest";

const { horizonServerMock, signTransactionMock } = vi.hoisted(() => ({
  horizonServerMock: { loadAccount: vi.fn(), submitTransaction: vi.fn() },
  signTransactionMock: vi.fn(),
}));

vi.mock("@stellar/freighter-api", () => ({
  isConnected: vi.fn(),
  setAllowed: vi.fn(),
  getAddress: vi.fn(),
  getNetwork: vi.fn(async () => {
    const { getActiveNetwork } = await import("./network");
    const active = getActiveNetwork();
    return { network: active.id, networkPassphrase: active.passphrase };
  }),
  signTransaction: signTransactionMock,
}));

vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    Horizon: {
      ...actual.Horizon,
      Server: vi.fn(function () {
        return horizonServerMock;
      }),
    },
  };
});

const StellarSdk = await import("@stellar/stellar-sdk");
const { getActiveNetwork } = await import("./network");
const { applySignerPlanWithFreighter, setUpRecoveryWithFreighter } = await import("./freighter");
const { accountModelFromHorizon, applySignerEdits, buildRecoveryPlan, planSignerOperations } = await import(
  "./signerPlan"
);

const owner = StellarSdk.Keypair.random().publicKey();
const alice = StellarSdk.Keypair.random().publicKey();
const bob = StellarSdk.Keypair.random().publicKey();
let sequence;

beforeEach(() => {
  vi.clearAllMocks();
  sequence = 100n;
  horizonServerMock.loadAccount.mockImplementation(async () => new StellarSdk.Account(owner, sequence.toString()));
  signTransactionMock.mockImplementation(async (xdr) => ({ signedTxXdr: xdr }));
  horizonServerMock.submitTransaction.mockImplementation(async (tx) => {
    sequence += 1n;
    return { hash: tx.hash().toString("hex") };
  });
});

const current = accountModelFromHorizon({
  id: owner,
  thresholds: { low_threshold: 1, med_threshold: 1, high_threshold: 1 },
  signers: [{ key: owner, weight: 1, type: "ed25519_public_key" }],
});

describe("submitting signer plans", () => {
  it("submits each planned transaction in order on a fresh sequence", async () => {
    const { changes } = applySignerEdits(current, {
      thresholds: { high: 2 },
      signers: [{ key: alice, weight: 1 }, { key: bob, weight: 1 }],
    });
    const plan = planSignerOperations(current, changes, { maxOperations: 2 });
    const results = await applySignerPlanWithFreighter(owner, plan.transactions);

    expect(results).toHaveLength(2);
    const submitted = horizonServerMock.submitTransaction.mock.calls.map(([tx]) => tx);
    expect(submitted.map((tx) => tx.sequence)).toEqual(["101", "102"]);
    expect(submitted[0].operations.map((op) => op.signer?.ed25519PublicKey)).toEqual([alice, bob]);
    expect(submitted[1].operations[0].highThreshold).toBe(2);
  });

  it("names how many transactions landed when one fails", async () => {
    const { changes } = applySignerEdits(current, {
      thresholds: { high: 2 },
      signers: [{ key: alice, weight: 1 }, { key: bob, weight: 1 }],
    });
    const plan = planSignerOperations(current, changes, { maxOperations: 2 });
    horizonServerMock.submitTransaction
      .mockImplementationOnce(async () => ({ hash: "a" }))
      .mockImplementationOnce(async () => {
        throw new Error("boom");
      });
    await expect(applySignerPlanWithFreighter(owner, plan.transactions)).rejects.toThrow(
      /Transaction 2 of 2 failed \(1 already applied\): boom/
    );
  });

  it("submits a recovery set-up whose pre-auth signer matches the exported envelope", async () => {
    const { model: planned } = applySignerEdits(current, { signers: [{ key: alice, weight: 1 }] });
    const recovery = buildRecoveryPlan({
      current,
      sequence: "100",
      planned,
      knownGood: current,
      networkPassphrase: getActiveNetwork().passphrase,
    });
    await setUpRecoveryWithFreighter(owner, recovery);

    const [setup] = horizonServerMock.submitTransaction.mock.calls[0];
    expect(setup.sequence).toBe("101");
    const preAuthOp = setup.operations.find((op) => op.signer?.preAuthTx);
    expect(StellarSdk.StrKey.encodePreAuthTx(preAuthOp.signer.preAuthTx)).toBe(recovery.preAuthKey);
    expect(recovery.recoverySequence).toBe("102");
  });

  it("refuses a recovery set-up after the account's sequence moved", async () => {
    const recovery = buildRecoveryPlan({
      current,
      sequence: "100",
      planned: applySignerEdits(current, { signers: [{ key: alice, weight: 1 }] }).model,
      knownGood: current,
      networkPassphrase: getActiveNetwork().passphrase,
    });
    sequence = 101n;
    await expect(setUpRecoveryWithFreighter(owner, recovery)).rejects.toThrow(/sequence changed/);
    expect(signTransactionMock).not.toHaveBeenCalled();
  });
});
