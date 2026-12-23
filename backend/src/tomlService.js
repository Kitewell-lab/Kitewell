import * as StellarSdk from "@stellar/stellar-sdk";
import { createCacheTtlMap } from "./cacheTtlMap.js";
import { formatErrorResponse } from "./errorResponseShape.js";
import {
  createGuardedFetcher,
  GuardedFetchError,
  REFUSAL_CODES,
  validateDomainInput,
} from "./guardedFetch.js";

/**
 * Backend SEP-1 (`stellar.toml`) and SEP-2 (federation) resolver built on top
 * of the guarded outbound fetcher, with separate positive/negative TTL caches,
 * single-flight request deduplication, and per-client distinct-domain budgets.
 */

export const DEFAULT_POSITIVE_TTL_MS = 5 * 60_000;
export const DEFAULT_NEGATIVE_TTL_MS = 30_000;
export const DEFAULT_DOMAIN_BUDGET_WINDOW_MS = 60_000;
export const DEFAULT_DOMAIN_BUDGET_MAX = 20;

const TOML_ALLOWED_CONTENT_TYPES = [
  "text/plain",
  "text/toml",
  "text/x-toml",
  "application/toml",
];

const FEDERATION_ALLOWED_CONTENT_TYPES = [
  "application/json",
  "text/plain",
  "application/vnd.stellar+json",
];

const TABLE_NAME = /^[A-Za-z0-9_-]+$/;

function stripTomlComment(line) {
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
  while (i < text.length && (text[i] === " " || text[i] === "\t")) i += 1;
  return i;
}

function parseBasicString(text, start) {
  let out = "";
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') return { value: out, index: i + 1 };
    if (ch !== "\\") {
      out += ch;
      i += 1;
      continue;
    }
    const next = text[i + 1];
    if (next === undefined) return null;
    const escapes = {
      n: "\n",
      t: "\t",
      r: "\r",
      b: "\b",
      f: "\f",
      '"': '"',
      "\\": "\\",
      "/": "/",
    };
    if (next === "u" || next === "U") {
      const width = next === "u" ? 4 : 8;
      const hex = text.slice(i + 2, i + 2 + width);
      if (hex.length !== width || /[^0-9a-fA-F]/.test(hex)) return null;
      out += String.fromCodePoint(Number.parseInt(hex, 16));
      i += 2 + width;
      continue;
    }
    if (!(next in escapes)) return null;
    out += escapes[next];
    i += 2;
  }
  return null;
}

function parseLiteralString(text, start) {
  const end = text.indexOf("'", start + 1);
  if (end === -1) return null;
  return { value: text.slice(start + 1, end), index: end + 1 };
}

function parseTomlValue(text, start) {
  const ch = text[start];
  if (ch === undefined) return null;
  if (ch === '"') return parseBasicString(text, start);
  if (ch === "'") return parseLiteralString(text, start);
  if (ch === "[") {
    const items = [];
    let i = start + 1;
    for (;;) {
      i = skipSpace(text, i);
      if (i >= text.length) return null;
      if (text[i] === "]") return { value: items, index: i + 1 };
      const item = parseTomlValue(text, i);
      if (!item) return null;
      items.push(item.value);
      i = skipSpace(text, item.index);
      if (text[i] === ",") {
        i += 1;
        continue;
      }
      if (text[i] === "]") return { value: items, index: i + 1 };
      return null;
    }
  }
  if (text.startsWith("true", start)) return { value: true, index: start + 4 };
  if (text.startsWith("false", start)) return { value: false, index: start + 5 };
  const numMatch =
    /^[+-]?(?:0|[1-9](?:_?[0-9])*)(?:\.[0-9](?:_?[0-9])*)?(?:[eE][+-]?[0-9](?:_?[0-9])*)?/.exec(
      text.slice(start),
    );
  if (numMatch) {
    return {
      value: Number(numMatch[0].replace(/_/g, "")),
      index: start + numMatch[0].length,
    };
  }
  return null;
}

/**
 * Parse top-level fields, [DOCUMENTATION], and [[CURRENCIES]] from a
 * `stellar.toml` body without external dependencies.
 */
export function parseStellarTomlSummary(rawText) {
  const fields = {};
  const tables = {};
  const arrays = {};
  if (typeof rawText !== "string") {
    return { fields, documentation: {}, currencies: [] };
  }

  let current = fields;
  const lines = rawText.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    let statement = stripTomlComment(lines[i]).trim();
    if (!statement) continue;

    while (openArrayDepth(statement) > 0 && i + 1 < lines.length) {
      i += 1;
      statement = `${statement} ${stripTomlComment(lines[i]).trim()}`;
    }

    const arrayHeader = /^\[\[([^\]]+)\]\]$/.exec(statement);
    if (arrayHeader) {
      const name = arrayHeader[1].trim();
      if (TABLE_NAME.test(name)) {
        arrays[name] ??= [];
        const row = {};
        arrays[name].push(row);
        current = row;
      } else {
        current = null;
      }
      continue;
    }

    const tableHeader = /^\[([^\]]+)\]$/.exec(statement);
    if (tableHeader) {
      const name = tableHeader[1].trim();
      if (TABLE_NAME.test(name)) {
        tables[name] ??= {};
        current = tables[name];
      } else {
        current = null;
      }
      continue;
    }

    if (!current) continue;

    const eqIndex = statement.indexOf("=");
    if (eqIndex <= 0) continue;
    const rawKey = statement.slice(0, eqIndex).trim();
    const key =
      (rawKey.startsWith('"') && rawKey.endsWith('"')) ||
      (rawKey.startsWith("'") && rawKey.endsWith("'"))
        ? rawKey.slice(1, -1)
        : rawKey;
    if (!key) continue;

    const valueStart = skipSpace(statement, eqIndex + 1);
    const parsed = parseTomlValue(statement, valueStart);
    if (!parsed) continue;
    const trailing = skipSpace(statement, parsed.index);
    if (trailing !== statement.length) continue;

    current[key] = parsed.value;
  }

  return {
    fields,
    documentation: tables.DOCUMENTATION || {},
    currencies: Array.isArray(arrays.CURRENCIES) ? arrays.CURRENCIES : [],
  };
}

/**
 * Parse and validate a SEP-2 `name*domain` federation address.
 */
export function parseFederationAddress(rawAddress) {
  if (typeof rawAddress !== "string" || !rawAddress.trim()) {
    throw new GuardedFetchError(
      "INVALID_FEDERATION_ADDRESS",
      "Federation address must be in the form name*domain.",
      { status: 400 },
    );
  }

  const trimmed = rawAddress.trim();
  const starIndex = trimmed.indexOf("*");
  if (starIndex <= 0 || starIndex !== trimmed.lastIndexOf("*")) {
    throw new GuardedFetchError(
      "INVALID_FEDERATION_ADDRESS",
      "Federation address must be in the form name*domain.",
      { status: 400 },
    );
  }

  const name = trimmed.slice(0, starIndex);
  const rawDomain = trimmed.slice(starIndex + 1);

  if (!name || /\s/.test(name) || name.length > 128) {
    throw new GuardedFetchError(
      "INVALID_FEDERATION_ADDRESS",
      "Federation username is invalid.",
      { status: 400 },
    );
  }

  const domain = validateDomainInput(rawDomain);
  return {
    name,
    domain,
    address: `${name}*${domain}`,
  };
}

/**
 * Per-client distinct outbound domain budget tracker.
 */
export function createDomainBudget({
  windowMs = DEFAULT_DOMAIN_BUDGET_WINDOW_MS,
  maxDistinctDomains = DEFAULT_DOMAIN_BUDGET_MAX,
  now = Date.now,
} = {}) {
  const buckets = new Map(); // clientKey -> { domains: Set<string>, resetAt: number }

  return {
    /**
     * Record a client's outbound request to `domain`. Returns `{ allowed: true }`
     * if within budget or already counted in this window, else `{ allowed: false, retryAfterMs }`.
     */
    consume(clientKey, domain) {
      const current = now();
      let bucket = buckets.get(clientKey);
      if (!bucket || bucket.resetAt <= current) {
        bucket = { domains: new Set(), resetAt: current + windowMs };
        buckets.set(clientKey, bucket);
      }

      if (bucket.domains.has(domain)) {
        return {
          allowed: true,
          remaining: Math.max(0, maxDistinctDomains - bucket.domains.size),
          retryAfterMs: 0,
        };
      }

      if (bucket.domains.size >= maxDistinctDomains) {
        return {
          allowed: false,
          remaining: 0,
          retryAfterMs: Math.max(0, bucket.resetAt - current),
        };
      }

      bucket.domains.add(domain);
      return {
        allowed: true,
        remaining: Math.max(0, maxDistinctDomains - bucket.domains.size),
        retryAfterMs: 0,
      };
    },
  };
}

function toRouteError(err) {
  if (err instanceof GuardedFetchError) {
    return {
      status: err.status,
      body: formatErrorResponse(err.code, err.message),
      retryAfterMs: null,
    };
  }
  return {
    status: 502,
    body: formatErrorResponse(
      REFUSAL_CODES.UPSTREAM_NETWORK_ERROR,
      err?.message || "Upstream lookup failed.",
    ),
    retryAfterMs: null,
  };
}

/**
 * Create the SEP-1 / SEP-2 service backing `GET /api/toml` and `GET /api/federation`.
 */
export function createTomlFederationService({
  fetcher,
  lookupAll,
  transport,
  maxRedirects,
  maxBytes,
  timeoutMs,
  positiveTtlMs = DEFAULT_POSITIVE_TTL_MS,
  negativeTtlMs = DEFAULT_NEGATIVE_TTL_MS,
  domainBudgetWindowMs = DEFAULT_DOMAIN_BUDGET_WINDOW_MS,
  domainBudgetMax = DEFAULT_DOMAIN_BUDGET_MAX,
  now = Date.now,
} = {}) {
  const guarded =
    fetcher ||
    createGuardedFetcher({
      lookupAll,
      transport,
      maxRedirects,
      maxBytes,
      timeoutMs,
      now,
    });

  const tomlPositiveCache = createCacheTtlMap({ ttlMs: positiveTtlMs, now });
  const tomlNegativeCache = createCacheTtlMap({ ttlMs: negativeTtlMs, now });
  const fedPositiveCache = createCacheTtlMap({ ttlMs: positiveTtlMs, now });
  const fedNegativeCache = createCacheTtlMap({ ttlMs: negativeTtlMs, now });

  const inFlightToml = new Map();
  const inFlightFederation = new Map();

  const domainBudget = createDomainBudget({
    windowMs: domainBudgetWindowMs,
    maxDistinctDomains: domainBudgetMax,
    now,
  });

  function checkDomainBudget(clientKey, domain) {
    const verdict = domainBudget.consume(clientKey || "unknown", domain);
    if (!verdict.allowed) {
      return {
        status: 429,
        retryAfterMs: verdict.retryAfterMs,
        body: {
          ...formatErrorResponse(
            "DOMAIN_BUDGET_EXCEEDED",
            "Distinct outbound domain budget exceeded for this client. Retry later.",
          ),
          retryAfterMs: verdict.retryAfterMs,
        },
      };
    }
    return null;
  }

  async function resolveTomlInternal(domain, clientKey) {
    const cachedPos = tomlPositiveCache.get(domain);
    if (cachedPos) {
      return { ok: true, value: cachedPos, cached: true };
    }

    const cachedNeg = tomlNegativeCache.get(domain);
    if (cachedNeg) {
      return { ok: false, error: cachedNeg, cached: true };
    }

    const budgetError = checkDomainBudget(clientKey, domain);
    if (budgetError) {
      return { ok: false, error: budgetError, cached: false };
    }

    if (inFlightToml.has(domain)) {
      return inFlightToml.get(domain);
    }

    const url = `https://${domain}/.well-known/stellar.toml`;
    const work = (async () => {
      try {
        const fetched = await guarded.guardedGet(url, {
          accept: "text/plain, application/toml;q=0.9",
          allowedContentTypes: TOML_ALLOWED_CONTENT_TYPES,
        });
        const parsed = parseStellarTomlSummary(fetched.text);
        const value = {
          domain,
          url: fetched.url,
          fetchedAt: fetched.fetchedAt,
          raw: fetched.text,
          fields: parsed.fields,
          documentation: parsed.documentation,
          currencies: parsed.currencies,
        };
        tomlPositiveCache.set(domain, value);
        return { ok: true, value, cached: false };
      } catch (err) {
        const mapped = toRouteError(err);
        tomlNegativeCache.set(domain, mapped);
        return { ok: false, error: mapped, cached: false };
      }
    })().finally(() => {
      inFlightToml.delete(domain);
    });

    inFlightToml.set(domain, work);
    return work;
  }

  async function resolveToml({ domain: rawDomain, clientKey = "unknown" }) {
    let domain;
    try {
      domain = validateDomainInput(rawDomain);
    } catch (err) {
      return toRouteError(err);
    }

    const outcome = await resolveTomlInternal(domain, clientKey);
    if (!outcome.ok) return outcome.error;
    return { status: 200, body: outcome.value, retryAfterMs: null };
  }

  async function resolveFederation({ address: rawAddress, clientKey = "unknown" }) {
    let parsedAddress;
    try {
      parsedAddress = parseFederationAddress(rawAddress);
    } catch (err) {
      return toRouteError(err);
    }

    const cacheKey = parsedAddress.address.toLowerCase();

    const cachedPos = fedPositiveCache.get(cacheKey);
    if (cachedPos) {
      return { status: 200, body: cachedPos, retryAfterMs: null };
    }

    const cachedNeg = fedNegativeCache.get(cacheKey);
    if (cachedNeg) {
      return cachedNeg;
    }

    if (inFlightFederation.has(cacheKey)) {
      return inFlightFederation.get(cacheKey);
    }

    const work = (async () => {
      const tomlOutcome = await resolveTomlInternal(parsedAddress.domain, clientKey);
      if (!tomlOutcome.ok) {
        // Do not negatively cache client-specific 429 budget errors.
        if (tomlOutcome.error.status !== 429) {
          fedNegativeCache.set(cacheKey, tomlOutcome.error);
        }
        return tomlOutcome.error;
      }

      const federationServer = tomlOutcome.value.fields?.FEDERATION_SERVER;
      if (typeof federationServer !== "string" || !federationServer.trim()) {
        const missingErr = {
          status: 404,
          body: formatErrorResponse(
            "FEDERATION_SERVER_MISSING",
            `${parsedAddress.domain} does not publish a FEDERATION_SERVER in stellar.toml.`,
          ),
          retryAfterMs: null,
        };
        fedNegativeCache.set(cacheKey, missingErr);
        return missingErr;
      }

      let federationUrl;
      try {
        const base = new URL(federationServer.trim());
        base.searchParams.set("type", "name");
        base.searchParams.set("q", parsedAddress.address);
        federationUrl = base.toString();
      } catch {
        const invalidErr = {
          status: 502,
          body: formatErrorResponse(
            REFUSAL_CODES.INVALID_URL,
            `${parsedAddress.domain} published an invalid FEDERATION_SERVER URL.`,
          ),
          retryAfterMs: null,
        };
        fedNegativeCache.set(cacheKey, invalidErr);
        return invalidErr;
      }

      try {
        const fetched = await guarded.guardedGet(federationUrl, {
          accept: "application/json",
          allowedContentTypes: FEDERATION_ALLOWED_CONTENT_TYPES,
          onResolvedDomain: (host) => {
            if (host !== parsedAddress.domain) {
              const budgetErr = checkDomainBudget(clientKey, host);
              if (budgetErr) {
                const err = new GuardedFetchError(
                  "DOMAIN_BUDGET_EXCEEDED",
                  budgetErr.body.error.message,
                  { status: 429 },
                );
                err.retryAfterMs = budgetErr.retryAfterMs;
                throw err;
              }
            }
          },
        });

        let payload;
        try {
          payload = JSON.parse(fetched.text);
        } catch {
          const invalidJson = {
            status: 502,
            body: formatErrorResponse(
              "INVALID_FEDERATION_RESPONSE",
              "Federation server did not return valid JSON.",
            ),
            retryAfterMs: null,
          };
          fedNegativeCache.set(cacheKey, invalidJson);
          return invalidJson;
        }

        const rawAccount =
          typeof payload?.account_id === "string"
            ? payload.account_id.trim()
            : typeof payload?.account === "string"
              ? payload.account.trim()
              : "";

        if (!StellarSdk.StrKey.isValidEd25519PublicKey(rawAccount)) {
          const badAccount = {
            status: 502,
            body: formatErrorResponse(
              "INVALID_FEDERATION_RESPONSE",
              "Federation server did not return a valid Stellar account id.",
            ),
            retryAfterMs: null,
          };
          fedNegativeCache.set(cacheKey, badAccount);
          return badAccount;
        }

        const result = {
          stellarAddress: parsedAddress.address,
          accountId: rawAccount,
          memoType: typeof payload.memo_type === "string" ? payload.memo_type : null,
          memo:
            payload.memo !== undefined && payload.memo !== null
              ? String(payload.memo)
              : null,
          federationServer: federationServer.trim(),
          fetchedAt: fetched.fetchedAt,
        };

        fedPositiveCache.set(cacheKey, result);
        return { status: 200, body: result, retryAfterMs: null };
      } catch (err) {
        if (err instanceof GuardedFetchError && err.code === "DOMAIN_BUDGET_EXCEEDED") {
          return {
            status: 429,
            retryAfterMs: err.retryAfterMs ?? 0,
            body: {
              ...formatErrorResponse(err.code, err.message),
              retryAfterMs: err.retryAfterMs ?? 0,
            },
          };
        }
        const mapped = toRouteError(err);
        fedNegativeCache.set(cacheKey, mapped);
        return mapped;
      }
    })().finally(() => {
      inFlightFederation.delete(cacheKey);
    });

    inFlightFederation.set(cacheKey, work);
    return work;
  }

  return {
    resolveToml,
    resolveFederation,
  };
}
