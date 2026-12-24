import express from "express";
import cors from "cors";
import * as StellarSdk from "@stellar/stellar-sdk";
import { mapBalances } from "./mapBalances.js";
import { parseTrustProxy } from "./clientKey.js";
import { createMemoryStore, createRateLimiter, rateLimitOptionsFromEnv } from "./rateLimit.js";
import { resolveNetwork, resolveRequestNetwork } from "./networkConfig.js";
import { randomUUID } from "node:crypto";
import { createSponsorService } from "./sponsorService.js";
import { innerHashForAudit, SponsorRefusal } from "./sponsorPolicy.js";
import { mapTransactionFee, mapTransactionSources } from "./transactionFee.js";
import { createStreamGateway } from "./streamGateway.js";
import { securityHeaders } from "./securityHeaders.js";
import { resolveContractIds } from "./contractIds.js";
import { createSorobanRpcClient, readContractInstance } from "./sorobanRpc.js";
import { listRegistryEvents } from "./indexer.js";

const BUILDER_PAGE_MAX = 50;
const ACCOUNT_BATCH_MAX = 20;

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
  streamLimits,
  store = null,
  sponsorLedger,
  sponsorRpc,
  sponsorFetchRoot,
  sponsorClock,
  rateLimit: rateLimitOverrides,
} = {}) {
  const {
    network: NETWORK,
    passphrase: NETWORK_PASSPHRASE,
    horizonUrl: HORIZON_URL,
    friendbotUrl: FRIENDBOT_URL,
    explorerBase: EXPLORER_BASE,
    sorobanRpcUrl: SOROBAN_RPC_URL,
  } = resolveNetwork(env);

  /** Kitewell contract id per network, `null` where none is configured. */
  const contractIds = resolveContractIds(env, NETWORK);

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
  function resolveNetworkConfig(requested, res) {
    let config;
    try {
      config = resolveRequestNetwork(requested);
    } catch (err) {
      if (res) res.status(400).json({ error: err.message });
      return null;
    }

    // The configured network keeps its env URL overrides; any other network
    // uses its own preset URLs.
    const isConfigured = config.network === NETWORK;
    return {
      ...config,
      horizonUrl: isConfigured ? HORIZON_URL : config.horizonUrl,
      friendbotUrl: isConfigured ? FRIENDBOT_URL : config.friendbotUrl,
      explorerBase: isConfigured ? EXPLORER_BASE : config.explorerBase,
      sorobanRpcUrl: isConfigured ? SOROBAN_RPC_URL : config.sorobanRpcUrl,
    };
  }

  function requestNetwork(req, res, requested) {
    if (requested === undefined) {
      requested =
        req?.query?.network ?? req?.body?.network ?? req?.get?.("x-kitewell-network");
    }
    return resolveNetworkConfig(requested, res);
  }

  const app = express();
  // Forwarded addresses are ignored unless a trusted proxy is configured.
  app.set("trust proxy", parseTrustProxy(env.TRUST_PROXY));
  const sponsorService = env.SPONSOR_SEED ? createSponsorService({
    env: { ...env, NETWORK, HORIZON_URL, SOROBAN_RPC_URL, KITEWELL_CONTRACT_ID: contractIds[NETWORK] ?? "" }, passphrase: NETWORK_PASSPHRASE, horizon: serverFor(NETWORK),
    ledger: sponsorLedger, rpc: sponsorRpc, fetchRoot: sponsorFetchRoot, clock: sponsorClock,
  }) : null;
  app.locals.sponsorService = sponsorService;
  app.locals.store = store;
  const readCache = new Map();
  const cacheVersion = new Map();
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
  const gateway = createStreamGateway({
    serverFor,
    limits: streamLimits,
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
        }),
      );
    });
    next();
  }

  /** Token buckets per client and route group (own store per app) */
  const { maxEntries, ...rateLimitOptions } = rateLimitOptionsFromEnv(env);
  const rateLimit = createRateLimiter({
    ...rateLimitOptions,
    store: createMemoryStore({ maxEntries }),
    ...rateLimitOverrides,
  });

  app.disable("x-powered-by");
  app.use(securityHeaders);
  app.use(cors({ origin: true }));
  app.use(express.json());
  app.use(requestLogger);
  app.use("/api", rateLimit);

  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      service: "kitewell-backend",
      network: NETWORK,
      horizon: HORIZON_URL,
    });
  });

  function sponsorError(res, error, id) {
    const known = error instanceof SponsorRefusal;
    res.status(known ? error.status : 503).json({
      error: known ? error.message : "Sponsor service unavailable.",
      rule: known ? error.rule : "service_unavailable", requestId: id,
    });
  }

  app.get("/api/sponsor/readiness", async (_req, res) => {
    if (!sponsorService) return res.status(503).json({ ready: false, reason: "not_configured" });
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
    try { res.json(sponsorService.auth.challenge(req.params.subject)); }
    catch (error) { sponsorError(res, error); }
  });

  app.post("/api/sponsor/session", (req, res) => {
    if (!sponsorService) return res.status(503).json({ error: "Sponsor service unavailable." });
    try { res.json(sponsorService.auth.open(req.body?.id, req.body?.xdr)); }
    catch (error) { sponsorError(res, error); }
  });

  app.post("/api/sponsor/fee-bump", async (req, res) => {
    const id = randomUUID();
    if (!sponsorService) return res.status(503).json({ error: "Sponsor service unavailable.", requestId: id });
    let subject = null;
    try {
      subject = sponsorService.auth.subject(req.get("authorization"));
      if (typeof req.body?.innerXdr !== "string" || req.body.innerXdr.length > 100000 ||
          typeof req.body?.network !== "string" ||
          (req.body?.submit !== undefined && typeof req.body.submit !== "boolean")) {
        throw new SponsorRefusal("request", "Provide innerXdr, network and optional submit boolean.");
      }
      const result = await sponsorService.request({ id, subject, xdr: req.body.innerXdr, network: req.body.network.toUpperCase(), submit: req.body.submit });
      res.json({ ...result, requestId: id });
    } catch (error) {
      // The service records decisions made after authentication itself.
      if (!subject || error.rule === "request") sponsorService.store.audit(id, subject, innerHashForAudit(req.body?.innerXdr, NETWORK_PASSPHRASE), error.rule || "session");
      sponsorError(res, error, id);
    }
  });

  app.get("/api/network", async (req, res) => {
    // Without a selection this describes the server's own network.
    const selected = req.query.network ?? req.get("x-kitewell-network");
    const network = requestNetwork(req, res, selected ?? NETWORK);
    if (!network) return;
    const contractId = contractIds[network.network];
    let instance = { status: contractId ? "configured" : "not_deployed", wasmHash: null };
    if (contractId) {
      try {
        instance = await readContractInstance(rpcFor(network.network), contractId);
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

  function registryRequest(req, res) {
    const network = requestNetwork(req, res);
    if (!network) return null;
    const contractId = contractIds[network.network];
    if (!contractId) {
      res.status(503).json({ error: "Kitewell contract is not configured" });
      return null;
    }
    return { ...network, contractId };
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
        .simulateRead(network.contractId, "get_builder", [address]));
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
    const key = cacheKey(network.network, address, "account");
    const owner = accountKey(network.network, address);
    const version = cacheVersion.get(owner) || 0;
    const hit = cached(key);
    if (hit) return res.json(hit);

    try {
      const account = await serverFor(network.network).loadAccount(address);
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

  app.get("/api/accounts", async (req, res) => {
    const rawAddresses = req.query.addresses;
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

    const network = requestNetwork(req, res);
    if (!network) return;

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
    const { address } = req.params;
    const limit = Math.min(Number(req.query.limit) || 15, 50);
    const cursor = req.query.cursor;

    if (!StellarSdk.StrKey.isValidEd25519PublicKey(address)) {
      return res.status(400).json({ error: "Invalid Stellar public key" });
    }

    const network = requestNetwork(req, res);
    if (!network) return;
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
    if (!store) {
      return res.status(503).json({ error: "Registry store is not available" });
    }
    try {
      const page = await listRegistryEvents(store, {
        cursor: req.query.cursor,
        limit: req.query.limit,
        kind: req.query.kind,
        address: req.query.address,
      });
      res.json(page);
    } catch (err) {
      console.error("registry events:", err?.message);
      res.status(500).json({ error: "Could not load registry events" });
    }
  });

  app.get("/api/stream/account/:address", (req, res) => {
    const network = requestNetwork(req, res);
    if (network) gateway.handle(req, res, network);
  });

  // ---- Multisig proposal inbox (issue #765) ----
  const proposals = new Map();
  let proposalCounter = 0;

  function callerFrom(req, body = {}) {
    const candidates = [
      body?.caller, body?.signer, body?.creator, body?.address, body?.publicKey,
      req.query?.caller, req.query?.signer, req.query?.creator, req.query?.address,
      req.query?.publicKey, req.query?.account, req.query?.signerAddress,
      req.get?.("x-stellar-public-key"), req.get?.("x-caller"), req.get?.("x-signer"),
    ];
    for (const candidate of candidates) {
      if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
    }
    return null;
  }

  function networkForRequest(req, body = {}, res = null) {
    const requested =
      body?.network != null
        ? body.network
        : req?.query?.network ?? req?.get?.("x-kitewell-network");
    return resolveNetworkConfig(requested, res);
  }

  function innerOf(transaction) {
    return transaction instanceof StellarSdk.FeeBumpTransaction
      ? transaction.innerTransaction
      : transaction;
  }

  function parseEnvelope(xdr, passphrase) {
    const text = String(xdr ?? "").trim();
    if (!text) throw new Error("Transaction envelope XDR is required.");
    let transaction;
    try {
      transaction = StellarSdk.TransactionBuilder.fromXDR(text, passphrase);
    } catch {
      throw new Error("Invalid transaction envelope XDR.");
    }
    return transaction;
  }

  function parseDeadline(value) {
    if (value === null || value === undefined || String(value).trim() === "") {
      return null;
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new Error("Invalid deadline.");
    }
    return date.toISOString();
  }

  function isWalletSigner(signer) {
    return Boolean(
      signer &&
        typeof signer.key === "string" &&
        StellarSdk.StrKey.isValidEd25519PublicKey(signer.key) &&
        Number(signer.weight) > 0
    );
  }

  function decoratedKey(sig) {
    return `${Buffer.from(sig.hint()).toString("hex")}:${Buffer.from(sig.signature()).toString("base64")}`;
  }

  function verifyDecoratedSignature(sig, hashHex, currentSigners) {
    const hintHex = Buffer.from(sig.hint()).toString("hex");
    const hash = Buffer.from(hashHex, "hex");
    const candidates = (currentSigners || []).filter((signer) => {
      if (!isWalletSigner(signer)) return false;
      try {
        return StellarSdk.Keypair.fromPublicKey(signer.key)
          .signatureHint()
          .toString("hex") === hintHex;
      } catch {
        return false;
      }
    });
    for (const signer of candidates) {
      try {
        const keypair = StellarSdk.Keypair.fromPublicKey(signer.key);
        if (keypair.verify(hash, sig.signature())) return signer.key;
      } catch {
        // try next candidate
      }
    }
    return null;
  }

  function decoratedSignaturesFromValue(value, passphrase) {
    const items = Array.isArray(value) ? value : value == null ? [] : [value];
    const out = [];
    for (const item of items) {
      if (item == null) continue;
      if (typeof item === "string") {
        const text = item.trim();
        if (!text) continue;
        try {
          const tx = StellarSdk.TransactionBuilder.fromXDR(text, passphrase);
          const inner = innerOf(tx);
          for (const sig of inner.signatures || []) out.push(sig);
          continue;
        } catch {
          // Fall through and try a bare decorated signature.
        }
        try {
          out.push(StellarSdk.xdr.DecoratedSignature.fromXDR(text, "base64"));
          continue;
        } catch {
          // ignore
        }
        continue;
      }
      if (typeof item === "object") {
        if (item.xdr || item.signedXdr || item.signedTxXdr || item.envelope || item.transaction || item.tx) {
          const nested = item.xdr || item.signedXdr || item.signedTxXdr || item.envelope || item.transaction || item.tx;
          out.push(...decoratedSignaturesFromValue(nested, passphrase));
          continue;
        }
        if (item.hint != null && item.signature != null) {
          try {
            const hintEncoding = item.hintEncoding || "hex";
            const signatureEncoding = item.signatureEncoding || "base64";
            const hint = Buffer.from(String(item.hint), hintEncoding);
            const signature = Buffer.from(String(item.signature), signatureEncoding);
            out.push(new StellarSdk.xdr.DecoratedSignature({ hint, signature }));
          } catch {
            // ignore malformed
          }
        }
      }
    }
    return out;
  }

  function mergeSignaturesIntoXdr(baseXdr, newSignatures, passphrase) {
    const transaction = parseEnvelope(baseXdr, passphrase);
    const target = innerOf(transaction);
    const seen = new Set((target.signatures || []).map(decoratedKey));
    for (const sig of newSignatures) {
      const key = decoratedKey(sig);
      if (!seen.has(key)) {
        target.signatures.push(sig);
        seen.add(key);
      }
    }
    return transaction.toXDR();
  }

  function serializeProposal(proposal) {
    let collectedCount = proposal.collectedCount || 0;
    try {
      const tx = parseEnvelope(proposal.collectedXdr || proposal.unsignedXdr, proposal.passphrase);
      collectedCount = (innerOf(tx).signatures || []).length;
    } catch {
      // keep fallback
    }
    return {
      id: proposal.id,
      network: proposal.network,
      sourceAccount: proposal.sourceAccount,
      creator: proposal.creator,
      description: proposal.description,
      deadline: proposal.deadline,
      sequence: proposal.sequence,
      feeBump: proposal.feeBump,
      proposalHash: proposal.proposalHash,
      envelopeHash: proposal.envelopeHash,
      unsignedXdr: proposal.unsignedXdr,
      collectedXdr: proposal.collectedXdr,
      collectedSignatures: collectedCount,
      collectedWeight: proposal.collectedWeight ?? 0,
      neededWeight: proposal.neededWeight ?? 0,
      thresholdWeight: proposal.neededWeight ?? 0,
      state: proposal.state,
      submittedAt: proposal.submittedAt ?? null,
      submissionResult: proposal.submissionResult ?? null,
      createdAt: proposal.createdAt,
      updatedAt: proposal.updatedAt,
    };
  }

  async function loadSourceAccount(network, address) {
    try {
      return await serverFor(network).loadAccount(address);
    } catch (error) {
      const status = error?.response?.status;
      if (status === 404) {
        const err = new Error("Account not found on selected network.");
        err.status = 404;
        throw err;
      }
      const err = new Error("Horizon request failed.");
      err.status = 502;
      throw err;
    }
  }

  function isExpired(proposal, now = Date.now()) {
    return Boolean(proposal.deadline && Date.parse(proposal.deadline) <= now);
  }

  async function recomputeProposal(proposal) {
    const network = proposal.network;
    const now = Date.now();
    if (isExpired(proposal, now) && !["submitted", "applied", "failed"].includes(proposal.state)) {
      proposal.state = "expired";
    }
    let account = null;
    try {
      account = await serverFor(network).loadAccount(proposal.sourceAccount);
    } catch {
      account = null;
    }
    const currentSigners = (account?.signers || []).filter((s) => isWalletSigner(s));
    const threshold = Number(account?.thresholds?.med_threshold ?? account?.thresholds?.medium ?? 0);
    const neededWeight = Math.max(threshold, 1);

    const tx = parseEnvelope(proposal.collectedXdr || proposal.unsignedXdr, proposal.passphrase);
    const hashHex = proposal.proposalHash;
    const valid = new Set();
    for (const sig of innerOf(tx).signatures || []) {
      const signerKey = verifyDecoratedSignature(sig, hashHex, account?.signers || []);
      if (signerKey) valid.add(signerKey);
    }
    let totalWeight = 0;
    for (const signer of currentSigners) {
      if (valid.has(signer.key)) totalWeight += Number(signer.weight || 0);
    }

    proposal.collectedWeight = totalWeight;
    proposal.neededWeight = neededWeight;
    proposal.currentSigners = currentSigners;

    if (proposal.state === "expired") {
      // keep expired
    } else if (proposal.state === "applied") {
      proposal.state = "applied";
    } else if (proposal.submittedAt) {
      proposal.state = proposal.submissionResult?.success === false ? "failed" : "submitted";
    } else if (proposal.submissionResult?.success === false) {
      proposal.state = "failed";
    } else if (totalWeight >= neededWeight) {
      proposal.state = "ready";
    } else {
      proposal.state = "collecting";
    }
    proposal.updatedAt = new Date().toISOString();
    return proposal;
  }

  const MAX_MULTISIG_PROPOSALS = 1000;

  function pruneExpiredProposals() {
    const now = Date.now();
    for (const [id, proposal] of proposals) {
      if (
        proposal.deadline &&
        Date.parse(proposal.deadline) < now - 24 * 60 * 60 * 1000 &&
        ["expired", "failed", "applied"].includes(proposal.state)
      ) {
        proposals.delete(id);
      }
    }
  }

  function pruneProposals() {
    pruneExpiredProposals();
    if (proposals.size < MAX_MULTISIG_PROPOSALS) return;
    const sorted = [...proposals.entries()].sort(
      (a, b) => Date.parse(a[1].createdAt || 0) - Date.parse(b[1].createdAt || 0)
    );
    for (const [id, proposal] of sorted) {
      if (proposals.size < MAX_MULTISIG_PROPOSALS) break;
      if (["expired", "failed", "applied", "submitted"].includes(proposal.state)) {
        proposals.delete(id);
      }
    }
    while (proposals.size >= MAX_MULTISIG_PROPOSALS) {
      const oldest = [...proposals.entries()].sort(
        (a, b) => Date.parse(a[1].createdAt || 0) - Date.parse(b[1].createdAt || 0)
      )[0];
      if (!oldest) break;
      proposals.delete(oldest[0]);
    }
  }

  app.post("/api/multisig/proposals", async (req, res) => {
    const body = req.body || {};
    pruneProposals();
    const network = networkForRequest(req, body, res);
    if (!network) return;
    const passphrase = network.passphrase;

    const xdr = body.unsignedXdr || body.xdr || body.transaction || body.envelope || body.unsignedTx || body.tx;
    let transaction;
    try {
      transaction = parseEnvelope(xdr, passphrase);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    const inner = innerOf(transaction);
    const sourceAccount = String(
      body.sourceAccount || body.source || inner.sourceAccount?.accountId?.() || inner.source || ""
    ).trim();
    if (!StellarSdk.StrKey.isValidEd25519PublicKey(sourceAccount)) {
      return res.status(400).json({ error: "Invalid source account." });
    }

    const creator = String(body.creator || body.createdBy || body.caller || "").trim();
    if (!StellarSdk.StrKey.isValidEd25519PublicKey(creator)) {
      return res.status(400).json({ error: "Creator must be a valid Stellar public key." });
    }

    let deadline;
    try {
      deadline = parseDeadline(body.deadline);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    let account;
    try {
      account = await loadSourceAccount(network.network, sourceAccount);
    } catch (error) {
      return res.status(error.status || 502).json({ error: error.message });
    }

    const creatorSigner = (account.signers || []).find((signer) => isWalletSigner(signer) && signer.key === creator);
    if (!creatorSigner) {
      return res.status(403).json({ error: "Creator is not a signer on the source account." });
    }

    const sequence = String(body.sequence ?? inner.seqNum?.() ?? inner.sequence ?? "");
    const feeBump = transaction instanceof StellarSdk.FeeBumpTransaction;

    for (const existing of proposals.values()) {
      if (
        existing.network === network.network &&
        existing.sourceAccount === sourceAccount &&
        existing.sequence === sequence &&
        ["collecting", "ready", "submitted"].includes(existing.state)
      ) {
        return res.status(409).json({ error: "Sequence collision: an active proposal already uses this sequence." });
      }
    }

    const proposalHash = inner.hash().toString("hex");
    const envelopeHash = transaction.hash().toString("hex");

    let collectedXdr = transaction.toXDR();
    const providedSignatures = [
      body.collectedXdr,
      body.signedXdr,
      body.signedEnvelope,
      body.signedTxXdr,
    ].filter(Boolean);
    const bareSignatures = body.collectedSignatures || body.signatures || body.signature;
    const allDecorated = [];
    for (const value of providedSignatures) {
      allDecorated.push(...decoratedSignaturesFromValue(value, passphrase));
    }
    allDecorated.push(...decoratedSignaturesFromValue(bareSignatures, passphrase));

    for (const sig of allDecorated) {
      const signerKey = verifyDecoratedSignature(sig, proposalHash, account.signers || []);
      if (!signerKey) {
        return res.status(400).json({ error: "A collected signature does not verify against the proposal hash or signer key." });
      }
    }
    if (allDecorated.length > 0) {
      collectedXdr = mergeSignaturesIntoXdr(collectedXdr, allDecorated, passphrase);
    }

    const id = `proposal-${++proposalCounter}`;
    const proposal = {
      id,
      network: network.network,
      passphrase,
      sourceAccount,
      creator,
      description: body.description ?? null,
      deadline,
      sequence,
      feeBump,
      proposalHash,
      envelopeHash,
      unsignedXdr: transaction.toXDR(),
      collectedXdr,
      collectedCount: allDecorated.length,
      state: "collecting",
      submittedAt: null,
      submissionResult: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    proposals.set(id, proposal);
    await recomputeProposal(proposal);
    res.status(201).json({ proposal: serializeProposal(proposal), id });
  });

  app.get("/api/multisig/proposals", async (req, res) => {
    pruneProposals();
    const network = requestNetwork(req, res);
    if (!network) return;
    const caller = callerFrom(req, req.body || {});
    if (!caller || !StellarSdk.StrKey.isValidEd25519PublicKey(caller)) {
      return res.status(400).json({ error: "A caller public key is required." });
    }

    const result = [];
    for (const proposal of proposals.values()) {
      if (proposal.network !== network.network) continue;
      await recomputeProposal(proposal);
      let account = null;
      try {
        account = await serverFor(network.network).loadAccount(proposal.sourceAccount);
      } catch {
        continue;
      }
      const currentSigners = (account.signers || []).filter((s) => isWalletSigner(s));
      if (!currentSigners.some((s) => s.key === caller)) continue;
      result.push(serializeProposal(proposal));
    }
    res.json({ proposals: result, records: result });
  });

  app.get("/api/multisig/proposals/:id", async (req, res) => {
    pruneExpiredProposals();
    const network = requestNetwork(req, res);
    if (!network) return;
    const proposal = proposals.get(req.params.id);
    if (!proposal || proposal.network !== network.network) {
      return res.status(404).json({ error: "Proposal not found." });
    }
    const caller = callerFrom(req, req.body || {});
    if (caller && StellarSdk.StrKey.isValidEd25519PublicKey(caller)) {
      let account = null;
      try {
        account = await serverFor(network.network).loadAccount(proposal.sourceAccount);
      } catch {
        return res.status(404).json({ error: "Account not found on selected network." });
      }
      const currentSigners = (account.signers || []).filter((s) => isWalletSigner(s));
      if (caller !== proposal.creator && !currentSigners.some((s) => s.key === caller)) {
        return res.status(403).json({ error: "Caller is not a signer on this proposal." });
      }
    }
    await recomputeProposal(proposal);
    res.json({ proposal: serializeProposal(proposal) });
  });

  async function handleSignatures(req, res) {
    const body = req.body || {};
    const network = networkForRequest(req, body, res);
    if (!network) return;
    const proposal = proposals.get(req.params.id);
    if (!proposal || proposal.network !== network.network) {
      return res.status(404).json({ error: "Proposal not found." });
    }
    const passphrase = proposal.passphrase || network.passphrase;

    let account;
    try {
      account = await loadSourceAccount(network.network, proposal.sourceAccount);
    } catch (error) {
      return res.status(error.status || 502).json({ error: error.message });
    }
    const currentSigners = account.signers || [];

    const envelopeValues = [
      body.signedXdr, body.xdr, body.signedEnvelope, body.signedTxXdr,
      body.envelope, body.transaction, body.tx,
    ].filter(Boolean);
    if (Array.isArray(body.envelopes)) envelopeValues.push(...body.envelopes);
    const bareSignatures = body.signatures || body.signature || body.decoratedSignatures || body.decorated;
    const allDecorated = [];
    for (const value of envelopeValues) {
      allDecorated.push(...decoratedSignaturesFromValue(value, passphrase));
    }
    allDecorated.push(...decoratedSignaturesFromValue(bareSignatures, passphrase));

    if (allDecorated.length === 0) {
      return res.status(400).json({ error: "At least one signature is required." });
    }

    const accepted = [];
    const existingKeys = new Set();
    try {
      const tx = parseEnvelope(proposal.collectedXdr || proposal.unsignedXdr, passphrase);
      for (const sig of innerOf(tx).signatures || []) existingKeys.add(decoratedKey(sig));
    } catch {
      // ignore
    }

    for (const sig of allDecorated) {
      const signerKey = verifyDecoratedSignature(sig, proposal.proposalHash, currentSigners);
      if (!signerKey) {
        return res.status(400).json({ error: "Signature does not verify against the proposal hash or signer key." });
      }
      const signer = currentSigners.find((s) => s.key === signerKey);
      if (!isWalletSigner(signer)) {
        return res.status(400).json({ error: "Signer is not an active wallet signer." });
      }
      const key = decoratedKey(sig);
      if (!existingKeys.has(key)) {
        accepted.push(sig);
        existingKeys.add(key);
      }
    }

    if (accepted.length > 0) {
      proposal.collectedXdr = mergeSignaturesIntoXdr(proposal.collectedXdr || proposal.unsignedXdr, accepted, passphrase);
      proposal.updatedAt = new Date().toISOString();
    }
    await recomputeProposal(proposal);
    res.json({ proposal: serializeProposal(proposal), added: accepted.length });
  }

  app.post("/api/multisig/proposals/:id/signatures", handleSignatures);

  async function handleSubmit(req, res) {
    const body = req.body || {};
    const network = networkForRequest(req, body, res);
    if (!network) return;
    const proposal = proposals.get(req.params.id);
    if (!proposal || proposal.network !== network.network) {
      return res.status(404).json({ error: "Proposal not found." });
    }
    const caller = callerFrom(req, body);
    if (caller && StellarSdk.StrKey.isValidEd25519PublicKey(caller)) {
      let account;
      try {
        account = await serverFor(network.network).loadAccount(proposal.sourceAccount);
      } catch {
        return res.status(404).json({ error: "Account not found on selected network." });
      }
      const currentSigners = (account.signers || []).filter((s) => isWalletSigner(s));
      if (!currentSigners.some((s) => s.key === caller)) {
        return res.status(403).json({ error: "Caller is not a signer on this proposal." });
      }
    }

    await recomputeProposal(proposal);
    if (isExpired(proposal)) {
      proposal.state = "expired";
      return res.status(409).json({ error: "Proposal has expired." });
    }
    if (proposal.state === "submitted" || proposal.state === "applied") {
      return res.json({ proposal: serializeProposal(proposal), hash: proposal.submissionResult?.hash || null, idempotent: true });
    }

    if (proposal.state !== "ready") {
      return res.status(409).json({ error: "Proposal does not have enough signatures yet." });
    }

    const passphrase = proposal.passphrase || network.passphrase;
    let tx;
    try {
      tx = parseEnvelope(proposal.collectedXdr || proposal.unsignedXdr, passphrase);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    try {
      const result = await serverFor(network.network).submitTransaction(tx);
      proposal.submittedAt = new Date().toISOString();
      proposal.submissionResult = { success: true, ...result };
      proposal.state = "applied";
      proposal.updatedAt = new Date().toISOString();
      res.json({ proposal: serializeProposal(proposal), hash: result.hash, result });
    } catch (error) {
      proposal.submittedAt = new Date().toISOString();
      proposal.submissionResult = { success: false, error: error?.message || String(error) };
      proposal.state = "failed";
      proposal.updatedAt = new Date().toISOString();
      res.status(502).json({ error: error?.message || "Submission failed.", proposal: serializeProposal(proposal) });
    }
  }

  app.post("/api/multisig/proposals/:id/submit", handleSubmit);
  app.post("/api/multisig/proposals/:id/submission", handleSubmit);

  app.delete("/api/multisig/proposals/:id", async (req, res) => {
    const body = req.body || {};
    const network = networkForRequest(req, body, res);
    if (!network) return;
    const proposal = proposals.get(req.params.id);
    if (!proposal || proposal.network !== network.network) {
      return res.status(404).json({ error: "Proposal not found." });
    }
    const caller = callerFrom(req, body);
    if (caller && StellarSdk.StrKey.isValidEd25519PublicKey(caller)) {
      let currentSigners = [];
      try {
        const account = await serverFor(network.network).loadAccount(proposal.sourceAccount);
        currentSigners = (account.signers || []).filter((s) => isWalletSigner(s)).map((s) => s.key);
      } catch {
        // allow creator deletion even if account gone
      }
      if (caller !== proposal.creator && !currentSigners.includes(caller)) {
        return res.status(403).json({ error: "Caller is not authorized to delete this proposal." });
      }
    }
    proposals.delete(req.params.id);
    res.status(204).end();
  });


  return app;
}
