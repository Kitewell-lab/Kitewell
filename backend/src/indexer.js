import { resolveContractIds } from "./contractIds.js";
import { decodeRegistryEvent, eventIndexKey } from "./indexerDecode.js";
import { createRegistryRpc } from "./registryRpc.js";

const CURSOR_KEY = "indexer:cursor";
const CONTRACT_KEY = "indexer:contract";
// Highest ledger the index is known to cover; the next poll resumes after it.
const LEDGER_KEY = "indexer:ledger";
export const GAP_PREFIX = "indexer:gap:";
const COVERED_WRITE_STEP = 720;
// Ledger of the last snapshot. Events at or before it must not change the
// projection: the snapshot already is the state at the end of that ledger.
const SNAPSHOT_KEY = "indexer:snapshot-ledger";
const DEFAULT_INTERVAL_MS = 5_000;
const DEFAULT_PAGE_LIMIT = 100;
const MAX_BACKOFF_MS = 30_000;

/**
 * Ingest Kitewell contract events into the persistence store.
 *
 * The RPC cursor is committed in the same transaction as the page of events,
 * so a crash between fetch and commit replays the page without duplicating
 * rows keyed by RPC event id.
 */
export function createIndexer({
  store,
  rpc,
  contractId,
  startLedger = null,
  intervalMs = DEFAULT_INTERVAL_MS,
  pageLimit = DEFAULT_PAGE_LIMIT,
  network = null,
  sleep = defaultSleep,
  beforeCommit = null,
  snapshot = null,
} = {}) {
  if (!store) throw new Error("Indexer requires a store.");
  if (!rpc) throw new Error("Indexer requires an RPC client.");
  if (!contractId) throw new Error("Indexer requires a contract id.");

  let stopped = false;
  let running = null;
  let backoffMs = 0;

  async function readCursorState() {
    const storedContract = await store.get(CONTRACT_KEY);
    if (storedContract && storedContract !== contractId) {
      await resetForContractChange();
      return { cursor: null, startLedger: await resolveStartLedger() };
    }
    const cursor = await store.get(CURSOR_KEY);
    const covered = Number(await store.get(LEDGER_KEY)) || null;
    if (cursor) {
      return { cursor, startLedger: null, covered, resumeLedger: covered ?? cursorLedger(cursor) };
    }
    // Re-reading the last covered ledger is harmless: rows are keyed by event id.
    const first = covered ?? (await resolveStartLedger());
    return { cursor: null, startLedger: first, covered, resumeLedger: first };
  }

  /** RPC's retention window, or null when the client cannot report one. */
  async function retention() {
    if (typeof rpc.getHealth !== "function") return null;
    const health = await rpc.getHealth();
    const oldestLedger = Number(health?.oldestLedger);
    const latestLedger = Number(health?.latestLedger);
    if (!Number.isSafeInteger(oldestLedger) || oldestLedger < 1
        || !Number.isSafeInteger(latestLedger) || latestLedger < oldestLedger) {
      return null;
    }
    return { oldestLedger, latestLedger };
  }

  /**
   * Replace the projection with the contract's current builder list. When
   * `gap` is given the missing range is recorded and ingestion resumes from
   * the snapshot ledger. Everything is one transaction, so a crash leaves
   * either the old state or the complete new one.
   */
  async function backfill(gap = null) {
    if (typeof snapshot !== "function") {
      throw new Error("Event history has expired and no snapshot reader is configured.");
    }
    const taken = await snapshot();
    const ledger = Number(taken?.ledger);
    if (!Number.isSafeInteger(ledger) || ledger < 1 || (gap && ledger < gap.oldestLedger)) {
      throw new Error("Registry snapshot is older than the RPC retention window.");
    }
    const names = new Map(taken.builders ?? []);
    await store.transaction(async (tx) => {
      for (const row of await tx.range({ prefix: "registry:" })) {
        const current = row.value;
        if (names.has(current.address) || current.removed) continue;
        await tx.put(row.key, {
          ...current, removed: true, source: "snapshot", snapshotLedger: ledger,
        });
      }
      for (const [address, name] of names) {
        const key = `registry:${address}`;
        const current = await tx.get(key);
        const live = current && current.removed === false;
        if (live && current.name === name && current.source !== "snapshot") continue;
        await tx.put(key, {
          address,
          name,
          registeredLedger: live ? current.registeredLedger : ledger,
          removed: false,
          source: "snapshot",
          snapshotLedger: ledger,
        });
      }
      if (gap) {
        await tx.put(`${GAP_PREFIX}${String(gap.fromLedger).padStart(12, "0")}`, {
          fromLedger: gap.fromLedger,
          toLedger: ledger - 1,
          rpcOldestLedger: gap.oldestLedger,
          snapshotLedger: ledger,
        });
        await tx.delete(CURSOR_KEY);
        await tx.put(LEDGER_KEY, ledger);
      }
      await tx.put(SNAPSHOT_KEY, ledger);
      await tx.put(CONTRACT_KEY, contractId);
    });
    return { snapshotLedger: ledger, builders: names.size };
  }

  async function resolveStartLedger() {
    if (startLedger != null && startLedger !== "") {
      return Number(startLedger);
    }
    const latest = await rpc.getLatestLedger();
    return Number(latest.sequence ?? latest.sequenceNumber ?? latest) || 1;
  }

  async function resetForContractChange() {
    await store.transaction(async (tx) => {
      const events = await tx.range({ prefix: "event:" });
      const index = await tx.range({ prefix: "idx:evt:" });
      const registry = await tx.range({ prefix: "registry:" });
      const gaps = await tx.range({ prefix: GAP_PREFIX });
      for (const row of [...events, ...index, ...registry, ...gaps]) {
        await tx.delete(row.key);
      }
      await tx.delete(CURSOR_KEY);
      await tx.delete(LEDGER_KEY);
      await tx.delete(SNAPSHOT_KEY);
      await tx.put(CONTRACT_KEY, contractId);
    });
  }

  async function commitPage(rows, nextCursor, coveredLedger = null) {
    if (typeof beforeCommit === "function") {
      await beforeCommit(rows, nextCursor);
    }
    await store.transaction(async (tx) => {
      for (const row of rows) {
        const existing = await tx.get(`event:${row.id}`);
        if (!existing) {
          await tx.put(`event:${row.id}`, row);
          await tx.put(eventIndexKey(row.ledger, row.id), row.id);
          await applyProjection(tx, row);
        }
      }
      if (nextCursor) await tx.put(CURSOR_KEY, nextCursor);
      if (coveredLedger) await tx.put(LEDGER_KEY, coveredLedger);
      await tx.put(CONTRACT_KEY, contractId);
    });
  }

  async function applyProjection(tx, row) {
    if (row.kind !== "register" || !row.address) return;
    if (row.ledger <= (Number(await tx.get(SNAPSHOT_KEY)) || 0)) return;
    const key = `registry:${row.address}`;
    const current = await tx.get(key);
    const registeredLedger =
      current && current.removed === false ? current.registeredLedger : row.ledger;
    await tx.put(key, {
      address: row.address,
      name: row.payload?.name ?? current?.name ?? null,
      registeredLedger,
      removed: false,
      source: "event",
    });
  }

  async function ingestPage() {
    let state = await readCursorState();
    const range = await retention();
    if (range && state.resumeLedger && state.resumeLedger < range.oldestLedger) {
      await backfill({ fromLedger: state.resumeLedger, oldestLedger: range.oldestLedger });
      state = await readCursorState();
    }
    const request = {
      filters: [{ type: "contract", contractIds: [contractId] }],
      limit: pageLimit,
    };
    if (state.cursor) request.cursor = state.cursor;
    else request.startLedger = state.startLedger;

    const page = await rpc.getEvents(request);
    const events = page.events || [];
    const nextCursor = page.cursor ?? state.cursor ?? null;

    if (events.length === 0 && nextCursor === state.cursor) {
      // Keep the covered ledger moving on a quiet contract, so a long idle
      // period is not mistaken for a gap. Throttled to avoid a write per poll.
      const latest = Number(page.latestLedger) || 0;
      if (latest - (state.covered ?? 0) >= COVERED_WRITE_STEP) {
        await store.put(LEDGER_KEY, latest);
      }
      return { ingested: 0, caughtUp: true };
    }

    const rows = events.map((event) => decodeRegistryEvent(event, contractId, network));
    // A full page may end inside a ledger, so only its earlier ledgers are
    // certainly covered; a short page covers everything RPC has.
    const lastLedger = rows.length ? rows[rows.length - 1].ledger : 0;
    const covered = events.length < pageLimit
      ? Math.max(Number(page.latestLedger) || 0, lastLedger)
      : lastLedger - 1;
    await commitPage(rows, nextCursor, covered > (state.covered ?? 0) ? covered : null);
    backoffMs = 0;
    return {
      ingested: rows.length,
      caughtUp: events.length < pageLimit,
    };
  }

  async function catchUp() {
    let guard = 0;
    while (!stopped && guard < 10_000) {
      guard += 1;
      const result = await ingestPage();
      if (result.caughtUp) return result;
    }
    return { ingested: 0, caughtUp: true };
  }

  async function loop() {
    while (!stopped) {
      try {
        await catchUp();
        backoffMs = 0;
        await sleep(intervalMs);
      } catch (err) {
        console.error("indexer:", err?.message);
        backoffMs = backoffMs === 0 ? 500 : Math.min(backoffMs * 2, MAX_BACKOFF_MS);
        await sleep(backoffMs);
      }
    }
  }

  return {
    ingestPage,
    catchUp,
    /** Run a fresh snapshot on demand without recording a gap. */
    refreshSnapshot: () => backfill(),
    start() {
      if (!running) running = loop();
      return running;
    },
    async stop() {
      stopped = true;
      if (running) await running.catch(() => {});
    },
  };
}

/** Ledger encoded in an RPC event cursor (`<toid>-<index>`), or null. */
function cursorLedger(cursor) {
  try {
    const ledger = Number(BigInt(String(cursor).split("-")[0]) >> 32n);
    return Number.isSafeInteger(ledger) && ledger > 0 ? ledger : null;
  } catch {
    return null;
  }
}

/** Recorded ranges for which event history is incomplete. */
export async function listRegistryGaps(store) {
  const rows = await store.range({ prefix: GAP_PREFIX });
  return rows.map((row) => row.value);
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Page indexed events in ledger order.
 */
export async function listRegistryEvents(store, query = {}) {
  const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
  const kind = query.kind ? String(query.kind) : null;
  const address = query.address ? String(query.address) : null;
  const start = query.cursor ? String(query.cursor) : "idx:evt:";
  const rows = await store.range({
    prefix: "idx:evt:",
    start: query.cursor ? nextKey(start) : "idx:evt:",
    limit: 10_000,
  });

  const records = [];
  let nextCursor = null;
  for (const entry of rows) {
    const event = await store.get(`event:${entry.value}`);
    if (!event) continue;
    if (kind && event.kind !== kind) continue;
    if (address && event.address !== address) continue;
    records.push(event);
    if (records.length === limit) {
      nextCursor = entry.key;
      break;
    }
  }
  return { records, nextCursor };
}

function nextKey(key) {
  return `${key}\0`;
}

/**
 * Start the indexer unless disabled or no contract is configured.
 */
export function startIndexerFromEnv({ store, env = process.env, rpc, network, passphrase }) {
  const disabled = ["1", "true", "yes"].includes(
    String(env.INDEXER_DISABLED || "").trim().toLowerCase(),
  );
  // Index the contract configured for the server's own network.
  const contractId = network
    ? resolveContractIds(env, network)[network]
    : env.KITEWELL_CONTRACT_ID;
  if (disabled || !contractId) return null;

  const indexer = createIndexer({
    store,
    rpc,
    contractId,
    startLedger: env.INDEXER_START_LEDGER || null,
    intervalMs: Number(env.INDEXER_INTERVAL_MS) || DEFAULT_INTERVAL_MS,
    pageLimit: Number(env.INDEXER_PAGE_LIMIT) || DEFAULT_PAGE_LIMIT,
    network: network ?? null,
    snapshot: passphrase && typeof rpc?.simulateTransaction === "function"
      ? createRegistryRpc({ server: rpc, contractId, passphrase }).snapshot
      : null,
  });
  indexer.start();
  return indexer;
}
