import { persistentStore } from "./persistentStore.js";
import { buildTransactionExplorerUrl } from "./explorerLink.js";
import {
  formatAnchorError,
  parseAnchorTransactionPayload,
} from "./sep24Transfer.js";

/**
 * Documented normalized statuses for SEP-24 anchor transfers.
 * The raw anchor status string is always preserved alongside this value.
 */
export const ANCHOR_TRANSFER_STATUSES = Object.freeze({
  waiting_for_user: "Waiting for user",
  waiting_for_anchor: "Waiting for anchor",
  waiting_for_payment: "Waiting for payment",
  completed: "Completed",
  failed: "Failed",
  expired: "Expired",
  unknown: "Unknown status",
});

export const TERMINAL_ANCHOR_STATUSES = Object.freeze(
  new Set(["completed", "failed", "expired"])
);

const RAW_STATUS_MAP = Object.freeze({
  incomplete: "waiting_for_user",
  pending_user: "waiting_for_user",
  pending_customer_info_update: "waiting_for_user",
  pending_transaction_info_update: "waiting_for_user",
  pending_user_transfer_start: "waiting_for_payment",
  pending_user_transfer_complete: "waiting_for_anchor",
  pending_external: "waiting_for_anchor",
  pending_anchor: "waiting_for_anchor",
  pending_stellar: "waiting_for_anchor",
  pending_trust: "waiting_for_anchor",
  on_hold: "waiting_for_anchor",
  completed: "completed",
  refunded: "completed",
  error: "failed",
  no_market: "failed",
  too_small: "failed",
  too_large: "failed",
  expired: "expired",
});

const MAX_TIMELINE_ENTRIES = 25;
const MAX_STORED_TRANSFERS = 50;

/**
 * Map a raw SEP-24 status string into the documented normalized status set
 * while preserving the raw string for display.
 *
 * @param {string} rawStatus Raw status reported by the anchor.
 * @returns {{ status: string, label: string, rawStatus: string, terminal: boolean }}
 */
export function normalizeAnchorStatus(rawStatus) {
  const cleaned = typeof rawStatus === "string" && rawStatus.trim() ? rawStatus.trim() : "unknown";
  const key = cleaned.toLowerCase();
  const status = RAW_STATUS_MAP[key] ?? "unknown";
  return {
    status,
    label: ANCHOR_TRANSFER_STATUSES[status],
    rawStatus: cleaned,
    terminal: TERMINAL_ANCHOR_STATUSES.has(status),
  };
}

/** True when a normalized anchor transfer status is terminal. */
export function isTerminalAnchorStatus(status) {
  return TERMINAL_ANCHOR_STATUSES.has(status);
}

/** Scope key (`NETWORK:ADDRESS`) used in persistent browser storage. */
export function anchorScopeKey(networkId, publicKey) {
  return `${networkId}:${publicKey}`;
}

/** Reconstruct the HTTPS transfer server base URL from stored origin + path. */
export function buildTransferServerUrl(transfer) {
  const origin = String(transfer?.transferServerOrigin || "").replace(/\/$/, "");
  const path = String(transfer?.transferServerPath || "").replace(/\/$/, "");
  return `${origin}${path}`;
}

function normalizeTransferServerUrl(url) {
  if (typeof url !== "string" || !url.trim()) return null;
  try {
    const parsed = new URL(url.trim());
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) {
      return null;
    }
    const path = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/$/, "");
    return `${parsed.origin}${path}`;
  } catch {
    return null;
  }
}

/** True when two HTTPS SEP-24 transfer server URLs match in origin and path. */
export function transferServerUrlsMatch(left, right) {
  const normalizedLeft = normalizeTransferServerUrl(left);
  const normalizedRight = normalizeTransferServerUrl(right);
  return Boolean(normalizedLeft && normalizedRight && normalizedLeft === normalizedRight);
}

/**
 * True when an in-memory SEP-10 session handle is bound to the exact HTTPS
 * transfer server (`origin + path`) stored on `transfer`.
 */
export function sessionMatchesTransferServer(session, transfer) {
  if (!session || typeof session !== "object") return false;
  return transferServerUrlsMatch(session.transferServerUrl, buildTransferServerUrl(transfer));
}

/** Explorer link for a transfer's Stellar transaction hash, or null. */
export function anchorTransferExplorerUrl(networkId, transfer) {
  if (!transfer?.stellarTransactionId) return null;
  return buildTransactionExplorerUrl(networkId, transfer.stellarTransactionId);
}

/**
 * Construct a validated, non-secret transfer record suitable for persistent storage.
 */
export function createAnchorTransferRecord({
  id,
  anchorDomain,
  transferServerUrl,
  kind,
  assetCode,
  assetIssuer = null,
  rawStatus = "incomplete",
  nowMs = Date.now(),
  stellarTransactionId = null,
  withdrawAnchorAccount = null,
  withdrawMemo = null,
  withdrawMemoType = null,
  amountIn = null,
} = {}) {
  const parsedUrl = new URL(transferServerUrl);
  const transferServerPath = parsedUrl.pathname === "/" ? "" : parsedUrl.pathname.replace(/\/$/, "");
  const mapped = normalizeAnchorStatus(rawStatus);
  const timestamp = new Date(nowMs).toISOString();
  const normalizedCode = String(assetCode || "").trim().toLowerCase() === "native"
    ? "XLM"
    : String(assetCode || "").trim();

  return {
    id: String(id).trim(),
    anchorDomain: String(anchorDomain).trim(),
    transferServerOrigin: parsedUrl.origin,
    transferServerPath,
    kind,
    assetCode: normalizedCode,
    assetIssuer: assetIssuer || null,
    status: mapped.status,
    rawStatus: mapped.rawStatus,
    createdAt: timestamp,
    updatedAt: timestamp,
    stellarTransactionId: stellarTransactionId ? String(stellarTransactionId).toLowerCase() : null,
    withdrawAnchorAccount: withdrawAnchorAccount || null,
    withdrawMemo: withdrawMemo || null,
    withdrawMemoType: withdrawMemoType || null,
    amountIn: amountIn || null,
    history: [
      {
        status: mapped.status,
        rawStatus: mapped.rawStatus,
        at: timestamp,
      },
    ],
  };
}

/**
 * Merge a freshly polled transaction payload into an existing stored transfer,
 * appending a timeline entry whenever the status changes.
 */
export function mergeAnchorTransferUpdate(existing, update, nowMs = Date.now()) {
  const mapped = normalizeAnchorStatus(update?.rawStatus ?? existing.rawStatus);
  const timestamp = new Date(nowMs).toISOString();
  const previousHistory = Array.isArray(existing.history) ? existing.history : [];
  const lastEntry = previousHistory[previousHistory.length - 1];
  const statusChanged =
    !lastEntry ||
    lastEntry.status !== mapped.status ||
    lastEntry.rawStatus !== mapped.rawStatus;

  const history = statusChanged
    ? [
        ...previousHistory.slice(-(MAX_TIMELINE_ENTRIES - 1)),
        { status: mapped.status, rawStatus: mapped.rawStatus, at: timestamp },
      ]
    : previousHistory;

  return {
    ...existing,
    status: mapped.status,
    rawStatus: mapped.rawStatus,
    updatedAt: timestamp,
    stellarTransactionId: update?.stellarTransactionId ?? existing.stellarTransactionId ?? null,
    withdrawAnchorAccount: update?.withdrawAnchorAccount ?? existing.withdrawAnchorAccount ?? null,
    withdrawMemo: update?.withdrawMemo ?? existing.withdrawMemo ?? null,
    withdrawMemoType: update?.withdrawMemoType ?? existing.withdrawMemoType ?? null,
    amountIn: update?.amountIn ?? existing.amountIn ?? null,
    history,
  };
}

/** Load saved anchor transfers for one network and wallet. */
export async function loadAnchorTransfers(networkId, publicKey, store = persistentStore) {
  if (!networkId || !publicKey) return [];
  const rows = await store.read("anchorTransfers", anchorScopeKey(networkId, publicKey));
  return Array.isArray(rows) ? rows : [];
}

/** Insert or update one anchor transfer in the persistent store. */
export async function upsertAnchorTransfer(
  networkId,
  publicKey,
  record,
  store = persistentStore
) {
  const key = anchorScopeKey(networkId, publicKey);
  const existing = await loadAnchorTransfers(networkId, publicKey, store);
  const index = existing.findIndex((item) => item.id === record.id);
  let next;
  if (index >= 0) {
    next = existing.map((item, i) => (i === index ? record : item));
  } else {
    next = [record, ...existing].slice(0, MAX_STORED_TRANSFERS);
  }
  await store.writeAnchorTransfers(key, next);
  return next;
}

/**
 * Remove a finished transfer from the persistent store.
 *
 * By default refuses to remove an unfinished transfer unless `allowUnfinished`
 * is explicitly set.
 */
export async function removeAnchorTransfer(
  networkId,
  publicKey,
  id,
  { store = persistentStore, allowUnfinished = false } = {}
) {
  const key = anchorScopeKey(networkId, publicKey);
  const existing = await loadAnchorTransfers(networkId, publicKey, store);
  const target = existing.find((item) => item.id === id);
  if (!target) return existing;
  if (!allowUnfinished && !isTerminalAnchorStatus(target.status)) {
    throw new Error("Only finished transfers can be removed from the list.");
  }
  const next = existing.filter((item) => item.id !== id);
  await store.writeAnchorTransfers(key, next);
  return next;
}

/**
 * Query the anchor's single-transaction SEP-24 endpoint (`GET /transaction?id=...`).
 *
 * Throws an error with `code === "AUTH_REQUIRED"` when a fresh web-auth session
 * is needed (expired in-memory token or HTTP 401/403 from the anchor).
 */
export async function fetchAnchorTransactionStatus({
  transfer,
  session = null,
  fetchFn = globalThis.fetch,
  nowMs = Date.now(),
} = {}) {
  if (!transfer?.id || !transfer?.transferServerOrigin) {
    throw new Error("Transfer identifier and server origin are required.");
  }
  if (typeof fetchFn !== "function") {
    throw new Error("This session cannot poll anchor transfer status.");
  }

  const base = normalizeTransferServerUrl(buildTransferServerUrl(transfer));
  if (!base) {
    throw new Error("Transfer server URL must be a valid HTTPS origin and path.");
  }

  const headers = { Accept: "application/json" };
  if (session) {
    if (!sessionMatchesTransferServer(session, transfer)) {
      const error = new Error(
        `This web-auth session is not authorized for transfer server ${base}. Reload ${transfer.anchorDomain} and sign in again.`
      );
      error.code = "AUTH_REQUIRED";
      throw error;
    }
    if (typeof session.isExpired === "function" && session.isExpired(nowMs)) {
      const error = new Error(
        `Sign in to ${transfer.anchorDomain} again to refresh transfer ${transfer.id}.`
      );
      error.code = "AUTH_REQUIRED";
      throw error;
    }
    if (typeof session.getAuthorizationHeader === "function") {
      try {
        headers.Authorization = session.getAuthorizationHeader(nowMs);
      } catch (err) {
        err.code = "AUTH_REQUIRED";
        throw err;
      }
    }
  }

  const url = `${base}/transaction?id=${encodeURIComponent(transfer.id)}`;
  const response = await fetchFn(url, { method: "GET", headers });
  const text = await response.text();

  if (response.status === 401 || response.status === 403) {
    session?.clear?.();
    const error = new Error(
      formatAnchorError(
        response.status,
        text,
        `Sign in to ${transfer.anchorDomain} to refresh this transfer.`
      )
    );
    error.code = "AUTH_REQUIRED";
    error.status = response.status;
    throw error;
  }

  if (!response.ok) {
    const error = new Error(formatAnchorError(response.status, text));
    error.status = response.status;
    throw error;
  }

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error("The anchor did not return valid JSON for the transaction status.");
  }
  const parsed = parseAnchorTransactionPayload(payload);
  if (!parsed) {
    throw new Error("The anchor returned a transaction status without an id.");
  }
  return parsed;
}

/**
 * Poll an unfinished anchor transfer with exponential backoff, stopping when a
 * terminal status is reached, when fresh auth is demanded, or while the tab is hidden.
 */
export function createAnchorTransferPoller({
  transfer,
  getSession = () => null,
  fetchFn = globalThis.fetch,
  nowMs = () => Date.now(),
  onUpdate,
  onAuthRequired,
  onError,
  baseDelayMs = 3000,
  maxDelayMs = 60000,
  backoffFactor = 2,
  documentTarget = globalThis.document,
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = (id) => clearTimeout(id),
} = {}) {
  let current = transfer;
  let running = false;
  let stopped = false;
  let inFlight = false;
  let timerId = null;
  let unchangedPolls = 0;

  function clearTimer() {
    if (timerId !== null) {
      clearTimeoutFn(timerId);
      timerId = null;
    }
  }

  function isHidden() {
    return Boolean(documentTarget && documentTarget.hidden === true);
  }

  function nextDelayMs() {
    const scaled = baseDelayMs * Math.pow(backoffFactor, unchangedPolls);
    return Math.min(maxDelayMs, Math.max(baseDelayMs, Math.round(scaled)));
  }

  function scheduleNext() {
    clearTimer();
    if (stopped || !running || isHidden() || isTerminalAnchorStatus(current.status)) {
      return;
    }
    timerId = setTimeoutFn(() => {
      timerId = null;
      void pollOnce();
    }, nextDelayMs());
  }

  async function pollOnce({ force = false } = {}) {
    if (stopped || !running || inFlight || (!force && isHidden())) return null;
    if (isTerminalAnchorStatus(current.status)) {
      stop();
      return current;
    }
    inFlight = true;
    try {
      const payload = await fetchAnchorTransactionStatus({
        transfer: current,
        session: getSession(current),
        fetchFn,
        nowMs: nowMs(),
      });
      if (stopped) return null;
      const previousRaw = current.rawStatus;
      const previousStatus = current.status;
      current = mergeAnchorTransferUpdate(current, payload, nowMs());
      if (current.rawStatus !== previousRaw || current.status !== previousStatus) {
        unchangedPolls = 0;
      } else {
        unchangedPolls += 1;
      }
      await onUpdate?.(current, payload);
      if (isTerminalAnchorStatus(current.status)) {
        stop();
        return current;
      }
      scheduleNext();
      return current;
    } catch (error) {
      if (stopped) return null;
      if (error?.code === "AUTH_REQUIRED") {
        stop();
        onAuthRequired?.(current, error);
        return null;
      }
      unchangedPolls += 1;
      onError?.(current, error);
      scheduleNext();
      return null;
    } finally {
      inFlight = false;
    }
  }

  function handleVisibilityChange() {
    if (stopped || !running) return;
    if (isHidden()) {
      clearTimer();
    } else if (!isTerminalAnchorStatus(current.status)) {
      void pollOnce();
    }
  }

  function start() {
    if (stopped || running || isTerminalAnchorStatus(current.status)) return;
    running = true;
    documentTarget?.addEventListener?.("visibilitychange", handleVisibilityChange);
    if (!isHidden()) {
      void pollOnce();
    }
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    running = false;
    clearTimer();
    documentTarget?.removeEventListener?.("visibilitychange", handleVisibilityChange);
  }

  return {
    start,
    stop,
    pollOnce,
    isRunning: () => running && !stopped,
    currentTransfer: () => current,
    nextDelayMs,
  };
}
