/**
 * App-wide connectivity monitoring, failed-request classification, and
 * single-flight reconnect coordination.
 *
 * Separates genuine offline / transport failures from upstream Horizon,
 * Soroban RPC, or backend HTTP errors so notices and retry UX stay accurate.
 */

export const OFFLINE_ERROR_NAME = "OfflineError";

export const OFFLINE_NOTICE_MESSAGE =
  "You are offline. Showing cached data where available; network requests are paused.";

const NETWORK_ERROR_PATTERNS = [
  /failed to fetch/i,
  /networkerror/i,
  /network request failed/i,
  /load failed/i,
  /fetch failed/i,
  /err_internet_disconnected/i,
  /err_network/i,
  /err_name_not_resolved/i,
  /err_connection_refused/i,
  /internet connection appears to be offline/i,
  /the network connection was lost/i,
  /econnrefused/i,
  /enotfound/i,
  /enetunreach/i,
];

/**
 * Create a tagged offline Error so callers can distinguish connectivity loss
 * from upstream HTTP/server failures.
 *
 * @param {string} [message]
 * @param {{ cause?: unknown }} [options]
 * @returns {Error}
 */
export function createOfflineError(
  message = "You appear to be offline. Reconnect to reach the network.",
  options
) {
  const error = options?.cause
    ? new Error(message, { cause: options.cause })
    : new Error(message);
  error.name = OFFLINE_ERROR_NAME;
  error.isOffline = true;
  error.kind = "offline";
  return error;
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
export function isOfflineError(error) {
  return Boolean(
    error &&
      typeof error === "object" &&
      (error.isOffline === true ||
        error.name === OFFLINE_ERROR_NAME ||
        error.kind === "offline")
  );
}

function readHttpStatus(error) {
  const candidates = [
    error?.status,
    error?.statusCode,
    error?.response?.status,
    error?.data?.status,
  ];
  for (const candidate of candidates) {
    const num = Number(candidate);
    if (Number.isInteger(num) && num >= 100 && num <= 599) return num;
  }
  return null;
}

function readOnlineFlag(explicitOnline) {
  if (typeof explicitOnline === "boolean") return explicitOnline;
  try {
    if (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean") {
      return navigator.onLine;
    }
  } catch {
    /* ignore restricted navigator access */
  }
  return true;
}

/**
 * Classify a failed network/API/Horizon/RPC request.
 *
 * Returns one of:
 * - `"aborted"`: request cancelled via AbortSignal
 * - `"offline"`: browser offline or transport-level network failure (no HTTP status)
 * - `"rate_limit"`: HTTP 429 / Horizon slowdown
 * - `"not_found"`: HTTP 404 (e.g. unfunded account or unknown tx)
 * - `"upstream_error"`: HTTP 4xx/5xx, timeout while online, or invalid upstream payload
 *
 * @param {unknown} error
 * @param {{ online?: boolean }} [options]
 * @returns {{ kind: "aborted"|"offline"|"rate_limit"|"not_found"|"upstream_error", status: number|null, retryable: boolean, message: string }}
 */
export function classifyRequestError(error, options = {}) {
  const online = readOnlineFlag(options.online);
  const name = String(error?.name || "");
  const code = String(error?.code || "");
  const message = String(error?.message || error || "").trim();
  const status = readHttpStatus(error);

  if (name === "AbortError") {
    return { kind: "aborted", status: null, retryable: false, message: message || "Aborted" };
  }

  if (isOfflineError(error)) {
    return {
      kind: "offline",
      status: null,
      retryable: true,
      message: message || OFFLINE_NOTICE_MESSAGE,
    };
  }

  // If the server actually returned an HTTP status, we are talking to an upstream
  // (or local proxy), NOT offline.
  if (status === 429 || /too many requests|asked the lab to slow down/i.test(message)) {
    return {
      kind: "rate_limit",
      status: status ?? 429,
      retryable: true,
      message: message || "The network asked the lab to slow down.",
    };
  }

  if (status === 404 || name === "NotFoundError") {
    return {
      kind: "not_found",
      status: status ?? 404,
      retryable: false,
      message: message || "Resource not found.",
    };
  }

  if (status !== null) {
    return {
      kind: "upstream_error",
      status,
      retryable: status >= 500 || status === 408,
      message: message || `Upstream server answered ${status}.`,
    };
  }

  if (name === "TimeoutError") {
    if (!online) {
      return {
        kind: "offline",
        status: null,
        retryable: true,
        message: OFFLINE_NOTICE_MESSAGE,
      };
    }
    return {
      kind: "upstream_error",
      status: null,
      retryable: true,
      message: message || "Upstream request timed out.",
    };
  }

  const looksLikeTransportFailure =
    !online ||
    code === "ERR_NETWORK" ||
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "ERR_INTERNET_DISCONNECTED" ||
    NETWORK_ERROR_PATTERNS.some((pattern) => pattern.test(message)) ||
    (error instanceof TypeError && !message);

  if (looksLikeTransportFailure) {
    return {
      kind: "offline",
      status: null,
      retryable: true,
      message: online
        ? "Could not reach the network. Check your connection and try again."
        : OFFLINE_NOTICE_MESSAGE,
    };
  }

  return {
    kind: "upstream_error",
    status: null,
    retryable: false,
    message: message || "Upstream request failed.",
  };
}

/**
 * Format a clear user-facing notice that distinguishes offline connectivity
 * from upstream service errors.
 *
 * @param {unknown} error
 * @param {{ online?: boolean, fallback?: string }} [options]
 * @returns {{ kind: string, tone: "info"|"error", message: string }}
 */
export function describeRequestNotice(
  error,
  { online, fallback = "Request failed." } = {}
) {
  const classified = classifyRequestError(error, { online });
  if (classified.kind === "offline") {
    return {
      kind: "offline",
      tone: "info",
      message: OFFLINE_NOTICE_MESSAGE,
    };
  }
  if (classified.kind === "rate_limit") {
    return {
      kind: "rate_limit",
      tone: "info",
      message: classified.message,
    };
  }
  const detail = classified.message || fallback;
  return {
    kind: classified.kind,
    tone: "error",
    message: detail,
  };
}

/**
 * Create an app-wide connectivity state store backed by browser online/offline
 * events and classified request outcomes.
 *
 * @param {{ navigatorObj?: Navigator, windowObj?: Window, now?: () => number }} [options]
 */
export function createConnectivityMonitor({
  navigatorObj = typeof navigator !== "undefined" ? navigator : undefined,
  windowObj = typeof window !== "undefined" ? window : undefined,
  now = () => Date.now(),
} = {}) {
  const readNavigatorOnline = () => {
    try {
      return typeof navigatorObj?.onLine === "boolean"
        ? navigatorObj.onLine
        : true;
    } catch {
      return true;
    }
  };

  let state = {
    online: readNavigatorOnline(),
    reconciling: false,
    status: readNavigatorOnline() ? "online" : "offline",
    reason: readNavigatorOnline() ? null : "browser-offline",
    lastChangedAt: null,
    lastOnlineAt: readNavigatorOnline() ? now() : null,
    lastOfflineAt: readNavigatorOnline() ? null : now(),
    lastErrorKind: null,
    failedRequestCount: 0,
  };

  const listeners = new Set();

  const emit = () => {
    for (const listener of listeners) {
      listener(state);
    }
  };

  const updateState = (patch) => {
    const nextOnline = patch.online ?? state.online;
    const nextReconciling = nextOnline ? (patch.reconciling ?? state.reconciling) : false;
    const nextStatus = !nextOnline
      ? "offline"
      : nextReconciling
        ? "reconnecting"
        : "online";

    const changed =
      nextOnline !== state.online ||
      nextReconciling !== state.reconciling ||
      nextStatus !== state.status ||
      (patch.reason !== undefined && patch.reason !== state.reason) ||
      (patch.lastErrorKind !== undefined && patch.lastErrorKind !== state.lastErrorKind) ||
      (patch.failedRequestCount !== undefined && patch.failedRequestCount !== state.failedRequestCount);

    if (!changed) return;

    state = {
      ...state,
      ...patch,
      online: nextOnline,
      reconciling: nextReconciling,
      status: nextStatus,
    };
    emit();
  };

  const handleBrowserOffline = () => {
    const ts = now();
    updateState({
      online: false,
      reconciling: false,
      reason: "browser-offline",
      lastChangedAt: ts,
      lastOfflineAt: ts,
      lastErrorKind: "offline",
    });
  };

  const handleBrowserOnline = () => {
    const ts = now();
    updateState({
      online: true,
      reason: null,
      lastChangedAt: ts,
      lastOnlineAt: ts,
      lastErrorKind: null,
      failedRequestCount: 0,
    });
  };

  windowObj?.addEventListener?.("offline", handleBrowserOffline);
  windowObj?.addEventListener?.("online", handleBrowserOnline);

  return {
    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /**
     * Report a failed fetch/Horizon/RPC request. Only genuine offline/transport
     * failures transition the app into the offline state; upstream 4xx/5xx or
     * 429 responses leave connectivity online and record `lastErrorKind`.
     */
    reportRequestFailure(error) {
      const classified = classifyRequestError(error, {
        online: readNavigatorOnline(),
      });
      if (classified.kind === "aborted") return classified;

      if (classified.kind === "offline") {
        const ts = now();
        updateState({
          online: false,
          reconciling: false,
          reason: readNavigatorOnline() ? "network-unreachable" : "browser-offline",
          lastChangedAt: state.online ? ts : state.lastChangedAt ?? ts,
          lastOfflineAt: ts,
          lastErrorKind: "offline",
          failedRequestCount: state.failedRequestCount + 1,
        });
      } else {
        updateState({
          lastErrorKind: classified.kind,
        });
      }
      return classified;
    },

    /** Report a successful network response. */
    reportRequestSuccess() {
      const ts = now();
      if (!state.online) {
        updateState({
          online: true,
          reason: null,
          lastChangedAt: ts,
          lastOnlineAt: ts,
          lastErrorKind: null,
          failedRequestCount: 0,
        });
      } else if (state.lastErrorKind || state.failedRequestCount > 0) {
        updateState({
          lastOnlineAt: ts,
          lastErrorKind: null,
          failedRequestCount: 0,
        });
      }
    },

    setReconciling(reconciling) {
      updateState({ reconciling: Boolean(reconciling) });
    },

    /** Test helper to reset internal state cleanly. */
    reset(online = readNavigatorOnline()) {
      const ts = now();
      state = {
        online: Boolean(online),
        reconciling: false,
        status: online ? "online" : "offline",
        reason: online ? null : "browser-offline",
        lastChangedAt: ts,
        lastOnlineAt: online ? ts : null,
        lastOfflineAt: online ? null : ts,
        lastErrorKind: null,
        failedRequestCount: 0,
      };
      emit();
    },

    dispose() {
      windowObj?.removeEventListener?.("offline", handleBrowserOffline);
      windowObj?.removeEventListener?.("online", handleBrowserOnline);
      listeners.clear();
    },
  };
}

/**
 * Single-flight reconnect coordinator.
 *
 * Guarantees that reconnecting triggers ONE data refresh and reconciles pending
 * submissions before actions are re-enabled, even if multiple online events or
 * triggers fire closely together.
 *
 * @param {{
 *   runRefresh: () => Promise<void>,
 *   reconcilePending: () => Promise<unknown>,
 *   onReconcilingChange?: (reconciling: boolean) => void
 * }} options
 */
export function createReconnectCoordinator({
  runRefresh,
  reconcilePending,
  onReconcilingChange,
} = {}) {
  let inFlight = null;

  return {
    isReconciling: () => inFlight !== null,

    trigger() {
      if (inFlight) return inFlight;

      onReconcilingChange?.(true);
      inFlight = (async () => {
        let refreshError = null;
        let reconcileResult = null;
        let reconcileError = null;

        try {
          await runRefresh?.();
        } catch (error) {
          refreshError = error;
        }

        try {
          reconcileResult = await reconcilePending?.();
        } catch (error) {
          reconcileError = error;
        }

        return {
          refreshed: !refreshError,
          reconciled: !reconcileError,
          reconcileResult,
          refreshError,
          reconcileError,
        };
      })().finally(() => {
        inFlight = null;
        onReconcilingChange?.(false);
      });

      return inFlight;
    },
  };
}

export const connectivityMonitor = createConnectivityMonitor();
