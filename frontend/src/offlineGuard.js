import { createOfflineError } from "./connectivity";
import { normaliseTxHash, txStatusFromRecord } from "./txStatusWatch";

/**
 * Offline & post-reconnect action guard, snapshot scope verification,
 * snapshot age formatting, and pending-submission reconciliation helpers.
 */

export const OFFLINE_ACTION_REASON =
  "Unavailable while offline. Reconnect to build, sign, or submit transactions.";

export const RECONCILING_ACTION_REASON =
  "Syncing account state and reconciling pending submissions after reconnect. Actions will unlock once sync finishes.";

/**
 * Evaluate whether an action that builds, signs, or submits transactions
 * may run under the current connectivity state.
 *
 * @param {{ online?: boolean, reconciling?: boolean } | null | undefined} state
 * @param {string} [actionLabel]
 * @returns {{ allowed: boolean, disabled: boolean, state: "online"|"offline"|"reconciling", reason: string|null }}
 */
export function evaluateOfflineActionGuard(state, actionLabel) {
  const online = state?.online !== false;
  const reconciling = Boolean(state?.reconciling);

  if (!online) {
    return {
      allowed: false,
      disabled: true,
      state: "offline",
      reason: actionLabel
        ? `${actionLabel} is unavailable while offline. Reconnect to build, sign, or submit transactions.`
        : OFFLINE_ACTION_REASON,
    };
  }

  if (reconciling) {
    return {
      allowed: false,
      disabled: true,
      state: "reconciling",
      reason: actionLabel
        ? `${actionLabel} is paused while Kitewell refreshes account data and reconciles pending submissions.`
        : RECONCILING_ACTION_REASON,
    };
  }

  return {
    allowed: true,
    disabled: false,
    state: "online",
    reason: null,
  };
}

/**
 * Assert that a build/sign/submit action is currently allowed; throws a clear
 * error when offline or reconciling after reconnect.
 *
 * @param {{ online?: boolean, reconciling?: boolean } | null | undefined} state
 * @param {string} [actionLabel]
 */
export function assertActionAllowed(state, actionLabel) {
  const verdict = evaluateOfflineActionGuard(state, actionLabel);
  if (verdict.allowed) return verdict;
  if (verdict.state === "offline") {
    throw createOfflineError(verdict.reason);
  }
  const error = new Error(verdict.reason);
  error.code = "RECONCILING";
  throw error;
}

/**
 * Verify a cached account snapshot belongs strictly to the requested
 * network and account address. Prevents cross-network or cross-account leakage
 * when switching either while offline.
 *
 * @param {object | null | undefined} snapshot
 * @param {string | null | undefined} networkId
 * @param {string | null | undefined} address
 * @returns {boolean}
 */
export function isSnapshotMatchingScope(snapshot, networkId, address) {
  if (!snapshot || typeof snapshot !== "object") return false;
  if (!networkId || !address) return false;
  return snapshot.network === networkId && snapshot.address === address;
}

/**
 * Format how old a cached account snapshot is in concise human-readable form.
 *
 * @param {string | number | Date | null | undefined} capturedAt
 * @param {number} [nowMs]
 * @returns {string}
 */
export function formatSnapshotAge(capturedAt, nowMs = Date.now()) {
  if (capturedAt == null) return "unknown age";
  const ts =
    typeof capturedAt === "number"
      ? capturedAt
      : capturedAt instanceof Date
        ? capturedAt.getTime()
        : Date.parse(String(capturedAt));
  if (!Number.isFinite(ts)) return "unknown age";

  const deltaMs = Math.max(0, nowMs - ts);
  const seconds = Math.floor(deltaMs / 1000);
  if (seconds < 45) return "just now";

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  if (hours < 24) {
    return remMinutes > 0 ? `${hours}h ${remMinutes}m ago` : `${hours}h ago`;
  }

  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/**
 * Reconcile a list of pending transaction hashes on reconnect by querying
 * Horizon once per unique valid hash.
 *
 * @param {{
 *   hashes?: string[],
 *   loadTransaction: (hash: string) => Promise<object>,
 *   explorerUrlFor?: (hash: string) => string
 * }} options
 * @returns {Promise<{
 *   checked: number,
 *   settled: Array<{ hash: string, status: "success"|"failed", code: string|null, operationCodes: string[], explorerUrl: string|null }>,
 *   stillPending: string[],
 *   errors: Array<{ hash: string, message: string }>
 * }>}
 */
export async function reconcilePendingSubmissions({
  hashes = [],
  loadTransaction,
  explorerUrlFor,
} = {}) {
  const uniqueHashes = [];
  const seen = new Set();

  for (const raw of hashes) {
    try {
      const normalized = normaliseTxHash(raw);
      if (!seen.has(normalized)) {
        seen.add(normalized);
        uniqueHashes.push(normalized);
      }
    } catch {
      /* ignore invalid hash entries */
    }
  }

  const settled = [];
  const stillPending = [];
  const errors = [];

  for (const hash of uniqueHashes) {
    try {
      const record = await loadTransaction(hash);
      if (record) {
        const parsed = txStatusFromRecord(record);
        settled.push({
          hash,
          ...parsed,
          explorerUrl: explorerUrlFor ? explorerUrlFor(hash) : null,
        });
      } else {
        stillPending.push(hash);
      }
    } catch (error) {
      const status = error?.response?.status ?? error?.status;
      if (status === 404 || error?.name === "NotFoundError") {
        stillPending.push(hash);
      } else {
        errors.push({
          hash,
          message: String(error?.message || "Could not verify transaction status."),
        });
      }
    }
  }

  return {
    checked: uniqueHashes.length,
    settled,
    stillPending,
    errors,
  };
}
