import test from "node:test";
import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";
import { createApp } from "./app.js";

const ADDRESS = StellarSdk.Keypair.random().publicKey();
const CONTRACT = "CCWLNS5HECRJ2GM3Q6JZZDV334ZXYO6EKZLFPLQRXO6SUDAKMS4U3E3X";

test.beforeEach((t) => t.mock.method(console, "log", () => {}));

function makeApp({ accounts, sources, rpc } = {}) {
  const fetched = [];
  const app = createApp({
    env: {
      NETWORK: "TESTNET",
      HORIZON_URL: "https://horizon.test.invalid",
      KITEWELL_CONTRACT_ID: CONTRACT,
    },
    horizon: {
      async loadAccount(address) {
        const account = accounts?.[address];
        if (!account) throw new Error("not found");
        return account;
      },
    },
    rpc: rpc ?? {
      async getLedgerEntries() {
        return { entries: [{}] };
      },
      async simulateRead() {
        return { value: 1, ledger: 1 };
      },
      async getLatestLedger() {
        return { sequence: 1 };
      },
    },
    verification: {
      resolveHost: async () => ["93.184.216.34"],
      fetchFn: async (url) => {
        fetched.push(url);
        const body = sources?.[url] ?? "";
        return {
          status: body ? 200 : 404,
          ok: Boolean(body),
          headers: new Map(),
          text: async () => body,
        };
      },
    },
  });
  return { app, fetched };
}

async function request(t, app, path) {
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
  return { status: response.status, body: await response.json() };
}

test("verification route ignores a caller-supplied homeDomain and uses the ledger value", async (t) => {
  const { app, fetched } = makeApp({
    accounts: {
      [ADDRESS]: { id: ADDRESS, home_domain: "ledger.example" },
    },
    sources: {
      "https://ledger.example/.well-known/stellar.toml": `ACCOUNTS = ["${ADDRESS}"]`,
      "https://evil.example/.well-known/stellar.toml": `ACCOUNTS = ["${ADDRESS}"]`,
    },
  });

  const result = await request(
    t,
    app,
    `/api/verification?builderAddress=${ADDRESS}&homeDomain=evil.example`,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "verified");
  assert.equal(result.body.homeDomain, "ledger.example");
  assert.deepEqual(fetched, ["https://ledger.example/.well-known/stellar.toml"]);
});

test("verification directory returns statuses for a page of builders in one call", async (t) => {
  const other = StellarSdk.Keypair.random().publicKey();
  const { app } = makeApp({
    accounts: {
      [ADDRESS]: { id: ADDRESS, home_domain: "ledger.example" },
      [other]: { id: other },
    },
    sources: {
      "https://ledger.example/.well-known/stellar.toml": `ACCOUNTS = ["${ADDRESS}"]`,
    },
  });

  const result = await request(
    t,
    app,
    `/api/verification/directory?addresses=${ADDRESS},${other},${CONTRACT}`,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.total, 3);
  assert.equal(result.body.entries[0].status, "verified");
  assert.equal(result.body.entries[1].status, "no_home_domain");
  assert.equal(result.body.entries[2].status, "not_applicable");
});

test("contract status route contacts RPC instead of assuming configured", async (t) => {
  const missingRpc = {
    async getLedgerEntries() {
      return { entries: [] };
    },
    async simulateRead() {
      throw Object.assign(new Error("contract not found"), { simulation: true });
    },
    async getLatestLedger() {
      return { sequence: 1 };
    },
  };
  const { app } = makeApp({ rpc: missingRpc });
  const result = await request(t, app, "/api/contract-status");
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "contract_not_found");
  assert.equal(result.body.contractId, CONTRACT);

  const health = await request(t, app, "/health");
  assert.equal(health.body.contract.status, "contract_not_found");

  const configured = makeApp({
    rpc: {
      async getLedgerEntries() {
        return { entries: [{}] };
      },
      async simulateRead() {
        return { value: 1, ledger: 1 };
      },
    },
  });
  const configuredResult = await request(t, configured.app, "/api/contract-status");
  assert.equal(configuredResult.body.status, "configured");
});
