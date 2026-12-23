import { getActiveNetworkId } from "./network";
import { API_BASE } from "./config";
import {
  connectivityMonitor,
  createOfflineError,
} from "./connectivity";

function makeHttpError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function guardedFetch(url, init) {
  try {
    const res = init ? await fetch(url, init) : await fetch(url);
    connectivityMonitor.reportRequestSuccess();
    return res;
  } catch (error) {
    const classified = connectivityMonitor.reportRequestFailure(error);
    if (classified.kind === "offline") {
      throw createOfflineError(classified.message, { cause: error });
    }
    throw error;
  }
}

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
  const res = await guardedFetch(`${API_BASE}/api/network`);
  if (!res.ok) {
    const err = makeHttpError("Backend network endpoint failed", res.status);
    connectivityMonitor.reportRequestFailure(err);
    throw err;
  }
  const data = await res.json();
  if (data && typeof data === "object") data.arrivedAt = Date.now();
  return data;
}

/** Read the configured registry and the viewer's nickname from the backend. */
export async function fetchRegistryViaApi(contractId, viewerAddress, network) {
  const query = new URLSearchParams({ network });
  const res = await guardedFetch(`${API_BASE}/api/registry?${query}`);
  const state = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = makeHttpError(state.error || "Registry fetch failed", res.status);
    connectivityMonitor.reportRequestFailure(err);
    throw err;
  }
  if (state.contractId !== contractId) throw new Error("Backend serves another contract");

  let builder = null;
  if (viewerAddress) {
    const builderRes = await guardedFetch(
      `${API_BASE}/api/registry/builders/${encodeURIComponent(viewerAddress)}?${query}`
    );
    if (builderRes.status !== 404) {
      const row = await builderRes.json().catch(() => ({}));
      if (!builderRes.ok) {
        const err = makeHttpError(row.error || "Builder fetch failed", builderRes.status);
        connectivityMonitor.reportRequestFailure(err);
        throw err;
      }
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
  const res = await guardedFetch(`${API_BASE}/health`);
  if (!res.ok) {
    const err = makeHttpError("Backend health check failed", res.status);
    connectivityMonitor.reportRequestFailure(err);
    throw err;
  }
  return res.json();
}

/** Read the latest ledger sequence directly from the selected Horizon. */
export async function fetchLatestHorizonLedger(horizonUrl) {
  const base = String(horizonUrl || "").replace(/\/$/, "");
  const res = await guardedFetch(`${base}/ledgers?order=desc&limit=1`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = makeHttpError("Latest Horizon ledger fetch failed", res.status);
    connectivityMonitor.reportRequestFailure(err);
    throw err;
  }
  const sequence = data?._embedded?.records?.[0]?.sequence;
  return sequence == null ? null : Number(sequence);
}

export async function fetchAccountViaApi(publicKey, network, options = {}) {
  const params = new URLSearchParams();
  if (network != null) params.set("network", network);

  const url = `${API_BASE}/api/account/${publicKey}` +
    (params.toString() ? `?${params.toString()}` : "");
  const res = options.signal
    ? await guardedFetch(url, { signal: options.signal })
    : await guardedFetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = makeHttpError(data.error || "Account fetch failed", res.status);
    connectivityMonitor.reportRequestFailure(err);
    throw err;
  }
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
    ? await guardedFetch(url, { signal: options.signal })
    : await guardedFetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = makeHttpError(data.error || "Payments fetch failed", res.status);
    connectivityMonitor.reportRequestFailure(err);
    throw err;
  }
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
