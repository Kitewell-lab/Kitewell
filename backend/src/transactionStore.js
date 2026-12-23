import fs from "node:fs";
import path from "node:path";

/**
 * Durable storage for submitted Stellar transactions and Idempotency-Key
 * bindings.
 *
 * Two implementations share the same contract:
 *  - `createMemoryTransactionStore()` for fast, isolated unit tests.
 *  - `createFileTransactionStore({ filePath })` for durable persistence across
 *    server restarts using atomic write-to-temp + rename commits.
 */

const STORE_VERSION = 1;

function txKey(network, hash) {
  return `${String(network).toUpperCase()}:${String(hash).toLowerCase()}`;
}

function clone(value) {
  return value === null || value === undefined ? value : structuredClone(value);
}

function createStoreCore({ initialTransactions = [], initialKeys = [], persist } = {}) {
  const transactions = new Map();
  const idempotencyKeys = new Map();

  for (const record of initialTransactions) {
    if (record && typeof record.hash === "string" && typeof record.network === "string") {
      transactions.set(txKey(record.network, record.hash), clone(record));
    }
  }
  for (const [key, binding] of initialKeys) {
    if (typeof key === "string" && binding && typeof binding.hash === "string" && typeof binding.network === "string") {
      idempotencyKeys.set(key, {
        hash: binding.hash.toLowerCase(),
        network: binding.network.toUpperCase(),
      });
    }
  }

  function flush() {
    if (!persist) return;
    persist({
      version: STORE_VERSION,
      transactions: [...transactions.values()],
      idempotencyKeys: Object.fromEntries(idempotencyKeys.entries()),
    });
  }

  return {
    getTransaction(network, hash) {
      const record = transactions.get(txKey(network, hash));
      return record ? clone(record) : null;
    },

    putTransaction(record) {
      const copy = clone({
        ...record,
        hash: record.hash.toLowerCase(),
        innerHash: record.innerHash ? record.innerHash.toLowerCase() : null,
        network: record.network.toUpperCase(),
      });
      transactions.set(txKey(copy.network, copy.hash), copy);
      flush();
      return clone(copy);
    },

    listPending() {
      const pending = [];
      for (const record of transactions.values()) {
        if (record.state === "pending") pending.push(clone(record));
      }
      return pending;
    },

    findAppliedByInnerHash(network, innerHash) {
      const normalizedNetwork = String(network).toUpperCase();
      const normalizedInner = String(innerHash).toLowerCase();
      for (const record of transactions.values()) {
        if (
          record.network === normalizedNetwork &&
          record.innerHash === normalizedInner &&
          record.state === "applied"
        ) {
          return clone(record);
        }
      }
      return null;
    },

    getIdempotencyKey(key) {
      const existing = idempotencyKeys.get(key);
      return existing ? clone(existing) : null;
    },

    bindIdempotencyKey(key, { hash, network }) {
      const normalized = {
        hash: hash.toLowerCase(),
        network: network.toUpperCase(),
      };
      const existing = idempotencyKeys.get(key);
      if (existing) {
        if (existing.hash !== normalized.hash || existing.network !== normalized.network) {
          return { conflict: true, existing: clone(existing) };
        }
        return { conflict: false, existing: clone(existing) };
      }
      idempotencyKeys.set(key, normalized);
      flush();
      return { conflict: false, existing: clone(normalized) };
    },

    close() {
      flush();
    },
  };
}

/**
 * In-memory transaction store for tests and ephemeral runs.
 */
export function createMemoryTransactionStore() {
  return createStoreCore();
}

/**
 * JSON file-backed durable transaction store.
 *
 * Writes go to a sibling temporary file and atomically replace `filePath` via
 * `fs.renameSync`, so a crash mid-write cannot leave a truncated file behind.
 *
 * @param {{ filePath: string }} options
 */
export function createFileTransactionStore({ filePath }) {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new TypeError("filePath must be a non-empty string");
  }
  const resolved = path.resolve(filePath);
  const directory = path.dirname(resolved);

  let initialTransactions = [];
  let initialKeys = [];

  if (fs.existsSync(resolved)) {
    const raw = fs.readFileSync(resolved, "utf8").trim();
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.transactions)) {
        initialTransactions = parsed.transactions;
      }
      if (parsed.idempotencyKeys && typeof parsed.idempotencyKeys === "object") {
        initialKeys = Object.entries(parsed.idempotencyKeys);
      }
    }
  }

  let tempCounter = 0;

  function persist(snapshot) {
    fs.mkdirSync(directory, { recursive: true });
    tempCounter += 1;
    const tmpPath = `${resolved}.${process.pid}.${tempCounter}.tmp`;
    const serialized = `${JSON.stringify(snapshot, null, 2)}\n`;
    fs.writeFileSync(tmpPath, serialized, "utf8");
    fs.renameSync(tmpPath, resolved);
  }

  return createStoreCore({ initialTransactions, initialKeys, persist });
}
