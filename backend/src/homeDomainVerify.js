import net from "node:net";
import * as StellarSdk from "@stellar/stellar-sdk";
import { createCacheTtlMap } from "./cacheTtlMap.js";

/**
 * Two-way home-domain verification for Kitewell registry builders (SEP-0001).
 *
 * Checks:
 *  1. The builder's Stellar account on Horizon publishes a valid `home_domain`.
 *  2. `https://<domain>/.well-known/stellar.toml` (fetched through a guarded
 *     HTTPS-only, no-redirect, size-capped, timeout-bounded fetcher) parses as
 *     TOML and lists the builder's account in top-level `ACCOUNTS` (tolerating
 *     surrounding whitespace and muxed `M…` addresses that resolve to the same
 *     underlying `G…` account).
 *
 * Results are cached per `(network, address)` with a short TTL for verified
 * entries and a shorter TTL for failed/mismatched/absent entries.
 * Verification is strictly display-only and never renders raw TOML HTML.
 */

export const VERIFICATION_STATUSES = Object.freeze({
  VERIFIED: "verified",
  MISMATCHED: "mismatched",
  NO_HOME_DOMAIN: "no_home_domain",
  FETCH_FAILED: "fetch_failed",
  NOT_APPLICABLE: "not_applicable",
});

export const DEFAULT_SUCCESS_TTL_MS = 5 * 60_000; // 5 minutes
export const DEFAULT_FAILURE_TTL_MS = 60_000; // 60 seconds
export const DEFAULT_TOML_TIMEOUT_MS = 5_000;
export const DEFAULT_MAX_TOML_BYTES = 128 * 1024; // 128 KiB
export const DEFAULT_VERIFY_CONCURRENCY = 5;

const BLOCKED_HOSTNAMES = new Set(["localhost", "localhost.localdomain"]);
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".arpa", ".home.arpa"];
const ALLOWED_CONTENT_TYPES = [
  "text/plain",
  "application/toml",
  "text/toml",
  "application/x-toml",
  "text/x-toml",
];

const ASCII_HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const TABLE_NAME_RE = /^[A-Za-z0-9_-]+$/;

/**
 * Validate and normalize an account's `home_domain` into a canonical ASCII
 * (punycode) hostname.
 *
 * Internationalised domain names (IDNs) are returned in their ASCII punycode
 * (`xn--…`) form as `displayDomain` so look-alike homograph characters are
 * never hidden from visitors.
 *
 * @param {unknown} rawDomain
 * @returns {{ domain: string, displayDomain: string, isIdn: boolean }}
 */
export function normalizeHomeDomain(rawDomain) {
  if (typeof rawDomain !== "string") {
    throw new Error("Home domain must be a string.");
  }
  const trimmed = rawDomain.trim();
  if (!trimmed || trimmed.length > 253) {
    throw new Error("Home domain is empty or too long.");
  }
  if (/[\s/?#:@\\<>"'`\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new Error("Home domain must be a bare hostname.");
  }

  let parsed;
  try {
    parsed = new URL(`https://${trimmed}`);
  } catch {
    throw new Error("Home domain is not a valid hostname.");
  }

  if (parsed.username || parsed.password || parsed.port || parsed.pathname !== "/") {
    throw new Error("Home domain must be a bare hostname.");
  }

  const ascii = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!ascii || net.isIP(ascii) !== 0) {
    throw new Error("Home domain cannot be an IP address.");
  }
  if (
    BLOCKED_HOSTNAMES.has(ascii) ||
    BLOCKED_SUFFIXES.some((suffix) => ascii.endsWith(suffix))
  ) {
    throw new Error("Home domain points to a private or reserved host.");
  }
  if (!ASCII_HOSTNAME_RE.test(ascii)) {
    throw new Error("Home domain is not a valid public hostname.");
  }

  const labels = ascii.split(".");
  const isIdn = labels.some((label) => label.startsWith("xn--"));

  return {
    domain: ascii,
    // Always display canonical ASCII punycode for IDNs so homographs are visible.
    displayDomain: ascii,
    isIdn,
  };
}

/**
 * Extract the underlying Ed25519 `G…` account id from one `ACCOUNTS` entry.
 * Tolerates surrounding whitespace and muxed `M…` addresses.
 *
 * @param {unknown} rawEntry
 * @returns {string | null}
 */
export function extractAccountIdFromTomlEntry(rawEntry) {
  if (typeof rawEntry !== "string") return null;
  const trimmed = rawEntry.trim();
  if (!trimmed) return null;

  if (StellarSdk.StrKey.isValidEd25519PublicKey(trimmed)) {
    return trimmed;
  }

  if (StellarSdk.StrKey.isValidMed25519PublicKey(trimmed)) {
    try {
      const payload = StellarSdk.StrKey.decodeMed25519PublicKey(trimmed);
      return StellarSdk.StrKey.encodeEd25519PublicKey(payload.subarray(0, 32));
    } catch {
      return null;
    }
  }

  return null;
}

function withoutComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "#") {
      return line.slice(0, i);
    }
  }
  return line;
}

function openArrayDepth(text) {
  let depth = 0;
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "[") depth += 1;
    else if (ch === "]") depth -= 1;
  }
  return depth;
}

function skipSpace(text, start) {
  let i = start;
  while (i < text.length && /[ \t]/.test(text[i])) i += 1;
  return i;
}

function readBasicString(text, start, lineNumber) {
  let value = "";
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') return { value, index: i + 1 };
    if (ch !== "\\") {
      value += ch;
      i += 1;
      continue;
    }
    const esc = text[i + 1];
    if (esc === undefined) break;
    const simple = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", '"': '"', "\\": "\\", "/": "/" };
    if (esc === "u" || esc === "U") {
      const width = esc === "u" ? 4 : 8;
      const hex = text.slice(i + 2, i + 2 + width);
      if (hex.length !== width || /[^0-9a-fA-F]/.test(hex)) {
        throw new Error(`stellar.toml line ${lineNumber}: invalid unicode escape`);
      }
      value += String.fromCodePoint(Number.parseInt(hex, 16));
      i += 2 + width;
      continue;
    }
    if (!(esc in simple)) {
      throw new Error(`stellar.toml line ${lineNumber}: unknown escape \\${esc}`);
    }
    value += simple[esc];
    i += 2;
  }
  throw new Error(`stellar.toml line ${lineNumber}: unclosed string`);
}

function readLiteralString(text, start, lineNumber) {
  const end = text.indexOf("'", start + 1);
  if (end === -1) throw new Error(`stellar.toml line ${lineNumber}: unclosed literal string`);
  return { value: text.slice(start + 1, end), index: end + 1 };
}

function readNumber(text, start) {
  const m = /^[+-]?(?:0|[1-9](?:_?[0-9])*)(?:\.[0-9](?:_?[0-9])*)?(?:[eE][+-]?[0-9](?:_?[0-9])*)?/.exec(
    text.slice(start)
  );
  if (!m) return null;
  return { value: Number(m[0].replace(/_/g, "")), index: start + m[0].length };
}

function readArray(text, start, lineNumber) {
  const values = [];
  let i = start + 1;
  for (;;) {
    i = skipSpace(text, i);
    if (i >= text.length) throw new Error(`stellar.toml line ${lineNumber}: unclosed array`);
    if (text[i] === "]") return { value: values, index: i + 1 };
    const item = readValue(text, i, lineNumber);
    values.push(item.value);
    i = skipSpace(text, item.index);
    if (text[i] === ",") {
      i += 1;
      continue;
    }
    if (text[i] === "]") return { value: values, index: i + 1 };
    throw new Error(`stellar.toml line ${lineNumber}: expected , or ] in array`);
  }
}

function readValue(text, start, lineNumber) {
  const ch = text[start];
  if (ch === undefined) throw new Error(`stellar.toml line ${lineNumber}: missing value`);
  if (ch === '"') return readBasicString(text, start, lineNumber);
  if (ch === "'") return readLiteralString(text, start, lineNumber);
  if (ch === "[") return readArray(text, start, lineNumber);
  if (text.startsWith("true", start)) return { value: true, index: start + 4 };
  if (text.startsWith("false", start)) return { value: false, index: start + 5 };
  const num = readNumber(text, start);
  if (num) return num;
  throw new Error(`stellar.toml line ${lineNumber}: unsupported TOML value`);
}

function readKey(text, start, lineNumber) {
  const ch = text[start];
  if (ch === '"' || ch === "'") {
    const str = ch === '"'
      ? readBasicString(text, start, lineNumber)
      : readLiteralString(text, start, lineNumber);
    return { key: str.value, index: str.index };
  }
  const m = /^[A-Za-z0-9_-]+/.exec(text.slice(start));
  if (!m) throw new Error(`stellar.toml line ${lineNumber}: invalid TOML key`);
  return { key: m[0], index: start + m[0].length };
}

/**
 * Parse a `stellar.toml` body and extract the top-level `ACCOUNTS` list.
 * Rejects HTML, XML, binary data, and malformed TOML.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function parseTomlAccounts(text) {
  if (typeof text !== "string") {
    throw new Error("stellar.toml body is empty.");
  }
  if (text.includes("\u0000")) {
    throw new Error("stellar.toml contains binary data.");
  }

  const trimmedStart = text.trimStart();
  if (/^(?:<!doctype\b|<html\b|<head\b|<body\b|<script\b|<\?xml\b|\{)/i.test(trimmedStart)) {
    throw new Error("Response is not valid TOML content.");
  }

  const lines = text.split(/\r?\n/);
  let inTopLevel = true;
  let accounts = null;

  for (let offset = 0; offset < lines.length; offset += 1) {
    const lineNumber = offset + 1;
    let statement = withoutComment(lines[offset]).trim();
    if (!statement) continue;

    while (openArrayDepth(statement) > 0 && offset + 1 < lines.length) {
      offset += 1;
      statement = `${statement} ${withoutComment(lines[offset]).trim()}`;
    }

    if (openArrayDepth(statement) !== 0) {
      throw new Error(`stellar.toml line ${lineNumber}: unclosed array`);
    }

    const arrayHeader = /^\[\[([^\]]+)\]\]$/.exec(statement);
    if (arrayHeader) {
      if (!TABLE_NAME_RE.test(arrayHeader[1].trim())) {
        throw new Error(`stellar.toml line ${lineNumber}: invalid table name`);
      }
      inTopLevel = false;
      continue;
    }

    const tableHeader = /^\[([^\]]+)\]$/.exec(statement);
    if (tableHeader) {
      if (!TABLE_NAME_RE.test(tableHeader[1].trim())) {
        throw new Error(`stellar.toml line ${lineNumber}: invalid table name`);
      }
      inTopLevel = false;
      continue;
    }

    const key = readKey(statement, 0, lineNumber);
    let idx = skipSpace(statement, key.index);
    if (statement[idx] !== "=") {
      throw new Error(`stellar.toml line ${lineNumber}: expected = after key`);
    }
    idx = skipSpace(statement, idx + 1);
    const val = readValue(statement, idx, lineNumber);
    const tail = skipSpace(statement, val.index);
    if (tail !== statement.length) {
      throw new Error(`stellar.toml line ${lineNumber}: unexpected trailing text`);
    }

    if (inTopLevel && key.key === "ACCOUNTS") {
      if (!Array.isArray(val.value)) {
        throw new Error(`stellar.toml line ${lineNumber}: ACCOUNTS must be an array`);
      }
      accounts = val.value.filter((entry) => typeof entry === "string");
    }
  }

  return accounts ?? [];
}

function isAllowedTomlContentType(headerValue) {
  if (!headerValue) return true;
  const mediaType = String(headerValue).split(";")[0].trim().toLowerCase();
  if (!mediaType) return true;
  return ALLOWED_CONTENT_TYPES.includes(mediaType);
}

async function readBodyCapped(response, maxBytes) {
  const lengthHeader = response.headers?.get?.("content-length");
  if (lengthHeader != null) {
    const declared = Number(lengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`stellar.toml exceeded the ${maxBytes}-byte size limit.`);
    }
  }

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: false });
    let total = 0;
    let text = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`stellar.toml exceeded the ${maxBytes}-byte size limit.`);
        }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
      return text;
    } finally {
      reader.releaseLock?.();
    }
  }

  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new Error(`stellar.toml exceeded the ${maxBytes}-byte size limit.`);
  }
  return text;
}

/**
 * Guarded HTTPS fetcher for `https://<domain>/.well-known/stellar.toml`.
 *
 * Enforces:
 *  - HTTPS only with no redirects (`redirect: "manual"`, 3xx rejected)
 *  - Request timeout via `AbortSignal.timeout`
 *  - Maximum response body size (`maxBytes`)
 *  - Content-Type guard rejecting HTML/JSON/binary responses
 *
 * @param {string} rawDomain
 * @param {{ fetchFn?: typeof fetch, timeoutMs?: number, maxBytes?: number }} [options]
 */
export async function guardedFetchStellarToml(
  rawDomain,
  {
    fetchFn = globalThis.fetch,
    timeoutMs = DEFAULT_TOML_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_TOML_BYTES,
  } = {}
) {
  const normalized = normalizeHomeDomain(rawDomain);
  const url = `https://${normalized.domain}/.well-known/stellar.toml`;

  if (typeof fetchFn !== "function") {
    throw new Error("HTTP fetch is unavailable.");
  }

  let response;
  try {
    response = await fetchFn(url, {
      method: "GET",
      redirect: "manual",
      headers: { Accept: "text/plain, application/toml;q=0.9" },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new Error(`Timed out fetching stellar.toml after ${timeoutMs}ms.`, { cause: error });
    }
    throw new Error("Could not reach the domain's stellar.toml.", { cause: error });
  }

  if (
    response.type === "opaqueredirect" ||
    (response.status >= 300 && response.status < 400)
  ) {
    throw new Error("Domain redirected instead of serving stellar.toml directly.");
  }

  if (!response.ok) {
    throw new Error(`stellar.toml returned HTTP ${response.status}.`);
  }

  if (typeof response.url === "string" && response.url) {
    let finalUrl;
    try {
      finalUrl = new URL(response.url);
    } catch {
      throw new Error("stellar.toml response had an invalid URL.");
    }
    if (finalUrl.protocol !== "https:" || finalUrl.hostname.toLowerCase() !== normalized.domain) {
      throw new Error("stellar.toml redirected to another host or non-HTTPS URL.");
    }
  }

  const contentType = response.headers?.get?.("content-type");
  if (!isAllowedTomlContentType(contentType)) {
    throw new Error("Domain did not return TOML or plain-text content.");
  }

  const text = await readBodyCapped(response, maxBytes);
  return { url, text, ...normalized };
}

/**
 * Create a cached builder home-domain verification service.
 *
 * @param {object} options
 * @param {(network: string) => { loadAccount: (address: string) => Promise<object> }} options.serverFor
 * @param {typeof fetch} [options.fetchFn]
 * @param {number} [options.successTtlMs]
 * @param {number} [options.failureTtlMs]
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxBytes]
 * @param {() => number} [options.now]
 * @param {number} [options.concurrency]
 */
export function createHomeDomainVerifier({
  serverFor,
  fetchFn = globalThis.fetch,
  successTtlMs = DEFAULT_SUCCESS_TTL_MS,
  failureTtlMs = DEFAULT_FAILURE_TTL_MS,
  timeoutMs = DEFAULT_TOML_TIMEOUT_MS,
  maxBytes = DEFAULT_MAX_TOML_BYTES,
  now = Date.now,
  concurrency = DEFAULT_VERIFY_CONCURRENCY,
} = {}) {
  const successCache = createCacheTtlMap({ ttlMs: successTtlMs, now });
  const failureCache = createCacheTtlMap({ ttlMs: failureTtlMs, now });

  function readCached(key) {
    const ok = successCache.get(key);
    if (ok) return { ...ok, cached: true };
    const fail = failureCache.get(key);
    if (fail) return { ...fail, cached: true };
    return null;
  }

  function store(key, result, useSuccessTtl) {
    if (useSuccessTtl) {
      successCache.set(key, result);
    } else {
      failureCache.set(key, result);
    }
    return { ...result, cached: false };
  }

  async function verify(address, network = "TESTNET", { refresh = false } = {}) {
    const trimmed = String(address ?? "").trim();
    const checkedAt = new Date(now()).toISOString();
    const key = `${network}:${trimmed}`;

    if (StellarSdk.StrKey.isValidContract(trimmed)) {
      if (!refresh) {
        const hit = readCached(key);
        if (hit) return hit;
      }
      return store(
        key,
        {
          address: trimmed,
          status: VERIFICATION_STATUSES.NOT_APPLICABLE,
          domain: null,
          displayDomain: null,
          isIdn: false,
          checkedAt,
          reason: "Contract accounts cannot set a home_domain on Stellar.",
        },
        true
      );
    }

    if (!StellarSdk.StrKey.isValidEd25519PublicKey(trimmed)) {
      throw new Error("Invalid Stellar builder address.");
    }

    if (!refresh) {
      const hit = readCached(key);
      if (hit) return hit;
    }

    let account;
    try {
      account = await serverFor(network).loadAccount(trimmed);
    } catch (error) {
      const status = error?.response?.status ?? error?.status;
      if (status === 404 || error?.name === "NotFoundError") {
        return store(
          key,
          {
            address: trimmed,
            status: VERIFICATION_STATUSES.NO_HOME_DOMAIN,
            domain: null,
            displayDomain: null,
            isIdn: false,
            checkedAt,
            reason: "Account was not found on Horizon, so no home_domain is published.",
          },
          false
        );
      }
      return store(
        key,
        {
          address: trimmed,
          status: VERIFICATION_STATUSES.FETCH_FAILED,
          domain: null,
          displayDomain: null,
          isIdn: false,
          checkedAt,
          reason: "Could not read the builder account from Horizon.",
        },
        false
      );
    }

    const rawHomeDomain = account?.home_domain;
    if (typeof rawHomeDomain !== "string" || !rawHomeDomain.trim()) {
      return store(
        key,
        {
          address: trimmed,
          status: VERIFICATION_STATUSES.NO_HOME_DOMAIN,
          domain: null,
          displayDomain: null,
          isIdn: false,
          checkedAt,
          reason: "Account has no home_domain set on-chain.",
        },
        false
      );
    }

    let normalized;
    try {
      normalized = normalizeHomeDomain(rawHomeDomain);
    } catch (error) {
      return store(
        key,
        {
          address: trimmed,
          status: VERIFICATION_STATUSES.FETCH_FAILED,
          domain: null,
          displayDomain: null,
          isIdn: false,
          checkedAt,
          reason: error.message || "Account home_domain is not a valid public hostname.",
        },
        false
      );
    }

    let accounts;
    try {
      const { text } = await guardedFetchStellarToml(normalized.domain, {
        fetchFn,
        timeoutMs,
        maxBytes,
      });
      accounts = parseTomlAccounts(text);
    } catch (error) {
      return store(
        key,
        {
          address: trimmed,
          status: VERIFICATION_STATUSES.FETCH_FAILED,
          domain: normalized.domain,
          displayDomain: normalized.displayDomain,
          isIdn: normalized.isIdn,
          checkedAt,
          reason: error.message || "Could not fetch or parse stellar.toml.",
        },
        false
      );
    }

    const matched = accounts.some(
      (entry) => extractAccountIdFromTomlEntry(entry) === trimmed
    );

    if (matched) {
      return store(
        key,
        {
          address: trimmed,
          status: VERIFICATION_STATUSES.VERIFIED,
          domain: normalized.domain,
          displayDomain: normalized.displayDomain,
          isIdn: normalized.isIdn,
          checkedAt,
          reason: normalized.isIdn
            ? `Account home_domain and https://${normalized.domain}/.well-known/stellar.toml ACCOUNTS point at each other (IDN shown in ASCII punycode).`
            : `Account home_domain and https://${normalized.domain}/.well-known/stellar.toml ACCOUNTS point at each other.`,
        },
        true
      );
    }

    return store(
      key,
      {
        address: trimmed,
        status: VERIFICATION_STATUSES.MISMATCHED,
        domain: normalized.domain,
        displayDomain: normalized.displayDomain,
        isIdn: normalized.isIdn,
        checkedAt,
        reason: `Account sets home_domain to ${normalized.displayDomain}, but its stellar.toml ACCOUNTS does not list this builder.`,
      },
      false
    );
  }

  /**
   * Verify a page of builder addresses with bounded concurrency, preserving
   * exact input order.
   */
  async function verifyMany(addresses, network = "TESTNET", options = {}) {
    const list = Array.isArray(addresses) ? addresses : [];
    const results = new Array(list.length);
    const limit = Math.max(1, Math.min(concurrency, list.length || 1));
    let cursor = 0;

    async function worker() {
      for (;;) {
        const index = cursor;
        cursor += 1;
        if (index >= list.length) return;
        results[index] = await verify(list[index], network, options);
      }
    }

    await Promise.all(Array.from({ length: limit }, () => worker()));
    return results;
  }

  return { verify, verifyMany };
}
