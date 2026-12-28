import { requireApiBase } from "./config.js";

export const VERIFICATION_LABELS = Object.freeze({
  verified: "✓ Verified",
  mismatched: "✗ Mismatched",
  no_home_domain: "— No home domain",
  fetch_failed: "✗ Fetch failed",
  not_applicable: "— Not applicable",
});

export const VERIFICATION_TITLES = Object.freeze({
  verified: "The account's home domain stellar.toml ACCOUNTS list includes this address.",
  mismatched: "The account's home domain stellar.toml was read, but ACCOUNTS does not list this address.",
  no_home_domain: "The account has no home_domain set. Set one with setOptions.",
  fetch_failed: "Could not fetch or parse the account's home domain stellar.toml.",
  not_applicable: "Contract accounts cannot set an on-chain home_domain.",
});

export function verificationLabel(status) {
  return VERIFICATION_LABELS[status] || "✗ Unknown";
}

export function verificationTitle(verification) {
  if (!verification) return "No verification result yet.";
  const status = verification.status;
  const parts = [VERIFICATION_TITLES[status] || "Could not verify this builder."];
  if (verification.homeDomain) parts.push(`Home domain: ${verification.homeDomain}`);
  if (verification.checkedAt) parts.push(`Checked: ${verification.checkedAt}`);
  if (verification.error) parts.push(`Detail: ${verification.error}`);
  return parts.join(" ");
}

/** Fetch the verification result for one builder address. */
export async function fetchBuilderVerification(address, {
  network,
  apiBase = requireApiBase(),
  fetchFn = fetch,
} = {}) {
  const query = new URLSearchParams({ builderAddress: address });
  if (network) query.set("network", network);
  const response = await fetchFn(`${apiBase}/api/verification?${query}`);
  if (!response.ok) {
    let detail = `Verification API returned ${response.status}`;
    try {
      const body = await response.json();
      if (typeof body?.error === "string") detail = body.error;
      else if (typeof body?.error?.message === "string") detail = body.error.message;
    } catch {
      // Keep the status message.
    }
    throw new Error(detail);
  }
  return response.json();
}

/** Fetch verification results for a page of builders in one call. */
export async function fetchDirectoryVerification(addresses, {
  network,
  apiBase = requireApiBase(),
  fetchFn = fetch,
} = {}) {
  if (!Array.isArray(addresses) || addresses.length === 0) {
    return { entries: [], total: 0 };
  }
  const query = new URLSearchParams({ addresses: addresses.join(",") });
  if (network) query.set("network", network);
  const response = await fetchFn(`${apiBase}/api/verification/directory?${query}`);
  if (!response.ok) {
    throw new Error(`Verification directory API returned ${response.status}`);
  }
  return response.json();
}
