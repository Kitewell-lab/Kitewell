import assert from "node:assert/strict";
import { Address, Networks, StrKey, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import test from "node:test";
import { createIndexer, listRegistryEvents, listRegistryGaps } from "./indexer.js";
import { createRegistryRpc } from "./registryRpc.js";
import { createMemoryStore } from "./store/memoryStore.js";
import { migrate } from "./store/migrate.js";

const address = (number) => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, number));
const first = address(1);
const second = address(2);
const third = address(3);
const contractId = StrKey.encodeContract(Buffer.alloc(32, 30));

const register = (id, ledger, account, name) => ({
  id, ledger, txHash: `tx-${id}`, topic: ["register", account], value: [name, true],
});

async function openStore() {
  const store = createMemoryStore();
  await migrate(store);
  return store;
}

/** RPC stub with a retention window; `world` is mutated by each test. */
function stubRpc(world) {
  const requests = [];
  return {
    requests,
    getHealth: async () => ({ oldestLedger: world.oldest, latestLedger: world.latest }),
    getLatestLedger: async () => ({ sequence: world.latest }),
    async getEvents(request) {
      requests.push({ ...request });
      if (!request.cursor && request.startLedger < world.oldest) {
        throw new Error("startLedger must be within the ledger range");
      }
      const from = request.cursor ? Number(request.cursor) + 1 : request.startLedger;
      return {
        events: world.events.filter((event) => event.ledger >= from),
        cursor: String(world.latest),
        latestLedger: world.latest,
      };
    },
  };
}

const builder = (store, account) => store.get(`registry:${account}`);

test("an expired start ledger records a gap, snapshots the registry and resumes from the snapshot", async () => {
  const store = await openStore();
  const world = {
    oldest: 100, latest: 120,
    events: [register("stale", 120, third, "Gone"), register("a", 121, first, "Alice")],
  };
  const rpc = stubRpc(world);
  const indexer = createIndexer({
    store, rpc, contractId, startLedger: 5,
    snapshot: async () => ({ ledger: 120, builders: [[first, "Alice"], [second, "Bob"]] }),
  });
  await indexer.catchUp();

  assert.deepEqual(await listRegistryGaps(store), [
    { fromLedger: 5, toLedger: 119, rpcOldestLedger: 100, snapshotLedger: 120 },
  ]);
  // Ingestion resumed at the snapshot ledger, never at the expired one.
  assert.deepEqual(rpc.requests.map((request) => request.startLedger ?? "cursor"), [120]);
  // An event later than the snapshot upgrades the row; others stay snapshot rows.
  assert.equal((await builder(store, first)).source, "event");
  assert.deepEqual(await builder(store, second), {
    address: second, name: "Bob", registeredLedger: 120, removed: false,
    source: "snapshot", snapshotLedger: 120,
  });
  // The snapshot is the state at the end of its ledger: an event inside that
  // ledger is archived but cannot add a builder the snapshot did not contain.
  assert.equal(await builder(store, third), undefined);
  assert.equal((await listRegistryEvents(store)).records.length, 2);
});

test("a stored cursor that aged out records a second gap and marks missing builders removed", async () => {
  const store = await openStore();
  const world = { oldest: 1, latest: 20, events: [register("a", 10, first, "Alice"), register("b", 11, second, "Bob")] };
  const rpc = stubRpc(world);
  let snapshot = { ledger: 0, builders: [] };
  const indexer = createIndexer({ store, rpc, contractId, startLedger: 1, snapshot: async () => snapshot });
  await indexer.catchUp();
  assert.deepEqual(await listRegistryGaps(store), []);
  assert.equal((await builder(store, first)).source, "event");

  // RPC retention moves past everything the index covered.
  world.oldest = 500;
  world.latest = 600;
  world.events = [];
  snapshot = { ledger: 600, builders: [[second, "Bobby"]] };
  await indexer.catchUp();
  assert.deepEqual(await listRegistryGaps(store), [
    { fromLedger: 20, toLedger: 599, rpcOldestLedger: 500, snapshotLedger: 600 },
  ]);
  assert.deepEqual(await builder(store, first), {
    address: first, name: "Alice", registeredLedger: 10, removed: true,
    source: "snapshot", snapshotLedger: 600,
  });
  assert.equal((await builder(store, second)).name, "Bobby");
  assert.equal((await builder(store, second)).registeredLedger, 11);

  // A later retention jump adds a second gap instead of replacing the first.
  world.oldest = 900;
  world.latest = 950;
  snapshot = { ledger: 950, builders: [[second, "Bobby"]] };
  await indexer.catchUp();
  assert.deepEqual((await listRegistryGaps(store)).map((gap) => [gap.fromLedger, gap.toLedger]), [
    [20, 599], [600, 949],
  ]);
});

test("a failed or interrupted backfill leaves the previous projection untouched and is retried", async () => {
  const store = await openStore();
  const world = { oldest: 1, latest: 20, events: [register("a", 10, first, "Alice")] };
  const rpc = stubRpc(world);
  let snapshot = async () => { throw new Error("snapshot unavailable"); };
  const indexer = createIndexer({ store, rpc, contractId, startLedger: 1, snapshot: () => snapshot() });
  await indexer.catchUp();
  const before = await store.range({ prefix: "" });

  world.oldest = 500;
  world.latest = 600;
  world.events = [];
  await assert.rejects(indexer.catchUp(), /snapshot unavailable/);
  assert.deepEqual(await store.range({ prefix: "" }), before);

  // A crash inside the commit publishes nothing either.
  snapshot = async () => ({ ledger: 600, builders: [[second, "Bob"]] });
  const crashing = createIndexer({
    store: {
      ...store,
      transaction: (fn) => store.transaction(async (tx) => {
        await fn(tx);
        throw new Error("crash before commit");
      }),
    },
    rpc, contractId, startLedger: 1, snapshot: () => snapshot(),
  });
  await assert.rejects(crashing.catchUp(), /crash before commit/);
  assert.deepEqual(await store.range({ prefix: "" }), before);

  await indexer.catchUp();
  assert.equal((await listRegistryGaps(store)).length, 1);
  assert.equal((await builder(store, first)).removed, true);
  assert.equal((await builder(store, second)).source, "snapshot");
});

test("a snapshot older than the retention window is refused, and a manual refresh records no gap", async () => {
  const store = await openStore();
  const world = { oldest: 100, latest: 120, events: [] };
  let snapshot = { ledger: 50, builders: [] };
  const indexer = createIndexer({
    store, rpc: stubRpc(world), contractId, startLedger: 5, snapshot: async () => snapshot,
  });
  await assert.rejects(indexer.catchUp(), /older than the RPC retention window/);
  assert.deepEqual(await listRegistryGaps(store), []);

  snapshot = { ledger: 120, builders: [[first, "Alice"]] };
  assert.deepEqual(await indexer.refreshSnapshot(), { snapshotLedger: 120, builders: 1 });
  assert.deepEqual(await listRegistryGaps(store), []);
  assert.equal((await builder(store, first)).source, "snapshot");
});

test("retries a multi-page snapshot when the RPC ledger changes", async () => {
  const accounts = Array.from({ length: 51 }, (_, index) => address(index + 1));
  let ledger = 40;
  let initialReads = 0;
  let moved = false;
  const server = {
    async simulateTransaction(transaction) {
      const invocation = transaction.operations[0].func.invokeContract();
      const method = invocation.functionName().toString();
      const [start, size] = invocation.args().map((arg) => arg.u32());
      if (method === "builder_count") {
        initialReads++;
        return { latestLedger: ledger, transactionData: {}, result: { retval: xdr.ScVal.scvU32(51) } };
      }
      if (start === 50 && !moved) {
        ledger++;
        moved = true;
      }
      return {
        latestLedger: ledger, transactionData: {},
        result: { retval: xdr.ScVal.scvVec(accounts.slice(start, start + size)
          .map((account) => Address.fromString(account).toScVal())) },
      };
    },
    async getLedgerEntries(...keys) {
      return {
        latestLedger: ledger,
        entries: keys.map((key) => {
          const data = key.contractData();
          const name = data.key().switch() === xdr.ScValType.scvVec()
            ? Address.fromScVal(data.key().vec()[1]).toString()
            : "contract";
          return {
            key,
            val: xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({
              ext: new xdr.ExtensionPoint(0),
              contract: data.contract(), key: data.key(), durability: data.durability(),
              val: nativeToScVal(name),
            })),
          };
        }),
      };
    },
  };
  const rpc = createRegistryRpc({ server, contractId, passphrase: Networks.TESTNET });
  const result = await rpc.snapshot();
  assert.equal(initialReads, 2);
  assert.equal(result.ledger, 41);
  assert.deepEqual(result.builders, accounts.map((account) => [account, account]));
});
