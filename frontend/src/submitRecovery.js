import * as StellarSdk from "@stellar/stellar-sdk";
import { captureNetworkContext, isNetworkContextCurrent } from "./networkContext";
import { getTransactionFailure, parseTransactionFailure } from "./horizonErrorParse";
import {
  SUBMIT_EXPIRED_CODE,
  horizonFailureError,
} from "./submitFailure";
import { watchTransactionStatus } from "./txStatusWatch";
import { buildTransactionExplorerUrl } from "./explorerLink";
import {
  computeHorizon429WaitSeconds,
  recordHorizon429,
} from "./stellar";

/**
 * Classic Horizon submission recovery.
 *
 * A submission can end in one of three ways:
 *  - applied: Horizon returned the transaction record;
 *  - rejected: Horizon returned result codes that name the failure;
 *  - unknown: a timeout, dropped connection or 5xx could have hidden an
 *    applied transaction. The lab then watches the hash and may resubmit the
 *    exact same signed envelope with backoff.
 */

export const SUBMIT_OUTCOMES = Object.freeze({
  APPLIED: "applied",
  REJECTED: "rejected",
  UNKNOWN: "unknown",
});

export const DEFAULT_MAX_BUSY_RETRIES = 5;
export const DEFAULT_MAX_RESUBMITS = 4;
export const DEFAULT_RESUBMIT_DELAY_MS = 2000;

const listeners = new Set();
let awaiting = null;

function emit(event) {
  awaiting = event?.type === "pending" ? event : null;
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      /* UI listeners must not break a submission */
    }
  }
}

/** Subscribe to submission pending/settled events. */
export function subscribeSubmissionEvents(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The submission currently in the "awaiting confirmation" state, if any. */
export function getAwaitingSubmission() {
  return awaiting;
}

function errorStatus(error) {
  return (
    error?.response?.status ??
    error?.response?.statusCode ??
    error?.status ??
    error?.statusCode ??
    null
  );
}

/** True for Horizon/transport busy responses that prove no acceptance yet. */
export function isSubmitBusyError(error) {
  const status = errorStatus(error);
  return status === 429 || status === 503;
}

/** True for errors whose outcome is ambiguous: the transaction may be applied. */
export function isUnknownSubmitError(error) {
  if (isSubmitBusyError(error)) return false;
  const status = errorStatus(error);
  if (status === 408 || status === 504) return true;
  if (error?.name === "TimeoutError" || error?.name === "AbortError") return true;

  const code = String(error?.code ?? "").toUpperCase();
  if (
    [
      "ECONNRESET",
      "ETIMEDOUT",
      "ECONNABORTED",
      "EPIPE",
      "EAI_AGAIN",
      "UND_ERR_SOCKET",
    ].includes(code)
  ) {
    return true;
  }

  const message = String(error?.message ?? error ?? "");
  return /timeout|timed out|gateway|socket hang up|networkerror|network error|failed to fetch|load failed|connection (reset|closed)|econnreset|503/i.test(
    message
  );
}

function validHash(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return /^[0-9a-fA-F]{64}$/.test(text) ? text.toLowerCase() : null;
}

function bodyOf(error) {
  return (
    error?.response?.data ??
    error?.response?.body ??
    error?.data ??
    error ??
    null
  );
}

/**
 * Extract a transaction hash from a timeout/ambiguous response body, or drive
 * it from the signed envelope. Horizon may include `extras.hash`; when it does
 * not, the envelope hash is the fallback.
 */
export function extractSubmissionHash(error, fallbackHash = null) {
  const body = bodyOf(error);
  const candidates = [
    body?.extras?.hash,
    body?.hash,
    body?.transaction_hash,
    body?.extras?.transaction_hash,
    error?.hash,
  ];
  for (const candidate of candidates) {
    const normalized = validHash(candidate);
    if (normalized) return normalized;
  }
  const detail = String(body?.detail ?? body?.message ?? "");
  const inText = detail.match(/\b[0-9a-fA-F]{64}\b/);
  if (inText) return inText[0].toLowerCase();
  return validHash(fallbackHash);
}

/** Lowercase hex hash of a signed Transaction or FeeBumpTransaction. */
export function hashFromSignedTransaction(signedTx) {
  if (!signedTx) return null;
  if (typeof signedTx === "string") return validHash(signedTx);
  if (typeof signedTx.hash === "function") {
    const hash = signedTx.hash();
    if (typeof hash === "string") return validHash(hash);
    if (hash && typeof hash.toString === "function") {
      return validHash(hash.toString("hex"));
    }
  }
  return validHash(signedTx.hash);
}

function isBadSequence(error, failure) {
  if (failure?.transactionCode === "tx_bad_seq") return true;
  const codes =
    error?.response?.data?.extras?.result_codes ??
    error?.response?.data?.result_codes ??
    error?.result_codes;
  if (codes?.transaction === "tx_bad_seq") return true;
  return /tx_bad_seq/i.test(String(error?.message ?? ""));
}

function busyWaitSeconds(error, streak) {
  const status = errorStatus(error);
  if (status === 429) return recordHorizon429(error);
  return computeHorizon429WaitSeconds(streak);
}

async function submitWithBusyRetry(
  submit,
  signedTx,
  { sleep, maxBusyRetries = DEFAULT_MAX_BUSY_RETRIES } = {}
) {
  let busyAttempts = 0;
  for (;;) {
    try {
      return await submit(signedTx);
    } catch (error) {
      if (!isSubmitBusyError(error)) throw error;
      busyAttempts += 1;
      if (busyAttempts > maxBusyRetries) throw error;
      const seconds = busyWaitSeconds(error, busyAttempts);
      await sleep(seconds * 1000);
    }
  }
}

function rejectedError(transactionFailure, hash, cause) {
  const error = horizonFailureError("Transaction failed on the network.", cause);
  error.transactionFailure = transactionFailure;
  // Callers still read Horizon's result codes from the original response.
  if (cause?.response) error.response = cause.response;
  error.outcome = SUBMIT_OUTCOMES.REJECTED;
  if (hash) error.hash = hash;
  return error;
}

function expiredError(hash, explorerUrl) {
  const error = new Error(
    `The transaction outcome is still unknown and its time bound passed. Check the hash ${hash}.`
  );
  error.code = SUBMIT_EXPIRED_CODE;
  error.outcome = "expired";
  error.hash = hash;
  error.explorerUrl = explorerUrl;
  return error;
}

class SettledSignal {
  constructor(outcome, result, error) {
    this.outcome = outcome;
    this.result = result;
    this.error = error;
  }
}

function failureFromWatchSnapshots(snapshot) {
  return parseTransactionFailure({
    result_codes: {
      transaction: snapshot.code ?? undefined,
      operations: snapshot.operationCodes ?? [],
    },
  });
}

function pendingEvent(hash, explorerUrl, networkId) {
  return {
    type: "pending",
    status: "pending",
    outcome: SUBMIT_OUTCOMES.UNKNOWN,
    text: "Submitted, awaiting confirmation.",
    hash,
    explorerUrl,
    networkId,
  };
}

async function watchAndResubmit({
  signedTx,
  hash: initialHash,
  submit,
  networkId,
  networkPassphrase,
  explorerUrlFor,
  loadTransaction,
  nowMs,
  sleep,
  intervalMs,
  windowMs,
  deadlineMs,
  maxResubmits,
  maxBusyRetries,
  resubmitDelayMs,
  detectNetworkChange,
  startContext,
  onUpdate,
}) {
  let hash = validHash(initialHash);
  if (!hash) {
    throw new Error("Could not determine the submitted transaction hash.");
  }
  const envelopeXdr =
    typeof signedTx?.toXDR === "function" ? signedTx.toXDR() : null;
  const urlFor = (value) => explorerUrlFor(value, networkId);
  let explorerUrl = urlFor(hash);
  const envelope = envelopeXdr
    ? { envelopeXdr, networkPassphrase }
    : {};

  let resubmits = 0;
  let nextResubmitAt = nowMs() + resubmitDelayMs;

  emit(pendingEvent(hash, explorerUrl, networkId));

  const onPending = async () => {
    if (detectNetworkChange && !isNetworkContextCurrent(startContext)) {
      const error = new Error(
        `The network changed while the submission outcome was unknown. Check hash ${hash} on the original network.`
      );
      error.outcome = SUBMIT_OUTCOMES.UNKNOWN;
      error.hash = hash;
      error.explorerUrl = explorerUrl;
      throw new SettledSignal(SUBMIT_OUTCOMES.UNKNOWN, null, error);
    }

    if (resubmits >= maxResubmits) return;
    if (nowMs() < nextResubmitAt) return;

    resubmits += 1;
    try {
      const result = await submitWithBusyRetry(submit, signedTx, {
        sleep,
        maxBusyRetries,
      });
      if (result?.successful === false) {
        const failure = failureFromWatchSnapshots({
          code: result.result_codes?.transaction,
          operationCodes: result.result_codes?.operations,
        });
        throw new SettledSignal(
          SUBMIT_OUTCOMES.REJECTED,
          null,
          rejectedError(failure, hash)
        );
      }
      throw new SettledSignal(SUBMIT_OUTCOMES.APPLIED, result, null);
    } catch (error) {
      if (error instanceof SettledSignal) throw error;

      const failure = getTransactionFailure(error);
      if (failure) {
        // After an unknown outcome a bad sequence means the first identical
        // envelope may already be on the ledger. Resolve it by hash lookup.
        if (isBadSequence(error, failure)) {
          nextResubmitAt = nowMs() + computeHorizon429WaitSeconds(resubmits) * 1000;
          return;
        }
        throw new SettledSignal(
          SUBMIT_OUTCOMES.REJECTED,
          null,
          rejectedError(failure, hash, error)
        );
      }

      if (isUnknownSubmitError(error)) {
        const bodyHash = extractSubmissionHash(error, null);
        if (bodyHash && bodyHash !== hash) {
          hash = bodyHash;
          explorerUrl = urlFor(hash);
          emit(pendingEvent(hash, explorerUrl, networkId));
        }
      }
      // Busy responses exhausted before acceptance, or another ambiguous
      // response: keep watching the original hash.
      nextResubmitAt = nowMs() + computeHorizon429WaitSeconds(resubmits) * 1000;
    }
  };

  try {
    const final = await watchTransactionStatus({
      hash,
      loadTransaction,
      ...envelope,
      deadlineMs,
      windowMs,
      intervalMs,
      nowMs,
      sleep,
      networkPassphrase,
      networkId,
      explorerUrlFor: urlFor,
      onUpdate,
      onPending,
    });
    explorerUrl = final.explorerUrl;

    if (final.status === "success") {
      emit({
        type: "applied",
        outcome: SUBMIT_OUTCOMES.APPLIED,
        hash: final.hash,
        explorerUrl,
        networkId,
      });
      return {
        ...final,
        successful: true,
        outcome: SUBMIT_OUTCOMES.APPLIED,
      };
    }

    if (final.status === "failed") {
      const failure = failureFromWatchSnapshots(final);
      const error = rejectedError(failure, final.hash);
      error.explorerUrl = explorerUrl;
      emit({
        type: "rejected",
        outcome: SUBMIT_OUTCOMES.REJECTED,
        hash: final.hash,
        explorerUrl,
        networkId,
      });
      throw error;
    }

    const error = expiredError(final.hash, explorerUrl);
    emit({
      type: "expired",
      outcome: "expired",
      hash: final.hash,
      explorerUrl,
      networkId,
    });
    throw error;
  } catch (error) {
    if (error instanceof SettledSignal) {
      if (error.outcome === SUBMIT_OUTCOMES.APPLIED) {
        const result = error.result;
        const appliedHash = extractSubmissionHash(result, hash) ?? hash;
        emit({
          type: "applied",
          outcome: SUBMIT_OUTCOMES.APPLIED,
          hash: appliedHash,
          explorerUrl: urlFor(appliedHash),
          networkId,
        });
        return {
          ...(result && typeof result === "object" ? result : {}),
          hash: result?.hash ?? appliedHash,
          successful: true,
          outcome: SUBMIT_OUTCOMES.APPLIED,
        };
      }
      if (error.outcome === SUBMIT_OUTCOMES.REJECTED) {
        emit({
          type: "rejected",
          outcome: SUBMIT_OUTCOMES.REJECTED,
          hash,
          explorerUrl,
          networkId,
        });
        throw error.error;
      }
      emit({
        type: "unknown",
        outcome: SUBMIT_OUTCOMES.UNKNOWN,
        hash,
        explorerUrl,
        networkId,
        error: error.error,
      });
      throw error.error;
    }

    // A watch read failed. The outcome is still unknown; release the UI state
    // and keep the hash on the error for diagnostics.
    if (error?.code !== SUBMIT_EXPIRED_CODE) {
      emit({
        type: "unknown",
        outcome: SUBMIT_OUTCOMES.UNKNOWN,
        hash,
        explorerUrl,
        networkId,
        error,
      });
    }
    throw error;
  }
}

/**
 * Submit a classic signed envelope with timeout/ambiguous-response recovery.
 *
 * @param {StellarSdk.Transaction|StellarSdk.FeeBumpTransaction} signedTx
 * @param {object} [options] Injections for tests and special call sites.
 * @returns {Promise<object>} Horizon result (or the recovered applied result).
 */
export async function submitClassicTransaction(signedTx, options = {}) {
  // The network is captured once, at submit time, so the watch and the
  // explorer link stay on it if the header switches during the wait.
  const startContext = captureNetworkContext();
  const network = options.network ?? startContext;
  const networkId = options.networkId ?? network.id ?? startContext.id;
  const networkPassphrase = options.networkPassphrase ?? network.passphrase;
  const server =
    options.server ??
    new StellarSdk.Horizon.Server(options.horizonUrl ?? network.horizonUrl);
  const submit =
    options.submit ?? ((transaction) => server.submitTransaction(transaction));
  const loadTransaction =
    options.loadTransaction ??
    ((hash) => server.transactions().transaction(hash).call());
  const sleep =
    options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const nowMs = options.nowMs ?? (() => Date.now());
  const explorerUrlFor =
    options.explorerUrlFor ??
    ((hash, targetNetworkId) =>
      buildTransactionExplorerUrl(targetNetworkId, hash));
  const maxBusyRetries = options.maxBusyRetries ?? DEFAULT_MAX_BUSY_RETRIES;
  const maxResubmits = options.maxResubmits ?? DEFAULT_MAX_RESUBMITS;
  const resubmitDelayMs =
    options.resubmitDelayMs ?? DEFAULT_RESUBMIT_DELAY_MS;
  const detectNetworkChange =
    options.detectNetworkChange ?? !(options.network || options.networkId);
  const envelopeHash =
    options.hash ?? hashFromSignedTransaction(signedTx) ?? null;

  let result;
  try {
    result = await submitWithBusyRetry(submit, signedTx, {
      sleep,
      maxBusyRetries,
    });
  } catch (error) {
    const transactionFailure = getTransactionFailure(error);
    if (transactionFailure) {
      const failureError = rejectedError(transactionFailure, envelopeHash, error);
      failureError.explorerUrl = envelopeHash
        ? explorerUrlFor(envelopeHash, networkId)
        : null;
      throw failureError;
    }

    if (isUnknownSubmitError(error)) {
      const hash = extractSubmissionHash(error, envelopeHash);
      return watchAndResubmit({
        signedTx,
        hash,
        submit,
        networkId,
        networkPassphrase,
        explorerUrlFor,
        loadTransaction,
        nowMs,
        sleep,
        intervalMs: options.intervalMs,
        windowMs: options.windowMs,
        deadlineMs: options.deadlineMs,
        maxResubmits,
        maxBusyRetries,
        resubmitDelayMs,
        detectNetworkChange,
        startContext,
        onUpdate: options.onUpdate,
      });
    }

    throw error;
  }

  if (result?.successful === false) {
    const failure = failureFromWatchSnapshots({
      code: result.result_codes?.transaction,
      operationCodes: result.result_codes?.operations,
    });
    const failureError = rejectedError(failure, result.hash ?? envelopeHash);
    throw failureError;
  }

  return result;
}
