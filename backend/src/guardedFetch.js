import dns from "node:dns/promises";
import https from "node:https";
import net from "node:net";
import { Readable } from "node:stream";
import { domainToASCII } from "node:url";

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_BYTES = 128 * 1024;

/** Error raised when a guarded fetch refuses a target or response. */
export class GuardedFetchError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "GuardedFetchError";
    this.code = code;
  }
}

function parseIpv4(address) {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  if (octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
    return null;
  }
  return octets;
}

function isPrivateIpv4(octets) {
  const [a, b] = octets;
  if (a === 0) return true; // "this" network
  if (a === 10) return true; // private
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 0 && (octets[2] === 0 || octets[2] === 2)) return true;
  if (a === 192 && b === 168) return true; // private
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && octets[2] === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && octets[2] === 113) return true; // TEST-NET-3
  if (a === 192 && b === 0 && octets[2] === 2) return true;
  if (a >= 224) return true; // multicast / reserved
  return false;
}

/**
 * True when an IP address is not safe to fetch: loopback, private,
 * link-local, multicast, documentation or otherwise reserved.
 */
export function isPrivateAddress(address) {
  if (typeof address !== "string") return true;
  const value = address.trim().toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (mapped) return isPrivateAddress(mapped[1]);
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(value);
  if (mappedHex) {
    const high = parseInt(mappedHex[1], 16);
    const low = parseInt(mappedHex[2], 16);
    return isPrivateIpv4([high >> 8, high & 0xff, low >> 8, low & 0xff]);
  }
  if (net.isIPv4(value)) {
    const octets = parseIpv4(value);
    return !octets || isPrivateIpv4(octets);
  }
  if (net.isIPv6(value)) {
    const withoutZone = value.split("%")[0];
    if (withoutZone === "::" || withoutZone === "::1") return true;
    const firstGroup = withoutZone.startsWith("::") ? "0" : withoutZone.split(":")[0] || "0";
    const first = parseInt(firstGroup, 16);
    if (!Number.isFinite(first)) return true;
    if (first === 0) return true; // ::/16, including IPv4-compatible forms
    if (first === 0x64 && /^64:ff9b:/.test(withoutZone)) return true; // NAT64
    if (first === 0x2002) return true; // 6to4, embeds an IPv4 address
    if ((first & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
    if ((first & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
    if ((first & 0xff00) === 0xff00) return true; // multicast
    if (first === 0x2001 && /^2001:(?:db8|10|2):/.test(withoutZone)) return true;
    return false;
  }
  return true;
}

/** Validate and normalize a bare hostname. Throws on URL/scheme/path input. */
export function normalizeHost(value) {
  if (typeof value !== "string") {
    throw new GuardedFetchError("invalid_host", "A host domain is required.");
  }
  const trimmed = value.trim();
  if (!trimmed) throw new GuardedFetchError("invalid_host", "A host domain is required.");
  if (/\s/.test(trimmed)) {
    throw new GuardedFetchError("invalid_host", "A host cannot contain spaces.");
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    throw new GuardedFetchError("invalid_host", "A host is a hostname, not a URL.");
  }
  if (/[/?#@]/.test(trimmed)) {
    throw new GuardedFetchError("invalid_host", "A host cannot carry a path, query or credentials.");
  }
  if (trimmed.includes(":")) {
    throw new GuardedFetchError("invalid_host", "A host cannot name a port.");
  }
  const ascii = domainToASCII(trimmed.replace(/\.$/, "")).toLowerCase();
  if (!ascii || ascii.length > 253) {
    throw new GuardedFetchError("invalid_host", "The hostname is not valid.");
  }
  const labels = ascii.split(".");
  if (labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw new GuardedFetchError("invalid_host", "The hostname is not valid.");
  }
  if (net.isIP(ascii) || /^\d+$/.test(labels[labels.length - 1])) {
    throw new GuardedFetchError("invalid_host", "An IP address is not allowed; use a domain name.");
  }
  if (labels.length < 2) {
    throw new GuardedFetchError("invalid_host", "The hostname must contain at least one dot.");
  }
  if (ascii === "localhost" || ascii.endsWith(".localhost") || ascii.endsWith(".local")) {
    throw new GuardedFetchError("private_address", "Local hostnames are not allowed.");
  }
  return ascii;
}

async function defaultResolveHost(host) {
  const rows = await dns.lookup(host, { all: true, verbatim: true });
  return rows.map((row) => row.address);
}

/**
 * Resolve a host and reject it when any answer is private or reserved.
 * Returns the normalized host and the resolved addresses.
 */
export async function resolvePublicHost(host, { resolveHost = defaultResolveHost } = {}) {
  const normalized = normalizeHost(host);
  let addresses;
  try {
    addresses = await resolveHost(normalized);
  } catch (error) {
    throw new GuardedFetchError("dns_failed", `Could not resolve ${normalized}: ${error?.message || "DNS error"}`);
  }
  const list = Array.isArray(addresses) ? addresses : [addresses];
  if (list.length === 0) {
    throw new GuardedFetchError("dns_failed", `Could not resolve ${normalized}.`);
  }
  if (list.some((address) => isPrivateAddress(address))) {
    throw new GuardedFetchError("private_address", `${normalized} resolves to a private or reserved address.`);
  }
  return { host: normalized, addresses: list };
}

/** Validate an HTTPS target URL and its resolved addresses. */
export async function assertPublicHttpsUrl(urlString, options = {}) {
  let url;
  try {
    url = new URL(urlString);
  } catch {
    throw new GuardedFetchError("invalid_url", "The URL is not valid.");
  }
  if (url.protocol !== "https:") {
    throw new GuardedFetchError("invalid_url", "Only HTTPS URLs are allowed.");
  }
  if (url.username || url.password) {
    throw new GuardedFetchError("invalid_url", "URL credentials are not allowed.");
  }
  if (url.port && url.port !== "443") {
    throw new GuardedFetchError("invalid_url", "Only the default HTTPS port is allowed.");
  }
  const resolved = await resolvePublicHost(url.hostname, options);
  return { url, ...resolved };
}

/**
 * Default transport. The socket connects to one of the addresses that was
 * just validated, so a second DNS answer (rebinding) cannot redirect the
 * request to a private address after the check.
 */
export function pinnedHttpsRequest(url, addresses, { method, headers, body, signal }) {
  const pinned = addresses.map((address) => ({
    address,
    family: net.isIPv6(address) ? 6 : 4,
  }));
  return new Promise((resolve, reject) => {
    const request = https.request(
      url,
      {
        method,
        headers,
        signal,
        agent: false,
        lookup(_hostname, options, callback) {
          if (options?.all) callback(null, pinned);
          else callback(null, pinned[0].address, pinned[0].family);
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        resolve({
          status,
          ok: status >= 200 && status < 300,
          headers: response.headers,
          body: Readable.toWeb(response),
        });
      },
    );
    request.on("error", reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

async function readCappedBody(response, maxBytes) {
  const body = response?.body;
  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
    let total = 0;
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      total += chunk.length;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Best effort cancellation only.
        }
        throw new GuardedFetchError("response_too_large", "The response is larger than the allowed limit.");
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, total).toString("utf8");
  }
  const text = await response.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new GuardedFetchError("response_too_large", "The response is larger than the allowed limit.");
  }
  return text;
}

/**
 * Fetch an HTTPS URL with SSRF guards: host validation, DNS private-address
 * rejection, redirects disabled, a timeout, and a response size cap.
 */
export async function guardedFetch(
  urlString,
  {
    fetchFn,
    resolveHost = defaultResolveHost,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BYTES,
    headers = {},
    method = "GET",
    body,
  } = {}
) {
  if (fetchFn !== undefined && typeof fetchFn !== "function") {
    throw new GuardedFetchError("fetch_unavailable", "No fetch implementation is available.");
  }
  const { url, addresses } = await assertPublicHttpsUrl(urlString, { resolveHost });
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new GuardedFetchError("invalid_timeout", "Timeout must be a positive number.");
  }
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new GuardedFetchError("invalid_max_bytes", "Response size limit must be a positive number.");
  }
  let response;
  try {
    const init = {
      method,
      redirect: "manual",
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    };
    if (body !== undefined) init.body = body;
    response = fetchFn
      ? await fetchFn(url.toString(), init)
      : await pinnedHttpsRequest(url, addresses, init);
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new GuardedFetchError("timeout", "The request timed out.");
    }
    throw new GuardedFetchError("fetch_failed", error?.message || "The request failed.");
  }
  if (response.status >= 300 && response.status < 400) {
    throw new GuardedFetchError("redirect_not_allowed", "Redirects are not allowed.");
  }
  try {
    const text = await readCappedBody(response, maxBytes);
    return { status: response.status, ok: Boolean(response.ok), headers: response.headers, text };
  } catch (error) {
    if (error instanceof GuardedFetchError) throw error;
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new GuardedFetchError("timeout", "The request timed out.");
    }
    throw new GuardedFetchError("fetch_failed", error?.message || "Could not read the response.");
  }
}
