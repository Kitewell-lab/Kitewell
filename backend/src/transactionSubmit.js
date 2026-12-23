import * as StellarSdk from "@stellar/stellar-sdk";
import { formatErrorResponse } from "./errorResponseShape.js";
import { createMemoryTransactionStore } from "./transactionStore.js";

/** Maximum accepted base64 envelope XDR size in bytes before any upstream call. */
export const MAX_ENVELOPE_XDR_BYTES = 100_000;

/** Maximum accepted Idempotency-Key header length. */
export const MAX_IDEMPOTENCY_KEY_LENGTH = 256;

/** Default background reconciliation interval for pending submissions. */
export const DEFAULT_RECONCILE_INTERVAL_MS = 3_000;

/** Default cap for unbounded pending transactions (no maxTime) before expiring. */
export const DEFAULT_MAX_PENDING_MS = 5 * 60_000;

const SOROBAN_OPERATION_TYPES = new Set([
  "invokeHostFunction",
  "extendFootprintTtl",
  "restoreFootprint",
]);

const KNOWN_NETWORK_PASSPHRASES = [
  { id: "TESTNET", passphrase: StellarSdk.Networks.TESTNET },
  { id: "FUTURENET", passphrase: StellarSdk.Networks.FUTURENET },
  { id: "PUBLIC", passphrase: StellarSdk.Networks.PUBLIC },
  { id: "STANDALONE", passphrase: StellarSdk.Networks.STANDALONE },
  { id: "SANDBOX", passphrase: StellarSdk.Networks.SANDBOX },
];

/**
 * Build a unified error payload compatible with `formatErrorResponse`, while
 * preserving optional Horizon/RPC result codes and stored record metadata.
 */
export function buildErrorBody(code, message, { resultCodes, transaction } = {}) {
  const base = formatErrorResponse(code, message);
  if (resultCodes) {
    base.error.resultCodes = resultCodes;
  }
  if (transaction) {
    base.transaction = transaction;
  }
  return base;
}

function baseEd25519Key(accountAddress) {
  if (typeof accountAddress !== "string") return null;
  if (StellarSdk.StrKey.isValidEd25519PublicKey(accountAddress)) {
    return accountAddress;
  }
  if (StellarSdk.StrKey.isValidMed25519PublicKey(accountAddress)) {
    try {
      return StellarSdk.MuxedAccount.fromAddress(accountAddress, "0")
        .baseAccount()
        .accountId();
    } catch {
      return null;
    }
  }
  return null;
}

function buffersEqual(left, right) {
  if (!left || !right || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

function parseMaxTime(timeBounds) {
  const raw = timeBounds?.maxTime;
  if (raw === undefined || raw === null || raw === "" || raw === "0" || raw === 0) {
    return null;
  }
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Verify any attached signature whose 4-byte hint matches a known source
 * account on the envelope. When a signature verifies under a different Stellar
 * network passphrase, reject before any upstream call with NETWORK_MISMATCH.
 */
function verifyKnownSignaturesForNetwork(tx, rawXdr, networkConfig) {
  const isFeeBump = tx instanceof StellarSdk.FeeBumpTransaction;
  const targets = isFeeBump
    ? [
        {
          source: tx.feeSource,
          signatures: tx.signatures || [],
          hash: tx.hash(),
          kind: "outer",
        },
        {
          source: tx.innerTransaction.source,
          signatures: tx.innerTransaction.signatures || [],
          hash: tx.innerTransaction.hash(),
          kind: "inner",
        },
      ]
    : [
        {
          source: tx.source,
          signatures: tx.signatures || [],
          hash: tx.hash(),
          kind: "outer",
        },
      ];

  for (const target of targets) {
    const ed25519 = baseEd25519Key(target.source);
    if (!ed25519) continue;
    const keypair = StellarSdk.Keypair.fromPublicKey(ed25519);
    const expectedHint = keypair.signatureHint();

    for (const decorated of target.signatures) {
      const hint = decorated.hint();
      const sig = decorated.signature();
      if (!buffersEqual(hint, expectedHint)) continue;

      if (keypair.verify(target.hash, sig)) continue;

      for (const candidate of KNOWN_NETWORK_PASSPHRASES) {
        if (candidate.passphrase === networkConfig.passphrase) continue;
        try {
          const altTx = StellarSdk.TransactionBuilder.fromXDR(
            rawXdr,
            candidate.passphrase,
          );
          const altHash =
            target.kind === "inner" && altTx instanceof StellarSdk.FeeBumpTransaction
              ? altTx.innerTransaction.hash()
              : altTx.hash();
          if (keypair.verify(altHash, sig)) {
            return {
              ok: false,
              status: 400,
              code: "NETWORK_MISMATCH",
              message: `Transaction envelope was signed for ${candidate.id}, not ${networkConfig.network}.`,
            };
          }
        } catch {
          // Ignore parse failure on alternate passphrase.
        }
      }

      return {
        ok: false,
        status: 400,
        code: "INVALID_SIGNATURE",
        message: `Transaction envelope signature is not valid for ${networkConfig.network}.`,
      };
    }
  }

  return { ok: true };
}

/**
 * Inspect the operations on a parsed transaction (unwrapping fee bumps) to
 * decide whether it targets Soroban RPC or Horizon.
 *
 * @param {StellarSdk.Transaction | StellarSdk.FeeBumpTransaction} tx
 * @returns {"classic" | "soroban"}
 */
export function classifyEnvelopeKind(tx) {
  const inner = tx instanceof StellarSdk.FeeBumpTransaction ? tx.innerTransaction : tx;
  const operations = inner?.operations || [];
  return operations.some((op) => SOROBAN_OPERATION_TYPES.has(op?.type))
    ? "soroban"
    : "classic";
}

/**
 * Parse and statically validate a signed transaction envelope XDR against the
 * selected network before any upstream call.
 */
export function validateEnvelopeXdr({
  xdr,
  networkConfig,
  maxEnvelopeBytes = MAX_ENVELOPE_XDR_BYTES,
}) {
  if (typeof xdr !== "string" || !xdr.trim()) {
    return {
      ok: false,
      status: 400,
      code: "MISSING_XDR",
      message: "Request body must include a non-empty signed envelope xdr.",
    };
  }

  const trimmed = xdr.trim();
  const byteLength = Buffer.byteLength(trimmed, "utf8");
  if (byteLength > maxEnvelopeBytes) {
    return {
      ok: false,
      status: 413,
      code: "ENVELOPE_TOO_LARGE",
      message: `Transaction envelope exceeds the ${maxEnvelopeBytes}-byte limit.`,
    };
  }

  let tx;
  try {
    tx = StellarSdk.TransactionBuilder.fromXDR(trimmed, networkConfig.passphrase);
  } catch (err) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_XDR",
      message: `Invalid transaction envelope XDR: ${err?.message || "could not parse"}`,
    };
  }

  const signatures = tx.signatures || [];
  if (signatures.length === 0) {
    return {
      ok: false,
      status: 400,
      code: "UNSIGNED_ENVELOPE",
      message: "Transaction envelope is unsigned; attach at least one signature before submitting.",
    };
  }

  const sigCheck = verifyKnownSignaturesForNetwork(tx, trimmed, networkConfig);
  if (!sigCheck.ok) {
    return sigCheck;
  }

  const isFeeBump = tx instanceof StellarSdk.FeeBumpTransaction;
  const inner = isFeeBump ? tx.innerTransaction : tx;
  const hash = tx.hash().toString("hex");
  const innerHash = isFeeBump ? inner.hash().toString("hex") : null;
  const kind = classifyEnvelopeKind(tx);
  const maxTime = parseMaxTime(inner?.timeBounds);

  return {
    ok: true,
    tx,
    xdr: trimmed,
    hash,
    innerHash,
    kind,
    maxTime,
  };
}

function camelToSnakeCode(name) {
  if (typeof name !== "string" || !name) return null;
  return name.replace(/[A-Z]/g, (match) => `_${match.toLowerCase()}`);
}

/**
 * Extract `{ transaction, operations }` result codes from a Horizon error or
 * Soroban RPC `errorResult` / `errorResultXdr`.
 */
export function extractResultCodes(source) {
  const horizonCodes =
    source?.response?.data?.extras?.result_codes ??
    source?.extras?.result_codes ??
    source?.resultCodes ??
    null;

  if (horizonCodes && typeof horizonCodes === "object") {
    return {
      transaction:
        typeof horizonCodes.transaction === "string"
          ? horizonCodes.transaction
          : null,
      operations: Array.isArray(horizonCodes.operations)
        ? horizonCodes.operations
        : null,
    };
  }

  const resultXdr =
    source?.errorResultXdr ??
    source?.resultXdr ??
    source?.response?.data?.extras?.result_xdr ??
    null;
  const resultObj = source?.errorResult ?? null;

  try {
    let parsed = resultObj;
    if (!parsed && typeof resultXdr === "string" && resultXdr.trim()) {
      parsed = StellarSdk.xdr.TransactionResult.fromXDR(resultXdr, "base64");
    } else if (typeof parsed === "string") {
      parsed = StellarSdk.xdr.TransactionResult.fromXDR(parsed, "base64");
    }
    const txSwitch = parsed?.result?.()?.switch?.()?.name;
    if (txSwitch) {
      const txCode = camelToSnakeCode(txSwitch);
      let operations = null;
      if (txSwitch === "txFailed" || txSwitch === "txSuccess") {
        try {
          const opResults = parsed.result().results?.() || [];
          operations = opResults.map((opRes) => {
            const inner = opRes?.tr?.()?.value?.()?.switch?.()?.name;
            const outer = opRes?.switch?.()?.name;
            return camelToSnakeCode(inner || outer || "op_unknown");
          });
        } catch {
          operations = null;
        }
      }
      return { transaction: txCode, operations };
    }
  } catch {
    // Best-effort XDR decoding only.
  }

  return null;
}

function isBadSeqCode(resultCodes) {
  const code = resultCodes?.transaction;
  return code === "tx_bad_seq" || code === "txBadSeq";
}

function isHorizonNotFound(err) {
  const status = err?.response?.status ?? err?.status;
  return status === 404;
}

function isDefinitiveHorizonRejection(err) {
  const status = err?.response?.status ?? err?.status;
  return status === 400;
}

function formatRecordResponse(record) {
  if (record.state === "pending") {
    return { status: 202, body: record };
  }
  if (record.state === "rejected") {
    return {
      status: 400,
      body: buildErrorBody(
        record.errorCode || "TRANSACTION_REJECTED",
        record.errorMessage || "Transaction was rejected by the network.",
        { resultCodes: record.resultCodes, transaction: record },
      ),
    };
  }
  return { status: 200, body: record };
}

/**
 * Create the idempotent transaction submission & reconciliation service.
 */
export function createTransactionSubmitService({
  store = createMemoryTransactionStore(),
  serverFor,
  rpcFor,
  now = Date.now,
  maxEnvelopeBytes = MAX_ENVELOPE_XDR_BYTES,
  reconcileIntervalMs = DEFAULT_RECONCILE_INTERVAL_MS,
  maxPendingMs = DEFAULT_MAX_PENDING_MS,
  autoStart = true,
} = {}) {
  const inFlight = new Map(); // `${network}:${hash}` -> Promise<record>
  const reconciling = new Set(); // `${network}:${hash}`
  let timer = null;
  let stopped = false;

  const flightKey = (network, hash) => `${network}:${hash}`;
  const nowIso = () => new Date(now()).toISOString();

  function isRecordExpired(record) {
    const currentMs = now();
    if (typeof record.maxTime === "number" && record.maxTime > 0) {
      return record.maxTime * 1000 <= currentMs;
    }
    const createdMs = Date.parse(record.createdAt);
    if (Number.isFinite(createdMs) && maxPendingMs > 0) {
      return currentMs - createdMs >= maxPendingMs;
    }
    return false;
  }

  async function lookupHorizonTransaction(network, hash) {
    const server = serverFor(network);
    if (!server || typeof server.transactions !== "function") {
      return { found: false, transient: true };
    }
    try {
      const txRecord = await server.transactions().transaction(hash).call();
      return { found: true, txRecord };
    } catch (err) {
      if (isHorizonNotFound(err)) {
        return { found: false, transient: false };
      }
      return { found: false, transient: true, error: err };
    }
  }

  async function lookupSorobanTransaction(network, hash) {
    const rpc = rpcFor(network);
    if (!rpc || typeof rpc.getTransaction !== "function") {
      return { status: "TRANSIENT" };
    }
    try {
      const res = await rpc.getTransaction(hash);
      return res || { status: "NOT_FOUND" };
    } catch (err) {
      return { status: "TRANSIENT", error: err };
    }
  }

  function applyHorizonLookup(record, txRecord) {
    const successful = txRecord?.successful !== false;
    const ledger = txRecord?.ledger ?? null;
    const resultCodes = successful
      ? { transaction: "tx_success", operations: null }
      : extractResultCodes(txRecord) || { transaction: "tx_failed", operations: null };

    return store.putTransaction({
      ...record,
      state: successful ? "applied" : "failed",
      ledger,
      resultCodes,
      errorCode: successful ? null : "TRANSACTION_FAILED",
      errorMessage: successful ? null : "Transaction failed on-chain.",
      updatedAt: nowIso(),
    });
  }

  function applySorobanLookup(record, res) {
    if (res?.status === "SUCCESS") {
      return store.putTransaction({
        ...record,
        state: "applied",
        ledger: res.ledger ?? null,
        resultCodes: { transaction: "tx_success", operations: null },
        errorCode: null,
        errorMessage: null,
        updatedAt: nowIso(),
      });
    }
    if (res?.status === "FAILED") {
      const resultCodes =
        extractResultCodes(res) || { transaction: "tx_failed", operations: null };
      return store.putTransaction({
        ...record,
        state: "failed",
        ledger: res.ledger ?? null,
        resultCodes,
        errorCode: "TRANSACTION_FAILED",
        errorMessage: "Soroban transaction failed on-chain.",
        updatedAt: nowIso(),
      });
    }
    return null;
  }

  async function submitClassic(record, tx) {
    try {
      const response = await serverFor(record.network).submitTransaction(tx);
      return store.putTransaction({
        ...record,
        state: "applied",
        ledger: response?.ledger ?? null,
        resultCodes: { transaction: "tx_success", operations: null },
        errorCode: null,
        errorMessage: null,
        updatedAt: nowIso(),
      });
    } catch (err) {
      if (isDefinitiveHorizonRejection(err)) {
        const resultCodes = extractResultCodes(err);

        // Edge case: tx_bad_seq when the exact transaction actually succeeded
        // earlier (e.g., race, prior direct submission, or lost response).
        if (isBadSeqCode(resultCodes)) {
          const lookup = await lookupHorizonTransaction(record.network, record.hash);
          if (lookup.found) {
            return applyHorizonLookup(record, lookup.txRecord);
          }
          if (!lookup.found && !lookup.transient && record.innerHash) {
            const innerLookup = await lookupHorizonTransaction(
              record.network,
              record.innerHash,
            );
            if (innerLookup.found) {
              return applyHorizonLookup(record, innerLookup.txRecord);
            }
          }
          if (lookup.transient) {
            return store.putTransaction({
              ...record,
              state: "pending",
              updatedAt: nowIso(),
            });
          }
        }

        const detail =
          err?.response?.data?.title ||
          err?.response?.data?.detail ||
          err?.message ||
          "Transaction rejected by Horizon.";

        return store.putTransaction({
          ...record,
          state: "rejected",
          resultCodes,
          errorCode: "TRANSACTION_REJECTED",
          errorMessage: detail,
          updatedAt: nowIso(),
        });
      }

      // Ambiguous outcome (timeout, network error, 5xx, 429): remain pending
      // for background reconciliation.
      return store.putTransaction({
        ...record,
        state: "pending",
        updatedAt: nowIso(),
      });
    }
  }

  async function submitSoroban(record, tx) {
    try {
      const response = await rpcFor(record.network).sendTransaction(tx);
      const status = response?.status;

      if (status === "SUCCESS") {
        return store.putTransaction({
          ...record,
          state: "applied",
          ledger: response?.ledger ?? null,
          resultCodes: { transaction: "tx_success", operations: null },
          errorCode: null,
          errorMessage: null,
          updatedAt: nowIso(),
        });
      }

      if (status === "ERROR") {
        const resultCodes = extractResultCodes(response);

        if (isBadSeqCode(resultCodes)) {
          const lookup = await lookupSorobanTransaction(record.network, record.hash);
          const resolved = applySorobanLookup(record, lookup);
          if (resolved) return resolved;
          if (lookup?.status === "TRANSIENT") {
            return store.putTransaction({
              ...record,
              state: "pending",
              updatedAt: nowIso(),
            });
          }
        }

        return store.putTransaction({
          ...record,
          state: "rejected",
          resultCodes,
          errorCode: "TRANSACTION_REJECTED",
          errorMessage:
            response?.errorMessage ||
            response?.message ||
            "Transaction rejected by Soroban RPC.",
          updatedAt: nowIso(),
        });
      }

      // PENDING, TRY_AGAIN_LATER, DUPLICATE, or unknown ambiguous status:
      return store.putTransaction({
        ...record,
        state: "pending",
        updatedAt: nowIso(),
      });
    } catch {
      // Network error, timeout, or 5xx from RPC: leave pending for reconciler.
      return store.putTransaction({
        ...record,
        state: "pending",
        updatedAt: nowIso(),
      });
    }
  }

  /**
   * Submit a signed transaction envelope idempotently.
   *
   * @returns {Promise<{ status: number, body: object }>}
   */
  async function submit({ xdr, networkConfig, idempotencyKey }) {
    let normalizedKey = null;
    if (idempotencyKey !== undefined && idempotencyKey !== null) {
      if (typeof idempotencyKey !== "string") {
        return {
          status: 400,
          body: buildErrorBody(
            "INVALID_IDEMPOTENCY_KEY",
            "Idempotency-Key header must be a non-empty string.",
          ),
        };
      }
      const trimmedKey = idempotencyKey.trim();
      if (!trimmedKey || trimmedKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
        return {
          status: 400,
          body: buildErrorBody(
            "INVALID_IDEMPOTENCY_KEY",
            `Idempotency-Key header must be between 1 and ${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`,
          ),
        };
      }
      normalizedKey = trimmedKey;
    }

    const validated = validateEnvelopeXdr({ xdr, networkConfig, maxEnvelopeBytes });
    if (!validated.ok) {
      return {
        status: validated.status,
        body: buildErrorBody(validated.code, validated.message),
      };
    }

    const { tx, hash, innerHash, kind, maxTime } = validated;
    const network = networkConfig.network;

    if (normalizedKey) {
      const existingBinding = store.getIdempotencyKey(normalizedKey);
      if (
        existingBinding &&
        (existingBinding.hash !== hash || existingBinding.network !== network)
      ) {
        return {
          status: 409,
          body: buildErrorBody(
            "IDEMPOTENCY_CONFLICT",
            "Idempotency-Key was already used with a different transaction envelope.",
          ),
        };
      }
    }

    const key = flightKey(network, hash);

    // Concurrent duplicate POSTs for the same hash await the single upstream call.
    if (inFlight.has(key)) {
      if (normalizedKey) {
        const bound = store.bindIdempotencyKey(normalizedKey, { hash, network });
        if (bound.conflict) {
          return {
            status: 409,
            body: buildErrorBody(
              "IDEMPOTENCY_CONFLICT",
              "Idempotency-Key was already used with a different transaction envelope.",
            ),
          };
        }
      }
      const settled = await inFlight.get(key);
      return formatRecordResponse(settled);
    }

    // Stored record replay: never re-submit upstream.
    const existing = store.getTransaction(network, hash);
    if (existing) {
      if (normalizedKey) {
        const bound = store.bindIdempotencyKey(normalizedKey, { hash, network });
        if (bound.conflict) {
          return {
            status: 409,
            body: buildErrorBody(
              "IDEMPOTENCY_CONFLICT",
              "Idempotency-Key was already used with a different transaction envelope.",
            ),
          };
        }
      }
      return formatRecordResponse(existing);
    }

    // New envelope whose time bounds have already expired: reject before upstream.
    if (maxTime !== null && maxTime * 1000 <= now()) {
      return {
        status: 400,
        body: buildErrorBody(
          "TRANSACTION_EXPIRED",
          "Transaction time bounds have already expired.",
        ),
      };
    }

    // Bind Idempotency-Key and persist initial pending record BEFORE the upstream call.
    if (normalizedKey) {
      const bound = store.bindIdempotencyKey(normalizedKey, { hash, network });
      if (bound.conflict) {
        return {
          status: 409,
          body: buildErrorBody(
            "IDEMPOTENCY_CONFLICT",
            "Idempotency-Key was already used with a different transaction envelope.",
          ),
        };
      }
    }

    const timestamp = nowIso();
    const initialRecord = store.putTransaction({
      hash,
      innerHash,
      network,
      kind,
      state: "pending",
      resultCodes: null,
      ledger: null,
      maxTime,
      createdAt: timestamp,
      updatedAt: timestamp,
      attemptCount: 1,
      errorCode: null,
      errorMessage: null,
      explorerUrl: `${networkConfig.explorerBase}/tx/${hash}`,
    });

    const submissionPromise = (
      kind === "soroban"
        ? submitSoroban(initialRecord, tx)
        : submitClassic(initialRecord, tx)
    ).finally(() => {
      inFlight.delete(key);
    });

    inFlight.set(key, submissionPromise);
    const updated = await submissionPromise;
    return formatRecordResponse(updated);
  }

  function getStatus({ hash, network }) {
    if (typeof hash !== "string" || !/^[a-fA-F0-9]{64}$/.test(hash.trim())) {
      return {
        status: 400,
        body: buildErrorBody(
          "INVALID_TRANSACTION_HASH",
          "Transaction hash must be a 64-character hex string.",
        ),
      };
    }
    const record = store.getTransaction(network, hash.trim().toLowerCase());
    if (!record) {
      return {
        status: 404,
        body: buildErrorBody(
          "TRANSACTION_NOT_FOUND",
          "No submission record found for that transaction hash.",
        ),
      };
    }
    return {
      status: record.state === "pending" ? 202 : 200,
      body: record,
    };
  }

  /**
   * Poll Horizon / Soroban RPC for every `pending` record until applied,
   * failed, or past its time bounds.
   */
  async function reconcilePending() {
    if (stopped) return [];
    const pending = store.listPending();
    const updatedRecords = [];

    for (const current of pending) {
      if (stopped) break;
      const key = flightKey(current.network, current.hash);
      if (inFlight.has(key) || reconciling.has(key)) continue;

      reconciling.add(key);
      try {
        const latest = store.getTransaction(current.network, current.hash);
        if (!latest || latest.state !== "pending") continue;

        const nextAttempt = {
          ...latest,
          attemptCount: (latest.attemptCount || 0) + 1,
          updatedAt: nowIso(),
        };

        // If a bare transaction is pending and a fee bump wrapping it has
        // already been recorded as applied, resolve the bare record as applied.
        if (!latest.innerHash && typeof store.findAppliedByInnerHash === "function") {
          const feeBumped = store.findAppliedByInnerHash(latest.network, latest.hash);
          if (feeBumped) {
            updatedRecords.push(
              store.putTransaction({
                ...nextAttempt,
                state: "applied",
                ledger: feeBumped.ledger,
                resultCodes: feeBumped.resultCodes,
                errorCode: null,
                errorMessage: null,
              }),
            );
            continue;
          }
        }

        if (latest.kind === "soroban") {
          const res = await lookupSorobanTransaction(latest.network, latest.hash);
          const resolved = applySorobanLookup(nextAttempt, res);
          if (resolved) {
            updatedRecords.push(resolved);
            continue;
          }
          if (res?.status === "NOT_FOUND" && isRecordExpired(nextAttempt)) {
            updatedRecords.push(
              store.putTransaction({
                ...nextAttempt,
                state: "expired",
                errorCode: "TRANSACTION_EXPIRED",
                errorMessage: "Transaction time bounds passed without ledger confirmation.",
              }),
            );
            continue;
          }
          store.putTransaction(nextAttempt);
        } else {
          const lookup = await lookupHorizonTransaction(latest.network, latest.hash);
          if (lookup.found) {
            updatedRecords.push(applyHorizonLookup(nextAttempt, lookup.txRecord));
            continue;
          }
          if (!lookup.transient && isRecordExpired(nextAttempt)) {
            updatedRecords.push(
              store.putTransaction({
                ...nextAttempt,
                state: "expired",
                errorCode: "TRANSACTION_EXPIRED",
                errorMessage: "Transaction time bounds passed without ledger confirmation.",
              }),
            );
            continue;
          }
          store.putTransaction(nextAttempt);
        }
      } finally {
        reconciling.delete(key);
      }
    }

    return updatedRecords;
  }

  function start() {
    if (stopped || timer) return;
    if (reconcileIntervalMs > 0) {
      timer = setInterval(() => {
        void reconcilePending();
      }, reconcileIntervalMs);
      if (typeof timer.unref === "function") timer.unref();
    }
    // Kick off recovery immediately if persisted pending records exist on boot.
    if (store.listPending().length > 0) {
      queueMicrotask(() => {
        if (!stopped) void reconcilePending();
      });
    }
  }

  function stop() {
    stopped = true;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (typeof store.close === "function") {
      store.close();
    }
  }

  if (autoStart) {
    start();
  }

  return {
    submit,
    getStatus,
    reconcilePending,
    start,
    stop,
    store,
  };
}
