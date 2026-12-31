import * as StellarSdk from "@stellar/stellar-sdk";
import { describeContractError } from "./contractErrors";

/** Progress phases reported to `onProgress` / `onPhase` callbacks. */
export const SOROBAN_RUNNER_PHASES = Object.freeze({
  SIMULATE: "simulate",
  SIGN: "sign",
  SEND: "send",
  CONFIRM: "confirm",
});

/**
 * Typed failure from {@link runSorobanTransaction}.
 *
 * `phase` identifies the step that failed (`simulate`, `sign`, `send`, or
 * `confirm`), `hash` is the transaction hash when it is known, and `cause`
 * holds the underlying error or response.
 */
export class SorobanRunnerError extends Error {
  constructor(message, { phase, hash = null, cause = null, result = null } = {}) {
    super(message, cause !== null && cause !== undefined ? { cause } : undefined);
    this.name = "SorobanRunnerError";
    this.phase = phase;
    this.hash = hash;
    this.cause = cause;
    this.result = result;
  }
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransactionLike(value) {
  return Boolean(value) && typeof value.toXDR === "function";
}

function abortError(signal, phase, hash = null) {
  const reason = signal?.reason;
  const message =
    reason instanceof Error
      ? reason.message
      : typeof reason === "string" && reason
        ? reason
        : "Transaction cancelled.";
  const cause = reason instanceof Error ? reason : new Error(message);
  const error = new SorobanRunnerError(message, { phase, hash, cause });
  // Keep the conventional abort name while staying a SorobanRunnerError so
  // callers can read `phase`/`hash`/`cause`.
  error.name = "AbortError";
  error.aborted = true;
  return error;
}

function throwIfAborted(signal, phase, hash = null) {
  if (signal?.aborted) throw abortError(signal, phase, hash);
}

function withAbort(value, signal, phase, hash = null) {
  throwIfAborted(signal, phase, hash);
  if (!signal) return Promise.resolve(value);
  return new Promise((resolve, reject) => {
    let onAbort;
    onAbort = () => reject(abortError(signal, phase, hash));
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(value).then(
      (result) => {
        signal.removeEventListener("abort", onAbort);
        resolve(result);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}

async function pause(ms, { sleep, signal, phase, hash = null }) {
  throwIfAborted(signal, phase, hash);
  if (!signal) {
    await sleep(ms);
    return;
  }
  let onAbort;
  const abortPromise = new Promise((_, reject) => {
    onAbort = () => reject(abortError(signal, phase, hash));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    await Promise.race([Promise.resolve().then(() => sleep(ms)), abortPromise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

function resolveClock(options) {
  const candidate = options.nowMs ?? options.now ?? options.clock;
  if (typeof candidate === "function") return candidate;
  if (candidate && typeof candidate.now === "function") return () => candidate.now();
  return () => Date.now();
}

function resolveRpc(options) {
  const rpc = options.rpc ?? options.server ?? options.sorobanRpc;
  if (!rpc) {
    throw new Error("Soroban runner requires an injected RPC server.");
  }
  return rpc;
}

function resolveInput(input, options) {
  if (isTransactionLike(input)) return input;
  if (input && isTransactionLike(input.transaction)) return input.transaction;

  const operation = input?.operation;
  const source = input?.source;
  if (operation && source) {
    const networkPassphrase =
      options.networkPassphrase ?? StellarSdk.Networks.TESTNET;
    const sourceAccount =
      typeof source === "string"
        ? new StellarSdk.Account(source, String(input.sequence ?? "0"))
        : source;
    const builder = new StellarSdk.TransactionBuilder(sourceAccount, {
      fee: input.fee ?? StellarSdk.BASE_FEE,
      networkPassphrase,
    });
    builder.addOperation(operation);
    if (input.sorobanData) builder.setSorobanData(input.sorobanData);
    return builder
      .setTimeout(input.timeoutSeconds ?? options.timeoutSeconds ?? 60)
      .build();
  }

  throw new Error(
    "runSorobanTransaction requires a built transaction or an operation plus source."
  );
}

function mapSimulationException(cause, mapError) {
  if (cause instanceof SorobanRunnerError) return cause;
  return new SorobanRunnerError(mapError(cause), {
    phase: SOROBAN_RUNNER_PHASES.SIMULATE,
    cause,
  });
}

async function simulateAndAssemble(transaction, context) {
  const { rpc, signal, mapSimulationError } = context;

  if (typeof rpc.simulateTransaction === "function") {
    let simulation;
    try {
      simulation = await withAbort(
        rpc.simulateTransaction(transaction),
        signal,
        SOROBAN_RUNNER_PHASES.SIMULATE
      );
    } catch (cause) {
      throw mapSimulationException(cause, mapSimulationError);
    }

    if (simulation !== undefined && simulation !== null) {
      const simulationError =
        simulation.error ??
        (simulation.status === "ERROR"
          ? simulation.error ?? "Simulation failed."
          : null);
      if (simulationError) {
        const mapped = mapSimulationError(
          simulationError instanceof Error
            ? simulationError
            : new Error(String(simulationError))
        );
        throw new SorobanRunnerError(mapped, {
          phase: SOROBAN_RUNNER_PHASES.SIMULATE,
          cause: simulationError,
          result: simulation,
        });
      }

      try {
        return StellarSdk.rpc.assembleTransaction(transaction, simulation).build();
      } catch (cause) {
        throw mapSimulationException(cause, mapSimulationError);
      }
    }
  }

  // Legacy test stubs sometimes expose only prepareTransaction. Real RPC
  // servers always take the simulate + assemble path above.
  if (typeof rpc.prepareTransaction === "function") {
    try {
      const prepared = await withAbort(
        rpc.prepareTransaction(transaction),
        signal,
        SOROBAN_RUNNER_PHASES.SIMULATE
      );
      if (!prepared) {
        throw new Error("Transaction preparation returned no transaction.");
      }
      return prepared;
    } catch (cause) {
      throw mapSimulationException(cause, mapSimulationError);
    }
  }

  throw new SorobanRunnerError(
    "Transaction preparation failed: RPC has no simulateTransaction or prepareTransaction method.",
    { phase: SOROBAN_RUNNER_PHASES.SIMULATE }
  );
}

function coerceSignedTransaction(result, networkPassphrase) {
  if (!result) throw new Error("Signer returned no signed transaction.");
  if (typeof result === "string") {
    return StellarSdk.TransactionBuilder.fromXDR(result, networkPassphrase);
  }
  if (typeof result.signedTxXdr === "string") {
    return StellarSdk.TransactionBuilder.fromXDR(
      result.signedTxXdr,
      networkPassphrase
    );
  }
  if (typeof result.toXDR === "function" && typeof result.hash === "function") {
    return result;
  }
  if (typeof result.toXDR === "function") return result;
  throw new Error("Signer returned an unsupported signed transaction value.");
}

function hashOf(transaction) {
  try {
    const hash = transaction?.hash?.();
    return hash ? hash.toString("hex") : null;
  } catch {
    return null;
  }
}

function decodeReturnValue(returnValue) {
  if (returnValue === undefined || returnValue === null) return null;
  if (
    returnValue instanceof StellarSdk.xdr.ScVal ||
    returnValue?.constructor?.name === "ScVal"
  ) {
    try {
      return StellarSdk.scValToNative(returnValue);
    } catch {
      return null;
    }
  }
  return returnValue;
}

function extractFeeCharged(status) {
  if (!status) return null;
  if (status.feeCharged !== undefined && status.feeCharged !== null) {
    return typeof status.feeCharged === "bigint"
      ? status.feeCharged.toString()
      : status.feeCharged;
  }
  const raw = status.resultXdr;
  if (!raw) return null;
  try {
    const result =
      typeof raw === "string"
        ? StellarSdk.xdr.TransactionResult.fromXDR(raw, "base64")
        : raw;
    return result?.feeCharged?.()?.toString?.() ?? null;
  } catch {
    return null;
  }
}

function decodeTransactionResult(result) {
  try {
    const outcome = result.result?.();
    return {
      code: outcome?.switch?.()?.name ?? null,
      feeCharged: result.feeCharged?.()?.toString?.() ?? null,
      raw: result,
    };
  } catch {
    return result;
  }
}

function decodeSendErrorResult(sendResult) {
  const raw = sendResult?.errorResult ?? sendResult?.errorResultXdr;
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "string") {
    try {
      return decodeTransactionResult(
        StellarSdk.xdr.TransactionResult.fromXDR(raw, "base64")
      );
    } catch {
      try {
        return StellarSdk.scValToNative(
          StellarSdk.xdr.ScVal.fromXDR(raw, "base64")
        );
      } catch {
        return raw;
      }
    }
  }
  if (
    raw?.constructor?.name === "TransactionResult" ||
    (typeof raw.result === "function" && typeof raw.feeCharged === "function")
  ) {
    return decodeTransactionResult(raw);
  }
  if (
    raw instanceof StellarSdk.xdr.ScVal ||
    raw?.constructor?.name === "ScVal"
  ) {
    try {
      return StellarSdk.scValToNative(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

function transactionDeadlineMs(transaction, nowMs, fallbackTimeoutMs) {
  const maxTime = transaction?.timeBounds?.maxTime;
  const seconds = Number(maxTime ?? 0);
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  return nowMs() + fallbackTimeoutMs;
}

function resultFromStatus(txHash, status, confirmed) {
  return {
    hash: txHash,
    status: status?.status ?? "NOT_FOUND",
    ledger: status?.ledger ?? null,
    returnValue:
      status?.status === "SUCCESS"
        ? decodeReturnValue(status.returnValue)
        : null,
    feeCharged: extractFeeCharged(status),
    raw: status ?? null,
    confirmed,
  };
}

async function sendWithRetries(signedTx, txHash, context) {
  const {
    rpc,
    signal,
    sleep,
    label,
    maxSendRetries,
    sendRetryBaseMs,
    sendRetryMaxMs,
  } = context;

  let retries = 0;
  while (true) {
    throwIfAborted(signal, SOROBAN_RUNNER_PHASES.SEND, txHash);
    let sendResult;
    try {
      sendResult = await withAbort(
        rpc.sendTransaction(signedTx),
        signal,
        SOROBAN_RUNNER_PHASES.SEND,
        txHash
      );
    } catch (cause) {
      if (cause instanceof SorobanRunnerError) throw cause;
      throw new SorobanRunnerError(
        `Sending the transaction failed: ${cause?.message || String(cause)}`,
        {
          phase: SOROBAN_RUNNER_PHASES.SEND,
          hash: txHash,
          cause,
        }
      );
    }

    if (sendResult?.status === "TRY_AGAIN_LATER") {
      retries += 1;
      if (retries > maxSendRetries) {
        throw new SorobanRunnerError(
          `${label} could not be accepted by the network. Try again later.`,
          {
            phase: SOROBAN_RUNNER_PHASES.SEND,
            hash: sendResult.hash ?? txHash,
            cause: sendResult,
            result: sendResult,
          }
        );
      }
      const delay = Math.min(
        sendRetryBaseMs * 2 ** (retries - 1),
        sendRetryMaxMs
      );
      await pause(delay, {
        sleep,
        signal,
        phase: SOROBAN_RUNNER_PHASES.SEND,
        hash: sendResult.hash ?? txHash,
      });
      continue;
    }

    const resultHash = sendResult?.hash ?? txHash;
    if (sendResult?.status === "ERROR") {
      const decoded = decodeSendErrorResult(sendResult);
      const error = new SorobanRunnerError(
        `${label} rejected by the network. Tx hash: ${resultHash}`,
        {
          phase: SOROBAN_RUNNER_PHASES.SEND,
          hash: resultHash,
          cause: sendResult.errorResult ?? sendResult,
          result: decoded,
        }
      );
      error.errorResult = decoded;
      throw error;
    }

    if (
      sendResult?.status !== "PENDING" &&
      sendResult?.status !== "DUPLICATE"
    ) {
      throw new SorobanRunnerError(
        `${label} could not be accepted by the network (status: ${sendResult?.status ?? "unknown"}).`,
        {
          phase: SOROBAN_RUNNER_PHASES.SEND,
          hash: resultHash,
          cause: sendResult,
          result: sendResult,
        }
      );
    }

    return { sendResult, txHash: resultHash };
  }
}

async function waitForFinalStatus(txHash, transaction, context) {
  const {
    rpc,
    signal,
    sleep,
    nowMs,
    pollIntervalMs,
    timeoutMs,
    label,
  } = context;
  const deadlineMs = transactionDeadlineMs(transaction, nowMs, timeoutMs);
  let lastStatus = null;
  let first = true;

  while (true) {
    throwIfAborted(signal, SOROBAN_RUNNER_PHASES.CONFIRM, txHash);
    if (!first) {
      const remaining = deadlineMs - nowMs();
      if (remaining <= 0) break;
      await pause(Math.min(pollIntervalMs, remaining), {
        sleep,
        signal,
        phase: SOROBAN_RUNNER_PHASES.CONFIRM,
        hash: txHash,
      });
      if (nowMs() >= deadlineMs) break;
    }
    first = false;

    let status;
    try {
      status = await withAbort(
        rpc.getTransaction(txHash),
        signal,
        SOROBAN_RUNNER_PHASES.CONFIRM,
        txHash
      );
    } catch (cause) {
      if (cause instanceof SorobanRunnerError) throw cause;
      throw new SorobanRunnerError(
        `Could not check the transaction status: ${cause?.message || String(cause)}`,
        {
          phase: SOROBAN_RUNNER_PHASES.CONFIRM,
          hash: txHash,
          cause,
        }
      );
    }

    lastStatus = status ?? null;
    if (status?.status === "SUCCESS") {
      return resultFromStatus(txHash, status, true);
    }
    if (status?.status === "FAILED") {
      throw new SorobanRunnerError(
        `${label} failed on-chain. Tx hash: ${txHash}`,
        {
          phase: SOROBAN_RUNNER_PHASES.CONFIRM,
          hash: txHash,
          cause: status.resultXdr ?? status,
          result: status,
        }
      );
    }

    if (nowMs() >= deadlineMs) break;
  }

  return resultFromStatus(txHash, lastStatus, false);
}

/**
 * Run one Soroban transaction through simulate, assemble, sign, send and
 * confirm.
 *
 * @param {object|StellarSdk.Transaction} input Built transaction, or an object
 *   with `transaction`, or `{ operation, source }`.
 * @param {(xdr: string) => Promise<object|string>} signer Signs the prepared
 *   XDR and returns a Transaction, signed XDR string, or `{ signedTxXdr }`.
 * @param {object} [options]
 * @param {object} [options.server] Injected Soroban RPC server (or `rpc`).
 * @param {string} [options.networkPassphrase] Network passphrase.
 * @param {() => number} [options.nowMs] Injected clock.
 * @param {(ms: number) => Promise<void>} [options.sleep] Injected sleep.
 * @param {AbortSignal} [options.signal] Cancels any phase, including waiting.
 * @param {(phase: string, detail: object) => void} [options.onProgress]
 *   Reports each phase; `onPhase` is accepted as an alias.
 * @returns {Promise<{hash: string, status: string, ledger: number|null,
 *   returnValue: unknown, feeCharged: unknown, raw: object|null,
 *   confirmed: boolean}>}
 */
export async function runSorobanTransaction(input, signer, options = {}) {
  let target = input;
  let signerFn = signer;
  let opts = options;

  if (typeof signer === "function") {
    opts = options;
  } else if (signer && typeof signer === "object") {
    opts = { ...signer, ...options };
    signerFn = opts.signer;
  } else if (input && typeof input === "object" && input.signer) {
    opts = input;
    target = input.transaction ?? input;
    signerFn = input.signer;
  }

  if (
    target &&
    typeof target === "object" &&
    typeof target.toXDR !== "function"
  ) {
    const {
      transaction,
      operation,
      source,
      sequence,
      timeoutSeconds,
      fee,
      sorobanData,
      ...rest
    } = target;
    opts = { ...rest, ...opts };
    target = transaction ?? {
      operation,
      source,
      sequence,
      timeoutSeconds,
      fee,
      sorobanData,
    };
  }

  const rpc = resolveRpc(opts);
  const nowMs = resolveClock(opts);
  const sleep = opts.sleep ?? defaultSleep;
  const signal = opts.signal;
  const onProgress = opts.onProgress ?? opts.onPhase;
  const label = opts.label ?? "Transaction";
  const mapSimulationError =
    opts.mapSimulationError ?? opts.describeError ?? describeContractError;
  const networkPassphrase =
    opts.networkPassphrase ??
    target?.networkPassphrase ??
    StellarSdk.Networks.TESTNET;

  const emit = (phase, detail = {}) => {
    if (typeof onProgress === "function") onProgress(phase, detail);
  };

  const transaction = resolveInput(target, {
    networkPassphrase,
    timeoutSeconds: opts.timeoutSeconds,
  });

  throwIfAborted(signal, SOROBAN_RUNNER_PHASES.SIMULATE);
  emit(SOROBAN_RUNNER_PHASES.SIMULATE, { label });
  const assembled = await simulateAndAssemble(transaction, {
    rpc,
    signal,
    mapSimulationError,
  });

  const preparedHash = hashOf(assembled);
  throwIfAborted(signal, SOROBAN_RUNNER_PHASES.SIGN, preparedHash);
  emit(SOROBAN_RUNNER_PHASES.SIGN, { label, hash: preparedHash });

  if (typeof signerFn !== "function") {
    throw new SorobanRunnerError("Transaction signing failed: no signer provided.", {
      phase: SOROBAN_RUNNER_PHASES.SIGN,
    });
  }

  let signedTx;
  try {
    const signerResult = await withAbort(
      Promise.resolve().then(() => signerFn(assembled.toXDR())),
      signal,
      SOROBAN_RUNNER_PHASES.SIGN,
      preparedHash
    );
    signedTx = coerceSignedTransaction(signerResult, networkPassphrase);
  } catch (cause) {
    if (cause instanceof SorobanRunnerError) throw cause;
    throw new SorobanRunnerError(
      cause?.message || "Transaction signing failed.",
      {
        phase: SOROBAN_RUNNER_PHASES.SIGN,
        cause,
      }
    );
  }

  const signedHash = hashOf(signedTx);
  if (preparedHash && signedHash && signedHash !== preparedHash) {
    throw new SorobanRunnerError(
      `Signer returned a transaction with hash ${signedHash} instead of the prepared hash ${preparedHash}.`,
      {
        phase: SOROBAN_RUNNER_PHASES.SIGN,
        hash: signedHash,
      }
    );
  }

  emit(SOROBAN_RUNNER_PHASES.SEND, { label, hash: signedHash ?? preparedHash });
  const { txHash } = await sendWithRetries(
    signedTx,
    signedHash ?? preparedHash,
    {
      rpc,
      signal,
      sleep,
      label,
      maxSendRetries: opts.maxSendRetries ?? 5,
      sendRetryBaseMs: opts.sendRetryBaseMs ?? 1000,
      sendRetryMaxMs: opts.sendRetryMaxMs ?? 30000,
    }
  );

  throwIfAborted(signal, SOROBAN_RUNNER_PHASES.CONFIRM, txHash);
  emit(SOROBAN_RUNNER_PHASES.CONFIRM, { label, hash: txHash });
  return waitForFinalStatus(txHash, assembled, {
    rpc,
    signal,
    sleep,
    nowMs,
    pollIntervalMs: opts.pollIntervalMs ?? opts.pollInterval ?? 2000,
    timeoutMs: opts.timeoutMs ?? 60000,
    label,
  });
}
