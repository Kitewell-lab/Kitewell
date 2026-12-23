import * as StellarSdk from "@stellar/stellar-sdk";

/**
 * Pure fee-bump pricing and outcome helpers.
 *
 * A fee-bump transaction pays the inner transaction's fee at a higher rate
 * over one extra operation (the outer transaction). Soroban inner
 * transactions also carry a resource fee: it is excluded from the rate
 * comparison but included in the total the outer fee source pays.
 */

export const BASE_FEE_STROOPS = BigInt(StellarSdk.BASE_FEE || "100");

function toBigInt(value, fallback = 0n) {
  if (typeof value === "bigint") return value;
  if (value === null || value === undefined || value === "") return fallback;
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) return fallback;
  return BigInt(text);
}

function ceilDiv(value, divisor) {
  if (divisor <= 0n) return value;
  return (value + divisor - 1n) / divisor;
}

/** True when a transaction carries a Soroban operation. */
export function isSorobanTransaction(transaction) {
  if (!transaction) return false;
  const ops = transaction.operations || [];
  if (
    ops.some((op) =>
      ["invokeHostFunction", "extendFootprintTtl", "restoreFootprint"].includes(
        op.type
      )
    )
  ) {
    return true;
  }
  try {
    const envelope = transaction.toEnvelope?.();
    const tx = envelope?.v1?.()?.tx?.();
    const ext = tx?.ext?.();
    if (ext?.switch?.()?.name === "soroban" || ext?.switch?.().value === 1) {
      return true;
    }
  } catch {
    // Not every fixture is an SDK Transaction.
  }
  return false;
}

/** Read the Soroban resource fee stored in an inner transaction, if any. */
export function getInnerResourceFee(transaction) {
  if (!transaction) return "0";
  try {
    const envelope = transaction.toEnvelope?.();
    const tx = envelope?.v1?.()?.tx?.();
    if (!tx) return "0";
    const ext = tx.ext?.();
    if (ext && ext.switch?.().value === 1) {
      const sorobanData = ext.sorobanData?.();
      const fee = sorobanData?.resourceFee?.();
      if (fee !== undefined) return toBigInt(fee).toString();
    }
  } catch {
    // fall through to explicit fixture fields
  }
  return toBigInt(
    transaction.resourceFee ?? transaction.resource_fee ?? "0"
  ).toString();
}

/**
 * Break an inner transaction's fee into inclusion and resource portions.
 */
export function getInnerFeeBreakdown(transactionOrXdr, passphrase = StellarSdk.Networks.TESTNET) {
  const transaction =
    typeof transactionOrXdr === "string"
      ? StellarSdk.TransactionBuilder.fromXDR(transactionOrXdr.trim(), passphrase)
      : transactionOrXdr;
  if (!transaction) throw new Error("An inner transaction is required.");
  if (transaction instanceof StellarSdk.FeeBumpTransaction) {
    throw new Error("The envelope is already a fee-bump transaction.");
  }
  const operationCount = Math.max(1, transaction.operations?.length || 1);
  const totalFee = toBigInt(transaction.fee);
  const isSoroban = isSorobanTransaction(transaction);
  const resourceFee = isSoroban
    ? toBigInt(getInnerResourceFee(transaction))
    : 0n;
  const inclusionFee = totalFee > resourceFee ? totalFee - resourceFee : 0n;
  const innerRate = ceilDiv(inclusionFee, BigInt(operationCount));
  return {
    transaction,
    operationCount,
    totalFee: totalFee.toString(),
    inclusionFee: inclusionFee.toString(),
    resourceFee: resourceFee.toString(),
    innerRate: innerRate.toString(),
    isSoroban,
    zeroFee: inclusionFee === 0n && resourceFee === 0n,
  };
}

/**
 * Compute the minimum valid outer fee for an inner envelope.
 *
 * The outer fee rate must be at least the inner's inclusion fee rate (and the
 * network base fee), paid over the inner operations plus one extra operation.
 * A Soroban resource fee is added on top of that total but excluded from the
 * rate comparison.
 *
 * @param {object|string} inner Transaction or inner envelope XDR.
 * @param {{ baseFee?: string|number|bigint, passphrase?: string }} [options]
 */
export function minimumOuterFee(inner, options = {}) {
  const breakdown = getInnerFeeBreakdown(inner, options.passphrase);
  const baseFee = toBigInt(options.baseFee, BASE_FEE_STROOPS);
  const rate = breakdown.innerRate > baseFee
    ? BigInt(breakdown.innerRate)
    : baseFee;
  const outerOperationCount = BigInt(breakdown.operationCount + 1);
  const rateFee = rate * outerOperationCount;
  const minimumTotal = rateFee + BigInt(breakdown.resourceFee);
  const minimumPerOperation = ceilDiv(minimumTotal, outerOperationCount);
  return {
    minimumOuterFee: minimumTotal.toString(),
    minimumFeePerOperation: minimumPerOperation.toString(),
    minimumOuterFeePerOperation: minimumPerOperation.toString(),
    minimumRate: rate.toString(),
    outerOperationCount: breakdown.operationCount + 1,
    innerFee: breakdown.totalFee,
    innerInclusionFee: breakdown.inclusionFee,
    innerRate: breakdown.innerRate,
    resourceFee: breakdown.resourceFee,
    isSoroban: breakdown.isSoroban,
    zeroFee: breakdown.zeroFee,
    operationCount: breakdown.operationCount,
  };
}

/** Alias used by callers that think in terms of outer fee totals. */
export const computeMinimumOuterFee = minimumOuterFee;

/**
 * Pick a recommended fee per operation from fee stats at a chosen percentile.
 * Missing or malformed stats fall back to the base fee (never zero).
 */
export function recommendFeePerOperation(feeStats, percentile = "p99", options = {}) {
  const baseFee = toBigInt(options.baseFee, BASE_FEE_STROOPS);
  const source = feeStats?.fee_charged || feeStats || {};
  const candidates = [
    percentile,
    percentile === "p90" ? "p90" : null,
    "p99",
    "p90",
    "p75",
    "mode",
    "p10",
    "min",
  ].filter(Boolean);
  for (const key of candidates) {
    const value = toBigInt(source[key]);
    if (value > 0n) return value.toString();
  }
  return baseFee.toString();
}

/** Recommended outer fee for an inner envelope at a percentile. */
export function recommendOuterFee(inner, feeStats, percentile = "p99", options = {}) {
  const breakdown = getInnerFeeBreakdown(inner, options.passphrase);
  const recommendedRate = toBigInt(
    recommendFeePerOperation(feeStats, percentile, options)
  );
  const baseFee = toBigInt(options.baseFee, BASE_FEE_STROOPS);
  const min = minimumOuterFee(inner, options);
  const rate = recommendedRate > BigInt(min.minimumRate)
    ? recommendedRate
    : BigInt(min.minimumRate) > baseFee
      ? BigInt(min.minimumRate)
      : baseFee;
  const outerOperationCount = BigInt(breakdown.operationCount + 1);
  const total = rate * outerOperationCount + BigInt(breakdown.resourceFee);
  return {
    ...min,
    recommendedFeePerOperation: ceilDiv(total, outerOperationCount).toString(),
    recommendedOuterFee: total.toString(),
    percentile,
  };
}

/** XLM string/number to stroops; used for fee source balance checks. */
function toStroops(value) {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    return BigInt(Math.round(value * 10_000_000));
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (/^\d+$/.test(text) && text.length > 12) return BigInt(text);
  if (!/^\d+(\.\d{1,7})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 10_000_000n + BigInt(fraction.padEnd(7, "0"));
}

/**
 * Validate a requested fee-per-operation against the inner minimum, an
 * optional previous bump, and the outer fee source's available balance.
 *
 * Returns `{ valid, outerFee, ... , error }`; `error` names both numbers.
 */
export function validateBumpFee({
  inner,
  feePerOperation,
  previousOuterFee = null,
  previousFeePerOperation = null,
  availableBalance = null,
  baseFee,
  passphrase,
} = {}) {
  const text = String(feePerOperation ?? "").trim();
  if (!/^\d+$/.test(text) || BigInt(text) <= 0n) {
    return {
      valid: false,
      error: "Fee per operation must be greater than zero.",
      minimumOuterFee: null,
      outerFee: null,
    };
  }
  const pricing = minimumOuterFee(inner, { baseFee, passphrase });
  const outerOperationCount = BigInt(pricing.outerOperationCount);
  const requestedRate = BigInt(text);
  const outerFee = requestedRate * outerOperationCount + BigInt(pricing.resourceFee);
  const requestedPerOperation = ceilDiv(outerFee, outerOperationCount);

  if (outerFee < BigInt(pricing.minimumOuterFee)) {
    return {
      valid: false,
      error:
        `Fee per operation ${text} stroops gives an outer fee of ${outerFee} stroops, ` +
        `below the minimum valid outer fee of ${pricing.minimumOuterFee} stroops ` +
        `(${pricing.minimumFeePerOperation} stroops per operation).`,
      minimumOuterFee: pricing.minimumOuterFee,
      minimumFeePerOperation: pricing.minimumFeePerOperation,
      outerFee: outerFee.toString(),
      outerFeePerOperation: requestedPerOperation.toString(),
      pricing,
    };
  }

  const priorTotal = previousOuterFee !== null && previousOuterFee !== undefined
    ? toBigInt(previousOuterFee, 0n)
    : previousFeePerOperation !== null && previousFeePerOperation !== undefined
      ? BigInt(previousFeePerOperation) * outerOperationCount + BigInt(pricing.resourceFee)
      : null;
  if (priorTotal !== null && outerFee <= priorTotal) {
    return {
      valid: false,
      error:
        `A second bump must pay a higher fee than the first bump: ` +
        `the outer fee ${outerFee} stroops must be greater than ${priorTotal} stroops.`,
      minimumOuterFee: (priorTotal + 1n).toString(),
      previousOuterFee: priorTotal.toString(),
      outerFee: outerFee.toString(),
      pricing,
    };
  }

  if (availableBalance !== null && availableBalance !== undefined) {
    const balance = toStroops(availableBalance);
    if (balance !== null && outerFee > balance) {
      return {
        valid: false,
        error:
          `Outer fee ${outerFee} stroops exceeds the fee source balance of ${balance} stroops.`,
        outerFee: outerFee.toString(),
        availableBalance: balance.toString(),
        pricing,
      };
    }
  }

  return {
    valid: true,
    error: null,
    outerFee: outerFee.toString(),
    outerFeePerOperation: requestedPerOperation.toString(),
    minimumOuterFee: pricing.minimumOuterFee,
    minimumFeePerOperation: pricing.minimumFeePerOperation,
    pricing,
  };
}

/** Time bounds of an inner transaction, or nulls when unset. */
export function readEnvelopeTimeBounds(transaction) {
  const bounds = transaction?.timeBounds;
  if (!bounds) return { minTime: null, maxTime: null };
  return {
    minTime: bounds.minTime ? String(bounds.minTime) : null,
    maxTime: bounds.maxTime ? String(bounds.maxTime) : null,
  };
}

/** True when the inner transaction's max time bound has already passed. */
export function isInnerExpired(transaction, nowMs = Date.now()) {
  const { maxTime } = readEnvelopeTimeBounds(transaction);
  if (!maxTime) return false;
  const max = Number(maxTime);
  if (!Number.isFinite(max) || max <= 0) return false;
  return Math.floor(nowMs / 1000) >= max;
}

/**
 * Classify a fee-bump submission error. `tx_fee_bump_inner_success`-style
 * results and an already-applied inner transaction are successes of the
 * original action, not failures.
 */
export function classifyFeeBumpFailure(error, options = {}) {
  const data = error?.response?.data || error?.data || error;
  const codes = data?.extras?.result_codes || data?.result_codes || {};
  const transactionCode =
    codes.transaction ||
    data?.extras?.result_code ||
    options.transactionCode ||
    null;
  const operationCodes = codes.operations || data?.operations || [];
  const message = String(
    error?.message || data?.detail || data?.title || error || ""
  );
  const allCodes = [transactionCode, ...operationCodes, message]
    .filter(Boolean)
    .join(" ");

  if (/tx_fee_bump_inner_success/i.test(allCodes)) {
    return {
      outcome: "success",
      code: "tx_fee_bump_inner_success",
      reason: "The fee bump succeeded and the original transaction was applied.",
    };
  }
  if (
    options.innerApplied === true ||
    (transactionCode && /tx_fee_bump_inner_success/i.test(transactionCode))
  ) {
    return {
      outcome: "success",
      code: "inner_applied",
      reason: "The inner transaction was already applied in flight.",
    };
  }
  // tx_bad_seq or tx_too_late can mean the inner transaction landed first.
  if (
    options.innerApplied === undefined &&
    (transactionCode === "tx_bad_seq" ||
      transactionCode === "tx_too_late" ||
      /tx_bad_seq|tx_too_late/.test(message)) &&
    options.checkInFlight
  ) {
    return {
      outcome: "inflight",
      code: transactionCode || "tx_bad_seq",
      reason: "The inner transaction may already be applied; checking its status.",
    };
  }
  return {
    outcome: "failed",
    code: transactionCode,
    resultCodes: [transactionCode, ...operationCodes].filter(Boolean),
    reason: message || "Fee-bump submission failed.",
  };
}

/**
 * Detect transactions that have waited longer than `thresholdMs` and whose
 * offered fee rate is below the current network rate.
 *
 * Accepts Horizon pending rows and session log rows. Rows without a timestamp
 * are flagged only when `assumeStuck` is true; offered and network fee rates
 * are included next to the flag.
 */
export function detectStuckTransactions({
  pending = [],
  session = [],
  feeStats = null,
  currentFeeRate = null,
  thresholdMs = 60_000,
  now = Date.now(),
  percentile = "p99",
} = {}) {
  const networkRate = toBigInt(
    currentFeeRate ?? recommendFeePerOperation(feeStats, percentile)
  );
  const rows = [];
  const seen = new Set();

  const inspect = (row, source) => {
    const hash = row.hash;
    if (!hash || seen.has(hash)) return;
    seen.add(hash);
    const submittedAt = row.submittedAt ?? row.time ?? row.created_at ?? null;
    const time = submittedAt ? Date.parse(submittedAt) : NaN;
    const ageMs = Number.isFinite(time) ? Math.max(0, now - time) : null;
    const operationCount = Math.max(1, Number(row.operationCount || row.operation_count || 1));
    const totalFee = toBigInt(row.fee ?? row.maxFee ?? row.fee_charged ?? row.outerFee);
    const resourceFee = toBigInt(row.resourceFee ?? 0n);
    const inclusionFee = totalFee > resourceFee ? totalFee - resourceFee : 0n;
    const offeredFeeRate = ceilDiv(inclusionFee, BigInt(operationCount));
    const waitedTooLong =
      ageMs !== null ? ageMs >= thresholdMs : row.stuck === true;
    const belowNetwork = offeredFeeRate < networkRate;
    const stuck = waitedTooLong && belowNetwork;
    rows.push({
      ...row,
      source,
      operationCount,
      totalFee: totalFee.toString(),
      resourceFee: resourceFee.toString(),
      offeredFeeRate: offeredFeeRate.toString(),
      networkFeeRate: networkRate.toString(),
      ageMs,
      waitingTooLong: waitedTooLong,
      belowNetwork,
      stuck,
      canSpeedUp: stuck && Boolean(row.signedXdr ?? row.innerXdr ?? row.xdr),
    });
  };

  for (const row of pending) inspect(row, "pending");
  for (const row of session) inspect(row, "session");
  return rows;
}

/** Filter a detection result to stuck rows only. */
export function selectStuckTransactions(options = {}) {
  return detectStuckTransactions(options).filter((row) => row.stuck);
}
