import { getActiveNetworkId } from "./network";
import { API_BASE } from "./config";

/**
 * Build the network query parameter for backend calls.
 * `networkOrOptions` accepts either a network id string or an options object
 * whose `network` property carries the network id.
 */
export function networkParam(networkOrOptions) {
  if (networkOrOptions == null) return null;
  if (typeof networkOrOptions === "object" && !Array.isArray(networkOrOptions)) {
    if ("network" in networkOrOptions && networkOrOptions.network != null) {
      return networkOrOptions.network;
    }
    if ("signal" in networkOrOptions) {
      return getActiveNetworkId();
    }
    return null;
  }
  if (typeof networkOrOptions === "string") return networkOrOptions;
  return null;
}

export async function fetchNetworkInfo() {
  const res = await fetch(`${API_BASE}/api/network`);
  if (!res.ok) throw new Error("Backend network endpoint failed");
  const data = await res.json();
  if (data && typeof data === "object") data.arrivedAt = Date.now();
  return data;
}

/** Read the configured registry and the viewer's nickname from the backend. */
export async function fetchRegistryViaApi(contractId, viewerAddress, network) {
  const query = new URLSearchParams({ network });
  const res = await fetch(`${API_BASE}/api/registry?${query}`);
  const state = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(state.error || "Registry fetch failed");
  if (state.contractId !== contractId) throw new Error("Backend serves another contract");

  let builder = null;
  if (viewerAddress) {
    const builderRes = await fetch(
      `${API_BASE}/api/registry/builders/${encodeURIComponent(viewerAddress)}?${query}`
    );
    if (builderRes.status !== 404) {
      const row = await builderRes.json().catch(() => ({}));
      if (!builderRes.ok) throw new Error(row.error || "Builder fetch failed");
      builder = row.name;
    }
  }
  return {
    labName: state.labName,
    builderCount: state.builderCount,
    builder,
    paused: state.paused,
    admin: state.admin,
    pendingAdmin: state.pendingAdmin,
    archived: false,
  };
}

export async function fetchHealth() {
  const res = await fetch(`${API_BASE}/health`);
  if (!res.ok) throw new Error("Backend health check failed");
  return res.json();
}

/** Read the latest ledger sequence directly from the selected Horizon. */
export async function fetchLatestHorizonLedger(horizonUrl) {
  const base = String(horizonUrl || "").replace(/\/$/, "");
  const res = await fetch(`${base}/ledgers?order=desc&limit=1`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("Latest Horizon ledger fetch failed");
  const sequence = data?._embedded?.records?.[0]?.sequence;
  return sequence == null ? null : Number(sequence);
}

export async function fetchAccountViaApi(publicKey, network, options = {}) {
  const params = new URLSearchParams();
  if (network != null) params.set("network", network);

  const url = `${API_BASE}/api/account/${publicKey}` +
    (params.toString() ? `?${params.toString()}` : "");
  const res = options.signal
    ? await fetch(url, { signal: options.signal })
    : await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Account fetch failed");
  if (data && typeof data === "object") data.arrivedAt = Date.now();
  return data;
}

export async function fetchPaymentsViaApi(publicKey, limit = 15, cursor, networkOrOptions = {}, options = {}) {
  const network = networkParam(networkOrOptions);

  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set("cursor", cursor);
  if (network != null) params.set("network", network);

  const url = `${API_BASE}/api/payments/${publicKey}?${params.toString()}`;
  const res = options.signal
    ? await fetch(url, { signal: options.signal })
    : await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Payments fetch failed");
  return { records: data.records || [], nextCursor: data.nextCursor ?? null };
}

/** How long the custom network form waits for a Horizon root before refusing. */
export const HORIZON_ROOT_TIMEOUT_MS = 5000;

/**
 * Whether a JSON body looks like a Horizon root (`GET /`).
 *
 * Horizon's root names its own version, the network passphrase it serves and
 * the links to its resources. A body without all three is something else, for
 * example a Soroban RPC endpoint, a web page or another API.
 */
export function looksLikeHorizonRoot(body) {
  return Boolean(
    body &&
      typeof body === "object" &&
      typeof body.horizon_version === "string" &&
      body.horizon_version.trim() &&
      typeof body.network_passphrase === "string" &&
      body.network_passphrase.trim() &&
      body._links &&
      typeof body._links === "object"
  );
}

/**
 * Request a Horizon root and confirm it is one, before a custom network is saved.
 *
 * Only an HTTPS URL is requested. A redirect that lands on plain HTTP, an
 * error status, a body that is not a Horizon root, and no answer within
 * `timeoutMs` are each refused with their own message. Nothing is stored here.
 *
 * @param {string} horizonUrl The HTTPS Horizon URL the form will save.
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<object>} The Horizon root body.
 * @throws {Error} Why the URL was refused.
 */
export async function fetchHorizonRoot(horizonUrl, { timeoutMs = HORIZON_ROOT_TIMEOUT_MS } = {}) {
  let url;
  try {
    url = new URL(String(horizonUrl || "").trim());
  } catch {
    throw new Error("Horizon URL must be a valid HTTPS URL.");
  }
  if (url.protocol !== "https:") throw new Error("Horizon URL must use HTTPS.");

  let res;
  try {
    res = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new Error(
        `Horizon did not answer within ${timeoutMs / 1000} seconds. Nothing was saved.`,
        { cause: error }
      );
    }
    throw new Error(`Could not reach Horizon at ${url.origin}. Nothing was saved.`, {
      cause: error,
    });
  }

  // fetch follows redirects; the final URL says where the answer came from.
  if (res.url && new URL(res.url).protocol !== "https:") {
    throw new Error("Horizon redirected to a non-HTTPS URL. Nothing was saved.");
  }
  if (!res.ok) {
    throw new Error(`Horizon root answered ${res.status}. Nothing was saved.`);
  }

  const body = await res.json().catch(() => null);
  if (!looksLikeHorizonRoot(body)) {
    throw new Error("That URL did not answer like a Horizon server. Nothing was saved.");
  }
  return body;
}

/**
 * Submit a signed transaction envelope XDR through the backend's idempotent
 * `POST /api/transactions` endpoint.
 *
 * Distinguishes transport failures before the backend accepts the request
 * (`error.backendUnreachable = true`, safe to fall back to direct submission)
 * from any HTTP response returned by the backend (never fall back blindly,
 * because the backend may have accepted or rejected the envelope).
 *
 * @param {object} params
 * @param {string} params.xdr Base64 signed envelope XDR.
 * @param {string} [params.network] Network id (`TESTNET` or `FUTURENET`).
 * @param {string} [params.idempotencyKey] Optional Idempotency-Key header.
 * @param {typeof fetch} [params.fetchFn] Injectable fetch implementation.
 * @param {AbortSignal} [params.signal] Optional abort signal.
 * @returns {Promise<{ status: number, record: object, pending: boolean }>}
 */
export async function submitTransactionViaApi({
  xdr,
  network = getActiveNetworkId(),
  idempotencyKey,
  fetchFn = globalThis.fetch,
  signal,
} = {}) {
  if (typeof fetchFn !== "function") {
    const err = new Error("Backend submission transport is unavailable.");
    err.backendUnreachable = true;
    throw err;
  }

  const headers = { "Content-Type": "application/json" };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  let res;
  try {
    res = await fetchFn(`${API_BASE}/api/transactions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ xdr, network }),
      ...(signal ? { signal } : {}),
    });
  } catch (cause) {
    // Network / connection failure before the backend accepted the request.
    const err = new Error("Backend submission route is unreachable.", { cause });
    err.backendUnreachable = cause?.name !== "AbortError";
    throw err;
  }

  const data = await res.json().catch(() => ({}));

  if (res.status === 200 || res.status === 202) {
    return {
      status: res.status,
      record: data,
      pending: res.status === 202 || data?.state === "pending",
    };
  }

  const errObj = data?.error && typeof data.error === "object" ? data.error : null;
  const message =
    errObj?.message ||
    (typeof data?.error === "string" ? data.error : null) ||
    `Backend transaction submission failed (${res.status}).`;

  const err = new Error(message);
  err.backendUnreachable = false;
  err.status = res.status;
  err.code = errObj?.code || "BACKEND_SUBMIT_ERROR";
  if (errObj?.resultCodes) err.resultCodes = errObj.resultCodes;
  if (data?.transaction) err.transaction = data.transaction;
  throw err;
}

/**
 * Poll a stored transaction record from `GET /api/transactions/:hash`.
 *
 * @param {string} hash 64-character hex transaction hash.
 * @param {object} [options]
 * @param {string} [options.network]
 * @param {typeof fetch} [options.fetchFn]
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<{ status: number, record: object, pending: boolean }>}
 */
export async function fetchTransactionStatusViaApi(
  hash,
  { network = getActiveNetworkId(), fetchFn = globalThis.fetch, signal } = {}
) {
  const params = new URLSearchParams();
  if (network != null) params.set("network", network);
  const query = params.toString();
  const url = `${API_BASE}/api/transactions/${encodeURIComponent(hash)}${query ? `?${query}` : ""}`;

  const res = await fetchFn(url, signal ? { signal } : undefined);
  const data = await res.json().catch(() => ({}));

  if (res.status === 200 || res.status === 202) {
    return {
      status: res.status,
      record: data,
      pending: res.status === 202 || data?.state === "pending",
    };
  }

  const errObj = data?.error && typeof data.error === "object" ? data.error : null;
  const err = new Error(errObj?.message || `Transaction status lookup failed (${res.status}).`);
  err.status = res.status;
  err.code = errObj?.code || "TRANSACTION_STATUS_ERROR";
  throw err;
}
