import test from "node:test";
import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";
import { createApp } from "./app.js";
import { createMemoryStore } from "./store/memoryStore.js";

const TOKEN_SECRET = "test-token-secret-that-is-long-enough-123456";
const SERVER_SEED = StellarSdk.Keypair.random().secret();
const CONTRACT = "CCWLNS5HECRJ2GM3Q6JZZDV334ZXYO6EKZLFPLQRXO6SUDAKMS4U3E3X";

test.beforeEach((t) => t.mock.method(console, "log", () => {}));

async function boot(t, { withAuth = true } = {}) {
  const store = createMemoryStore();
  const app = createApp({
    store,
    env: {
      NETWORK: "TESTNET",
      HORIZON_URL: "https://horizon.test.invalid",
      KITEWELL_CONTRACT_ID: CONTRACT,
      KITEWELL_CONTRACT_ID_TESTNET: CONTRACT,
      KITEWELL_CONTRACT_ID_FUTURENET: CONTRACT,
      RATE_LIMIT_MAX: "1000",
      ...(withAuth ? {
        AUTH_SERVER_SEED: SERVER_SEED,
        AUTH_TOKEN_SECRET: TOKEN_SECRET,
      } : { AUTH_ENABLED: "false" }),
    },
    horizon: {
      async loadAccount() {
        throw Object.assign(new Error("not found"), { response: { status: 404 } });
      },
    },
    rpc: {
      async getLedgerEntries() { return { entries: [{}] }; },
      async simulateRead() { return { value: null, ledger: 1 }; },
      async getLatestLedger() { return { sequence: 1 }; },
    },
    transactions: { autoReconcile: false },
    webhooks: {
      resolveHost: async () => ["93.184.216.34"],
      fetchFn: async () => ({
        status: 200,
        ok: true,
        headers: new Map(),
        text: async () => "ok",
      }),
      jitter: () => 0,
    },
  });
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });
  t.after(async () => {
    app.locals.closeBackground?.();
    await new Promise((resolve) => server.close(resolve));
    await store.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { body, token } = {}) => {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return { app, store, call };
}

async function signIn(call) {
  const client = StellarSdk.Keypair.random();
  const challenge = await call("GET", `/api/auth?account=${client.publicKey()}`);
  const tx = StellarSdk.TransactionBuilder.fromXDR(
    challenge.body.challenge,
    StellarSdk.Networks.TESTNET,
  );
  tx.sign(client);
  const token = await call("POST", "/api/auth", {
    body: { transaction: tx.toXDR(), network: "TESTNET" },
  });
  assert.equal(token.status, 200);
  return token.body.token;
}

test("webhook routes require authentication and manage subscription lifecycle", async (t) => {
  const unauthenticated = await boot(t, { withAuth: false });
  const denied = await unauthenticated.call("GET", "/api/webhooks/subscriptions");
  assert.equal(denied.status, 503);
  assert.equal(denied.body.error.code, "AUTH_NOT_CONFIGURED");

  const { app, store, call } = await boot(t);
  const noToken = await call("GET", "/api/webhooks/subscriptions");
  assert.equal(noToken.status, 401);

  const token = await signIn(call);
  const created = await call("POST", "/api/webhooks/subscriptions", {
    token,
    body: {
      url: "https://hooks.example.com/kitewell",
      kinds: ["register"],
      address: StellarSdk.Keypair.random().publicKey(),
    },
  });
  assert.equal(created.status, 201);
  assert.ok(created.body.secret);
  assert.equal(created.body.network, "TESTNET");
  const id = created.body.id;

  const list = await call("GET", "/api/webhooks/subscriptions", { token });
  assert.equal(list.status, 200);
  assert.equal(list.body.subscriptions.length, 1);
  assert.equal(list.body.subscriptions[0].secret, undefined);

  const one = await call("GET", `/api/webhooks/subscriptions/${id}`, { token });
  assert.equal(one.subject, undefined);
  assert.equal(one.body.secret, undefined);
  assert.equal((await call("GET", "/api/webhooks/subscriptions/missing", { token })).status, 404);

  const rotated = await call("POST", `/api/webhooks/subscriptions/${id}/rotate-secret`, { token });
  assert.equal(rotated.status, 200);
  assert.notEqual(rotated.body.secret, created.body.secret);
  assert.equal(
    (await call("POST", "/api/webhooks/subscriptions/missing/rotate-secret", { token })).status,
    404,
  );

  assert.equal(
    (await call("POST", `/api/webhooks/subscriptions/${id}/pause`, { token })).body.state,
    "paused",
  );
  assert.equal(
    (await call("POST", `/api/webhooks/subscriptions/${id}/resume`, { token })).body.state,
    "active",
  );
  assert.equal(
    (await call("POST", "/api/webhooks/subscriptions/missing/pause", { token })).status,
    404,
  );
  assert.equal(
    (await call("POST", "/api/webhooks/subscriptions/missing/resume", { token })).status,
    404,
  );

  await store.put("event:e1", {
    id: "e1",
    ledger: 5,
    contractId: CONTRACT,
    network: "TESTNET",
    kind: "register",
    address: created.body.address,
    payload: { name: "alice", isNew: true },
  });
  await store.put("idx:evt:000000000005:e1", "e1");
  const run = await app.locals.webhookDispatcher.runOnce();
  assert.equal(run.delivered, 1);

  const deliveries = await call(
    "GET",
    `/api/webhooks/deliveries?subscriptionId=${id}&status=delivered&limit=10`,
    { token },
  );
  assert.equal(deliveries.status, 200);
  assert.equal(deliveries.body.deliveries.length, 1);
  const deliveryId = deliveries.body.deliveries[0].id;

  const replayed = await call("POST", `/api/webhooks/deliveries/${deliveryId}/replay`, { token });
  assert.equal(replayed.status, 200);
  assert.equal(replayed.body.status, "pending");
  assert.equal(
    (await call("POST", "/api/webhooks/deliveries/missing/replay", { token })).status,
    404,
  );

  const metrics = await call("GET", "/api/webhooks/metrics", { token });
  assert.equal(metrics.status, 200);
  assert.equal(metrics.body.subscriptions, 1);
  assert.ok(metrics.body.deliveries >= 1);

  const badUrl = await call("POST", "/api/webhooks/subscriptions", {
    token,
    body: { url: "http://hooks.example.com/x" },
  });
  assert.equal(badUrl.status, 400);

  // Another signed-in account cannot see or act on this subscription.
  const other = await signIn(call);
  assert.equal((await call("GET", "/api/webhooks/subscriptions", { token: other })).body.subscriptions.length, 0);
  assert.equal((await call("GET", `/api/webhooks/subscriptions/${id}`, { token: other })).status, 404);
  for (const action of ["rotate-secret", "pause", "resume"]) {
    assert.equal(
      (await call("POST", `/api/webhooks/subscriptions/${id}/${action}`, { token: other })).status,
      404,
      action,
    );
  }
  assert.equal((await call("DELETE", `/api/webhooks/subscriptions/${id}`, { token: other })).status, 404);
  assert.equal((await call("GET", "/api/webhooks/deliveries", { token: other })).body.deliveries.length, 0);
  assert.equal(
    (await call("POST", `/api/webhooks/deliveries/${deliveryId}/replay`, { token: other })).status,
    404,
  );
  assert.equal((await call("GET", "/api/webhooks/metrics", { token: other })).body.subscriptions, 0);
  assert.equal((await call("GET", `/api/webhooks/subscriptions/${id}`, { token })).status, 200);

  // Private targets, IP literals and odd ports are refused at creation.
  for (const url of ["https://127.0.0.1/x", "https://93.184.216.34/x", "https://hooks.example.com:8443/x"]) {
    assert.equal(
      (await call("POST", "/api/webhooks/subscriptions", { token: other, body: { url } })).status,
      400,
      url,
    );
  }
  for (let count = 0; count < 10; count += 1) {
    const extra = await call("POST", "/api/webhooks/subscriptions", {
      token: other,
      body: { url: "https://hooks.example.com/other" },
    });
    assert.equal(extra.status, 201);
  }
  assert.equal(
    (await call("POST", "/api/webhooks/subscriptions", {
      token: other,
      body: { url: "https://hooks.example.com/other" },
    })).status,
    409,
  );

  const removed = await call("DELETE", `/api/webhooks/subscriptions/${id}`, { token });
  assert.equal(removed.status, 200);
  assert.equal((await call("DELETE", `/api/webhooks/subscriptions/${id}`, { token })).status, 404);
});

test("verification route validates builder addresses and directory input", async (t) => {
  const { app, call } = await boot(t, { withAuth: false });
  const missing = await call("GET", "/api/verification");
  assert.equal(missing.status, 400);
  const invalid = await call("GET", "/api/verification?builderAddress=bad");
  assert.equal(invalid.status, 400);

  const contract = await call(
    "GET",
    `/api/verification?builderAddress=${CONTRACT}`,
  );
  assert.equal(contract.status, 200);
  assert.equal(contract.body.status, "not_applicable");

  const manyAddresses = Array.from(
    { length: 26 },
    () => StellarSdk.Keypair.random().publicKey(),
  ).join(",");
  const tooMany = await call(
    "GET",
    `/api/verification/directory?addresses=${manyAddresses}`,
  );
  assert.equal(tooMany.status, 400);
  const badDirectory = await call("GET", "/api/verification/directory?addresses=bad");
  assert.equal(badDirectory.status, 400);

  // Unknown query parameters keep the shared validation error shape.
  const unknown = await call("GET", "/api/verification?builderAddress=bad&foo=1");
  assert.equal(unknown.status, 400);
  assert.equal(unknown.body.error.code, "unknown_query");
});

test("contract status route maps network selection", async (t) => {
  const { call } = await boot(t, { withAuth: false });
  const result = await call("GET", "/api/contract-status?network=FUTURENET");
  assert.equal(result.status, 200);
  assert.equal(result.body.contractId, CONTRACT);
  assert.equal(result.body.status, "configured");
});

test("the registry snapshot route is limited to audit operators", async (t) => {
  const { call } = await boot(t);
  assert.equal((await call("POST", "/api/registry/snapshot")).status, 401);
  const token = await signIn(call);
  assert.equal((await call("POST", "/api/registry/snapshot", { token })).status, 403);
});
