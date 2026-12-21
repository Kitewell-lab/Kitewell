import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Address, Networks, StrKey, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import test from "node:test";
import { createApp } from "./app.js";
import { createRegistryIndexer } from "./registryIndexer.js";
import { createRegistryRpc } from "./registryRpc.js";
import { createRegistryStore } from "./registryStore.js";

const address = (number) => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, number));
const first = address(1);
const second = address(2);
const contractId = StrKey.encodeContract(Buffer.alloc(32, 30));

const register = (id, ledger, account, name) => ({
  id, ledger, topic: [xdr.ScVal.scvSymbol("register"), Address.fromString(account).toScVal()],
  value: xdr.ScVal.scvVec([xdr.ScVal.scvString(name), xdr.ScVal.scvBool(true)]),
});

async function diskStore(t, startLedger = 1) {
  const dir = await mkdtemp(join(tmpdir(), "kitewell-registry-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "index.json");
  return () => createRegistryStore(path, startLedger);
}

test("recovers two retention gaps and upgrades snapshot provenance without reviving a removed row", async (t) => {
  const openStore = await diskStore(t);
  let range = { oldestLedger: 10, latestLedger: 20 };
  let snapshot = { ledger: 20, deployed: true, builders: [[first, "Alice"], [second, "Bob"]] };
  let events = [register("a", 20, first, "Earlier name"), register("b", 20, first, "Alice")];
  const starts = [];
  const rpc = {
    health: async () => range,
    snapshot: async () => snapshot,
    events: async ({ nextLedger }) => {
      starts.push(nextLedger);
      return { ...range, events };
    },
  };
  let state = await createRegistryIndexer({ rpc, store: openStore() }).sync();
  assert.equal(state.builders[0].source, "event");
  assert.equal(state.builders[1].source, "snapshot");
  assert.deepEqual(state.gaps, [
    { fromLedger: 1, toLedger: 19, rpcOldestLedger: 10, snapshotLedger: 20 },
  ]);

  range = { oldestLedger: 25, latestLedger: 31 };
  snapshot = { ledger: 30, deployed: true, builders: [[second, "Bobby"]] };
  events = [register("c", 30, first, "Stale"), register("d", 31, second, "Bob again")];
  state = await createRegistryIndexer({ rpc, store: openStore() }).sync();
  assert.deepEqual(starts, [20, 30]);
  assert.equal(state.gaps.length, 2);
  assert.equal(state.gaps[1].fromLedger, 21);
  assert.equal(state.gaps[1].toLedger, 29);
  assert.deepEqual(state.builders.find((builder) => builder.address === first), {
    address: first, name: "Alice", removed: true, ledger: 30, source: "snapshot",
  });
  assert.equal(state.builders.find((builder) => builder.address === second).name, "Bob again");
  assert.equal(state.builders.find((builder) => builder.address === second).source, "event");
  assert.deepEqual(state.events.map((event) => event.id), ["a", "b", "c", "d"]);
  assert.deepEqual(await openStore().read(), state);
});

test("retention advances during an event request and a failed snapshot leaves the previous store intact", async (t) => {
  const openStore = await diskStore(t, 10);
  const range = { oldestLedger: 10, latestLedger: 20 };
  const store = openStore();
  const old = await store.read();
  await store.write(old);
  let failSnapshot = true;
  const rpc = {
    health: async () => ({ ...range }),
    async snapshot() {
      if (failSnapshot) throw new Error("socket lost during snapshot");
      return { ledger: 20, deployed: false, builders: [] };
    },
    async events({ nextLedger }) {
      if (nextLedger < 15) {
        range.oldestLedger = 15;
        throw new Error("range moved");
      }
      return { ...range, events: [] };
    },
  };
  await assert.rejects(createRegistryIndexer({ rpc, store }).sync(), /socket lost/);
  assert.deepEqual(await openStore().read(), old);
  failSnapshot = false;
  const state = await createRegistryIndexer({ rpc, store: openStore() }).sync();
  assert.equal(state.gaps[0].rpcOldestLedger, 15);
  assert.deepEqual(state.builders, []);
  assert.equal(state.nextLedger, 21);
});

test("resumes a partially consumed ledger from the saved event cursor and deduplicates replay", async (t) => {
  const openStore = await diskStore(t, 10);
  const range = { oldestLedger: 10, latestLedger: 11 };
  const events = Array.from({ length: 200 }, (_, index) => register(String(index), 10, first, "Alice"));
  let failed = true;
  const rpc = {
    health: async () => range,
    async events({ cursor }) {
      if (!cursor) return { ...range, cursor: "199", events };
      assert.equal(cursor, "199");
      if (failed) throw new Error("interrupted");
      return { ...range, events: [events.at(-1), register("200", 11, second, "Bob")] };
    },
  };
  await assert.rejects(createRegistryIndexer({ rpc, store: openStore() }).sync(), /interrupted/);
  assert.equal((await openStore().read()).cursor, "199");
  failed = false;
  const state = await createRegistryIndexer({ rpc, store: openStore() }).sync();
  assert.equal(state.events.length, 201);
  assert.equal(state.cursor, null);
  assert.equal(state.nextLedger, 12);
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

test("API exposes the same gap on reads and restricts manual refresh", async (t) => {
  let refreshes = 0;
  const state = { events: [], builders: [], gaps: [{ fromLedger: 1, toLedger: 19 }], snapshotLedger: 20 };
  const app = createApp({
    env: { REGISTRY_ADMIN_TOKEN: "test-token" },
    registryIndexer: {
      read: async () => state,
      refresh: async () => { refreshes++; return state; },
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/registry`;
  for (const path of ["/builders", "/events"]) {
    const response = await fetch(base + path);
    assert.deepEqual((await response.json()).gaps, state.gaps);
  }
  assert.equal((await fetch(base + "/snapshot", { method: "POST" })).status, 401);
  const response = await fetch(base + "/snapshot", {
    method: "POST", headers: { authorization: "Bearer test-token" },
  });
  assert.equal(response.status, 200);
  assert.equal(refreshes, 1);
  assert.deepEqual((await response.json()).gaps, state.gaps);
});
