import * as StellarSdk from "@stellar/stellar-sdk";
import { createApp } from "./app.js";
import { resolveNetwork } from "./networkConfig.js";
import { openAndMigrate } from "./store/index.js";
import { startIndexerFromEnv } from "./indexer.js";

const PORT = Number(process.env.PORT) || 8787;

/** Unknown NETWORK is fatal: fail fast instead of silently serving Testnet. */
let network;
try {
  network = resolveNetwork(process.env);
} catch (err) {
  console.error(`Kitewell backend cannot start: ${err.message}`);
  process.exit(1);
}

let store;
let migration;
try {
  ({ store, migration } = await openAndMigrate(process.env));
} catch (err) {
  console.error(`Kitewell backend cannot start: ${err.message}`);
  process.exit(1);
}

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

app.get("/api/contract-status", (_req, res) => {
  res.json({
    status: checkContractStatus({ network, sorobanRpcUrl: SOROBAN_RPC_URL }).status,
    contractId: process.env.KITEWELL_CONTRACT_ID || null,
    details: checkContractStatus({ network, sorobanRpcUrl: SOROBAN_RPC_URL }).details,
  });
});

app.get("/api/network", (_req, res) => {
  res.json({
    network: NETWORK,
    horizonUrl: HORIZON_URL,
    friendbotUrl: FRIENDBOT_URL,
    explorerBase: EXPLORER_BASE,
    sorobanRpcUrl: SOROBAN_RPC_URL,
    passphrase: StellarSdk.Networks.TESTNET,
    contract: {
      kitewell: KITEWELL_CONTRACT_ID,
      status: KITEWELL_CONTRACT_ID
        ? checkContractStatus({ network, sorobanRpcUrl: SOROBAN_RPC_URL }).status
        : KITEWELL_CONTRACT_ID ? "configured" : "not_deployed",
    },
  });
});

app.get("/api/account/:address", async (req, res) => {
  const { address } = req.params;
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(address)) {
    return res.status(400).json({ error: "Invalid Stellar public key" });
  }

  try {
    const account = await server.loadAccount(address);
    const balances = mapBalances(account.balances);

const server = app.listen(PORT, () => {
  console.log(`Kitewell backend listening on http://localhost:${PORT}`);
  console.log(`Network: ${network.network} · Horizon: ${network.horizonUrl}`);
  console.log(
    `Store: ${store.driver} · schema ${migration.to}` +
      (migration.applied.length === 0
        ? " · no migration applied"
        : ` · applied ${migration.applied.join(", ")}`),
  );
  console.log(indexer ? "Indexer: running" : "Indexer: disabled");
});

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Kitewell backend shutting down on ${signal}`);
  if (indexer) await indexer.stop();
  app.locals.closeStreams();
  await new Promise((resolve) => server.close(resolve));
  await store.close();
  process.exit(0);
}

process.on("SIGINT", () => {
  shutdown("SIGINT");
});

const VERIFICATION_CACHE_SUCCESS_TTL_MS = 5 * 60 * 1000; // 5 minutes
const VERIFICATION_CACHE_FAILURE_TTL_MS = 30 * 1000; // 30 seconds
const verificationCache = new Map();

function getVerificationCacheEntry(address) {
  const entry = verificationCache.get(address);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    verificationCache.delete(address);
    return null;
  }
  return entry;
}

function setVerificationCacheEntry(address, result) {
  const ttl = result.status === "verified" || result.status === "mismatched"
    ? VERIFICATION_CACHE_SUCCESS_TTL_MS
    : VERIFICATION_CACHE_FAILURE_TTL_MS;
  verificationCache.set(address, {
    ...result,
    checkedAt: new Date().toISOString(),
    expiresAt: Date.now() + ttl,
  });
}

app.get("/api/verification", async (req, res) => {
  const { homeDomain, builderAddress } = req.query;
  if (!builderAddress || typeof builderAddress !== "string") {
    return res.status(400).json({ error: "builderAddress is required" });
  }
  if (!StellarSdk.StrKey.isValidEd25519PublicKey(builderAddress)) {
    return res.status(400).json({ error: "Invalid Stellar public key" });
  }

  const cached = getVerificationCacheEntry(builderAddress);
  if (cached) {
    return res.json(cached);
  }

  if (!homeDomain || typeof homeDomain !== "string" || !homeDomain.trim()) {
    const result = { status: "no_home_domain", builderAddress, checkedAt: new Date().toISOString() };
    setVerificationCacheEntry(builderAddress, result);
    return res.json(result);
  }

  // Fetch stellar.toml from the home domain
  try {
    const url = `https://${homeDomain.trim()}/.well-known/stellar.toml`;
    const response = await fetch(url, { method: "GET", headers: { Accept: "text/plain" } });
    if (!response.ok) {
      const result = { status: "fetch_failed", builderAddress, homeDomain, error: `HTTP ${response.status}`, checkedAt: new Date().toISOString() };
      setVerificationCacheEntry(builderAddress, result);
      return res.json(result);
    }
    const text = await response.text();
    // Parse ACCOUNTS from the toml
    const accounts = [];
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      const match = /account_id\s*=\s*["']([^"']+)["']/.exec(line);
      if (match) accounts.push(match[1].trim());
    }
    const found = accounts.some((a) => a.toLowerCase() === builderAddress.toLowerCase());
    const result = {
      status: found ? "verified" : "mismatched",
      builderAddress,
      homeDomain: homeDomain.trim(),
      accounts,
      checkedAt: new Date().toISOString(),
    };
    setVerificationCacheEntry(builderAddress, result);
    return res.json(result);
  } catch (err) {
    const result = { status: "fetch_failed", builderAddress, homeDomain, error: err?.message, checkedAt: new Date().toISOString() };
    setVerificationCacheEntry(builderAddress, result);
    return res.json(result);
  }
});

app.get("/api/verification/directory", (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(Math.max(1, Number(req.query.limit) || 25), 100);
  res.json({
    page,
    limit,
    entries: [],
    total: 0,
  });
});

app.listen(PORT, () => {
  console.log(`Kitewell backend listening on http://localhost:${PORT}`);
  console.log(`Network: ${NETWORK} · Horizon: ${HORIZON_URL}`);
});
