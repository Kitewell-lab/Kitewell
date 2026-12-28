import * as StellarSdk from "@stellar/stellar-sdk";
import { Buffer } from "buffer";

/**
 * Signer change planning.
 *
 * Signer edits are modelled before anything is signed:
 *
 * - {@link accountModelFromHorizon} turns a Horizon account into a model
 *   (master weight, thresholds, extra signers with their type and sponsor).
 * - {@link applySignerEdits} applies proposed signer, master-weight and
 *   threshold edits and returns the resulting configuration, enforcing the
 *   0–255 bounds and the 20-signer protocol limit.
 * - {@link analyzeSignerConfig} reports, per threshold level, whether it is
 *   still reachable, which minimal key combinations reach it, whether the
 *   connected key alone does, and whether the level becomes permanently
 *   unusable.
 * - {@link assertPlanConfirmed} blocks a change that leaves the high
 *   threshold unreachable unless {@link LOCKOUT_CONFIRMATION} is typed.
 * - {@link planSignerOperations} orders the change into set-options
 *   operations (raise weights, then thresholds, then lower weights and
 *   removals) and splits it into transactions when it exceeds capacity.
 * - Pre-authorised transaction and hash(x) signers, and a recovery helper
 *   that pre-authorises a transaction restoring a known-good signer set.
 *
 * Pure: no network or wallet access.
 *
 * @module signerPlan
 */

/** Mirrors backend/src/signerWeightValidate.js: weights are uint8. */
export const SIGNER_WEIGHT_MIN = 0;
export const SIGNER_WEIGHT_MAX = 255;

/** Protocol limit on signers besides the master key. */
export const MAX_SIGNERS = 20;

/** Protocol limit on operations in one transaction. */
export const MAX_OPERATIONS_PER_TRANSACTION = 100;

/** A hash(x) signature carries the preimage, at most 64 bytes. */
export const MAX_HASH_X_PREIMAGE_BYTES = 64;

/** Typed to confirm a change that leaves the high threshold unreachable. */
export const LOCKOUT_CONFIRMATION = "LOCKOUT";

export const SIGNER_TYPES = Object.freeze({
  ed25519: "ed25519_public_key",
  preAuthTx: "preauth_tx",
  hashX: "sha256_hash",
});

const LEVELS = ["low", "medium", "high"];
const MAX_COMBINATIONS = 10;

/** The signer type of a strkey, or `null` for anything this module refuses. */
export function signerTypeOf(key) {
  if (typeof key !== "string") return null;
  if (StellarSdk.StrKey.isValidEd25519PublicKey(key)) return SIGNER_TYPES.ed25519;
  const decoders = [
    ["T", StellarSdk.StrKey.decodePreAuthTx, SIGNER_TYPES.preAuthTx],
    ["X", StellarSdk.StrKey.decodeSha256Hash, SIGNER_TYPES.hashX],
  ];
  for (const [prefix, decode, type] of decoders) {
    if (!key.startsWith(prefix)) continue;
    try {
      decode(key);
      return type;
    } catch {
      return null;
    }
  }
  return null;
}

function assertWeight(value, label) {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`${label} must be an integer.`);
  }
  if (value < SIGNER_WEIGHT_MIN || value > SIGNER_WEIGHT_MAX) {
    throw new Error(`${label} must be between ${SIGNER_WEIGHT_MIN} and ${SIGNER_WEIGHT_MAX}.`);
  }
  return value;
}

function short(key) {
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

/**
 * Build an account model from a Horizon account record (or the Lab's mapped
 * account details). Horizon lists the master key among `signers`; it is
 * pulled out into `masterWeight`.
 */
export function accountModelFromHorizon(record) {
  const accountId = record?.id ?? record?.account_id ?? record?.accountId;
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(accountId)) {
    throw new Error("Account record has no valid account id.");
  }
  const raw = record.thresholds || {};
  const thresholds = {
    low: Number(raw.low_threshold ?? raw.low ?? 0),
    medium: Number(raw.med_threshold ?? raw.medium ?? 0),
    high: Number(raw.high_threshold ?? raw.high ?? 0),
  };
  let masterWeight = Number(raw.master_weight ?? record.master_weight ?? 1);
  const signers = [];
  for (const signer of record.signers || []) {
    if (signer.key === accountId) {
      masterWeight = Number(signer.weight);
      continue;
    }
    signers.push({
      key: signer.key,
      type: signer.type || signerTypeOf(signer.key),
      weight: Number(signer.weight),
      sponsor: signer.sponsor ?? null,
    });
  }
  return { accountId, masterWeight, thresholds, signers };
}

/**
 * Apply proposed edits to an account model.
 *
 * @param {object} model From {@link accountModelFromHorizon}.
 * @param {object} edits
 * @param {number} [edits.masterWeight]
 * @param {{ low?: number, medium?: number, high?: number }} [edits.thresholds]
 * @param {Array<{ key: string, weight: number }>} [edits.signers] Weight 0 removes.
 * @returns {{ model: object, changes: object[] }} The resulting model and one
 *   change row per signer, master weight or threshold that differs.
 */
export function applySignerEdits(model, edits = {}) {
  const next = {
    accountId: model.accountId,
    masterWeight: model.masterWeight,
    thresholds: { ...model.thresholds },
    signers: model.signers.map((signer) => ({ ...signer })),
  };
  const changes = [];

  if (edits.masterWeight !== undefined && edits.masterWeight !== null) {
    assertWeight(edits.masterWeight, "Master key weight");
    if (edits.masterWeight !== model.masterWeight) {
      changes.push({ kind: "master", from: model.masterWeight, to: edits.masterWeight });
      next.masterWeight = edits.masterWeight;
    }
  }

  for (const level of LEVELS) {
    const value = edits.thresholds?.[level];
    if (value === undefined || value === null) continue;
    assertWeight(value, `The ${level} threshold`);
    if (value !== model.thresholds[level]) {
      changes.push({ kind: "threshold", level, from: model.thresholds[level], to: value });
      next.thresholds[level] = value;
    }
  }

  const seen = new Set();
  for (const edit of edits.signers || []) {
    const key = String(edit.key || "").trim();
    if (key === model.accountId) {
      throw new Error("Change the master key through its weight, not as a signer.");
    }
    if (seen.has(key)) throw new Error(`Signer ${short(key)} is edited twice.`);
    seen.add(key);
    const type = signerTypeOf(key);
    if (!type) {
      throw new Error(`${key || "(empty)"} is not a public key, pre-authorised transaction or hash(x) signer.`);
    }
    assertWeight(edit.weight, `Weight for ${short(key)}`);

    const index = next.signers.findIndex((signer) => signer.key === key);
    const existing = index >= 0 ? next.signers[index] : null;
    const from = existing ? existing.weight : 0;
    if (edit.weight === from) continue;

    if (edit.weight === 0) {
      next.signers.splice(index, 1);
      changes.push({ kind: "remove", key, type, from, to: 0, sponsor: existing.sponsor ?? null });
    } else if (existing) {
      existing.weight = edit.weight;
      changes.push({ kind: "update", key, type, from, to: edit.weight, sponsor: existing.sponsor ?? null });
    } else {
      next.signers.push({ key, type, weight: edit.weight, sponsor: null });
      changes.push({ kind: "add", key, type, from: 0, to: edit.weight, sponsor: null });
    }
  }

  if (next.signers.length > MAX_SIGNERS) {
    throw new Error(
      `An account can have at most ${MAX_SIGNERS} signers besides the master key; this change leaves ${next.signers.length}.`
    );
  }
  return { model: next, changes };
}

/** Signers that can sign with weight, master key included. */
function usableSigners(model) {
  const rows = model.signers.filter((signer) => signer.weight > 0);
  if (model.masterWeight > 0) {
    rows.unshift({ key: model.accountId, type: SIGNER_TYPES.ed25519, weight: model.masterWeight, master: true });
  }
  return rows;
}

/** Minimal subsets of `signers` whose weights reach `needed` (capped). */
function minimalCombinations(signers, needed) {
  const sorted = [...signers].sort((a, b) => b.weight - a.weight);
  const suffix = [];
  for (let i = sorted.length - 1, sum = 0; i >= 0; i -= 1) {
    sum += sorted[i].weight;
    suffix[i] = sum;
  }
  const out = [];
  let visits = 0;
  const walk = (start, picked, total) => {
    if (out.length >= MAX_COMBINATIONS || visits++ > 20_000) return;
    if (total >= needed) {
      // Minimal: dropping any picked signer falls below the threshold.
      if (picked.every((signer) => total - signer.weight < needed)) {
        out.push(picked.map((signer) => signer.key));
      }
      return;
    }
    for (let i = start; i < sorted.length; i += 1) {
      if (total + suffix[i] < needed) return;
      walk(i + 1, [...picked, sorted[i]], total + sorted[i].weight);
    }
  };
  walk(0, [], 0);
  return out;
}

/**
 * Analyse a signer configuration.
 *
 * A level is reachable when public-key and hash(x) signers can together
 * reach it. Pre-authorised transaction signers only authorise one specific
 * transaction, so a level they alone make reachable is reported as
 * `preAuthOnly`. A threshold of 0 still needs one signature with weight.
 * A level is permanently unusable when it is unreachable and the high
 * threshold (needed to change signers) is too.
 *
 * @param {object} model
 * @param {{ connectedKey?: string|null }} [options]
 */
export function analyzeSignerConfig(model, { connectedKey = null } = {}) {
  const usable = usableSigners(model);
  const reusable = usable.filter((signer) => signer.type !== SIGNER_TYPES.preAuthTx);
  const totalReusable = reusable.reduce((sum, signer) => sum + signer.weight, 0);
  const totalAll = usable.reduce((sum, signer) => sum + signer.weight, 0);
  const connectedWeight = usable
    .filter((signer) => signer.key === connectedKey)
    .reduce((sum, signer) => sum + signer.weight, 0);

  const levels = {};
  for (const level of LEVELS) {
    const threshold = model.thresholds[level];
    const needed = Math.max(threshold, 1);
    const reachable = totalReusable >= needed;
    levels[level] = {
      threshold,
      needed,
      reachable,
      preAuthOnly: !reachable && totalAll >= needed,
      combinations: reachable ? minimalCombinations(reusable, needed) : [],
      connectedAlone: connectedWeight >= needed,
    };
  }
  for (const level of LEVELS) {
    levels[level].permanentlyUnusable = !levels[level].reachable && !levels.high.reachable;
  }

  const warnings = [];
  for (const level of LEVELS) {
    const row = levels[level];
    if (!row.reachable) {
      warnings.push(
        `The ${level} threshold (${row.threshold}) is above the combined signer weight (${totalReusable})${
          row.permanentlyUnusable ? " and can never be reached again" : ""
        }.`
      );
    }
  }
  if (connectedKey && connectedWeight === 0) {
    warnings.push("The connected key will no longer be able to sign for this account.");
  } else if (connectedKey && !levels.high.connectedAlone && levels.high.reachable) {
    warnings.push("The connected key alone will no longer reach the high threshold.");
  }

  return {
    totalWeight: totalReusable,
    connectedWeight,
    levels,
    locksOutHigh: !levels.high.reachable,
    warnings,
  };
}

/**
 * Refuse a change that leaves the high threshold unreachable unless the user
 * typed {@link LOCKOUT_CONFIRMATION}.
 */
export function assertPlanConfirmed(analysis, confirmation = "") {
  if (analysis.locksOutHigh && String(confirmation).trim() !== LOCKOUT_CONFIRMATION) {
    throw new Error(
      `This change makes the high threshold unreachable: signers, thresholds and the master key could never be changed again. Type ${LOCKOUT_CONFIRMATION} to confirm.`
    );
  }
}

/**
 * Reserve cost of the change: each signer is a subentry costing one base
 * reserve to the account, unless it is sponsored (removing a sponsored signer
 * frees the sponsor's reserve, not the account's).
 */
export function signerReserveDelta(changes, baseReserveStroops = null) {
  const added = changes.filter((change) => change.kind === "add").length;
  const removed = changes.filter((change) => change.kind === "remove");
  const freedOwn = removed.filter((change) => !change.sponsor).length;
  const subentryDelta = added - freedOwn;
  return {
    added,
    removed: removed.length,
    removedSponsored: removed.length - freedOwn,
    subentryDelta,
    reserveDeltaStroops:
      baseReserveStroops === null ? null : (BigInt(baseReserveStroops) * BigInt(subentryDelta)).toString(),
  };
}

function signerOption(change) {
  const key =
    change.type === SIGNER_TYPES.ed25519
      ? { ed25519PublicKey: change.key }
      : change.type === SIGNER_TYPES.preAuthTx
        ? { preAuthTx: StellarSdk.StrKey.decodePreAuthTx(change.key) }
        : { sha256Hash: StellarSdk.StrKey.decodeSha256Hash(change.key) };
  return { ...key, weight: change.to };
}

/** Apply one set-options body to a model (for intermediate-state checks). */
function applyOptions(model, body) {
  const next = {
    ...model,
    thresholds: { ...model.thresholds },
    signers: model.signers.map((signer) => ({ ...signer })),
  };
  if (body.masterWeight !== undefined) next.masterWeight = body.masterWeight;
  if (body.lowThreshold !== undefined) next.thresholds.low = body.lowThreshold;
  if (body.medThreshold !== undefined) next.thresholds.medium = body.medThreshold;
  if (body.highThreshold !== undefined) next.thresholds.high = body.highThreshold;
  if (body.signerChange) {
    const { key, type, to } = body.signerChange;
    const index = next.signers.findIndex((signer) => signer.key === key);
    if (to === 0) {
      if (index >= 0) next.signers.splice(index, 1);
    } else if (index >= 0) next.signers[index].weight = to;
    else next.signers.push({ key, type, weight: to, sponsor: null });
  }
  return next;
}

/**
 * Order a change into set-options operations, in a safe order:
 *
 * 1. new signers and raised weights (master included),
 * 2. threshold changes,
 * 3. lowered weights, removals and a lowered master weight.
 *
 * So a replacement key is added before the key it replaces is removed, and
 * weights are raised before thresholds rise. One operation carries at most
 * one signer. When the operations exceed `maxOperations` they are split into
 * transactions; every transaction after the first must be authorisable at
 * the high threshold of the state the previous one leaves, which is checked.
 *
 * @returns {{ transactions: Array<Array<object>>, operations: object[], steps: object[] }}
 *   Each operation is a `StellarSdk.Operation.setOptions` body; `steps` holds
 *   a description and the model after each operation.
 */
export function planSignerOperations(current, changes, { maxOperations = MAX_OPERATIONS_PER_TRANSACTION } = {}) {
  const raise = [];
  const lower = [];
  const thresholdBody = {};
  for (const change of changes) {
    if (change.kind === "threshold") {
      const field = { low: "lowThreshold", medium: "medThreshold", high: "highThreshold" }[change.level];
      thresholdBody[field] = change.to;
      continue;
    }
    if (change.kind === "master") {
      (change.to > change.from ? raise : lower).push({
        body: { masterWeight: change.to },
        label: `Set master key weight ${change.from} → ${change.to}`,
      });
      continue;
    }
    const body = { signer: signerOption(change), signerChange: change };
    const label =
      change.kind === "add"
        ? `Add ${change.type} signer ${short(change.key)} with weight ${change.to}`
        : change.kind === "remove"
          ? `Remove signer ${short(change.key)}`
          : `Set signer ${short(change.key)} weight ${change.from} → ${change.to}`;
    (change.to > change.from ? raise : lower).push({ body, label });
  }

  const ordered = [...raise];
  if (Object.keys(thresholdBody).length > 0) {
    const parts = Object.entries(thresholdBody).map(([field, value]) => `${field} ${value}`);
    ordered.push({ body: thresholdBody, label: `Set thresholds: ${parts.join(", ")}` });
  }
  ordered.push(...lower);

  const steps = [];
  let model = current;
  for (const op of ordered) {
    model = applyOptions(model, op.body);
    steps.push({ label: op.label, model });
  }

  const operations = ordered.map(({ body }) => {
    const clean = { ...body };
    delete clean.signerChange;
    return clean;
  });
  const transactions = [];
  for (let i = 0; i < operations.length; i += maxOperations) {
    transactions.push(operations.slice(i, i + maxOperations));
  }
  for (let t = 1; t < transactions.length; t += 1) {
    const before = steps[t * maxOperations - 1].model;
    if (!analyzeSignerConfig(before).levels.high.reachable) {
      throw new Error(
        `Transaction ${t + 1} of the plan could not be authorised: the state after transaction ${t} cannot reach its high threshold.`
      );
    }
  }
  return { operations, transactions, steps };
}

/** A hash(x) signer from a preimage (hex, or UTF-8 text). */
export function hashSignerFromPreimage(preimage, encoding = "hex") {
  const text = String(preimage ?? "");
  let bytes;
  if (encoding === "hex") {
    if (!/^([0-9a-fA-F]{2})+$/.test(text)) throw new Error("Preimage must be hex (pairs of 0-9, a-f).");
    bytes = Buffer.from(text, "hex");
  } else {
    bytes = Buffer.from(text, "utf8");
  }
  if (bytes.length === 0) throw new Error("Preimage is empty.");
  if (bytes.length > MAX_HASH_X_PREIMAGE_BYTES) {
    throw new Error(`A hash(x) preimage can be at most ${MAX_HASH_X_PREIMAGE_BYTES} bytes; this one is ${bytes.length}.`);
  }
  const hash = StellarSdk.hash(bytes);
  return { key: StellarSdk.StrKey.encodeSha256Hash(hash), type: SIGNER_TYPES.hashX, hash: hash.toString("hex") };
}

/** A hash(x) signer from a 32-byte SHA-256 hash (hex) or its X… strkey. */
export function hashSignerFromHash(value) {
  const text = String(value ?? "").trim();
  if (signerTypeOf(text) === SIGNER_TYPES.hashX) {
    return { key: text, type: SIGNER_TYPES.hashX, hash: StellarSdk.StrKey.decodeSha256Hash(text).toString("hex") };
  }
  if (!/^[0-9a-fA-F]{64}$/.test(text)) throw new Error("Hash must be 64 hex characters or an X… key.");
  const hash = Buffer.from(text, "hex");
  return { key: StellarSdk.StrKey.encodeSha256Hash(hash), type: SIGNER_TYPES.hashX, hash: text.toLowerCase() };
}

/**
 * A pre-authorised transaction signer from a pasted envelope. The hash is
 * computed for `networkPassphrase`, so the same envelope yields a different
 * signer on another network. Fee bumps are refused: pre-authorise the inner
 * transaction.
 */
export function preAuthSignerFromEnvelope(envelopeXdr, networkPassphrase) {
  let transaction;
  try {
    transaction = StellarSdk.TransactionBuilder.fromXDR(String(envelopeXdr || "").trim(), networkPassphrase);
  } catch {
    throw new Error("That is not a valid transaction envelope XDR.");
  }
  if (transaction instanceof StellarSdk.FeeBumpTransaction) {
    throw new Error("Pre-authorise the inner transaction, not a fee-bump envelope.");
  }
  const hash = transaction.hash();
  return {
    key: StellarSdk.StrKey.encodePreAuthTx(hash),
    type: SIGNER_TYPES.preAuthTx,
    hash: hash.toString("hex"),
    source: transaction.source,
    sequence: transaction.sequence,
    timeBounds: transaction.timeBounds ?? null,
    xdr: transaction.toXDR(),
  };
}

/**
 * Whether a pre-authorised transaction can still be applied to the account.
 *
 * @param {{ source: string, sequence: string, timeBounds?: object|null }} preAuth
 * @param {{ accountId: string, sequence: string }} account Current sequence.
 * @param {number} [nowSeconds]
 * @returns {{ status: "valid"|"waiting"|"consumed"|"expired"|"other-account", message: string }}
 */
export function preAuthStatus(preAuth, account, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (preAuth.source !== account.accountId) {
    return { status: "other-account", message: `Its source is ${short(preAuth.source)}, not this account.` };
  }
  const max = Number(preAuth.timeBounds?.maxTime ?? 0);
  if (max > 0 && nowSeconds > max) {
    return { status: "expired", message: "Its time bounds have passed; it can never be applied." };
  }
  const txSeq = BigInt(preAuth.sequence);
  const next = BigInt(account.sequence) + 1n;
  if (txSeq < next) {
    return {
      status: "consumed",
      message: `Its sequence ${txSeq} is already used (account is at ${account.sequence}); it can never be applied.`,
    };
  }
  if (txSeq > next) {
    return {
      status: "waiting",
      message: `It needs sequence ${txSeq}; the next is ${next}, so ${txSeq - next} other transaction(s) must come first.`,
    };
  }
  return { status: "valid", message: "It is the next valid transaction for this account." };
}

/**
 * Build a recovery set-up.
 *
 * The set-up transaction (sequence n+1) applies the planned edits and adds a
 * pre-authorised signer for the recovery transaction (sequence n+2) with
 * enough weight for the high threshold of the planned configuration. The
 * recovery transaction restores `knownGood` (signers, master weight and
 * thresholds); applying it consumes the pre-authorised signer. Any other
 * transaction from the account after the set-up uses sequence n+2 and makes
 * the recovery envelope unusable, which {@link preAuthStatus} reports.
 *
 * @param {object} options
 * @param {object} options.current Current account model.
 * @param {string} options.sequence Current account sequence.
 * @param {object} options.planned Model after the planned edits (may equal current).
 * @param {object} options.knownGood Model to restore.
 * @param {string} options.networkPassphrase
 * @param {string} [options.fee] Per-operation fee in stroops.
 * @returns {{ setupOperations: object[], recoveryXdr: string, recoveryHash: string, preAuthKey: string, preAuthWeight: number, recoveryOperations: object[] }}
 */
export function buildRecoveryPlan({ current, sequence, planned, knownGood, networkPassphrase, fee = StellarSdk.BASE_FEE }) {
  if (knownGood.accountId !== current.accountId) {
    throw new Error("The known-good configuration is for another account.");
  }
  const restore = {
    masterWeight: knownGood.masterWeight,
    thresholds: knownGood.thresholds,
    signers: [
      ...knownGood.signers.map((signer) => ({ key: signer.key, weight: signer.weight })),
      ...planned.signers
        .filter((signer) => !knownGood.signers.some((good) => good.key === signer.key))
        .map((signer) => ({ key: signer.key, weight: 0 })),
    ],
  };
  const { model: restored, changes: recoveryChanges } = applySignerEdits(planned, restore);
  if (recoveryChanges.length === 0) {
    throw new Error("The planned configuration already matches the known-good one; there is nothing to recover.");
  }
  if (analyzeSignerConfig(restored).locksOutHigh) {
    throw new Error("The known-good configuration cannot reach its own high threshold.");
  }
  const recoveryOperations = planSignerOperations(planned, recoveryChanges).operations;
  if (recoveryOperations.length > MAX_OPERATIONS_PER_TRANSACTION) {
    throw new Error("The recovery needs more than one transaction.");
  }

  const preAuthWeight = Math.max(planned.thresholds.high, 1);
  const recoverySource = new StellarSdk.Account(current.accountId, (BigInt(sequence) + 1n).toString());
  const builder = new StellarSdk.TransactionBuilder(recoverySource, { fee: String(fee), networkPassphrase });
  recoveryOperations.forEach((body) => builder.addOperation(StellarSdk.Operation.setOptions(body)));
  const recovery = builder.setTimeout(StellarSdk.TimeoutInfinite).build();
  const recoveryHash = recovery.hash();
  const preAuthKey = StellarSdk.StrKey.encodePreAuthTx(recoveryHash);

  const plannedChanges = applySignerEdits(current, {
    masterWeight: planned.masterWeight,
    thresholds: planned.thresholds,
    signers: [
      ...planned.signers.map((signer) => ({ key: signer.key, weight: signer.weight })),
      ...current.signers
        .filter((signer) => !planned.signers.some((p) => p.key === signer.key))
        .map((signer) => ({ key: signer.key, weight: 0 })),
    ],
  });
  const withPreAuth = applySignerEdits(plannedChanges.model, {
    signers: [{ key: preAuthKey, weight: preAuthWeight }],
  });
  const setupChanges = [...plannedChanges.changes, ...withPreAuth.changes];
  const setupOperations = planSignerOperations(current, setupChanges).operations;
  if (setupOperations.length > MAX_OPERATIONS_PER_TRANSACTION) {
    throw new Error("The recovery set-up needs more than one transaction.");
  }

  return {
    setupOperations,
    setupModel: withPreAuth.model,
    recoveryXdr: recovery.toXDR(),
    recoveryHash: recoveryHash.toString("hex"),
    recoverySequence: recovery.sequence,
    preAuthKey,
    preAuthWeight,
    recoveryOperations,
    restoredModel: restored,
  };
}
