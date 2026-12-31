import { describe, expect, it } from "vitest";
import * as StellarSdk from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import {
  LOCKOUT_CONFIRMATION,
  MAX_SIGNERS,
  SIGNER_TYPES,
  accountModelFromHorizon,
  analyzeSignerConfig,
  applySignerEdits,
  assertPlanConfirmed,
  buildRecoveryPlan,
  hashSignerFromHash,
  hashSignerFromPreimage,
  planSignerOperations,
  preAuthSignerFromEnvelope,
  preAuthStatus,
  signerReserveDelta,
  signerTypeOf,
} from "./signerPlan";

const TESTNET = StellarSdk.Networks.TESTNET;
const PUBNET = StellarSdk.Networks.PUBLIC;
const owner = StellarSdk.Keypair.random().publicKey();
const alice = StellarSdk.Keypair.random().publicKey();
const bob = StellarSdk.Keypair.random().publicKey();
const carol = StellarSdk.Keypair.random().publicKey();

function horizon({ master = 1, signers = [], thresholds = [0, 0, 0] } = {}) {
  return {
    id: owner,
    thresholds: { low_threshold: thresholds[0], med_threshold: thresholds[1], high_threshold: thresholds[2] },
    signers: [
      ...signers.map(([key, weight, extra = {}]) => ({ key, weight, type: signerTypeOf(key), ...extra })),
      { key: owner, weight: master, type: "ed25519_public_key" },
    ],
  };
}

function preAuthKeyFor(sequence) {
  const tx = new StellarSdk.TransactionBuilder(new StellarSdk.Account(owner, sequence), {
    fee: "100",
    networkPassphrase: TESTNET,
  })
    .addOperation(StellarSdk.Operation.bumpSequence({ bumpTo: "0" }))
    .setTimeout(0)
    .build();
  return { tx, key: StellarSdk.StrKey.encodePreAuthTx(tx.hash()) };
}

const HASH_KEY = hashSignerFromPreimage("00ff").key;

describe("account model and edit application", () => {
  it("pulls the master key out of Horizon's signer list", () => {
    const model = accountModelFromHorizon(horizon({ master: 3, signers: [[alice, 2, { sponsor: bob }]], thresholds: [1, 2, 3] }));
    expect(model).toEqual({
      accountId: owner,
      masterWeight: 3,
      thresholds: { low: 1, medium: 2, high: 3 },
      signers: [{ key: alice, type: SIGNER_TYPES.ed25519, weight: 2, sponsor: bob }],
    });
  });

  it("applies adds, updates, removals, master weight and thresholds together", () => {
    const model = accountModelFromHorizon(horizon({ signers: [[alice, 1], [bob, 1]], thresholds: [1, 1, 1] }));
    const { model: next, changes } = applySignerEdits(model, {
      masterWeight: 2,
      thresholds: { medium: 2, high: 3 },
      signers: [
        { key: alice, weight: 3 },
        { key: bob, weight: 0 },
        { key: carol, weight: 1 },
      ],
    });
    expect(next.masterWeight).toBe(2);
    expect(next.thresholds).toEqual({ low: 1, medium: 2, high: 3 });
    expect(next.signers.map((s) => [s.key, s.weight])).toEqual([[alice, 3], [carol, 1]]);
    expect(changes.map((c) => c.kind)).toEqual(["master", "threshold", "threshold", "update", "remove", "add"]);
    // The input model is untouched.
    expect(model.signers).toHaveLength(2);
  });

  it.each([
    [SIGNER_TYPES.ed25519, () => carol],
    [SIGNER_TYPES.preAuthTx, () => preAuthKeyFor("5").key],
    [SIGNER_TYPES.hashX, () => HASH_KEY],
  ])("accepts weight 255 and removes with weight 0 for %s signers", (type, makeKey) => {
    const key = makeKey();
    const model = accountModelFromHorizon(horizon());
    const added = applySignerEdits(model, { signers: [{ key, weight: 255 }] });
    expect(added.changes[0]).toMatchObject({ kind: "add", type, to: 255 });
    const removed = applySignerEdits(added.model, { signers: [{ key, weight: 0 }] });
    expect(removed.changes[0]).toMatchObject({ kind: "remove", type });
    expect(removed.model.signers).toEqual([]);
    expect(() => applySignerEdits(model, { signers: [{ key, weight: 256 }] })).toThrow(/between 0 and 255/);
    expect(() => applySignerEdits(model, { signers: [{ key, weight: 1.5 }] })).toThrow(/integer/);
  });

  it("refuses unknown key types, duplicates and the master key as a signer", () => {
    const model = accountModelFromHorizon(horizon());
    expect(() => applySignerEdits(model, { signers: [{ key: "nope", weight: 1 }] })).toThrow(/not a public key/);
    expect(() =>
      applySignerEdits(model, { signers: [{ key: alice, weight: 1 }, { key: alice, weight: 2 }] })
    ).toThrow(/edited twice/);
    expect(() => applySignerEdits(model, { signers: [{ key: owner, weight: 1 }] })).toThrow(/master key/);
  });

  it("enforces the 20-signer limit", () => {
    const keys = Array.from({ length: MAX_SIGNERS + 1 }, () => StellarSdk.Keypair.random().publicKey());
    const model = accountModelFromHorizon(horizon());
    expect(() =>
      applySignerEdits(model, { signers: keys.slice(0, MAX_SIGNERS).map((key) => ({ key, weight: 1 })) })
    ).not.toThrow();
    expect(() => applySignerEdits(model, { signers: keys.map((key) => ({ key, weight: 1 })) })).toThrow(
      /at most 20 signers/
    );
  });

  it("charges one base reserve per added signer, and frees none for a sponsored removal", () => {
    const model = accountModelFromHorizon(horizon({ signers: [[alice, 1, { sponsor: carol }], [bob, 1]] }));
    const { changes } = applySignerEdits(model, {
      signers: [
        { key: alice, weight: 0 },
        { key: bob, weight: 0 },
        { key: carol, weight: 1 },
        { key: HASH_KEY, weight: 1 },
      ],
    });
    expect(signerReserveDelta(changes, "5000000")).toEqual({
      added: 2,
      removed: 2,
      removedSponsored: 1,
      subentryDelta: 1,
      reserveDeltaStroops: "5000000",
    });
  });
});

describe("reachability analysis", () => {
  it("lists minimal key combinations per level and what the connected key alone reaches", () => {
    const model = accountModelFromHorizon(horizon({ master: 1, signers: [[alice, 2], [bob, 1]], thresholds: [1, 2, 3] }));
    const analysis = analyzeSignerConfig(model, { connectedKey: owner });
    expect(analysis.totalWeight).toBe(4);
    expect(analysis.levels.low).toMatchObject({ reachable: true, connectedAlone: true });
    expect(analysis.levels.medium.connectedAlone).toBe(false);
    expect(analysis.levels.high.combinations.map((c) => [...c].sort())).toEqual(
      expect.arrayContaining([[alice, owner].sort(), [alice, bob].sort()])
    );
    for (const combo of analysis.levels.high.combinations) {
      expect(combo).toHaveLength(2);
    }
  });

  it("flags thresholds above the sum of all weights as permanently unusable", () => {
    const model = accountModelFromHorizon(horizon({ master: 1, signers: [[alice, 1]], thresholds: [1, 5, 5] }));
    const analysis = analyzeSignerConfig(model);
    expect(analysis.levels.medium).toMatchObject({ reachable: false, permanentlyUnusable: true });
    expect(analysis.levels.low).toMatchObject({ reachable: true, permanentlyUnusable: false });
    expect(analysis.locksOutHigh).toBe(true);
  });

  it("does not count a pre-authorised signer toward general reachability", () => {
    const { key } = preAuthKeyFor("5");
    const model = accountModelFromHorizon(horizon({ master: 1, signers: [[key, 5]], thresholds: [0, 0, 5] }));
    expect(analyzeSignerConfig(model).levels.high).toMatchObject({ reachable: false, preAuthOnly: true });
  });

  it("treats a zero threshold as needing one signature, and master weight 0 as no signer", () => {
    const model = accountModelFromHorizon(horizon({ master: 0, thresholds: [0, 0, 0] }));
    const analysis = analyzeSignerConfig(model, { connectedKey: owner });
    expect(analysis.levels.low).toMatchObject({ needed: 1, reachable: false, permanentlyUnusable: true });
    expect(analysis.warnings).toContain("The connected key will no longer be able to sign for this account.");
  });
});

describe("lockout block", () => {
  it("requires the confirmation phrase only when the high threshold becomes unreachable", () => {
    const model = accountModelFromHorizon(horizon({ master: 1, thresholds: [0, 0, 0] }));
    const ok = analyzeSignerConfig(applySignerEdits(model, { thresholds: { high: 1 } }).model);
    expect(() => assertPlanConfirmed(ok)).not.toThrow();

    const bad = analyzeSignerConfig(applySignerEdits(model, { masterWeight: 0 }).model);
    expect(() => assertPlanConfirmed(bad)).toThrow(new RegExp(`Type ${LOCKOUT_CONFIRMATION}`));
    expect(() => assertPlanConfirmed(bad, "lockout")).toThrow();
    expect(() => assertPlanConfirmed(bad, LOCKOUT_CONFIRMATION)).not.toThrow();
  });
});

describe("safe ordering", () => {
  it("adds a replacement before removing the connected key, and raises weights before thresholds", () => {
    const model = accountModelFromHorizon(horizon({ master: 1, signers: [[alice, 1]], thresholds: [1, 1, 1] }));
    const { model: target, changes } = applySignerEdits(model, {
      masterWeight: 0,
      thresholds: { high: 3 },
      signers: [
        { key: alice, weight: 0 },
        { key: bob, weight: 2 },
        { key: carol, weight: 1 },
      ],
    });
    const plan = planSignerOperations(model, changes);
    expect(plan.transactions).toHaveLength(1);
    expect(plan.steps.map((s) => s.label)).toEqual([
      expect.stringMatching(/^Add .* weight 2/),
      expect.stringMatching(/^Add .* weight 1/),
      "Set thresholds: highThreshold 3",
      expect.stringMatching(/^Set master key weight 1 → 0/),
      expect.stringMatching(/^Remove signer/),
    ]);
    // Every intermediate state keeps the high threshold reachable.
    for (const step of plan.steps) {
      expect(analyzeSignerConfig(step.model).levels.high.reachable).toBe(true);
    }
    expect(plan.steps.at(-1).model).toMatchObject({ masterWeight: 0, thresholds: target.thresholds });
    expect(plan.operations[0].signer).toEqual({ ed25519PublicKey: bob, weight: 2 });
  });

  it("builds set-options operations the SDK accepts for every signer type", () => {
    const model = accountModelFromHorizon(horizon());
    const { key: preAuth } = preAuthKeyFor("9");
    const { changes } = applySignerEdits(model, {
      signers: [
        { key: preAuth, weight: 1 },
        { key: HASH_KEY, weight: 1 },
      ],
    });
    const plan = planSignerOperations(model, changes);
    const tx = new StellarSdk.TransactionBuilder(new StellarSdk.Account(owner, "1"), { fee: "100", networkPassphrase: TESTNET });
    plan.operations.forEach((body) => tx.addOperation(StellarSdk.Operation.setOptions(body)));
    const built = tx.setTimeout(0).build();
    expect(built.operations.map((op) => Object.keys(op.signer)[0])).toEqual(["preAuthTx", "sha256Hash"]);
  });

  it("splits a plan over capacity into transactions in safe order", () => {
    const keys = Array.from({ length: 5 }, () => StellarSdk.Keypair.random().publicKey());
    const model = accountModelFromHorizon(horizon());
    const { changes } = applySignerEdits(model, {
      thresholds: { high: 3 },
      signers: keys.map((key) => ({ key, weight: 1 })),
    });
    const plan = planSignerOperations(model, changes, { maxOperations: 2 });
    expect(plan.transactions.map((t) => t.length)).toEqual([2, 2, 2]);
    expect(plan.transactions[2].at(0)).toMatchObject({ signer: { weight: 1 } });
    expect(plan.transactions[2].at(1)).toEqual({ highThreshold: 3 });
  });
});

describe("pre-authorised and hash(x) signers", () => {
  it("computes a pre-auth hash per network", () => {
    const { tx } = preAuthKeyFor("41");
    const testnet = preAuthSignerFromEnvelope(tx.toXDR(), TESTNET);
    const pubnet = preAuthSignerFromEnvelope(tx.toXDR(), PUBNET);
    expect(testnet.hash).toBe(tx.hash().toString("hex"));
    expect(testnet.key).toBe(StellarSdk.StrKey.encodePreAuthTx(tx.hash()));
    expect(pubnet.key).not.toBe(testnet.key);
    expect(signerTypeOf(testnet.key)).toBe(SIGNER_TYPES.preAuthTx);
    expect(testnet).toMatchObject({ source: owner, sequence: "42" });
  });

  it("refuses fee bumps and garbage", () => {
    const { tx } = preAuthKeyFor("41");
    const bump = StellarSdk.TransactionBuilder.buildFeeBumpTransaction(
      StellarSdk.Keypair.random(),
      "200",
      tx,
      TESTNET
    );
    expect(() => preAuthSignerFromEnvelope(bump.toXDR(), TESTNET)).toThrow(/inner transaction/);
    expect(() => preAuthSignerFromEnvelope("nope", TESTNET)).toThrow(/not a valid/);
  });

  it("builds hash(x) signers from a preimage or a hash", () => {
    const fromHex = hashSignerFromPreimage("00ff");
    expect(fromHex.hash).toBe(StellarSdk.hash(Buffer.from("00ff", "hex")).toString("hex"));
    expect(hashSignerFromHash(fromHex.hash).key).toBe(fromHex.key);
    expect(hashSignerFromHash(fromHex.key).hash).toBe(fromHex.hash);
    expect(hashSignerFromPreimage("open sesame", "utf8").key).toMatch(/^X/);
    expect(() => hashSignerFromPreimage("a".repeat(130))).toThrow(/at most 64 bytes/);
    expect(() => hashSignerFromHash("abc")).toThrow(/64 hex/);
  });

  it("reports whether a pre-authorised transaction is still valid for the sequence", () => {
    const pre = { source: owner, sequence: "11", timeBounds: null };
    expect(preAuthStatus(pre, { accountId: owner, sequence: "10" }).status).toBe("valid");
    expect(preAuthStatus(pre, { accountId: owner, sequence: "11" }).status).toBe("consumed");
    expect(preAuthStatus(pre, { accountId: owner, sequence: "8" }).status).toBe("waiting");
    expect(preAuthStatus({ ...pre, timeBounds: { minTime: "0", maxTime: "100" } }, { accountId: owner, sequence: "10" }, 200).status).toBe("expired");
    expect(preAuthStatus({ ...pre, source: alice }, { accountId: owner, sequence: "10" }).status).toBe("other-account");
  });
});

describe("recovery", () => {
  it("pre-authorises a recovery transaction that restores the known-good set", () => {
    const current = accountModelFromHorizon(horizon({ master: 1, signers: [[alice, 1]], thresholds: [1, 2, 2] }));
    const { model: planned } = applySignerEdits(current, {
      masterWeight: 0,
      thresholds: { high: 3 },
      signers: [
        { key: bob, weight: 2 },
        { key: carol, weight: 1 },
      ],
    });

    const plan = buildRecoveryPlan({ current, sequence: "100", planned, knownGood: current, networkPassphrase: TESTNET });

    // The recovery envelope's hash on this network is the pre-auth signer added by the set-up.
    const recovery = StellarSdk.TransactionBuilder.fromXDR(plan.recoveryXdr, TESTNET);
    expect(StellarSdk.StrKey.encodePreAuthTx(recovery.hash())).toBe(plan.preAuthKey);
    expect(recovery.source).toBe(owner);
    expect(recovery.sequence).toBe("102");
    expect(recovery.timeBounds?.maxTime ?? "0").toBe("0");
    expect(recovery.signatures).toHaveLength(0);

    // After the set-up, the pre-auth signer alone meets the high threshold the recovery needs.
    const afterSetup = plan.setupModel;
    const preAuth = afterSetup.signers.find((s) => s.key === plan.preAuthKey);
    expect(preAuth).toMatchObject({ type: SIGNER_TYPES.preAuthTx, weight: 3 });
    expect(preAuth.weight).toBeGreaterThanOrEqual(Math.max(afterSetup.thresholds.high, 1));
    expect(afterSetup).toMatchObject({ masterWeight: 0, thresholds: planned.thresholds });
    expect(plan.setupOperations.at(-1)).toBeDefined();
    expect(preAuthStatus({ source: owner, sequence: recovery.sequence }, { accountId: owner, sequence: "101" }).status).toBe(
      "valid"
    );

    // Applying the recovery operations to the post-set-up state (minus the
    // consumed one-time signer) restores the known-good configuration.
    const restored = recovery.operations.reduce((model, op) => {
      const edits = {};
      if (op.masterWeight !== undefined && op.masterWeight !== null) edits.masterWeight = op.masterWeight;
      edits.thresholds = { low: op.lowThreshold, medium: op.medThreshold, high: op.highThreshold };
      if (op.signer) edits.signers = [{ key: op.signer.ed25519PublicKey, weight: op.signer.weight }];
      return applySignerEdits(model, edits).model;
    }, planned);
    expect(restored.masterWeight).toBe(current.masterWeight);
    expect(restored.thresholds).toEqual(current.thresholds);
    expect(restored.signers.map((s) => [s.key, s.weight])).toEqual([[alice, 1]]);
  });

  it("refuses a recovery that changes nothing or a known-good set that locks itself out", () => {
    const current = accountModelFromHorizon(horizon({ master: 1, thresholds: [0, 0, 0] }));
    expect(() =>
      buildRecoveryPlan({ current, sequence: "1", planned: current, knownGood: current, networkPassphrase: TESTNET })
    ).toThrow(/nothing to recover/);

    const locked = { ...current, masterWeight: 0 };
    const { model: planned } = applySignerEdits(current, { signers: [{ key: alice, weight: 1 }] });
    expect(() =>
      buildRecoveryPlan({ current, sequence: "1", planned, knownGood: locked, networkPassphrase: TESTNET })
    ).toThrow(/cannot reach its own high threshold/);
  });
});
