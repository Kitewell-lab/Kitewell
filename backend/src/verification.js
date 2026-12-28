import * as StellarSdk from "@stellar/stellar-sdk";
import {
  GuardedFetchError,
  assertPublicHttpsUrl,
  guardedFetch,
  normalizeHost,
} from "./guardedFetch.js";

const SUCCESS_TTL_MS = 5 * 60 * 1000;
const FAILURE_TTL_MS = 30 * 1000;
const MAX_TOML_BYTES = 64 * 1024;

export const VERIFICATION_STATUS = Object.freeze({
  VERIFIED: "verified",
  MISMATCHED: "mismatched",
  NO_HOME_DOMAIN: "no_home_domain",
  FETCH_FAILED: "fetch_failed",
  NOT_APPLICABLE: "not_applicable",
});

/** True for a builder address the registry accepts (G… or C…). */
export function isVerificationAddress(address) {
  return (
    typeof address === "string" &&
    (StellarSdk.StrKey.isValidEd25519PublicKey(address) ||
      StellarSdk.StrKey.isValidContract(address))
  );
}

/** Normalize an ACCOUNTS entry (trimmed, muxed M… mapped to its base G…). */
export function normalizeAccountEntry(entry) {
  const value = typeof entry === "string" ? entry.trim() : "";
  if (!value) return null;
  if (StellarSdk.StrKey.isValidEd25519PublicKey(value)) return value;
  if (StellarSdk.StrKey.isValidMed25519PublicKey(value)) {
    try {
      const raw = StellarSdk.StrKey.decodeMed25519PublicKey(value);
      return StellarSdk.StrKey.encodeEd25519PublicKey(raw.subarray(0, 32));
    } catch {
      return null;
    }
  }
  return null;
}

/** Remove a TOML comment, ignoring # inside a quoted string. */
function stripComment(line) {
  let quote = null;
  let escaped = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (quote) {
      if (quote === '"' && escaped) {
        escaped = false;
        continue;
      }
      if (quote === '"' && character === "\\") {
        escaped = true;
        continue;
      }
      if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character === "#") return line.slice(0, index);
  }
  return line;
}

function bracketBalance(text) {
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (const character of text) {
    if (quote) {
      if (quote === '"' && escaped) {
        escaped = false;
        continue;
      }
      if (quote === '"' && character === "\\") {
        escaped = true;
        continue;
      }
      if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character === "[") depth += 1;
    else if (character === "]") depth -= 1;
  }
  return depth;
}

function parseStringArray(text) {
  const value = text.trim();
  if (!value.startsWith("[") || !value.endsWith("]")) {
    throw new Error("ACCOUNTS must be an array of strings.");
  }
  const inner = value.slice(1, -1);
  const entries = [];
  let index = 0;
  // Commas are consumed by the loop so trailing commas stay valid.
  const skipSpaceOnly = () => {
    while (index < inner.length && /\s/.test(inner[index])) index += 1;
  };
  for (;;) {
    skipSpaceOnly();
    if (index >= inner.length) break;
    const quote = inner[index];
    if (quote !== '"' && quote !== "'") {
      throw new Error("ACCOUNTS entries must be strings.");
    }
    index += 1;
    let result = "";
    let closed = false;
    while (index < inner.length) {
      const character = inner[index];
      if (quote === '"' && character === "\\") {
        const next = inner[index + 1];
        if (next === undefined) throw new Error("ACCOUNTS has an unfinished escape.");
        if (next === "n") result += "\n";
        else if (next === "t") result += "\t";
        else result += next;
        index += 2;
        continue;
      }
      if (character === quote) {
        index += 1;
        closed = true;
        break;
      }
      result += character;
      index += 1;
    }
    if (!closed) throw new Error("ACCOUNTS has an unclosed string.");
    entries.push(result);
    skipSpaceOnly();
    if (index >= inner.length) break;
    if (inner[index] !== ",") {
      throw new Error("ACCOUNTS entries must be separated by commas.");
    }
    index += 1;
  }
  return entries;
}

/**
 * Read the top-level ACCOUNTS array from a stellar.toml body.
 *
 * Only a top-level ACCOUNTS assignment is read. account_id keys inside
 * [[CURRENCIES]] or any other table are ignored.
 */
export function parseAccountsToml(text) {
  if (typeof text !== "string") {
    throw new Error("stellar.toml body must be text.");
  }
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  let inTable = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = stripComment(lines[index]).trim();
    if (!line) continue;
    if (line.startsWith("[")) {
      inTable = true;
      continue;
    }
    if (inTable) continue;
    const match = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    if (match[1].toUpperCase() !== "ACCOUNTS") continue;
    let statement = match[2];
    while (bracketBalance(statement) > 0 && index + 1 < lines.length) {
      index += 1;
      statement += ` ${stripComment(lines[index]).trim()}`;
    }
    if (bracketBalance(statement) !== 0) {
      throw new Error("ACCOUNTS array is not closed.");
    }
    return parseStringArray(statement);
  }
  return null;
}

function accountHomeDomain(account) {
  const raw = account?.home_domain ?? account?.homeDomain ?? null;
  if (typeof raw !== "string" || !raw.trim()) return null;
  return raw.trim();
}

/**
 * Create the builder home-domain verification service.
 *
 * The home domain always comes from the account's on-ledger home_domain.
 * Results are cached by network + address + resolved home domain, so a changed
 * domain never reuses an old result and a caller cannot inject a domain.
 */
export function createVerificationService({
  horizonFor,
  fetchFn = globalThis.fetch,
  resolveHost,
  timeoutMs = 5_000,
  maxBytes = MAX_TOML_BYTES,
  now = () => Date.now(),
} = {}) {
  const cache = new Map();

  function cacheKey(network, address, homeDomain) {
    return `${network}:${address}:${homeDomain}`;
  }

  function readCache(key) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= now()) {
      cache.delete(key);
      return null;
    }
    return entry.value;
  }

  function writeCache(key, value) {
    const ttl =
      value.status === VERIFICATION_STATUS.VERIFIED ||
      value.status === VERIFICATION_STATUS.MISMATCHED
        ? SUCCESS_TTL_MS
        : FAILURE_TTL_MS;
    if (cache.size >= 1000) cache.delete(cache.keys().next().value);
    cache.set(key, { value, expiresAt: now() + ttl });
  }

  async function verify({ address, network, horizon }) {
    const checkedAt = new Date(now()).toISOString();
    const base = { builderAddress: address, address, network, checkedAt };
    if (StellarSdk.StrKey.isValidContract(address)) {
      return { ...base, status: VERIFICATION_STATUS.NOT_APPLICABLE };
    }
    if (!StellarSdk.StrKey.isValidEd25519PublicKey(address)) {
      throw new Error("builderAddress must be a valid Stellar address.");
    }
    const loader = horizon ?? horizonFor?.(network);
    if (!loader?.loadAccount) {
      return {
        ...base,
        status: VERIFICATION_STATUS.FETCH_FAILED,
        error: "Horizon account lookup is unavailable.",
      };
    }
    let account;
    try {
      account = await loader.loadAccount(address);
    } catch (error) {
      return {
        ...base,
        status: VERIFICATION_STATUS.FETCH_FAILED,
        error: error?.message || "Could not load the account.",
      };
    }
    const homeDomain = accountHomeDomain(account);
    if (!homeDomain) {
      return { ...base, status: VERIFICATION_STATUS.NO_HOME_DOMAIN };
    }
    let normalizedDomain;
    try {
      normalizedDomain = normalizeHost(homeDomain);
    } catch (error) {
      return {
        ...base,
        homeDomain,
        status: VERIFICATION_STATUS.FETCH_FAILED,
        error: error?.message || "Invalid home_domain on the account.",
      };
    }
    const key = cacheKey(network || "", address, normalizedDomain);
    const hit = readCache(key);
    if (hit) return { ...hit, cached: true, checkedAt: hit.checkedAt };
    const url = `https://${normalizedDomain}/.well-known/stellar.toml`;
    let result;
    try {
      const response = await guardedFetch(url, {
        fetchFn,
        resolveHost,
        timeoutMs,
        maxBytes,
        headers: { Accept: "text/plain" },
      });
      if (!response.ok) {
        result = {
          ...base,
          homeDomain: normalizedDomain,
          status: VERIFICATION_STATUS.FETCH_FAILED,
          error: `HTTP ${response.status}`,
        };
      } else {
        let accounts;
        try {
          accounts = parseAccountsToml(response.text);
        } catch (error) {
          result = {
            ...base,
            homeDomain: normalizedDomain,
            status: VERIFICATION_STATUS.FETCH_FAILED,
            error: error?.message || "Invalid stellar.toml",
          };
        }
        if (!result) {
          if (!accounts) {
            result = {
              ...base,
              homeDomain: normalizedDomain,
              status: VERIFICATION_STATUS.MISMATCHED,
              accounts: [],
            };
          } else {
            const normalized = accounts
              .map(normalizeAccountEntry)
              .filter(Boolean);
            const found = normalized.includes(address);
            result = {
              ...base,
              homeDomain: normalizedDomain,
              status: found
                ? VERIFICATION_STATUS.VERIFIED
                : VERIFICATION_STATUS.MISMATCHED,
              accounts: normalized,
            };
          }
        }
      }
    } catch (error) {
      result = {
        ...base,
        homeDomain: normalizedDomain,
        status: VERIFICATION_STATUS.FETCH_FAILED,
        error:
          error instanceof GuardedFetchError
            ? error.message
            : error?.message || "Could not fetch stellar.toml.",
        code: error instanceof GuardedFetchError ? error.code : undefined,
      };
    }
    writeCache(key, result);
    return result;
  }

  return { verify, parseAccountsToml, cache };
}

/** Validate a builder URL before a webhook subscription accepts it. */
export async function validateTargetUrl(urlString, options = {}) {
  const { url } = await assertPublicHttpsUrl(urlString, options);
  return url.toString();
}
