import * as StellarSdk from "@stellar/stellar-sdk";

/**
 * Normalize and validate a Stellar account address before it is used as a
 * `get_builder` argument, so an RPC round trip is never spent on an address
 * that cannot be registered.
 *
 * @param {string} address
 * @returns {string} the trimmed G… address
 */
export function normalizeBuilderAddress(address) {
  const text = String(address ?? "").trim();
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(text)) {
    throw new Error("Address must be a valid Stellar public key (G…).");
  }
  return text;
}

/**
 * Decode the `Option<String>` returned by `get_builder`. A Soroban Option
 * arrives as an empty vec (None) or a one-element vec (Some); an already
 * unwrapped string is accepted too.
 *
 * @param {unknown} option
 * @returns {string|null} the registered name, or null when unregistered
 */
export function decodeBuilderName(option) {
  if (option === null || option === undefined) return null;
  const native = StellarSdk.scValToNative(option);
  const name = Array.isArray(native) ? native[0] : native;
  return typeof name === "string" && name.trim() !== "" ? name : null;
}

/**
 * Decode `endorsement_counts` into received/given totals.
 *
 * The contract returns a struct; tests may also pass an already-native
 * object, a two-element array, or a Soroban ScVal.
 *
 * @param {unknown} value
 * @returns {{ received: number, given: number }}
 */
export function decodeEndorsementCounts(value) {
  if (value === null || value === undefined) {
    return { received: 0, given: 0 };
  }

  let native = value;
  if (typeof value === "object" && typeof value.switch === "function") {
    native = StellarSdk.scValToNative(value);
  }

  if (Array.isArray(native)) {
    return {
      received: Number(native[0] ?? 0) || 0,
      given: Number(native[1] ?? 0) || 0,
    };
  }

  if (native && typeof native === "object") {
    return {
      received: Number(native.received ?? 0) || 0,
      given: Number(native.given ?? 0) || 0,
    };
  }

  return { received: 0, given: 0 };
}

/**
 * Shape the lookup result for the panel: a registered builder shows its stored
 * name, an unregistered address shows a clear message instead of a blank name.
 *
 * @param {string} address
 * @param {string|null} name
 * @param {{ received?: number, given?: number }} [counts]
 * @param {boolean} [hasEndorsed]
 * @returns {{ address: string, name: string|null, registered: boolean, label: string, received: number, given: number, hasEndorsed: boolean }}
 */
export function describeBuilderLookup(address, name, counts = {}, hasEndorsed = false) {
  const registered = typeof name === "string" && name.trim() !== "";
  const decoded = decodeEndorsementCounts(counts);
  return {
    address,
    name: registered ? name : null,
    registered,
    label: registered ? name : "Not registered",
    received: decoded.received,
    given: decoded.given,
    hasEndorsed: Boolean(hasEndorsed),
  };
}

/**
 * Look up one builder through an injected `simulate` function, so the same
 * rules run against Soroban RPC in the app and against fixtures in tests.
 *
 * @param {(address: string) => Promise<unknown>} simulate runs get_builder
 * @param {string} address
 */
export async function lookupRegisteredBuilder(simulate, address) {
  const normalized = normalizeBuilderAddress(address);
  const option = await simulate(normalized);
  return describeBuilderLookup(normalized, decodeBuilderName(option));
}

/**
 * Whether a connected wallet may endorse or revoke from the lookup panel.
 *
 * Both the viewer and the looked-up builder must be registered, and a
 * builder cannot endorse themselves.
 *
 * @param {string|null} viewerAddress
 * @param {boolean} viewerRegistered
 * @param {{ address: string, registered: boolean }|null} lookup
 */
export function canEndorseFromLookup(viewerAddress, viewerRegistered, lookup) {
  if (!viewerAddress || !viewerRegistered || !lookup?.registered) return false;
  return viewerAddress !== lookup.address;
}
