import express from "express";
import { readFileSync } from "node:fs";
import cors from "cors";
import * as StellarSdk from "@stellar/stellar-sdk";
import { mapBalances } from "./mapBalances.js";
import { parseTrustProxy } from "./clientKey.js";
import { createMemoryStore, createRateLimiter, rateLimitOptionsFromEnv } from "./rateLimit.js";
import { resolveRequestNetwork } from "./networkConfig.js";
import { randomUUID } from "node:crypto";
import { createSponsorService } from "./sponsorService.js";
import { innerHashForAudit, SponsorRefusal } from "./sponsorPolicy.js";
import { mapTransactionFee, mapTransactionSources } from "./transactionFee.js";
import { createStreamGateway } from "./streamGateway.js";
import {
  SHARED_STATE_PREFIX,
  createSharedRateLimitStore,
  createSharedStateFromEnv,
  resolveInstanceId,
} from "./sharedState.js";
import { securityHeaders } from "./securityHeaders.js";
import { resolveContractIds } from "./contractIds.js";
import { createSorobanRpcClient, readContractInstance } from "./sorobanRpc.js";
import { listRegistryEvents, listRegistryGaps } from "./indexer.js";
import { checkContractStatus } from "./contractStatus.js";
import { createVerificationService, isVerificationAddress, VERIFICATION_STATUS } from "./verification.js";
import { createWebhookDispatcher, createWebhookManager } from "./webhooks.js";
import { createMultisigProposalService } from "./multisigProposals.js";
import { loadConfigOrThrow, configToEnv } from "./config.js";
import { validateRouteRequest } from "./routeValidation.js";
import { createCacheTtlMap } from "./cacheTtlMap.js";
import { createRequestIdMiddleware } from "./requestIdMiddleware.js";
import { formatErrorResponse } from "./errorResponseShape.js";
import {
  AuthError,
  createAuthService,
  resolveAuthConfig,
} from "./auth.js";
import {
  appendAuditEntry,
  auditSnapshotToNdjson,
  readAuditEntries,
  snapshotAuditLog,
} from "./auditLog.js";
import {
  TransactionError,
  createTransactionService,
} from "./transactionService.js";
import {
  fetchBalanceHistory,
  normalizeAsset,
  normalizeInterval,
  parseRange,
  parseIncludeEvents,
  parseTimeValue,
} from "./balanceHistory.js";
import {
  createTracer,
  hostOf,
  tracingMiddleware,
  TRACEPARENT_HEADER,
} from "./tracing.js";

const ACCOUNT_BATCH_MAX = 20;

function readValue(result) {
  return result?.value ?? null;
}

/** Machine-readable route description, served at `/openapi.json`. */
const openApiDocument = JSON.parse(
  readFileSync(new URL("./openapi.json", import.meta.url), "utf8"),
);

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
 *   defaults to `process.env`. Ignored when `options.config` is given.
 * @param {object} [options.config] Config object returned by `loadConfig()`.
 *   Tests pass an explicit object so they do not depend on environment values.
 * @param {object} [options.streamLimits] Override stream limits for tests.
 * @param {object} [options.store] Persistence handle from `openStore`. Tests
 *   inject a memory driver; production passes the migrated file store.
 * @param {object} [options.rateLimit] Limiter overrides: `store`, `now`,
 *   `subjectOf` (see `createRateLimiter`).
 * @returns {import("express").Express} The configured app (not listening).
 */
export function createApp({
  horizon,
  rpc,
  env = process.env,
  config,
  streamLimits,
  store = null,
  sponsorLedger,
  sponsorRpc,
  sponsorFetchRoot,
  sponsorClock,
  rateLimit: rateLimitOverrides,
  auth: authOverrides,
  transactions: transactionOptions,
  verification: verificationOptions,
  webhooks: webhookOptions,
  sharedState,
  instanceId,
  tracer,
  exporter,
  samplingRatio,
} = {}) {
  const cfg = config ?? loadConfigOrThrow(env);
  const activeTracer =
    tracer ??
    createTracer({
      exporter,
      samplingRatio,
      env,
    });
  const {
    network: NETWORK,
    passphrase: NETWORK_PASSPHRASE,
    horizonUrl: HORIZON_URL,
    friendbotUrl: FRIENDBOT_URL,
    explorerBase: EXPLORER_BASE,
    sorobanRpcUrl: SOROBAN_RPC_URL,
  } = cfg.network;

  /** Kitewell contract id per network, `null` where none is configured. */
  const contractIds = resolveContractIds(
    { ...env, KITEWELL_CONTRACT_ID: cfg.contractId ?? "" },
    NETWORK,
  );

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

  /** Trace-aware Soroban RPC client for one request: every read is a short
   * client span with the target host, operation, duration and outcome. */
  function tracedRpcFor(req, network) {
    const base = rpcFor(network);
    const targetHost = hostOf(
      networkConfigFor(network).sorobanRpcUrl,
    );
    const parent = req?.trace ?? null;
    const wrap = (name, attributes, run) =>
      parent
        ? activeTracer.withSpan(parent, name, "CLIENT", attributes, run)
        : run();
    return {
      simulateRead: (contractId, method, args) =>
        wrap(
          `soroban.rpc.simulateRead ${method}`,
          {
            "server.address": targetHost,
            "rpc.system": "soroban",
            "rpc.service": contractId,
            "rpc.method": method,
          },
          () => base.simulateRead(contractId, method, args),
        ),
      getLedgerEntries: (...keys) =>
        wrap(
          "soroban.rpc.getLedgerEntries",
          { "server.address": targetHost, "rpc.system": "soroban", "rpc.method": "getLedgerEntries" },
          () => base.getLedgerEntries(...keys),
        ),
      getLatestLedger: () =>
        wrap(
          "soroban.rpc.getLatestLedger",
          { "server.address": targetHost, "rpc.system": "soroban", "rpc.method": "getLatestLedger" },
          () => base.getLatestLedger(),
        ),
      getEvents: (request) =>
        wrap(
          "soroban.rpc.getEvents",
          { "server.address": targetHost, "rpc.system": "soroban", "rpc.method": "getEvents" },
          () => base.getEvents(request),
        ),
    };
  }

  function horizonHostFor(network) {
    return hostOf(networkConfigFor(network).horizonUrl);
  }

  function traceHorizon(req, name, network, operation, run) {
    const parent = req?.trace ?? null;
    const attributes = {
      "server.address": horizonHostFor(network),
      "http.method": "GET",
      "horizon.operation": operation,
      ...(req?.params?.address ? { "stellar.account": req.params.address } : {}),
    };
    return parent
      ? activeTracer.withSpan(parent, name, "CLIENT", attributes, run)
      : run();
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

  // The configured network keeps its env URL overrides; any other network
  // uses its own preset URLs.
  function applyNetworkOverrides(network) {
    if (!network) return null;
    const isConfigured = network.network === NETWORK;
    return {
      ...network,
      horizonUrl: isConfigured ? HORIZON_URL : network.horizonUrl,
      friendbotUrl: isConfigured ? FRIENDBOT_URL : network.friendbotUrl,
      explorerBase: isConfigured ? EXPLORER_BASE : network.explorerBase,
      sorobanRpcUrl: isConfigured ? SOROBAN_RPC_URL : network.sorobanRpcUrl,
    };
  }

  /**
   * Resolve the request's network for a route that validates its own input.
   * Sends a 400 and returns `null` for an unsupported value.
   */
  function requestNetwork(req, res, requested = req.query.network ?? req.get("x-kitewell-network")) {
    let config;
    try {
      config = resolveRequestNetwork(requested);
    } catch (err) {
      res.status(400).json({ error: err.message });
      return null;
    }
    return applyNetworkOverrides(config);
  }

  function networkConfigFor(requested) {
    return applyNetworkOverrides(resolveRequestNetwork(requested));
  }

  const effectiveEnv = configToEnv(cfg);
  const app = express();
  // Forwarded addresses are ignored unless a trusted proxy is configured.
  app.set("trust proxy", parseTrustProxy(env.TRUST_PROXY));
  const sponsorService = effectiveEnv.SPONSOR_SEED ? createSponsorService({
    env: { ...effectiveEnv, NETWORK, HORIZON_URL, SOROBAN_RPC_URL, KITEWELL_CONTRACT_ID: contractIds[NETWORK] ?? "" }, passphrase: NETWORK_PASSPHRASE, horizon: serverFor(NETWORK),
    ledger: sponsorLedger, rpc: sponsorRpc, fetchRoot: sponsorFetchRoot, clock: sponsorClock,
  }) : null;
  app.locals.sponsorService = sponsorService;
  app.locals.store = store;

  // Auth, audit and transaction records share the persistent store. When the
  // app is created without one (existing tests, ephemeral runs) they use an
  // isolated memory store so those routes still work.
  const persistence = store || createMemoryStore();
  let authConfig = resolveAuthConfig(env);
  if (authOverrides) {
    if (authOverrides.enabled === false) {
      authConfig = { enabled: false };
    } else if (authOverrides.serverSeed && authOverrides.tokenSecret) {
      authConfig = {
        enabled: true,
        ...authConfig,
        ...authOverrides,
      };
    } else if (authConfig.enabled) {
      authConfig = { ...authConfig, ...authOverrides };
    }
  }
  const authService = authConfig.enabled
    ? createAuthService({
        serverSeed: authConfig.serverSeed,
        tokenSecret: authConfig.tokenSecret,
        homeDomain: authConfig.homeDomain,
        challengeTtlSec: authConfig.challengeTtlSec,
        tokenTtlSec: authConfig.tokenTtlSec,
        store: persistence,
        horizonFor: serverFor,
        now: authOverrides?.now ?? (() => Date.now()),
      })
    : null;
  app.locals.authService = authService;

  const verificationService = createVerificationService({
    horizonFor: serverFor,
    ...(verificationOptions ?? {}),
  });
  app.locals.verificationService = verificationService;

  const webhookManager = createWebhookManager({
    store: persistence,
    resolveHost: webhookOptions?.resolveHost,
    now: webhookOptions?.now ?? (() => Date.now()),
    ...(webhookOptions ?? {}),
  });
  const webhookDispatcher = createWebhookDispatcher({
    store: persistence,
    manager: webhookManager,
    ...(webhookOptions ?? {}),
  });
  app.locals.webhookManager = webhookManager;
  app.locals.webhookDispatcher = webhookDispatcher;

  const auditOperators = String(env.AUDIT_OPERATORS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const auditRetentionText = String(env.AUDIT_RETENTION ?? "").trim();
  if (auditRetentionText && !/^\d+$/.test(auditRetentionText)) {
    throw new Error(`Invalid AUDIT_RETENTION "${auditRetentionText}": use a whole number.`);
  }
  app.locals.auditOperators = auditOperators;
  app.locals.auditRetention = auditRetentionText ? Number(auditRetentionText) : 10000;

  const transactionService = createTransactionService({
    store: persistence,
    horizonFor: serverFor,
    rpcFor,
    ...(transactionOptions ?? {}),
  });
  app.locals.transactionService = transactionService;
  app.locals.closeBackground = () => {
    transactionService.close();
    void webhookDispatcher.stop();
    if (!store) void persistence.close();
  };
  const multisigProposals = store
    ? createMultisigProposalService({
        store,
        serverFor,
        resolveNetwork: networkConfigFor,
      })
    : null;
  app.locals.multisigProposals = multisigProposals;
  app.locals.closeMultisigProposals = () => multisigProposals?.close();
  const readCache = new Map();
  const cacheVersion = new Map();
  const balanceHistoryCache = createCacheTtlMap({ ttlMs: 60_000 });
  const cacheKey = (network, address, route) => `${network}:${address}:${route}`;
  const accountKey = (network, address) => `${network}:${address}`;
  const cached = (key) => {
    const entry = readCache.get(key);
    if (entry && entry.expires > Date.now()) return entry.value;
    readCache.delete(key);
    return null;
  };
  const save = (key, value, owner, version) => {
    if ((cacheVersion.get(owner) || 0) !== version) return value;
    if (readCache.size >= 500) readCache.delete(readCache.keys().next().value);
    readCache.set(key, { value, expires: Date.now() + 5000 });
    return value;
  };
  // Shared state for several instances (issue #860). Without SHARED_STATE_URL
  // it is this process's memory and limits behave as before.
  const shared = sharedState || createSharedStateFromEnv(env);
  const statePrefix = env.SHARED_STATE_PREFIX || SHARED_STATE_PREFIX;
  const INSTANCE_ID = resolveInstanceId(env, instanceId);
  let sharedHealthy = true;
  let storeErrorLoggedAt = 0;
  function onStoreError(feature, error) {
    sharedHealthy = false;
    const now = Date.now();
    if (now - storeErrorLoggedAt < 5000) return;
    storeErrorLoggedAt = now;
    console.warn(JSON.stringify({
      level: "warn",
      ts: new Date(now).toISOString(),
      instanceId: INSTANCE_ID,
      feature,
      event: "shared_state_error",
      reason: typeof error?.message === "string" ? error.message : "shared state error",
    }));
  }
  function onStoreOk() {
    sharedHealthy = true;
  }
  app.locals.instanceId = INSTANCE_ID;
  app.locals.sharedState = shared;

  const gateway = createStreamGateway({
    serverFor,
    limits: streamLimits,
    state: shared,
    prefix: statePrefix,
    instanceId: INSTANCE_ID,
    onStoreError,
    onStoreOk,
    tracer: activeTracer,
    targetHostFor: horizonHostFor,
    invalidate(network, account) {
      const owner = accountKey(network, account);
      if (!cacheVersion.has(owner) && cacheVersion.size >= 5000) {
        cacheVersion.delete(cacheVersion.keys().next().value);
      }
      cacheVersion.set(owner, (cacheVersion.get(owner) || 0) + 1);
      const prefix = `${owner}:`;
      for (const key of readCache.keys()) if (key.startsWith(prefix)) readCache.delete(key);
    },
  });
  app.locals.closeStreams = gateway.shutdown;

  /** Issue #861: W3C trace context + one trace-aware JSON log line per
   * request, carrying the request id. Replaces the old inline requestLogger. */
  const requestLogger = tracingMiddleware({ tracer: activeTracer });

  /** Token buckets per client and route group (own store per app) */
  const { maxEntries, ...rateLimitOptions } = rateLimitOptionsFromEnv(env);
  const localBuckets = createMemoryStore({ maxEntries });
  const rateLimit = createRateLimiter({
    ...rateLimitOptions,
    // One instance keeps main's token buckets; a networked (or injected)
    // shared state counts every instance against the same budget.
    store: (sharedState || shared.kind === "networked")
      ? createSharedRateLimitStore({
          state: shared,
          prefix: statePrefix,
          fallback: localBuckets,
          onStoreError,
          onStoreOk,
        })
      : localBuckets,
    ...rateLimitOverrides,
  });

  app.disable("x-powered-by");
  app.use(securityHeaders);
  // Request headers are reflected from the preflight, so traceparent and the
  // Authorization header are both allowed; only the exposed list is fixed.
  app.use(cors({ origin: true, exposedHeaders: [TRACEPARENT_HEADER, "X-Request-Id"] }));
  app.use(express.json({ limit: "1mb" }));
  app.use(createRequestIdMiddleware({ logger: () => {} }));
  app.use(requestLogger);
  app.use("/api", rateLimit);
  if (authService) app.use(authService.optionalMiddleware());

  async function recordAudit(req, { action, params, outcome, network, subject }) {
    try {
      await appendAuditEntry(persistence, {
        requestId: req.requestId ?? req.id ?? null,
        subject: subject ?? req.subject ?? "anonymous",
        network: network ?? NETWORK,
        action,
        params,
        outcome,
      });
    } catch (error) {
      console.error("audit:", error?.message);
    }
  }

  function sendAuthError(res, error) {
    if (error instanceof AuthError) {
      return res.status(error.status).json(formatErrorResponse(error.code, error.message));
    }
    console.error("auth:", error?.message);
    return res
      .status(500)
      .json(formatErrorResponse("AUTH_ERROR", "Authentication request failed."));
  }

  // The OpenAPI document lists every route; openapi-contract.test.js fails
  // when a route is added here without being added to it.
  app.get("/openapi.json", (_req, res) => res.json(openApiDocument));

  let healthContract = null;
  app.get("/health", async (req, res) => {
    if (!validateRouteRequest("health", req, res)) return;
    const payload = {
      ok: true,
      service: "kitewell-backend",
      network: NETWORK,
      horizon: HORIZON_URL,
      instanceId: INSTANCE_ID,
      degraded: !sharedHealthy,
      sharedState: { kind: shared.kind || "memory", healthy: sharedHealthy },
    };
    const configuredId = contractIds[NETWORK] ?? null;
    if (configuredId) {
      // Liveness must not hang on, or hammer, Soroban RPC: reuse a recent
      // answer and give up on a slow one.
      if (!healthContract || healthContract.expiresAt <= Date.now()) {
        const value = await Promise.race([
          checkContractStatus({
            network: NETWORK,
            sorobanRpcUrl: SOROBAN_RPC_URL,
            contractId: configuredId,
            rpc: rpcFor(NETWORK),
          }),
          new Promise((resolve) => {
            setTimeout(() => resolve({ status: "unreachable" }), 3_000).unref();
          }),
        ]);
        healthContract = { value, expiresAt: Date.now() + 15_000 };
      }
      const result = healthContract.value;
      payload.contract = {
        contractId: configuredId,
        status: result.status === "missing" ? "contract_not_found" : result.status,
      };
    }
    res.json(payload);
  });

  app.get("/api/contract-status", async (req, res) => {
    const parsed = validateRouteRequest("contractStatus", req, res);
    if (!parsed) return;
    const network = applyNetworkOverrides(
      parsed.network ?? resolveRequestNetwork(req.get("x-kitewell-network") ?? NETWORK),
    );
    const contractId = contractIds[network.network] ?? null;
    const result = await checkContractStatus({
      network: network.network,
      sorobanRpcUrl: network.sorobanRpcUrl,
      contractId,
      rpc: rpcFor(network.network),
    });
    res.json({
      status: result.status === "missing" && contractId ? "contract_not_found" : result.status,
      contractId,
      details: result.details,
    });
  });

  async function verificationFor({ address, network, horizon }) {
    return verificationService.verify({ address, network, horizon });
  }

  app.get("/api/verification", async (req, res) => {
    const parsed = validateRouteRequest("verification", req, res);
    if (!parsed) return;
    const address = parsed.query.builderAddress;
    if (!address || !isVerificationAddress(address)) {
      return res.status(400).json({ error: "builderAddress must be a valid Stellar address" });
    }
    const selected = applyNetworkOverrides(
      parsed.network ?? resolveRequestNetwork(req.get("x-kitewell-network") ?? NETWORK),
    );
    if (!StellarSdk.StrKey.isValidEd25519PublicKey(address)) {
      return res.json({
        status: VERIFICATION_STATUS.NOT_APPLICABLE,
        builderAddress: address,
        address,
        network: selected.network,
        checkedAt: new Date().toISOString(),
      });
    }
    try {
      const result = await verificationFor({
        address,
        network: selected.network,
        horizon: serverFor(selected.network),
      });
      res.json(result);
    } catch (error) {
      res.status(502).json({
        status: VERIFICATION_STATUS.FETCH_FAILED,
        builderAddress: address,
        error: error?.message || "Verification failed",
      });
    }
  });

  app.get("/api/verification/directory", async (req, res) => {
    const parsed = validateRouteRequest("verificationDirectory", req, res);
    if (!parsed) return;
    const selected = applyNetworkOverrides(
      parsed.network ?? resolveRequestNetwork(req.get("x-kitewell-network") ?? NETWORK),
    );
    const rawAddresses = parsed.query.addresses;
    const addresses = rawAddresses
      ? [...new Set(String(rawAddresses).split(",").map((value) => value.trim()).filter(Boolean))]
      : [];
    if (addresses.length > 25) {
      return res.status(400).json({ error: "At most 25 addresses are allowed per directory request." });
    }
    if (addresses.some((address) => !isVerificationAddress(address))) {
      return res.status(400).json({ error: "addresses must contain valid Stellar addresses" });
    }
    const entries = [];
    for (const address of addresses) {
      if (!StellarSdk.StrKey.isValidEd25519PublicKey(address)) {
        entries.push({
          address,
          builderAddress: address,
          status: VERIFICATION_STATUS.NOT_APPLICABLE,
          checkedAt: new Date().toISOString(),
        });
        continue;
      }
      try {
        entries.push(
          await verificationFor({
            address,
            network: selected.network,
            horizon: serverFor(selected.network),
          }),
        );
      } catch (error) {
        entries.push({
          address,
          builderAddress: address,
          status: VERIFICATION_STATUS.FETCH_FAILED,
          error: error?.message || "Verification failed",
        });
      }
    }
    res.json({ entries, total: entries.length });
  });

  function requireWebhookSession(req, res, next) {
    if (!authService) {
      return res
        .status(503)
        .json(formatErrorResponse("AUTH_NOT_CONFIGURED", "Authentication is not configured."));
    }
    return authService.requireMiddleware()(req, res, next);
  }

  app.post("/api/webhooks/subscriptions", requireWebhookSession, async (req, res) => {
    const body = req.body ?? {};
    try {
      const subscription = await webhookManager.createSubscription({
        url: body.url,
        kinds: body.kinds ?? body.events,
        address: body.address ?? null,
        network: req.auth?.network ?? NETWORK,
        owner: req.subject,
      });
      await recordAudit(req, {
        action: "webhook.subscription.create",
        params: { id: subscription.id, url: subscription.url, kinds: subscription.kinds },
        outcome: "created",
        network: subscription.network,
        subject: req.subject,
      });
      res.status(201).json(subscription);
    } catch (error) {
      res.status(error?.status || 400).json({ error: error?.message || "Could not create subscription" });
    }
  });

  app.get("/api/webhooks/subscriptions", requireWebhookSession, async (req, res) => {
    const rows = await webhookManager.listSubscriptions({ owner: req.subject });
    res.json({ subscriptions: rows.map(webhookManager.subscriptionView) });
  });

  app.get("/api/webhooks/subscriptions/:id", requireWebhookSession, async (req, res) => {
    const subscription = await webhookManager.getSubscription(req.params.id, { owner: req.subject });
    if (!subscription) return res.status(404).json({ error: "Subscription not found" });
    res.json(webhookManager.subscriptionView(subscription));
  });

  app.delete("/api/webhooks/subscriptions/:id", requireWebhookSession, async (req, res) => {
    const removed = await webhookManager.deleteSubscription(req.params.id, { owner: req.subject });
    if (!removed) return res.status(404).json({ error: "Subscription not found" });
    res.json({ deleted: true });
  });

  app.post("/api/webhooks/subscriptions/:id/rotate-secret", requireWebhookSession, async (req, res) => {
    const rotated = await webhookManager.rotateSecret(req.params.id, { owner: req.subject });
    if (!rotated) return res.status(404).json({ error: "Subscription not found" });
    res.json(rotated);
  });

  app.post("/api/webhooks/subscriptions/:id/pause", requireWebhookSession, async (req, res) => {
    const updated = await webhookManager.pause(req.params.id, { owner: req.subject });
    if (!updated) return res.status(404).json({ error: "Subscription not found" });
    res.json(updated);
  });

  app.post("/api/webhooks/subscriptions/:id/resume", requireWebhookSession, async (req, res) => {
    const updated = await webhookManager.resume(req.params.id, { owner: req.subject });
    if (!updated) return res.status(404).json({ error: "Subscription not found" });
    res.json(updated);
  });

  app.get("/api/webhooks/deliveries", requireWebhookSession, async (req, res) => {
    const deliveries = await webhookManager.listDeliveries({
      subscriptionId: req.query.subscriptionId,
      status: req.query.status,
      limit: req.query.limit,
      owner: req.subject,
    });
    res.json({ deliveries });
  });

  app.post("/api/webhooks/deliveries/:id/replay", requireWebhookSession, async (req, res) => {
    const replayed = await webhookManager.replayDelivery(req.params.id, { owner: req.subject });
    if (!replayed) return res.status(404).json({ error: "Delivery not found" });
    res.json(replayed);
  });

  app.get("/api/webhooks/metrics", requireWebhookSession, async (req, res) => {
    res.json(await webhookManager.metrics({ owner: req.subject }));
  });

  function sponsorError(res, error, id) {
    const known = error instanceof SponsorRefusal;
    res.status(known ? error.status : 503).json({
      error: known ? error.message : "Sponsor service unavailable.",
      rule: known ? error.rule : "service_unavailable", requestId: id,
    });
  }

  app.get("/api/sponsor/readiness", async (req, res) => {
    if (!sponsorService) return res.status(503).json({ ready: false, reason: "not_configured" });
    if (!validateRouteRequest("sponsorReadiness", req, res)) return;
    try {
      const balance = await sponsorService.balance();
      res.status(balance < sponsorService.limits.lowBalance ? 503 : 200).json({
        ready: balance >= sponsorService.limits.lowBalance,
        sponsor: sponsorService.sponsor,
        balanceStroops: String(balance),
        lowBalanceStroops: String(sponsorService.limits.lowBalance),
      });
    } catch { res.status(503).json({ ready: false, reason: "balance_unavailable" }); }
  });

  app.get("/api/sponsor/challenge/:subject", (req, res) => {
    if (!sponsorService) return res.status(503).json({ error: "Sponsor service unavailable." });
    const parsed = validateRouteRequest("sponsorChallenge", req, res);
    if (!parsed) return;
    try { res.json(sponsorService.auth.challenge(parsed.params.subject)); }
    catch (error) { sponsorError(res, error); }
  });

  app.post("/api/sponsor/session", async (req, res) => {
    if (!sponsorService) return res.status(503).json({ error: "Sponsor service unavailable." });
    if (!validateRouteRequest("sponsorSession", req, res)) return;
    try {
      const session = sponsorService.auth.open(req.body?.id, req.body?.xdr);
      await recordAudit(req, {
        action: "sponsor.session",
        params: { id: req.body?.id, xdr: req.body?.xdr },
        outcome: "issued",
        subject: session.subject,
      });
      res.json(session);
    }
    catch (error) {
      await recordAudit(req, {
        action: "sponsor.session",
        params: { id: req.body?.id },
        outcome: "refused",
      });
      sponsorError(res, error);
    }
  });

  app.post("/api/sponsor/fee-bump", async (req, res) => {
    const id = randomUUID();
    if (!sponsorService) return res.status(503).json({ error: "Sponsor service unavailable.", requestId: id });
    if (!validateRouteRequest("sponsorFeeBump", req, res)) return;
    let subject = null;
    try {
      subject = sponsorService.auth.subject(req.get("authorization"));
      if (typeof req.body?.innerXdr !== "string" || req.body.innerXdr.length > 100000 ||
          typeof req.body?.network !== "string" ||
          (req.body?.submit !== undefined && typeof req.body.submit !== "boolean")) {
        throw new SponsorRefusal("request", "Provide innerXdr, network and optional submit boolean.");
      }
      const result = await sponsorService.request({ id, subject, xdr: req.body.innerXdr, network: req.body.network.toUpperCase(), submit: req.body.submit });
      await recordAudit(req, {
        action: "sponsor.fee_bump",
        params: { innerXdr: req.body.innerXdr, network: req.body.network, submit: req.body.submit, hash: result.hash },
        outcome: "approved",
        subject,
        network: req.body.network.toUpperCase(),
      });
      res.json({ ...result, requestId: id });
    } catch (error) {
      // The service records decisions made after authentication itself.
      if (!subject || error.rule === "request") sponsorService.store.audit(id, subject, innerHashForAudit(req.body?.innerXdr, NETWORK_PASSPHRASE), error.rule || "session");
      await recordAudit(req, {
        action: "sponsor.fee_bump",
        params: { innerXdr: req.body?.innerXdr, network: req.body?.network },
        outcome: error.rule || "session",
        subject,
        network: typeof req.body?.network === "string" ? req.body.network.toUpperCase() : undefined,
      });
      sponsorError(res, error, id);
    }
  });

  function multisigError(res, error) {
    const status = Number.isInteger(error?.status)
      ? error.status
      : error?.response
        ? 502
        : 400;
    return res.status(status).json({
      error: status === 502
        ? "Multisig proposal service is unavailable."
        : error?.message || "Multisig proposal request failed.",
    });
  }

  function multisigAuthorization(req) {
    const authorization = typeof req?.get === "function"
      ? req.get("authorization")
      : req?.headers?.authorization;
    return multisigProposals.authenticate(authorization);
  }

  app.post("/api/multisig/auth/challenge", (req, res) => {
    if (!multisigProposals) {
      return res.status(503).json({ error: "Multisig proposal store is not available." });
    }
    try {
      const network = req.body?.network ?? req.query?.network ?? req.get("x-kitewell-network") ?? NETWORK;
      res.json(multisigProposals.challenge(req.body?.account, network));
    } catch (error) {
      multisigError(res, error);
    }
  });

  app.post("/api/multisig/auth/session", (req, res) => {
    if (!multisigProposals) {
      return res.status(503).json({ error: "Multisig proposal store is not available." });
    }
    try {
      res.json(multisigProposals.openSession(req.body?.id, req.body?.xdr));
    } catch (error) {
      multisigError(res, error);
    }
  });

  app.get("/api/multisig/proposals", async (req, res) => {
    if (!multisigProposals) {
      return res.status(503).json({ error: "Multisig proposal store is not available." });
    }
    try {
      const session = multisigAuthorization(req);
      res.json(await multisigProposals.list(session));
    } catch (error) {
      multisigError(res, error);
    }
  });

  app.post("/api/multisig/proposals", async (req, res) => {
    if (!multisigProposals) {
      return res.status(503).json({ error: "Multisig proposal store is not available." });
    }
    try {
      const session = multisigAuthorization(req);
      if (req.body?.network != null && req.body.network !== session.network) {
        return res.status(400).json({ error: "Proposal network must match the authenticated session." });
      }
      const proposal = await multisigProposals.create({
        ...session,
        xdr: req.body?.xdr,
        description: req.body?.description,
      });
      res.status(201).json(proposal);
    } catch (error) {
      multisigError(res, error);
    }
  });

  app.get("/api/multisig/proposals/:id", async (req, res) => {
    if (!multisigProposals) {
      return res.status(503).json({ error: "Multisig proposal store is not available." });
    }
    try {
      const proposal = await multisigProposals.get({
        ...multisigAuthorization(req),
        id: req.params.id,
      });
      if (!proposal) return res.status(404).json({ error: "Proposal not found." });
      res.json(proposal);
    } catch (error) {
      multisigError(res, error);
    }
  });

  app.delete("/api/multisig/proposals/:id", async (req, res) => {
    if (!multisigProposals) {
      return res.status(503).json({ error: "Multisig proposal store is not available." });
    }
    try {
      const removed = await multisigProposals.remove({
        ...multisigAuthorization(req),
        id: req.params.id,
      });
      if (!removed) return res.status(404).json({ error: "Proposal not found." });
      res.status(204).end();
    } catch (error) {
      multisigError(res, error);
    }
  });

  app.post("/api/multisig/proposals/:id/signatures", async (req, res) => {
    if (!multisigProposals) {
      return res.status(503).json({ error: "Multisig proposal store is not available." });
    }
    try {
      const proposal = await multisigProposals.addSignatures({
        ...multisigAuthorization(req),
        id: req.params.id,
        xdr: req.body?.xdr,
        signature: req.body?.signature,
      });
      if (!proposal) return res.status(404).json({ error: "Proposal not found." });
      res.json(proposal);
    } catch (error) {
      multisigError(res, error);
    }
  });

  app.post("/api/multisig/proposals/:id/submit", async (req, res) => {
    if (!multisigProposals) {
      return res.status(503).json({ error: "Multisig proposal store is not available." });
    }
    try {
      const proposal = await multisigProposals.submit({
        ...multisigAuthorization(req),
        id: req.params.id,
      });
      if (!proposal) return res.status(404).json({ error: "Proposal not found." });
      res.json(proposal);
    } catch (error) {
      multisigError(res, error);
    }
  });

  app.get("/api/network", async (req, res) => {
    const parsed = validateRouteRequest("network", req, res);
    if (!parsed) return;
    // Without a selection this describes the server's own network.
    const selected = req.query.network ?? req.get("x-kitewell-network");
    const network = applyNetworkOverrides(
      selected === undefined ? resolveRequestNetwork(NETWORK) : parsed.network,
    );
    const contractId = contractIds[network.network];
    let instance = { status: contractId ? "configured" : "not_deployed", wasmHash: null };
    if (contractId) {
      try {
        instance = await readContractInstance(tracedRpcFor(req, network.network), contractId);
      } catch {
        // Keep network configuration available during RPC outages.
      }
    }
    res.json({
      network: network.network,
      horizonUrl: network.horizonUrl,
      friendbotUrl: network.friendbotUrl,
      explorerBase: network.explorerBase,
      sorobanRpcUrl: network.sorobanRpcUrl,
      passphrase: network.passphrase,
      contract: { kitewell: contractId, ...instance },
    });
  });

  function registryRequest(network, res) {
    const contractId = network ? contractIds[network.network] : null;
    if (!contractId) {
      res.status(503).json({ error: "Kitewell contract is not configured" });
      return null;
    }
    return { ...network, contractId };
  }

  function registryFailure(res, error, contractId = null) {
    if (/archived|restore/i.test(error?.message || "")) {
      return res.status(502).json({ error: "Contract or registry entry is archived" });
    }
    if (error?.simulation && /not found|missing value|unknown contract/i.test(error.message)) {
      return res.status(404).json({
        error: "Contract not found on selected network",
        code: "contract_not_found",
        contractId,
      });
    }
    return res.status(502).json({ error: "Soroban RPC request failed" });
  }

  app.get("/api/registry", async (req, res) => {
    const parsed = validateRouteRequest("registry", req, res);
    if (!parsed) return;
    const network = registryRequest(applyNetworkOverrides(parsed.network), res);
    if (!network) return;
    const client = tracedRpcFor(req, network.network);
    const { contractId } = network;
    try {
      const [labName, builderCount, paused, admin, pendingAdmin] = await Promise.all([
        client.simulateRead(contractId, "lab_name"),
        client.simulateRead(contractId, "builder_count"),
        client.simulateRead(contractId, "paused"),
        client.simulateRead(contractId, "get_admin"),
        client.simulateRead(contractId, "get_pending_admin"),
      ]);
      res.json({
        contractId,
        labName: readValue(labName),
        builderCount: readValue(builderCount),
        paused: readValue(paused),
        admin: readValue(admin),
        pendingAdmin: readValue(pendingAdmin),
        ledger: Math.max(...[labName, builderCount, paused, admin, pendingAdmin]
          .map((result) => result?.ledger || 0)) || (await client.getLatestLedger()).sequence,
      });
    } catch (error) {
      registryFailure(res, error, contractId);
    }
  });

  app.get("/api/registry/builders", async (req, res) => {
    const parsed = validateRouteRequest("registryBuilders", req, res);
    if (!parsed) return;
    const network = registryRequest(applyNetworkOverrides(parsed.network), res);
    if (!network) return;
    const { start, limit } = parsed.query;
    const client = tracedRpcFor(req, network.network);
    const { contractId } = network;
    try {
      // The contract itself enforces a 50-address cap. Count determines whether
      // another page exists even when this request uses the full cap.
      const [page, count] = await Promise.all([
        client.simulateRead(contractId, "list_builders", [start, limit]),
        client.simulateRead(contractId, "builder_count"),
      ]);
      const addresses = readValue(page) || [];
      const rows = await Promise.all(addresses.map(async (address) => ({
        address,
        name: readValue(await client.simulateRead(contractId, "get_builder", [address])),
      })));
      const next = start + rows.length;
      res.json({ start, limit, rows, nextStart: next < readValue(count) ? next : null });
    } catch (error) {
      registryFailure(res, error, contractId);
    }
  });

  app.get("/api/registry/builders/:address", async (req, res) => {
    const parsed = validateRouteRequest("registryBuilder", req, res);
    if (!parsed) return;
    const network = registryRequest(applyNetworkOverrides(parsed.network), res);
    if (!network) return;
    const { address } = parsed.params;
    try {
      const name = readValue(await tracedRpcFor(req, network.network)
        .simulateRead(network.contractId, "get_builder", [address]));
      if (name === null) return res.status(404).json({ error: "Builder not found" });
      res.json({ address, name });
    } catch (error) {
      registryFailure(res, error, network.contractId);
    }
  });

  app.get("/api/account/:address", async (req, res) => {
    const parsed = validateRouteRequest("account", req, res);
    if (!parsed) return;
    const { address } = parsed.params;
    const network = applyNetworkOverrides(parsed.network);
    const key = cacheKey(network.network, address, "account");
    const owner = accountKey(network.network, address);
    const version = cacheVersion.get(owner) || 0;
    const hit = cached(key);
    if (hit) return res.json(hit);

    try {
      const account = await traceHorizon(req, "horizon.loadAccount", network.network, "loadAccount", () =>
        serverFor(network.network).loadAccount(address),
      );
      const balances = mapBalances(account.balances);

      res.json(save(key, {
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

  app.get("/api/account/:address/balance-history", async (req, res) => {
    const { address } = req.params;
    if (!StellarSdk.StrKey.isValidEd25519PublicKey(address)) {
      return res.status(400).json({ error: "Invalid Stellar public key" });
    }

    const network = requestNetwork(req, res);
    if (!network) return;

    let asset;
    let interval;
    let range;
    let includeEvents;
    try {
      asset = normalizeAsset(req.query.asset);
      interval = normalizeInterval(req.query.interval);
      range = parseRange({
        from: req.query.from,
        to: req.query.to,
        interval,
      });
      includeEvents = parseIncludeEvents(req.query);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const fromKey = parseTimeValue(req.query.from);
    const toKey = parseTimeValue(req.query.to);
    const key = `${network.network}:${address}:balance-history:${asset.key}:${fromKey ?? "default"}:${toKey ?? "default"}:${interval}:${includeEvents ? 1 : 0}`;
    const hit = balanceHistoryCache.get(key);
    if (hit) return res.json(hit);

    try {
      const server = serverFor(network.network);
      const account = await server.loadAccount(address);
      const result = await fetchBalanceHistory({
        server,
        address,
        account,
        asset,
        fromMs: range.fromMs,
        toMs: range.toMs,
        interval,
        includeEvents,
      });
      balanceHistoryCache.set(key, result);
      res.json(result);
    } catch (err) {
      if (err?.response?.status === 404) {
        return res.status(404).json({
          error: `Account not found on ${network.label}. Fund with Friendbot first.`,
          detail: err?.message,
        });
      }
      res.status(502).json({
        error: "Could not load balance history",
        detail: err?.message,
      });
    }
  });

  app.get("/api/accounts", async (req, res) => {
    const parsed = validateRouteRequest("accounts", req, res);
    if (!parsed) return;
    const rawAddresses = parsed.query.addresses;
    if (typeof rawAddresses !== "string" || rawAddresses.length === 0) {
      return res.status(400).json({ error: "Missing addresses query parameter" });
    }

    const requestedAddresses = rawAddresses.split(",");
    if (requestedAddresses.length > ACCOUNT_BATCH_MAX) {
      return res.status(400).json({
        error: `At most ${ACCOUNT_BATCH_MAX} addresses may be requested`,
      });
    }
    const addresses = [...new Set(requestedAddresses.map((address) => address.trim()))];

    const network = applyNetworkOverrides(parsed.network);

    const results = await Promise.all(addresses.map(async (address) => {
      if (!StellarSdk.StrKey.isValidEd25519PublicKey(address)) {
        return {
          address,
          account: null,
          error: {
            code: "invalid_address",
            message: "Invalid Stellar public key",
          },
        };
      }

      const key = cacheKey(network.network, address, "account");
      const owner = accountKey(network.network, address);
      const version = cacheVersion.get(owner) || 0;
      const hit = cached(key);
      if (hit) return { address, account: hit, error: null };

      try {
        const account = await serverFor(network.network).loadAccount(address);
        const mapped = {
          id: account.id,
          sequence: account.sequenceNumber(),
          subentryCount: account.subentry_count,
          lastModifiedLedger: account.last_modified_ledger ?? null,
          thresholds: account.thresholds,
          balances: mapBalances(account.balances),
          signers: account.signers || [],
          dataEntries: Object.entries(account.data_attr || {})
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([name, value]) => ({ name, value })),
          explorerUrl: `${network.explorerBase}/account/${address}`,
        };
        return {
          address,
          account: save(key, mapped, owner, version),
          error: null,
        };
      } catch (err) {
        const status = err?.response?.status;
        return {
          address,
          account: null,
          error: status === 404
            ? {
              code: "account_not_found",
              message: `Account not found on ${network.label}. Fund with Friendbot first.`,
            }
            : {
              code: "horizon_error",
              message: "Horizon request failed",
            },
        };
      }
    }));

    res.json({ results });
  });

  app.get("/api/payments/:address", async (req, res) => {
    const parsed = validateRouteRequest("payments", req, res);
    if (!parsed) return;
    const { address } = parsed.params;
    const { limit, cursor } = parsed.query;
    const network = applyNetworkOverrides(parsed.network);
    const key = cacheKey(network.network, address, `payments:${limit}:${cursor ?? ""}`);
    const owner = accountKey(network.network, address);
    const version = cacheVersion.get(owner) || 0;
    const hit = cached(key);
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

      const payments = await traceHorizon(req, "horizon.payments", network.network, "payments", () =>
        request.call(),
      );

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

      res.json(save(key, { records, nextCursor }, owner, version));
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

  app.get("/api/registry/events", async (req, res) => {
    const parsed = validateRouteRequest("registryEvents", req, res);
    if (!parsed) return;
    if (!store) {
      return res.status(503).json({ error: "Registry store is not available" });
    }
    try {
      const page = await listRegistryEvents(store, {
        cursor: parsed.query.cursor,
        limit: parsed.query.limit,
        kind: parsed.query.kind,
        address: parsed.query.address,
      });
      res.json({ ...page, gaps: await listRegistryGaps(store) });
    } catch (err) {
      console.error("registry events:", err?.message);
      res.status(500).json({ error: "Could not load registry events" });
    }
  });

  app.get("/api/stream/account/:address", async (req, res, next) => {
    const parsed = validateRouteRequest("streamAccount", req, res);
    if (!parsed) return;
    const network = applyNetworkOverrides(parsed.network);
    try {
      await gateway.handle(req, res, network);
    } catch (error) {
      next(error);
    }
  });

  // --- SEP-10 authentication --------------------------------------------

  app.get("/api/auth", async (req, res) => {
    if (!authService) {
      return res
        .status(503)
        .json(formatErrorResponse("AUTH_NOT_CONFIGURED", "Authentication is not configured."));
    }
    try {
      const result = await authService.issueChallenge({
        account: req.query.account,
        network: req.query.network ?? req.get("x-kitewell-network"),
        requestId: req.requestId ?? null,
      });
      res.json(result);
    } catch (error) {
      sendAuthError(res, error);
    }
  });

  app.post("/api/auth", async (req, res) => {
    if (!authService) {
      return res
        .status(503)
        .json(formatErrorResponse("AUTH_NOT_CONFIGURED", "Authentication is not configured."));
    }
    try {
      const result = await authService.verifyChallenge({
        transaction: req.body?.transaction ?? req.body?.xdr,
        network: req.body?.network ?? req.query.network ?? req.get("x-kitewell-network"),
        requestId: req.requestId ?? null,
      });
      res.json(result);
    } catch (error) {
      sendAuthError(res, error);
    }
  });

  app.post(
    "/api/auth/revoke",
    (req, res, next) => {
      if (!authService) {
        return res
          .status(503)
          .json(formatErrorResponse("AUTH_NOT_CONFIGURED", "Authentication is not configured."));
      }
      return authService.requireMiddleware()(req, res, next);
    },
    async (req, res) => {
      try {
        const result = await authService.revokeToken({
          tokenId: req.auth?.tokenId,
          expiresAtMs: req.auth?.expiresAtMs,
          subject: req.subject ?? null,
          network: req.auth?.network ?? null,
          requestId: req.requestId ?? null,
        });
        res.json(result);
      } catch (error) {
        sendAuthError(res, error);
      }
    },
  );

  // --- Transactions: idempotent submit and unified status ---------------

  app.post("/api/transactions", async (req, res) => {
    try {
      const body = req.body ?? {};
      const result = await transactionService.submit({
        envelopeXdr: body.envelopeXdr ?? body.xdr ?? body.transaction,
        network: body.network ?? req.query.network ?? req.get("x-kitewell-network"),
        idempotencyHeader: req.get("idempotency-key"),
        requestId: req.requestId ?? null,
        subject: req.subject ?? null,
      });
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      if (error instanceof TransactionError) {
        return res.status(error.status).json(error.toBody());
      }
      console.error("transactions:", error?.message);
      return res
        .status(500)
        .json(formatErrorResponse("TRANSACTION_ERROR", "Could not process the transaction."));
    }
  });

  app.get("/api/transactions/:hash", async (req, res) => {
    try {
      const status = await transactionService.getStatus({
        hash: req.params.hash,
        network: req.query.network ?? req.get("x-kitewell-network"),
        waitSeconds: req.query.wait,
      });
      res.json(status);
    } catch (error) {
      if (error instanceof TransactionError) {
        return res.status(error.status).json(error.toBody());
      }
      console.error("transactions:", error?.message);
      return res
        .status(500)
        .json(formatErrorResponse("TRANSACTION_ERROR", "Could not read the transaction status."));
    }
  });

  // --- Audit log (operator allowlist) -----------------------------------

  function requireAuditOperator(req, res, next) {
    if (!authService) {
      return res
        .status(503)
        .json(formatErrorResponse("AUTH_NOT_CONFIGURED", "Authentication is not configured."));
    }
    authService.requireMiddleware()(req, res, () => {
      // A token proves control of the key on one network only; an operator
      // token minted for another network must not open this network's log.
      if (req.auth?.network !== NETWORK || !auditOperators.includes(req.subject)) {
        return res
          .status(403)
          .json(formatErrorResponse("FORBIDDEN", "This account is not an audit operator."));
      }
      next();
    });
  }

  // On-demand registry snapshot, for the same operator allowlist.
  app.post("/api/registry/snapshot", requireAuditOperator, async (_req, res) => {
    const indexer = app.locals.registryIndexer;
    if (!indexer?.refreshSnapshot) {
      return res.status(503).json({ error: "Registry indexer is not running" });
    }
    try {
      res.json({ ...(await indexer.refreshSnapshot()), gaps: await listRegistryGaps(persistence) });
    } catch (err) {
      console.error("registry snapshot:", err?.message);
      res.status(502).json({ error: "Could not snapshot the registry" });
    }
  });

  app.get("/api/audit", requireAuditOperator, async (req, res) => {
    let after = 0;
    let limit = 50;
    try {
      if (req.query.after !== undefined) {
        if (!/^\d+$/.test(String(req.query.after))) throw new Error("Invalid after");
        after = Number(req.query.after);
      }
      if (req.query.limit !== undefined) {
        if (!/^\d+$/.test(String(req.query.limit))) throw new Error("Invalid limit");
        limit = Number(req.query.limit);
        if (limit < 1 || limit > 200) throw new Error("Invalid limit");
      }
    } catch (error) {
      return res.status(400).json(formatErrorResponse("INVALID_QUERY", error.message));
    }
    try {
      const entries = await readAuditEntries(persistence, { after, limit });
      res.json({
        entries,
        after,
        limit,
        nextAfter: entries.length > 0 ? entries[entries.length - 1].seq : after,
      });
    } catch (error) {
      console.error("audit:", error?.message);
      res.status(500).json(formatErrorResponse("AUDIT_ERROR", "Could not read the audit log."));
    }
  });

  app.get("/api/audit/export", requireAuditOperator, async (_req, res) => {
    try {
      const snapshot = await snapshotAuditLog(persistence);
      const { lines } = auditSnapshotToNdjson(snapshot);
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      for (const line of lines) res.write(`${line}\n`);
      res.end();
    } catch (error) {
      console.error("audit:", error?.message);
      res.status(500).json(formatErrorResponse("AUDIT_ERROR", "Could not export the audit log."));
    }
  });

  // Body parser errors keep the unified error shape for the new routes.
  app.use((error, _req, res, next) => {
    if (error?.type === "entity.too.large") {
      return res
        .status(413)
        .json(formatErrorResponse("ENVELOPE_TOO_LARGE", "The request body is too large."));
    }
    if (error?.type === "entity.parse.failed") {
      return res
        .status(400)
        .json(formatErrorResponse("INVALID_JSON", "The request body is not valid JSON."));
    }
    return next(error);
  });

  return app;
}
