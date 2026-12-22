import { AppError, message } from "./i18n/core.js";
/**
 * Horizon error response parser.
 *
 * Maps a raw Horizon error response body to a short, human-readable reason
 * plus the raw result codes array. Horizon error responses (from failed
 * transactions) include `extras.result_codes` (transaction-level) and
 * `extras.result_codes.operations` (per-operation result codes).
 *
 * This module is pure/standalone — no network calls, no side effects.
 *
 * @module horizonErrorParse
 */

/**
 * Result of parsing a Horizon error response.
 * @typedef {Object} HorizonErrorParseResult
 * @property {string} reason - Short human-readable reason for the error.
 * @property {string[]} resultCodes - Raw result codes from `extras.result_codes` (transaction + operations).
 * @property {string} errorType - The Horizon error type URL (e.g., "https://stellar.org/horizon-errors/transaction_failed").
 * @property {number} status - HTTP status code.
 */

/**
 * Map of well-known Horizon operation result codes to human-readable reasons.
 * These are the most common operation result codes from Stellar Core.
 * @type {Object.<string, string>}
 */
const OPERATION_RESULT_CODE_MESSAGES = {
  // Payment operation codes
  op_no_issuer: "horizonOperation.op_no_issuer",
  op_no_trust: "horizonOperation.op_no_trust",
  op_not_authorized: "horizonOperation.op_not_authorized",
  op_line_full: "horizonOperation.op_line_full",
  op_underfunded: "horizonOperation.op_underfunded",
  op_src_no_trust: "horizonOperation.op_src_no_trust",
  op_src_not_authorized: "horizonOperation.op_src_not_authorized",

  // Path payment codes
  op_no_path: "horizonOperation.op_no_path",
  op_too_few_offers: "horizonOperation.op_too_few_offers",
  op_offer_cross_self: "horizonOperation.op_offer_cross_self",
  op_over_sendmax: "horizonOperation.op_over_sendmax",
  op_under_destmin: "horizonOperation.op_under_destmin",

  // Change trust codes
  op_low_reserve: "horizonOperation.op_low_reserve",
  op_invalid_limit: "horizonOperation.op_invalid_limit",
  op_trust_not_allowed: "horizonOperation.op_trust_not_allowed",

  // Manage offer codes
  op_sell_no_issuer: "horizonOperation.op_sell_no_issuer",
  op_buy_no_issuer: "horizonOperation.op_buy_no_issuer",
  op_sell_not_authorized: "horizonOperation.op_sell_not_authorized",
  op_buy_not_authorized: "horizonOperation.op_buy_not_authorized",

  // Create account codes
  op_already_exist: "horizonOperation.op_already_exist",

  // General transaction codes (as operations)
  tx_insufficient_balance: "horizonOperation.tx_insufficient_balance",
  tx_no_trust: "horizonOperation.tx_no_trust",
  tx_too_few_offers: "horizonOperation.tx_too_few_offers",
};

/**
 * Map of transaction-level result codes to human-readable reasons.
 * @type {Object.<string, string>}
 */
const TRANSACTION_RESULT_CODE_MESSAGES = {
  tx_bad_seq: "horizonTransaction.tx_bad_seq",
  tx_bad_auth: "horizonTransaction.tx_bad_auth",
  tx_insufficient_fee: "horizonTransaction.tx_insufficient_fee",
  tx_failed: "horizonTransaction.tx_failed",
  tx_internal_error: "horizonTransaction.tx_internal_error",
  tx_too_early: "horizonTransaction.tx_too_early",
  tx_too_late: "horizonTransaction.tx_too_late",
  tx_missing_operation: "horizonTransaction.tx_missing_operation",
  tx_bad_auth_extra: "horizonTransaction.tx_bad_auth_extra",
  tx_insufficient_balance: "horizonTransaction.tx_insufficient_balance",
  tx_no_account: "horizonTransaction.tx_no_account",
  tx_insufficient_reserve: "horizonTransaction.tx_insufficient_reserve",
};

/**
 * Parse a Horizon error response body into a human-readable reason and result codes.
 *
 * @param {Object} errorResponse - The raw Horizon error response body (parsed JSON).
 * @returns {HorizonErrorParseResult} Parsed error with reason, result codes, error type, and status.
 *
 * @throws {Error} If errorResponse is null, undefined, not an object, or is an array.
 *
 * @example
 * // Typical transaction_failed response
 * parseHorizonError({
 *   type: "https://stellar.org/horizon-errors/transaction_failed",
 *   title: "Transaction Failed",
 *   status: 400,
 *   detail: "The transaction failed when submitted to the stellar network.",
 *   extras: {
 *     result_codes: { transaction: "tx_failed", operations: ["op_underfunded"] },
 *     envelope_xdr: "...",
 *     result_xdr: "..."
 *   }
 * });
 * // => {
 * //   reason: "Sending account does not have enough balance.",
 * //   resultCodes: ["tx_failed", "op_underfunded"],
 * //   errorType: "https://stellar.org/horizon-errors/transaction_failed",
 * //   status: 400
 * // }
 *
 * @example
 * // Missing extras.result_codes
 * parseHorizonError({
 *   type: "https://stellar.org/horizon-errors/transaction_failed",
 *   status: 400
 * });
 * // => {
 * //   reason: "Transaction failed (no result codes available).",
 * //   resultCodes: [],
 * //   errorType: "https://stellar.org/horizon-errors/transaction_failed",
 * //   status: 400
 * // }
 */
export function parseHorizonError(errorResponse) {
  if (!errorResponse || typeof errorResponse !== "object" || Array.isArray(errorResponse)) {
    throw new AppError("HORIZON_ERROR_RESPONSE_IS_REQUIRED_AND_MUST_BE_AN_OBJECT");
  }

  const { type = "", title = "", status = 0, detail = "", extras = {} } = errorResponse;
  const { result_codes = {} } = extras;

  // Extract all result codes: transaction + operations
  const transactionCode = result_codes.transaction;
  const operationCodes = Array.isArray(result_codes.operations) ? result_codes.operations : [];
  const allCodes = [transactionCode, ...operationCodes].filter(Boolean);

  // Build human-readable reason
  let reason = "";

  // Check operation codes first (more specific)
  for (const code of operationCodes) {
    if (OPERATION_RESULT_CODE_MESSAGES[code]) {
      reason = message("en", OPERATION_RESULT_CODE_MESSAGES[code]);
      break;
    }
  }

  // Fall back to transaction code
  if (!reason && transactionCode && TRANSACTION_RESULT_CODE_MESSAGES[transactionCode]) {
    reason = message("en", TRANSACTION_RESULT_CODE_MESSAGES[transactionCode]);
  }

  // Fall back to title/detail
  if (!reason) {
    if (detail) {
      reason = detail;
    } else if (title) {
      reason = title;
    } else {
      reason = "Transaction failed (unknown reason).";
    }
  }

  return {
    reason,
    resultCodes: allCodes,
    errorType: type,
    status,
  };
}

/**
 * Check if an error response is a Horizon transaction_failed error.
 *
 * @param {Object} errorResponse - The raw Horizon error response body.
 * @returns {boolean} True if the error is a transaction_failed type.
 */
export function isTransactionFailedError(errorResponse) {
  if (!errorResponse || typeof errorResponse !== "object" || Array.isArray(errorResponse)) return false;
  return errorResponse.type === "https://stellar.org/horizon-errors/transaction_failed";
}

/**
 * Extract just the operation result codes from a Horizon error response.
 *
 * @param {Object} errorResponse - The raw Horizon error response body.
 * @returns {string[]} Array of operation result codes (empty if none).
 */
export function getOperationResultCodes(errorResponse) {
  if (!errorResponse || typeof errorResponse !== "object" || Array.isArray(errorResponse)) return [];
  const { extras = {} } = errorResponse;
  const { result_codes = {} } = extras;
  return Array.isArray(result_codes.operations) ? result_codes.operations : [];
}

/**
 * Extract the transaction result code from a Horizon error response.
 *
 * @param {Object} errorResponse - The raw Horizon error response body.
 * @returns {string|null} Transaction result code or null if not present.
 */
export function getTransactionResultCode(errorResponse) {
  if (!errorResponse || typeof errorResponse !== "object" || Array.isArray(errorResponse)) return null;
  const { extras = {} } = errorResponse;
  const { result_codes = {} } = extras;
  return result_codes.transaction || null;
}

/**
 * Extract failed operation results with their zero-based operation indexes.
 *
 * Accepts both a Horizon submit error (`extras.result_codes`) and a transaction
 * record that exposes `result_codes` directly. Successful and unattempted
 * operations are omitted so later operation indexes remain accurate.
 */
export function parseTransactionFailure(errorResponse) {
  if (!errorResponse || typeof errorResponse !== "object" || Array.isArray(errorResponse)) {
    return null;
  }

  const resultCodes =
    errorResponse.extras?.result_codes ?? errorResponse.result_codes;
  if (!resultCodes || typeof resultCodes !== "object") return null;

  const operationResults = Array.isArray(resultCodes.operations)
    ? resultCodes.operations
    : [];
  const operations = operationResults.flatMap((code, index) => {
    if (
      typeof code !== "string" ||
      !code ||
      code === "op_success" ||
      code === "op_not_attempted"
    ) {
      return [];
    }

    return [
      {
        index,
        code,
        explanation: Object.prototype.hasOwnProperty.call(
          OPERATION_RESULT_CODE_MESSAGES,
          code
        )
          ? message("en", OPERATION_RESULT_CODE_MESSAGES[code])
          : null,
      },
    ];
  });
  const transactionCode =
    typeof resultCodes.transaction === "string" && resultCodes.transaction
      ? resultCodes.transaction
      : null;
  const transactionExplanation =
    transactionCode &&
    Object.prototype.hasOwnProperty.call(
      TRANSACTION_RESULT_CODE_MESSAGES,
      transactionCode
    )
      ? message("en", TRANSACTION_RESULT_CODE_MESSAGES[transactionCode])
      : null;

  return {
    operations,
    transactionCode,
    transactionExplanation,
  };
}

/** Parse a Horizon SDK error or transaction response without exposing XDR. */
export function getTransactionFailure(errorOrResponse) {
  const responseBody =
    errorOrResponse?.response?.data ??
    errorOrResponse?.response?.body ??
    errorOrResponse?.data ??
    errorOrResponse;
  return parseTransactionFailure(responseBody);
}