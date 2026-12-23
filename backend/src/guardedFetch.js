import dns from "node:dns";
import https from "node:https";
import net from "node:net";
import { domainToASCII } from "node:url";

/**
 * Guarded outbound HTTPS fetcher for SEP-1 (`stellar.toml`) and SEP-2
 * (federation) lookups.
 *
 * Enforces SSRF defenses on every request and every redirect hop:
 *  - HTTPS scheme and default port 443 only
 *  - Strict hostname validation (IDN -> punycode; rejects IP literals,
 *    trailing dots, embedded credentials, and localhost/single-label names)
 *  - DNS lookup of all A/AAAA records; refuses if ANY record is loopback,
 *    link-local, private, CGNAT, metadata, multicast, or reserved
 *  - Connection pinning to the vetted IP address (prevents DNS rebinding)
 *  - Fixed redirect hop limit with full re-validation per hop
 *  - Strict response byte limit, total duration timeout, and text media-type check
 */

export const DEFAULT_MAX_REDIRECTS = 3;
export const DEFAULT_MAX_BYTES = 100 * 1024;
export const DEFAULT_TIMEOUT_MS = 5_000;

export const REFUSAL_CODES = Object.freeze({
  INVALID_URL: "INVALID_URL",
  NON_HTTPS_REFUSED: "NON_HTTPS_REFUSED",
  INVALID_PORT_REFUSED: "INVALID_PORT_REFUSED",
  CREDENTIALS_REFUSED: "CREDENTIALS_REFUSED",
  IP_LITERAL_REFUSED: "IP_LITERAL_REFUSED",
  INVALID_HOSTNAME: "INVALID_HOSTNAME",
  DNS_RESOLUTION_FAILED: "DNS_RESOLUTION_FAILED",
  PRIVATE_ADDRESS_REFUSED: "PRIVATE_ADDRESS_REFUSED",
  TOO_MANY_REDIRECTS: "TOO_MANY_REDIRECTS",
  UNSUPPORTED_CONTENT_TYPE: "UNSUPPORTED_CONTENT_TYPE",
  RESPONSE_TOO_LARGE: "RESPONSE_TOO_LARGE",
  FETCH_TIMEOUT: "FETCH_TIMEOUT",
  UPSTREAM_HTTP_ERROR: "UPSTREAM_HTTP_ERROR",
  UPSTREAM_NETWORK_ERROR: "UPSTREAM_NETWORK_ERROR",
});

export class GuardedFetchError extends Error {
  constructor(code, message, { status = 502, upstreamStatus = null, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = "GuardedFetchError";
    this.code = code;
    this.status = status;
    this.upstreamStatus = upstreamStatus;
  }
}

function parseIpv4ToInt(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = (value << 8) | octet;
  }
  return value >>> 0;
}

function isIpv4PrivateOrReserved(ip) {
  const n = parseIpv4ToInt(ip);
  if (n === null) return true;
  const a = (n >>> 24) & 0xff;
  const b = (n >>> 16) & 0xff;
  const c = (n >>> 8) & 0xff;

  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 6to4 relay
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast

  return false;
}

function expandIpv6(address) {
  const withoutZone = address.split("%")[0].toLowerCase();
  const doubleColonParts = withoutZone.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side) => {
    if (!side) return [];
    const tokens = side.split(":");
    const words = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const ipv4 = parseIpv4ToInt(token);
        if (ipv4 === null) return null;
        words.push((ipv4 >>> 16) & 0xffff, ipv4 & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
        words.push(Number.parseInt(token, 16));
      }
    }
    return words;
  };

  const left = parseSide(doubleColonParts[0]);
  const right = doubleColonParts.length === 2 ? parseSide(doubleColonParts[1]) : [];
  if (!left || !right) return null;

  if (doubleColonParts.length === 1) {
    return left.length === 8 ? left : null;
  }

  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

function isIpv6PrivateOrReserved(ip) {
  const words = expandIpv6(ip);
  if (!words) return true;

  const isZeroPrefix = (count) => {
    for (let i = 0; i < count; i += 1) if (words[i] !== 0) return false;
    return true;
  };

  // :: (unspecified) and ::1 (loopback)
  if (isZeroPrefix(7) && (words[7] === 0 || words[7] === 1)) return true;

  // ::ffff:0:0/96 IPv4-mapped IPv6 and ::ffff:0:0:0/96 IPv4-translated
  if (isZeroPrefix(5) && words[5] === 0xffff) {
    const v4 = `${(words[6] >>> 8) & 0xff}.${words[6] & 0xff}.${(words[7] >>> 8) & 0xff}.${words[7] & 0xff}`;
    return isIpv4PrivateOrReserved(v4);
  }
  if (isZeroPrefix(4) && words[4] === 0xffff && words[5] === 0) {
    const v4 = `${(words[6] >>> 8) & 0xff}.${words[6] & 0xff}.${(words[7] >>> 8) & 0xff}.${words[7] & 0xff}`;
    return isIpv4PrivateOrReserved(v4);
  }

  // 64:ff9b::/96 and 64:ff9b:1::/48 NAT64
  if (words[0] === 0x0064 && words[1] === 0xff9b) {
    if (words[2] === 0x0001) return true;
    if (words[2] === 0 && words[3] === 0 && words[4] === 0 && words[5] === 0) {
      const v4 = `${(words[6] >>> 8) & 0xff}.${words[6] & 0xff}.${(words[7] >>> 8) & 0xff}.${words[7] & 0xff}`;
      return isIpv4PrivateOrReserved(v4);
    }
  }

  // 100::/64 discard prefix
  if (words[0] === 0x0100 && words[1] === 0 && words[2] === 0 && words[3] === 0) return true;

  // 2001:db8::/32 documentation
  if (words[0] === 0x2001 && words[1] === 0x0db8) return true;

  // fc00::/7 unique local addresses (fc00:: - fdff::)
  if ((words[0] & 0xfe00) === 0xfc00) return true;

  // fe80::/10 link-local and fec0::/10 deprecated site-local
  if ((words[0] & 0xffc0) === 0xfe80) return true;
  if ((words[0] & 0xffc0) === 0xfec0) return true;

  // ff00::/8 multicast
  if ((words[0] & 0xff00) === 0xff00) return true;

  return false;
}

/**
 * Return true when an IP address belongs to a loopback, private, link-local,
 * metadata, CGNAT, multicast, documentation, or otherwise non-public range.
 *
 * @param {string} address
 * @returns {boolean}
 */
export function isRestrictedIpAddress(address) {
  if (typeof address !== "string" || !address.trim()) return true;
  const trimmed = address.trim();
  const kind = net.isIP(trimmed);
  if (kind === 4) return isIpv4PrivateOrReserved(trimmed);
  if (kind === 6) return isIpv6PrivateOrReserved(trimmed);
  return true;
}

function looksLikeNumericIpv4(hostname) {
  if (/^\d+$/.test(hostname)) return true;
  if (/^0x[0-9a-f]+$/i.test(hostname)) return true;
  const labels = hostname.split(".");
  if (
    labels.length >= 2 &&
    labels.length <= 4 &&
    labels.every((label) => /^(0x[0-9a-f]+|0[0-7]*|\d+)$/i.test(label))
  ) {
    return true;
  }
  return false;
}

/**
 * Validate and normalize a bare Stellar home domain (ASCII or IDN -> punycode).
 * Rejects schemes, paths, ports, credentials, IP literals, trailing dots,
 * and single-label or local hostnames.
 *
 * @param {string} rawDomain
 * @returns {string} Canonical lowercase ASCII hostname.
 */
export function validateDomainInput(rawDomain) {
  if (typeof rawDomain !== "string" || !rawDomain.trim()) {
    throw new GuardedFetchError(
      REFUSAL_CODES.INVALID_HOSTNAME,
      "A home domain is required.",
      { status: 400 },
    );
  }

  const trimmed = rawDomain.trim();
  if (/\s/.test(trimmed)) {
    throw new GuardedFetchError(
      REFUSAL_CODES.INVALID_HOSTNAME,
      "Domain must not contain whitespace.",
      { status: 400 },
    );
  }
  if (trimmed.includes("@")) {
    throw new GuardedFetchError(
      REFUSAL_CODES.CREDENTIALS_REFUSED,
      "Domain must not contain embedded credentials.",
      { status: 400 },
    );
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    throw new GuardedFetchError(
      REFUSAL_CODES.INVALID_HOSTNAME,
      "Domain must be a bare hostname without a URL scheme.",
      { status: 400 },
    );
  }
  if (/[/?#\\]/.test(trimmed)) {
    throw new GuardedFetchError(
      REFUSAL_CODES.INVALID_HOSTNAME,
      "Domain must not include a path, query, or fragment.",
      { status: 400 },
    );
  }
  if (trimmed.startsWith("[") || trimmed.endsWith("]") || net.isIP(trimmed) !== 0) {
    throw new GuardedFetchError(
      REFUSAL_CODES.IP_LITERAL_REFUSED,
      "IP literals are not allowed as domains.",
      { status: 400 },
    );
  }
  if (trimmed.includes(":")) {
    throw new GuardedFetchError(
      REFUSAL_CODES.INVALID_PORT_REFUSED,
      "Domain must not specify a port.",
      { status: 400 },
    );
  }
  if (trimmed.endsWith(".")) {
    throw new GuardedFetchError(
      REFUSAL_CODES.INVALID_HOSTNAME,
      "Domain must not end with a trailing dot.",
      { status: 400 },
    );
  }

  return normalizeValidatedHostname(trimmed);
}

/**
 * Validate a hostname component (supporting IDN conversion to punycode).
 */
export function normalizeValidatedHostname(rawHost) {
  if (typeof rawHost !== "string" || !rawHost) {
    throw new GuardedFetchError(
      REFUSAL_CODES.INVALID_HOSTNAME,
      "Hostname is missing.",
      { status: 400 },
    );
  }

  if (rawHost.endsWith(".")) {
    throw new GuardedFetchError(
      REFUSAL_CODES.INVALID_HOSTNAME,
      "Hostnames with trailing dots are refused.",
      { status: 400 },
    );
  }

  const unbracketed =
    rawHost.startsWith("[") && rawHost.endsWith("]")
      ? rawHost.slice(1, -1)
      : rawHost;

  if (net.isIP(unbracketed) !== 0 || looksLikeNumericIpv4(unbracketed)) {
    throw new GuardedFetchError(
      REFUSAL_CODES.IP_LITERAL_REFUSED,
      "Direct IP address literals are refused.",
      { status: 400 },
    );
  }

  const ascii = domainToASCII(unbracketed).toLowerCase();
  if (!ascii || ascii.length > 253) {
    throw new GuardedFetchError(
      REFUSAL_CODES.INVALID_HOSTNAME,
      "Hostname is not a valid domain or IDN.",
      { status: 400 },
    );
  }

  if (net.isIP(ascii) !== 0 || looksLikeNumericIpv4(ascii)) {
    throw new GuardedFetchError(
      REFUSAL_CODES.IP_LITERAL_REFUSED,
      "Direct IP address literals are refused.",
      { status: 400 },
    );
  }

  if (ascii.endsWith(".")) {
    throw new GuardedFetchError(
      REFUSAL_CODES.INVALID_HOSTNAME,
      "Hostnames with trailing dots are refused.",
      { status: 400 },
    );
  }

  const labels = ascii.split(".");
  if (labels.length < 2) {
    throw new GuardedFetchError(
      REFUSAL_CODES.INVALID_HOSTNAME,
      "Hostname must contain at least one dot.",
      { status: 400 },
    );
  }

  for (const label of labels) {
    if (
      !label ||
      label.length > 63 ||
      !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)
    ) {
      throw new GuardedFetchError(
        REFUSAL_CODES.INVALID_HOSTNAME,
        "Hostname contains invalid characters or labels.",
        { status: 400 },
      );
    }
  }

  const tld = labels[labels.length - 1];
  if (tld === "localhost" || tld === "local" || tld === "internal" || tld === "arpa") {
    throw new GuardedFetchError(
      REFUSAL_CODES.PRIVATE_ADDRESS_REFUSED,
      `Reserved local domain ".${tld}" is refused.`,
      { status: 422 },
    );
  }

  return ascii;
}

/**
 * Parse and validate an outbound URL: HTTPS only, port 443 only, no
 * credentials, and a validated non-IP hostname.
 *
 * @param {string} rawUrl
 * @returns {URL}
 */
export function validateOutboundUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new GuardedFetchError(
      REFUSAL_CODES.INVALID_URL,
      "Outbound URL is missing.",
      { status: 400 },
    );
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (cause) {
    throw new GuardedFetchError(
      REFUSAL_CODES.INVALID_URL,
      "Outbound URL could not be parsed.",
      { status: 400, cause },
    );
  }

  if (parsed.protocol !== "https:") {
    throw new GuardedFetchError(
      REFUSAL_CODES.NON_HTTPS_REFUSED,
      "Only HTTPS outbound requests are allowed.",
      { status: 422 },
    );
  }

  if (parsed.username || parsed.password) {
    throw new GuardedFetchError(
      REFUSAL_CODES.CREDENTIALS_REFUSED,
      "Outbound URLs must not contain embedded credentials.",
      { status: 400 },
    );
  }

  if (parsed.port !== "" && parsed.port !== "443") {
    throw new GuardedFetchError(
      REFUSAL_CODES.INVALID_PORT_REFUSED,
      "Only port 443 is permitted for outbound HTTPS requests.",
      { status: 422 },
    );
  }

  // Re-check raw authority before WHATWG URL strips trailing dots or normalizes IPs.
  const authorityMatch = /^https:\/\/([^/?#]+)/i.exec(rawUrl.trim());
  const rawAuthority = authorityMatch?.[1] || "";
  if (rawAuthority.includes("@")) {
    throw new GuardedFetchError(
      REFUSAL_CODES.CREDENTIALS_REFUSED,
      "Outbound URLs must not contain embedded credentials.",
      { status: 400 },
    );
  }
  const rawHostPort = rawAuthority.startsWith("[")
    ? rawAuthority.slice(0, rawAuthority.indexOf("]") + 1)
    : rawAuthority.split(":")[0];

  const asciiHost = normalizeValidatedHostname(rawHostPort || parsed.hostname);
  parsed.hostname = asciiHost;
  parsed.port = "";
  return parsed;
}

function defaultLookupAll(hostname) {
  return dns.promises.lookup(hostname, { all: true, verbatim: true });
}

/**
 * Resolve `hostname` via `lookupAll` and verify EVERY returned address is
 * public. Returns the pinned `{ address, family }` to connect to.
 */
export async function resolveAndVetHost(hostname, lookupAll = defaultLookupAll) {
  let records;
  try {
    records = await lookupAll(hostname);
  } catch (cause) {
    throw new GuardedFetchError(
      REFUSAL_CODES.DNS_RESOLUTION_FAILED,
      `DNS lookup failed for ${hostname}.`,
      { status: 502, cause },
    );
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new GuardedFetchError(
      REFUSAL_CODES.DNS_RESOLUTION_FAILED,
      `DNS returned no addresses for ${hostname}.`,
      { status: 502 },
    );
  }

  for (const record of records) {
    const address = typeof record === "string" ? record : record?.address;
    if (isRestrictedIpAddress(address)) {
      throw new GuardedFetchError(
        REFUSAL_CODES.PRIVATE_ADDRESS_REFUSED,
        `Refused connection to ${hostname}: resolved to a non-public address.`,
        { status: 422 },
      );
    }
  }

  const first = records[0];
  const address = typeof first === "string" ? first : first.address;
  const family =
    typeof first === "object" && (first.family === 4 || first.family === 6)
      ? first.family
      : net.isIP(address);

  return { address, family };
}

function isAllowedContentType(contentTypeHeader, allowedContentTypes) {
  if (!contentTypeHeader || typeof contentTypeHeader !== "string") {
    return false;
  }
  const mediaType = contentTypeHeader.split(";")[0].trim().toLowerCase();
  if (!mediaType) return false;

  if (Array.isArray(allowedContentTypes) && allowedContentTypes.length > 0) {
    return allowedContentTypes.some((allowed) => {
      if (allowed.endsWith("/*")) {
        return mediaType.startsWith(allowed.slice(0, -1));
      }
      return mediaType === allowed;
    });
  }

  // Default: text media types excluding HTML.
  if (mediaType === "text/html" || mediaType === "application/xhtml+xml") {
    return false;
  }
  return (
    mediaType.startsWith("text/") ||
    mediaType === "application/toml" ||
    mediaType === "application/json" ||
    mediaType.endsWith("+json")
  );
}

/**
 * Default Node HTTPS transport that pins the TCP connection to `pinnedAddress`
 * while preserving `url.hostname` for TLS SNI and the `Host` header.
 */
function defaultHttpsTransport({
  url,
  pinnedAddress,
  pinnedFamily,
  headers,
  signal,
}) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: "https:",
        hostname: url.hostname,
        port: 443,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        servername: url.hostname,
        headers: {
          Host: url.hostname,
          "User-Agent": "Kitewell-Guarded-Fetcher/1.0",
          ...headers,
        },
        signal,
        lookup(_host, options, callback) {
          const cb = typeof options === "function" ? options : callback;
          const wantAll = typeof options === "object" && options?.all;
          if (wantAll) {
            cb(null, [{ address: pinnedAddress, family: pinnedFamily }]);
          } else {
            cb(null, pinnedAddress, pinnedFamily);
          }
        },
      },
      (res) => {
        resolve({
          status: res.statusCode || 0,
          headers: res.headers || {},
          body: res,
          destroy: () => res.destroy(),
        });
      },
    );

    req.on("error", (err) => reject(err));
    req.end();
  });
}

function getHeader(headers, name) {
  if (!headers) return undefined;
  if (typeof headers.get === "function") {
    return headers.get(name) ?? undefined;
  }
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return Array.isArray(value) ? value[0] : value;
    }
  }
  return undefined;
}

async function readBoundedText(response, { maxBytes, signal }) {
  const rawLength = getHeader(response.headers, "content-length");
  if (rawLength !== undefined) {
    const declared = Number(rawLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      response.destroy?.();
      throw new GuardedFetchError(
        REFUSAL_CODES.RESPONSE_TOO_LARGE,
        `Upstream response exceeded the ${maxBytes}-byte limit.`,
        { status: 502 },
      );
    }
  }

  const body = response.body;
  if (typeof body === "string") {
    const buf = Buffer.from(body, "utf8");
    if (buf.byteLength > maxBytes) {
      throw new GuardedFetchError(
        REFUSAL_CODES.RESPONSE_TOO_LARGE,
        `Upstream response exceeded the ${maxBytes}-byte limit.`,
        { status: 502 },
      );
    }
    return body;
  }

  if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
    if (body.byteLength > maxBytes) {
      throw new GuardedFetchError(
        REFUSAL_CODES.RESPONSE_TOO_LARGE,
        `Upstream response exceeded the ${maxBytes}-byte limit.`,
        { status: 502 },
      );
    }
    return Buffer.from(body).toString("utf8");
  }

  if (!body || typeof body[Symbol.asyncIterator] !== "function") {
    return "";
  }

  const chunks = [];
  let total = 0;

  let abortReject;
  const abortPromise = new Promise((_resolve, reject) => {
    abortReject = reject;
  });
  const onAbort = () => {
    response.destroy?.();
    abortReject(
      new GuardedFetchError(
        REFUSAL_CODES.FETCH_TIMEOUT,
        "Upstream request exceeded the maximum allowed duration.",
        { status: 504 },
      ),
    );
  };
  if (signal?.aborted) {
    response.destroy?.();
    throw new GuardedFetchError(
      REFUSAL_CODES.FETCH_TIMEOUT,
      "Upstream request exceeded the maximum allowed duration.",
      { status: 504 },
    );
  }
  signal?.addEventListener("abort", onAbort, { once: true });

  const readLoop = (async () => {
    for await (const chunk of body) {
      if (signal?.aborted) {
        response.destroy?.();
        throw new GuardedFetchError(
          REFUSAL_CODES.FETCH_TIMEOUT,
          "Upstream request exceeded the maximum allowed duration.",
          { status: 504 },
        );
      }
      const buf = Buffer.isBuffer(chunk)
        ? chunk
        : typeof chunk === "string"
          ? Buffer.from(chunk, "utf8")
          : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        response.destroy?.();
        throw new GuardedFetchError(
          REFUSAL_CODES.RESPONSE_TOO_LARGE,
          `Upstream response exceeded the ${maxBytes}-byte limit.`,
          { status: 502 },
        );
      }
      chunks.push(buf);
    }
    if (signal?.aborted) {
      throw new GuardedFetchError(
        REFUSAL_CODES.FETCH_TIMEOUT,
        "Upstream request exceeded the maximum allowed duration.",
        { status: 504 },
      );
    }
    return Buffer.concat(chunks, total).toString("utf8");
  })();

  // Prevent unhandled rejection if abortPromise wins the race while readLoop errors later.
  readLoop.catch(() => {});

  try {
    return await Promise.race([readLoop, abortPromise]);
  } catch (err) {
    if (err instanceof GuardedFetchError) throw err;
    if (signal?.aborted) {
      throw new GuardedFetchError(
        REFUSAL_CODES.FETCH_TIMEOUT,
        "Upstream request exceeded the maximum allowed duration.",
        { status: 504, cause: err },
      );
    }
    throw new GuardedFetchError(
      REFUSAL_CODES.UPSTREAM_NETWORK_ERROR,
      "Failed while reading upstream response body.",
      { status: 502, cause: err },
    );
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Create a guarded HTTPS fetcher with injectable DNS lookup and transport
 * for deterministic offline testing.
 *
 * @param {object} [options]
 * @param {(hostname: string) => Promise<Array<{ address: string, family?: number } | string>>} [options.lookupAll]
 * @param {(request: object) => Promise<object>} [options.transport]
 * @param {number} [options.maxRedirects]
 * @param {number} [options.maxBytes]
 * @param {number} [options.timeoutMs]
 * @param {() => number} [options.now]
 */
export function createGuardedFetcher({
  lookupAll = defaultLookupAll,
  transport = defaultHttpsTransport,
  maxRedirects = DEFAULT_MAX_REDIRECTS,
  maxBytes = DEFAULT_MAX_BYTES,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  now = Date.now,
} = {}) {
  /**
   * Perform a guarded GET request with DNS vetting, IP pinning, bounded
   * redirects, byte limit, total duration timeout, and text content check.
   */
  async function guardedGet(
    initialUrl,
    {
      accept = "text/plain",
      allowedContentTypes,
      maxBytesOverride,
      timeoutMsOverride,
      onResolvedDomain,
    } = {},
  ) {
    const byteCap = maxBytesOverride ?? maxBytes;
    const durationCap = timeoutMsOverride ?? timeoutMs;

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, durationCap);
    if (typeof timer.unref === "function") timer.unref();

    let currentUrl = validateOutboundUrl(initialUrl);

    try {
      for (let hop = 0; hop <= maxRedirects; hop += 1) {
        if (timedOut || controller.signal.aborted) {
          throw new GuardedFetchError(
            REFUSAL_CODES.FETCH_TIMEOUT,
            "Upstream request exceeded the maximum allowed duration.",
            { status: 504 },
          );
        }

        if (typeof onResolvedDomain === "function") {
          onResolvedDomain(currentUrl.hostname);
        }

        const pinned = await resolveAndVetHost(currentUrl.hostname, lookupAll);

        if (timedOut || controller.signal.aborted) {
          throw new GuardedFetchError(
            REFUSAL_CODES.FETCH_TIMEOUT,
            "Upstream request exceeded the maximum allowed duration.",
            { status: 504 },
          );
        }

        let response;
        try {
          response = await transport({
            url: currentUrl,
            pinnedAddress: pinned.address,
            pinnedFamily: pinned.family,
            headers: { Accept: accept },
            signal: controller.signal,
            timeoutMs: durationCap,
          });
        } catch (err) {
          if (err instanceof GuardedFetchError) throw err;
          if (timedOut || controller.signal.aborted || err?.name === "AbortError") {
            throw new GuardedFetchError(
              REFUSAL_CODES.FETCH_TIMEOUT,
              "Upstream request exceeded the maximum allowed duration.",
              { status: 504, cause: err },
            );
          }
          throw new GuardedFetchError(
            REFUSAL_CODES.UPSTREAM_NETWORK_ERROR,
            `Could not reach ${currentUrl.hostname}.`,
            { status: 502, cause: err },
          );
        }

        if (REDIRECT_STATUSES.has(response.status)) {
          response.destroy?.();
          if (hop >= maxRedirects) {
            throw new GuardedFetchError(
              REFUSAL_CODES.TOO_MANY_REDIRECTS,
              `Upstream exceeded the maximum of ${maxRedirects} redirects.`,
              { status: 502 },
            );
          }
          const location = getHeader(response.headers, "location");
          if (!location || typeof location !== "string") {
            throw new GuardedFetchError(
              REFUSAL_CODES.INVALID_URL,
              "Redirect response omitted Location header.",
              { status: 502 },
            );
          }
          let nextHref;
          try {
            nextHref = new URL(location, currentUrl).toString();
          } catch (cause) {
            throw new GuardedFetchError(
              REFUSAL_CODES.INVALID_URL,
              "Redirect Location header is not a valid URL.",
              { status: 502, cause },
            );
          }
          currentUrl = validateOutboundUrl(nextHref);
          continue;
        }

        if (response.status < 200 || response.status >= 300) {
          response.destroy?.();
          throw new GuardedFetchError(
            REFUSAL_CODES.UPSTREAM_HTTP_ERROR,
            `Upstream host responded with HTTP ${response.status}.`,
            {
              status: response.status === 404 ? 404 : 502,
              upstreamStatus: response.status,
            },
          );
        }

        const contentType = getHeader(response.headers, "content-type");
        if (!isAllowedContentType(contentType, allowedContentTypes)) {
          response.destroy?.();
          throw new GuardedFetchError(
            REFUSAL_CODES.UNSUPPORTED_CONTENT_TYPE,
            `Upstream response content-type "${contentType || "missing"}" is not an allowed text type.`,
            { status: 502 },
          );
        }

        const text = await readBoundedText(response, {
          maxBytes: byteCap,
          signal: controller.signal,
        });

        return {
          url: currentUrl.toString(),
          hostname: currentUrl.hostname,
          pinnedAddress: pinned.address,
          status: response.status,
          contentType,
          text,
          fetchedAt: new Date(now()).toISOString(),
        };
      }

      throw new GuardedFetchError(
        REFUSAL_CODES.TOO_MANY_REDIRECTS,
        `Upstream exceeded the maximum of ${maxRedirects} redirects.`,
        { status: 502 },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  return { guardedGet };
}
