import express from "express";
import cors from "cors";
import * as StellarSdk from "@stellar/stellar-sdk";
import { mapBalances } from "./mapBalances.js";
import { createRateLimiter } from "./rateLimit.js";
import { resolveNetwork, resolveRequestNetwork } from "./networkConfig.js";
import { mapTransactionFee, mapTransactionSources } from "./transactionFee.js";
import { createStreamGateway } from "./streamGateway.js";
import { contractStatus, createSorobanRpcClient } from "./sorobanRpc.js";
import {
  SHARED_STATE_PREFIX,
  createSharedStateFromEnv,
  resolveInstanceId,
  resolveTrustProxy,
  sharedKey,
} from "./sharedState.js";

const BUILDER_PAGE_MAX = 50;

function pageNumber(value, fallback, label, min) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^(0|[1-9]\d*)$/.test(value)) {
    throw new Error(`Invalid ${label}`);
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > 0xffffffff) {
    throw new Error(`Invalid ${label}`);
  }
  return number;
}

function readValue(result) {
  return result?.value ?? null;
}

/**
 * Build the Kitewell Express app.
 *
 * Every piece of ambient state (env vars, Horizon server, rate-limit buckets)
 * is created per call so tests can exercise routes without network access or
 * module-load side effects.
 *
 * @param {object} [options]
 * @param {object} [options.horizon] Horizon server to use for every request
 *   network, or a map `{ TESTNET, FUTURENET }` of servers (tests). Defaults to
 *   one real `StellarSdk.Horizon.Server` per network, created on first use.
 * @param {object} [options.rpc] Soroban RPC client for every network, or a
 *   `{ TESTNET, FUTURENET }` map of clients.
 * @param {Record<string, string|undefined>} [options.env] Environment source;
 *   defaults to `process.env`.
 * @param {object} [options.streamLimits] Override stream limits for tests.
 * @param {object} [options.sharedState] Shared-state implementation (tests);
 *   defaults to the in-memory store, or the networked store when
 *   SHARED_STATE_URL is set.
 * @param {string} [options.instanceId] Instance id for logs and /health.
 * @param {boolean|number|string} [options.trustProxy] Express trust-proxy
 *   setting; defaults to TRUST_PROXY env (off unless configured).
 * @returns {import("express").Express} The configured app (not listening).
 */
export function createApp({ horizon, rpc, env = process.env, streamLimits, sharedState, instanceId, trustProxy } = {}) {
  const {
    network: NETWORK,
    passphrase: NETWORK_PASSPHRASE,
    horizonUrl: HORIZON_URL,
    friendbotUrl: FRIENDBOT_URL,
    explorerBase: EXPLORER_BASE,
    sorobanRpcUrl: SOROBAN_RPC_URL,
  } = resolveNetwork(env);

  /** Per-IP rate limiting on /api/* (in-memory, no external store) */
  const RATE_LIMIT_WINDOW_MS = Number(env.RATE_LIMIT_WINDOW_MS) || 60_000;
  const RATE_LIMIT_MAX = Number(env.RATE_LIMIT_MAX) || 60;

  /** Optional: set after deploying contracts/kitewell on Testnet */
  const KITEWELL_CONTRACT_ID = env.KITEWELL_CONTRACT_ID || null;

  const shared = sharedState || createSharedStateFromEnv(env);
  const statePrefix = env.SHARED_STATE_PREFIX || SHARED_STATE_PREFIX;
  const INSTANCE_ID = resolveInstanceId(env, instanceId);
  const TRUST_PROXY = trustProxy !== undefined ? trustProxy : resolveTrustProxy(env);

  // Shared-store failure tracking for /health. Policies: reads fail open to
  // local caches/limits, new streams fail closed.
  let sharedHealthy = true;
  const storeErrorLoggedAt = new Map();
  function onStoreError(feature, error) {
    sharedHealthy = false;
    const now = Date.now();
    const last = storeErrorLoggedAt.get(feature) || 0;
    if (now - last >= 5000) {
      storeErrorLoggedAt.set(feature, now);
      console.warn(JSON.stringify({
        level: "warn",
        ts: new Date(now).toISOString(),
        instanceId: INSTANCE_ID,
        feature,
        event: "shared_state_error",
        reason: error && typeof error.message === "string" ? error.message : "shared state error",
      }));
    }
  }
  function onStoreOk() {
    sharedHealthy = true;
  }

  /** Horizon servers created lazily per network, so a read for one network
   * can never reuse a client pointed at another network's Horizon. */
  const serversByNetwork = new Map();
  const rpcByNetwork = new Map();

  function rpcFor(network) {
    const supplied = rpc && (typeof rpc.simulateRead === "function" ||
      typeof rpc.simulateTransaction === "function" ? rpc : rpc[network]);
    if (supplied?.simulateRead) return supplied;
    if (!rpcByNetwork.has(network)) {
      const config = resolveRequestNetwork(network);
      rpcByNetwork.set(network, createSorobanRpcClient({
        rpcUrl: network === NETWORK ? SOROBAN_RPC_URL : config.sorobanRpcUrl,
        passphrase: config.passphrase,
        server: supplied,
      }));
    }
    return rpcByNetwork.get(network);
  }

  function serverFor(network) {
    if (horizon) {
      // A single injected server serves every network (existing tests); a map
      // lets a test give each network its own stub.
      return typeof horizon.loadAccount === "function"
        ? horizon
        : horizon[network];
    }
    if (!serversByNetwork.has(network)) {
      const url =
        network === NETWORK
          ? HORIZON_URL
          : resolveRequestNetwork(network).horizonUrl;
      serversByNetwork.set(network, new StellarSdk.Horizon.Server(url));
    }
    return serversByNetwork.get(network);
  }

  /**
   * Resolve `?network=` (or the `x-kitewell-network` header) for a read.
   * Sends a 400 and returns `null` for an unsupported value so every route
   * rejects unknown networks the same way.
   */
  function requestNetwork(req, res) {
    const requested = req.query.network ?? req.get("x-kitewell-network");
    let config;
    try {
      config = resolveRequestNetwork(requested);
    } catch (err) {
      res.status(400).json({ error: err.message });
      return null;
    }

    // The configured network keeps its env URL overrides; any other network
    // uses its own preset URLs.
    const isConfigured = config.network === NETWORK;
    return {
      ...config,
      horizonUrl: isConfigured ? HORIZON_URL : config.horizonUrl,
      explorerBase: isConfigured ? EXPLORER_BASE : config.explorerBase,
      sorobanRpcUrl: isConfigured ? SOROBAN_RPC_URL : config.sorobanRpcUrl,
    };
  }

  const app = express();
  app.set("trust proxy", TRUST_PROXY);
  app.locals.instanceId = INSTANCE_ID;
  app.locals.sharedState = shared;
  app.locals.trustProxy = TRUST_PROXY;

  // Response cache values live in shared state with a short TTL; a store
  // outage falls back to this instance's local cache.
  const CACHE_TTL_MS = 5000;
  const VERSION_TTL_MS = 24 * 60 * 60_000;
  const localCache = new Map();
  const localVersions = new Map();
  const cacheKey = (network, address, route) => `${network}:${address}:${route}`;
  const accountKey = (network, address) => `${network}:${address}`;
  const cacheStateKey = (key) => sharedKey(statePrefix, "cache", key);
  const versionStateKey = (owner) => sharedKey(statePrefix, "cachever", owner);

  async function versionOf(owner) {
    try {
      const raw = await shared.get(versionStateKey(owner));
      onStoreOk();
      return Number(raw) || 0;
    } catch (error) {
      onStoreError("cache", error);
      return localVersions.get(owner) || 0;
    }
  }

  async function cached(key) {
    try {
      const raw = await shared.get(cacheStateKey(key));
      onStoreOk();
      if (raw === null || raw === undefined) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    } catch (error) {
      onStoreError("cache", error);
      const entry = localCache.get(key);
      if (entry && entry.expires > Date.now()) return entry.value;
      localCache.delete(key);
      return null;
    }
  }

  async function save(key, value, owner, version) {
    try {
      const current = Number(await shared.get(versionStateKey(owner))) || 0;
      if (current !== version) return value;
      await shared.set(cacheStateKey(key), JSON.stringify(value), CACHE_TTL_MS);
      onStoreOk();
      return value;
    } catch (error) {
      onStoreError("cache", error);
      if ((localVersions.get(owner) || 0) !== version) return value;
      if (localCache.size >= 500) localCache.delete(localCache.keys().next().value);
      localCache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
      return value;
    }
  }

  function invalidateCache(network, account) {
    const owner = accountKey(network, account);
    localVersions.set(owner, (localVersions.get(owner) || 0) + 1);
    const prefix = `${owner}:`;
    for (const key of localCache.keys()) if (key.startsWith(prefix)) localCache.delete(key);
    try {
      const bumped = shared.incr(versionStateKey(owner), VERSION_TTL_MS);
      if (bumped && typeof bumped.then === "function") {
        bumped.then(() => onStoreOk(), (error) => onStoreError("cache", error));
      } else {
        onStoreOk();
      }
    } catch (error) {
      onStoreError("cache", error);
    }
  }

  const gateway = createStreamGateway({
    serverFor,
    limits: streamLimits,
    state: shared,
    prefix: statePrefix,
    instanceId: INSTANCE_ID,
    onStoreError,
    onStoreOk,
    invalidate(network, account) {
      invalidateCache(network, account);
    },
  });
  app.locals.closeStreams = gateway.shutdown;

  /** One JSON log line per request: method, path, status, ms */
  function requestLogger(req, res, next) {
    const start = process.hrtime.bigint();
    res.on("finish", () => {
      const ms =
        Math.round((Number(process.hrtime.bigint() - start) / 1e6) * 10) / 10;
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          ms,
          instanceId: INSTANCE_ID,
        }),
      );
    });
    next();
  }

  /** Fixed-window per-IP rate limiter shared through shared state */
  const rateLimit = createRateLimiter({
    windowMs: RATE_LIMIT_WINDOW_MS,
    max: RATE_LIMIT_MAX,
    state: shared,
    prefix: statePrefix,
    onStoreError,
    onStoreOk,
  });

  app.use(cors({ origin: true }));
  app.use(express.json());
  app.use(requestLogger);
  app.use("/api", rateLimit);

  app.get("/health", async (_req, res) => {
    let healthy = sharedHealthy;
    try {
      if (typeof shared.ping === "function") {
        const pong = await shared.ping();
        if (pong === false) {
          onStoreError("health", new Error("shared state ping failed"));
          healthy = false;
        } else {
          onStoreOk();
          healthy = true;
        }
      }
    } catch (error) {
      onStoreError("health", error);
      healthy = false;
    }
    res.json({
      ok: healthy,
      status: healthy ? "ok" : "degraded",
      degraded: !healthy,
      service: "kitewell-backend",
      instanceId: INSTANCE_ID,
      sharedState: { kind: shared.kind || "memory", healthy },
      network: NETWORK,
      horizon: HORIZON_URL,
    });
  });

  app.get("/api/network", async (_req, res) => {
    let status = KITEWELL_CONTRACT_ID ? "configured" : "not_deployed";
    if (KITEWELL_CONTRACT_ID) {
      try {
        status = await contractStatus(rpcFor(NETWORK), KITEWELL_CONTRACT_ID);
      } catch {
        // Keep network configuration available during RPC outages.
      }
    }
    res.json({
      network: NETWORK,
      horizonUrl: HORIZON_URL,
      friendbotUrl: FRIENDBOT_URL,
      explorerBase: EXPLORER_BASE,
      sorobanRpcUrl: SOROBAN_RPC_URL,
      passphrase: NETWORK_PASSPHRASE,
      contract: {
        kitewell: KITEWELL_CONTRACT_ID,
        status,
      },
    });
  });

  function registryRequest(req, res) {
    const network = requestNetwork(req, res);
    if (!network) return null;
    if (!KITEWELL_CONTRACT_ID) {
      res.status(503).json({ error: "Kitewell contract is not configured" });
      return null;
    }
    return network;
  }

  function registryFailure(res, error) {
    if (/archived|restore/i.test(error?.message || "")) {
      return res.status(502).json({ error: "Contract or registry entry is archived" });
    }
    if (error?.simulation && /not found|missing value|unknown contract/i.test(error.message)) {
      return res.status(404).json({ error: "Contract not found on selected network" });
    }
    return res.status(502).json({ error: "Soroban RPC request failed" });
  }

  app.get("/api/registry", async (req, res) => {
    const network = registryRequest(req, res);
    if (!network) return;
    const client = rpcFor(network.network);
    try {
      const [labName, builderCount, paused, admin, pendingAdmin] = await Promise.all([
        client.simulateRead(KITEWELL_CONTRACT_ID, "lab_name"),
        client.simulateRead(KITEWELL_CONTRACT_ID, "builder_count"),
        client.simulateRead(KITEWELL_CONTRACT_ID, "paused"),
        client.simulateRead(KITEWELL_CONTRACT_ID, "get_admin"),
        client.simulateRead(KITEWELL_CONTRACT_ID, "get_pending_admin"),
      ]);
      res.json({
        contractId: KITEWELL_CONTRACT_ID,
        labName: readValue(labName),
        builderCount: readValue(builderCount),
        paused: readValue(paused),
        admin: readValue(admin),
        pendingAdmin: readValue(pendingAdmin),
        ledger: Math.max(...[labName, builderCount, paused, admin, pendingAdmin]
          .map((result) => result?.ledger || 0)) || (await client.getLatestLedger()).sequence,
      });
    } catch (error) {
      registryFailure(res, error);
    }
  });

  app.get("/api/registry/builders", async (req, res) => {
    const network = registryRequest(req, res);
    if (!network) return;
    let start;
    let limit;
    try {
      start = pageNumber(req.query.start, 0, "start", 0);
      limit = pageNumber(req.query.limit, 10, "limit", 1);
      if (limit > BUILDER_PAGE_MAX) throw new Error("Invalid limit");
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const client = rpcFor(network.network);
    try {
      // The contract itself enforces a 50-address cap. Count determines whether
      // another page exists even when this request uses the full cap.
      const [page, count] = await Promise.all([
        client.simulateRead(KITEWELL_CONTRACT_ID, "list_builders", [start, limit]),
        client.simulateRead(KITEWELL_CONTRACT_ID, "builder_count"),
      ]);
      const addresses = readValue(page) || [];
      const rows = await Promise.all(addresses.map(async (address) => ({
        address,
        name: readValue(await client.simulateRead(KITEWELL_CONTRACT_ID, "get_builder", [address])),
      })));
      const next = start + rows.length;
      res.json({ start, limit, rows, nextStart: next < readValue(count) ? next : null });
    } catch (error) {
      registryFailure(res, error);
    }
  });

  app.get("/api/registry/builders/:address", async (req, res) => {
    const network = registryRequest(req, res);
    if (!network) return;
    const { address } = req.params;
    if (!StellarSdk.StrKey.isValidEd25519PublicKey(address)) {
      return res.status(400).json({ error: "Invalid Stellar public key" });
    }
    try {
      const name = readValue(await rpcFor(network.network)
        .simulateRead(KITEWELL_CONTRACT_ID, "get_builder", [address]));
      if (name === null) return res.status(404).json({ error: "Builder not found" });
      res.json({ address, name });
    } catch (error) {
      registryFailure(res, error);
    }
  });

  app.get("/api/account/:address", async (req, res) => {
    const { address } = req.params;
    if (!StellarSdk.StrKey.isValidEd25519PublicKey(address)) {
      return res.status(400).json({ error: "Invalid Stellar public key" });
    }

    const network = requestNetwork(req, res);
    if (!network) return;
    const owner = accountKey(network.network, address);
    const version = await versionOf(owner);
    const key = cacheKey(network.network, address, `account:v${version}`);
    const hit = await cached(key);
    if (hit) return res.json(hit);

    try {
      const account = await serverFor(network.network).loadAccount(address);
      const balances = mapBalances(account.balances);

      res.json(await save(key, {
        id: account.id,
        sequence: account.sequenceNumber(),
        subentryCount: account.subentry_count,
        lastModifiedLedger: account.last_modified_ledger ?? null,
        thresholds: account.thresholds,
        balances,
        signers: account.signers || [],
        dataEntries: Object.entries(account.data_attr || {})
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([name, value]) => ({ name, value })),
        explorerUrl: `${network.explorerBase}/account/${address}`,
      }, owner, version));
    } catch (err) {
      const status = err?.response?.status || 404;
      res.status(status === 404 ? 404 : 502).json({
        error:
          status === 404
            ? `Account not found on ${network.label}. Fund with Friendbot first.`
            : "Horizon request failed",
        detail: err?.message,
      });
    }
  });

  app.get("/api/payments/:address", async (req, res) => {
    const { address } = req.params;
    const limit = Math.min(Number(req.query.limit) || 15, 50);
    const cursor = req.query.cursor;

    if (!StellarSdk.StrKey.isValidEd25519PublicKey(address)) {
      return res.status(400).json({ error: "Invalid Stellar public key" });
    }

    const network = requestNetwork(req, res);
    if (!network) return;
    const owner = accountKey(network.network, address);
    const version = await versionOf(owner);
    const key = cacheKey(network.network, address, `payments:${limit}:${cursor ?? ""}:v${version}`);
    const hit = await cached(key);
    if (hit) return res.json(hit);

    try {
      let request = serverFor(network.network)
        .payments()
        .forAccount(address)
        .limit(limit)
        .order("desc");

      // Embeds each payment's transaction record when supported
      if (typeof request.join === "function") {
        request = request.join("transactions");
      }

      // Paging backwards from the caller's cursor; omit it for the first page.
      if (cursor) request = request.cursor(cursor);

      const payments = await request.call();

      const records = payments.records
        .filter((p) => p.type === "payment")
        .map((p) => ({
          id: p.id,
          from: p.from,
          to: p.to,
          amount: p.amount,
          asset_type: p.asset_type,
          asset_code: p.asset_code || "XLM",
          transaction_hash: p.transaction_hash,
          created_at: p.created_at,
          ...mapTransactionFee(p.transaction),
          ...mapTransactionSources(p.transaction),
          ...(typeof p.transaction?.memo_type === "string"
            ? {
                memo_type: p.transaction.memo_type,
                memo: p.transaction.memo ?? null,
                memo_bytes: p.transaction.memo_bytes ?? null,
              }
            : {}),
          explorerUrl: `${network.explorerBase || EXPLORER_BASE}/tx/${p.transaction_hash}`,
        }));

      // A full page of raw records means there may be older ones; the cursor
      // is the last raw record (pre-filter) so nothing is skipped between pages.
      const lastRaw = payments.records[payments.records.length - 1];
      const nextCursor =
        payments.records.length < limit ? null : (lastRaw?.paging_token ?? null);

      res.json(await save(key, { records, nextCursor }, owner, version));
    } catch (err) {
      if (err?.response?.status === 400) {
        return res.status(400).json({ error: "Invalid cursor" });
      }
      res.status(502).json({
        error: "Could not load payments",
        detail: err?.message,
      });
    }
  });

  app.get("/api/stream/account/:address", async (req, res) => {
    const network = requestNetwork(req, res);
    if (network) await gateway.handle(req, res, network);
  });

  return app;
}
