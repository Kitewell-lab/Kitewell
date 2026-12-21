import { decodeRegistryEvent } from "./registryRpc.js";

const PAGE_LIMIT = 200;
const MAX_PAGES_PER_SYNC = 20;

function validateRange({ oldestLedger, latestLedger }) {
  if (!Number.isSafeInteger(oldestLedger) || oldestLedger < 1
      || !Number.isSafeInteger(latestLedger) || latestLedger < oldestLedger) {
    throw new Error("RPC did not report a valid retention range");
  }
}

function applyEvents(state, events) {
  const existing = new Set(state.events.map(({ id }) => id));
  const builders = new Map(state.builders.map((row) => [row.address, row]));
  // At the snapshot ledger, only the last event for a builder can confirm
  // its end-of-ledger state. A page can end partway through that ledger.
  for (const raw of events) {
    const event = decodeRegistryEvent(raw);
    if (!event || existing.has(event.id)) continue;
    existing.add(event.id);
    state.events.push(event);
    if (!event.address || event.ledger < state.snapshotLedger) continue;
    const previous = builders.get(event.address);
    const removed = event.kind === "unregister";
    const name = event.name ?? previous?.name ?? null;
    if (event.ledger === state.snapshotLedger) continue;
    builders.set(event.address, {
      address: event.address, name, removed, ledger: event.ledger, source: "event",
    });
  }
  state.builders = [...builders.values()];
}

function confirmSnapshotEvents(state, nextLedger) {
  if (!state.snapshotLedger || nextLedger <= state.snapshotLedger) return;
  const finalEvents = new Map(state.events
    .filter((event) => event.address && event.ledger === state.snapshotLedger)
    .map((event) => [event.address, event]));
  state.builders = state.builders.map((row) => {
    const event = finalEvents.get(row.address);
    const agrees = event && (row.removed ? event.kind === "unregister" : event.name === row.name);
    return row.ledger === state.snapshotLedger && agrees ? { ...row, source: "event" } : row;
  });
}

export function createRegistryIndexer({ rpc, store }) {
  let queue = Promise.resolve();
  let scheduled = null;

  async function backfill(state, oldestLedger) {
    const snapshot = await rpc.snapshot();
    if (snapshot.ledger < Math.max(oldestLedger, state.snapshotLedger ?? 0)
        || (!snapshot.deployed && state.deployed)) {
      throw new Error("Registry snapshot is older than indexed state or missing its contract");
    }
    const builders = new Map(snapshot.builders.map(([address, name]) => [
      address, { address, name, removed: false, ledger: snapshot.ledger, source: "snapshot" },
    ]));
    for (const previous of state.builders) {
      if (!builders.has(previous.address)) {
        builders.set(previous.address, {
          ...previous, removed: true, ledger: snapshot.ledger, source: "snapshot",
        });
      }
    }
    const recovering = state.nextLedger < oldestLedger;
    if (recovering) {
      state.gaps.push({
        fromLedger: state.nextLedger, toLedger: snapshot.ledger - 1,
        rpcOldestLedger: oldestLedger, snapshotLedger: snapshot.ledger,
      });
      state.nextLedger = snapshot.ledger;
      state.cursor = null;
    }
    state.snapshotLedger = snapshot.ledger;
    state.deployed = snapshot.deployed;
    state.builders = [...builders.values()];
    if (snapshot.ledger < state.nextLedger) {
      // The RPC can be behind local history. Replay events already on disk
      // without duplicating them in the archive.
      const snapshotBuilders = new Map(state.builders.map((row) => [row.address, row]));
      for (const event of state.events) {
        if (!event.address || event.ledger <= snapshot.ledger) continue;
        const old = snapshotBuilders.get(event.address);
        snapshotBuilders.set(event.address, {
          address: event.address, name: event.name ?? old?.name ?? null,
          removed: event.kind === "unregister", ledger: event.ledger, source: "event",
        });
      }
      state.builders = [...snapshotBuilders.values()];
      confirmSnapshotEvents(state, state.nextLedger);
    }
    await store.write(state);
  }

  async function sync(refresh) {
    const state = await store.read();
    let health = await rpc.health();
    validateRange(health);
    if (refresh || state.nextLedger < health.oldestLedger) {
      await backfill(state, health.oldestLedger);
      health = await rpc.health();
      validateRange(health);
    }

    for (let page = 0; page < MAX_PAGES_PER_SYNC && state.nextLedger <= health.latestLedger; page++) {
      if (state.nextLedger < health.oldestLedger) {
        await backfill(state, health.oldestLedger);
        continue;
      }

      let result;
      try {
        result = await rpc.events({ nextLedger: state.nextLedger, cursor: state.cursor, limit: PAGE_LIMIT });
      } catch (error) {
        health = await rpc.health();
        validateRange(health);
        if (state.nextLedger < health.oldestLedger) continue;
        throw error;
      }
      validateRange(result);
      health = result;
      if (state.nextLedger < health.oldestLedger) continue;

      const last = result.events.at(-1);
      const fullPage = result.events.length >= PAGE_LIMIT;
      if (fullPage && (!result.cursor || result.cursor === state.cursor || last.ledger < state.nextLedger)) {
        throw new Error("Registry event cursor did not advance");
      }

      applyEvents(state, result.events);
      if (result.events.some((event) => event.inSuccessfulContractCall !== false)) state.deployed = true;
      state.nextLedger = fullPage ? last.ledger : Math.max(state.nextLedger, result.latestLedger + 1);
      state.cursor = fullPage ? result.cursor : null;
      confirmSnapshotEvents(state, state.nextLedger);
      await store.write(state);
    }
    return state;
  }

  function enqueue(refresh) {
    const next = queue.then(() => sync(refresh));
    queue = next.catch(() => {});
    return next;
  }

  return {
    read: store.read,
    sync() {
      scheduled ??= enqueue(false).finally(() => { scheduled = null; });
      return scheduled;
    },
    refresh: () => enqueue(true),
  };
}
