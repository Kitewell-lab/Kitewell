import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as StellarSdk from "@stellar/stellar-sdk";

import { createApp } from "./app.js";
import {
  createFileTransactionStore,
  createMemoryTransactionStore,
} from "./transactionStore.js";

test.beforeEach((t) => {
  t.mock.method(console, "log", () => {});
});

function testEnv(overrides = {}) {
  return {
    NETWORK: "TESTNET",
    HORIZON_URL: "https://horizon.test.invalid",
    FRIENDBOT_URL: "https://friendbot.test.invalid",
    EXPLORER_BASE: "https://explorer.test.invalid",
    SOROBAN_RPC_URL: "https://soroban.test.invalid",
    ...overrides,
  };
}

function buildClassicTx({
  sourceKeypair = StellarSdk.Keypair.random(),
  destination = StellarSdk.Keypair.random().publicKey(),
  passphrase = StellarSdk.Networks.TESTNET,
  sequence = "100",
  sign = true,
  maxTime = null,
  memoText = null,
} = {}) {
  const source = new StellarSdk.Account(sourceKeypair.publicKey(), sequence);
  const builder = new StellarSdk.TransactionBuilder(source, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: passphrase,
  }).addOperation(
    StellarSdk.Operation.payment({
      destination,
      asset: StellarSdk.Asset.native(),
      amount: "1.0000000",
    }),
  );

  if (memoText) {
    builder.addMemo(StellarSdk.Memo.text(memoText));
  }

  if (maxTime !== null) {
    builder.setTimebounds(0, maxTime);
  } else {
    builder.setTimeout(0);
  }

  const tx = builder.build();
  if (sign) tx.sign(sourceKeypair);
  return { tx, xdr: tx.toXDR(), hash: tx.hash().toString("hex"), sourceKeypair };
}

function buildFeeBumpTx({
  innerTx,
  feeSourceKeypair = StellarSdk.Keypair.random(),
  passphrase = StellarSdk.Networks.TESTNET,
  sign = true,
} = {}) {
  const feeBump = StellarSdk.TransactionBuilder.buildFeeBumpTransaction(
    feeSourceKeypair.publicKey(),
    "200",
    innerTx,
    passphrase,
  );
  if (sign) feeBump.sign(feeSourceKeypair);
  return {
    tx: feeBump,
    xdr: feeBump.toXDR(),
    hash: feeBump.hash().toString("hex"),
    innerHash: innerTx.hash().toString("hex"),
  };
}

function buildSorobanTx({
  sourceKeypair = StellarSdk.Keypair.random(),
  passphrase = StellarSdk.Networks.TESTNET,
  sequence = "200",
  sign = true,
  maxTime = null,
} = {}) {
  const source = new StellarSdk.Account(sourceKeypair.publicKey(), sequence);
  const builder = new StellarSdk.TransactionBuilder(source, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: passphrase,
  }).addOperation(StellarSdk.Operation.restoreFootprint({}));

  if (maxTime !== null) {
    builder.setTimebounds(0, maxTime);
  } else {
    builder.setTimeout(0);
  }

  const tx = builder.build();
  if (sign) tx.sign(sourceKeypair);
  return { tx, xdr: tx.toXDR(), hash: tx.hash().toString("hex"), sourceKeypair };
}

function horizonError(status, { title, resultCodes, message } = {}) {
  return Object.assign(new Error(message || title || `Horizon ${status}`), {
    response: {
      status,
      data: {
        title: title || `Horizon ${status}`,
        ...(resultCodes ? { extras: { result_codes: resultCodes } } : {}),
      },
    },
  });
}

function stubHorizon({
  onSubmit = async (tx) => ({ hash: tx.hash().toString("hex"), ledger: 500 }),
  onLookup = async () => {
    throw horizonError(404, { title: "Resource Missing" });
  },
} = {}) {
  const calls = { submit: [], lookup: [] };
  return {
    calls,
    server: {
      async submitTransaction(tx) {
        calls.submit.push(tx.hash().toString("hex"));
        return onSubmit(tx);
      },
      transactions() {
        return {
          transaction(hash) {
            return {
              async call() {
                calls.lookup.push(hash);
                return onLookup(hash);
              },
            };
          },
        };
      },
    },
  };
}

function stubRpc({
  onSend = async (tx) => ({
    status: "PENDING",
    hash: tx.hash().toString("hex"),
  }),
  onGetTransaction = async () => ({ status: "NOT_FOUND" }),
} = {}) {
  const calls = { send: [], getTransaction: [] };
  return {
    calls,
    server: {
      async sendTransaction(tx) {
        calls.send.push(tx.hash().toString("hex"));
        return onSend(tx);
      },
      async getTransaction(hash) {
        calls.getTransaction.push(hash);
        return onGetTransaction(hash);
      },
    },
  };
}

async function bootApp(
  t,
  {
    horizon = stubHorizon(),
    rpc = stubRpc(),
    env = testEnv(),
    transactionStore = createMemoryTransactionStore(),
    transactionSubmitOptions = {},
  } = {},
) {
  const app = createApp({
    horizon: horizon.server,
    rpc: rpc.server,
    env,
    transactionStore,
    transactionSubmitOptions: {
      reconcileIntervalMs: 0,
      ...transactionSubmitOptions,
    },
  });

  const server = await new Promise((resolve) => {
    const listening = app.listen(0, () => resolve(listening));
  });
  const { port } = server.address();

  t.after(async () => {
    app.locals.closeTransactions?.();
    app.locals.closeStreams?.();
    await new Promise((resolve) => server.close(resolve));
  });

  return {
    app,
    horizon,
    rpc,
    store: transactionStore,
    async post(route, body, headers = {}) {
      const res = await fetch(`http://127.0.0.1:${port}${route}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    },
    async get(route, headers = {}) {
      const res = await fetch(`http://127.0.0.1:${port}${route}`, { headers });
      return { status: res.status, body: await res.json() };
    },
  };
}

test("POST /api/transactions writes record before Horizon call and updates to applied", async (t) => {
  const { xdr, hash } = buildClassicTx();
  const store = createMemoryTransactionStore();
  let stateBeforeUpstream = null;

  const horizon = stubHorizon({
    onSubmit: async () => {
      const preRecord = store.getTransaction("TESTNET", hash);
      stateBeforeUpstream = preRecord?.state ?? null;
      return { hash, ledger: 4242 };
    },
  });

  const client = await bootApp(t, { horizon, transactionStore: store });
  const res = await client.post("/api/transactions", { xdr, network: "TESTNET" });

  assert.equal(res.status, 200);
  assert.equal(stateBeforeUpstream, "pending");
  assert.equal(res.body.hash, hash);
  assert.equal(res.body.network, "TESTNET");
  assert.equal(res.body.kind, "classic");
  assert.equal(res.body.state, "applied");
  assert.equal(res.body.ledger, 4242);
  assert.deepEqual(res.body.resultCodes, { transaction: "tx_success", operations: null });
  assert.equal(res.body.attemptCount, 1);
  assert.ok(res.body.createdAt);
  assert.ok(res.body.updatedAt);
  assert.deepEqual(horizon.calls.submit, [hash]);
  assert.deepEqual(client.rpc.calls.send, []);
});

test("POST /api/transactions rejects invalid, oversize, unsigned, wrong-network, and expired envelopes before upstream", async (t) => {
  const fixedNow = 1_750_000_000_000;
  const client = await bootApp(t, {
    transactionSubmitOptions: {
      now: () => fixedNow,
      maxEnvelopeBytes: 2_000,
    },
  });

  const missing = await client.post("/api/transactions", { network: "TESTNET" });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error.code, "MISSING_XDR");

  const invalid = await client.post("/api/transactions", {
    xdr: "not-valid-base64-xdr!!!",
    network: "TESTNET",
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, "INVALID_XDR");

  const oversize = await client.post("/api/transactions", {
    xdr: "A".repeat(2_001),
    network: "TESTNET",
  });
  assert.equal(oversize.status, 413);
  assert.equal(oversize.body.error.code, "ENVELOPE_TOO_LARGE");

  const unsigned = buildClassicTx({ sign: false });
  const unsignedRes = await client.post("/api/transactions", {
    xdr: unsigned.xdr,
    network: "TESTNET",
  });
  assert.equal(unsignedRes.status, 400);
  assert.equal(unsignedRes.body.error.code, "UNSIGNED_ENVELOPE");

  const wrongNet = buildClassicTx({ passphrase: StellarSdk.Networks.FUTURENET });
  const wrongNetRes = await client.post("/api/transactions", {
    xdr: wrongNet.xdr,
    network: "TESTNET",
  });
  assert.equal(wrongNetRes.status, 400);
  assert.equal(wrongNetRes.body.error.code, "NETWORK_MISMATCH");

  const expired = buildClassicTx({ maxTime: Math.floor(fixedNow / 1000) - 10 });
  const expiredRes = await client.post("/api/transactions", {
    xdr: expired.xdr,
    network: "TESTNET",
  });
  assert.equal(expiredRes.status, 400);
  assert.equal(expiredRes.body.error.code, "TRANSACTION_EXPIRED");

  const badNetwork = await client.post("/api/transactions", {
    xdr: buildClassicTx().xdr,
    network: "MAINNET",
  });
  assert.equal(badNetwork.status, 400);
  assert.equal(badNetwork.body.error.code, "UNSUPPORTED_NETWORK");

  assert.deepEqual(client.horizon.calls.submit, []);
  assert.deepEqual(client.rpc.calls.send, []);
});

test("idempotent replay returns stored record without a second upstream call", async (t) => {
  const { xdr, hash } = buildClassicTx();
  const client = await bootApp(t);

  const first = await client.post("/api/transactions", { xdr, network: "TESTNET" });
  const second = await client.post("/api/transactions", { xdr, network: "TESTNET" });

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(second.body.hash, hash);
  assert.equal(second.body.state, "applied");
  assert.equal(client.horizon.calls.submit.length, 1);
});

test("Idempotency-Key allows replay of same envelope and returns 409 on different envelope", async (t) => {
  const txA = buildClassicTx({ memoText: "tx-a" });
  const txB = buildClassicTx({ memoText: "tx-b" });
  const client = await bootApp(t);

  const first = await client.post(
    "/api/transactions",
    { xdr: txA.xdr, network: "TESTNET" },
    { "Idempotency-Key": "order-123" },
  );
  assert.equal(first.status, 200);

  const replay = await client.post(
    "/api/transactions",
    { xdr: txA.xdr, network: "TESTNET" },
    { "Idempotency-Key": "order-123" },
  );
  assert.equal(replay.status, 200);
  assert.equal(replay.body.hash, txA.hash);

  const conflict = await client.post(
    "/api/transactions",
    { xdr: txB.xdr, network: "TESTNET" },
    { "Idempotency-Key": "order-123" },
  );
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, "IDEMPOTENCY_CONFLICT");
  assert.equal(client.horizon.calls.submit.length, 1);
});

test("concurrent POSTs of the same hash trigger exactly one upstream submission", async (t) => {
  const { xdr, hash } = buildClassicTx();
  let releaseUpstream;
  const upstreamGate = new Promise((resolve) => {
    releaseUpstream = resolve;
  });

  const horizon = stubHorizon({
    onSubmit: async () => {
      await upstreamGate;
      return { hash, ledger: 777 };
    },
  });

  const client = await bootApp(t, { horizon });

  const pendingResponses = Promise.all([
    client.post("/api/transactions", { xdr, network: "TESTNET" }),
    client.post("/api/transactions", { xdr, network: "TESTNET" }),
    client.post("/api/transactions", { xdr, network: "TESTNET" }),
  ]);

  // Wait briefly for all 3 requests to reach the route handler.
  await new Promise((resolve) => setTimeout(resolve, 40));
  releaseUpstream();

  const responses = await pendingResponses;
  for (const res of responses) {
    assert.equal(res.status, 200);
    assert.equal(res.body.hash, hash);
    assert.equal(res.body.ledger, 777);
  }
  assert.equal(horizon.calls.submit.length, 1);
});

test("Horizon rejection preserves result codes in unified error shape and does not resubmit on replay", async (t) => {
  const { xdr, hash } = buildClassicTx();
  const horizon = stubHorizon({
    onSubmit: async () => {
      throw horizonError(400, {
        title: "Transaction Failed",
        resultCodes: {
          transaction: "tx_failed",
          operations: ["op_underfunded"],
        },
      });
    },
  });

  const client = await bootApp(t, { horizon });
  const first = await client.post("/api/transactions", { xdr, network: "TESTNET" });
  const second = await client.post("/api/transactions", { xdr, network: "TESTNET" });

  assert.equal(first.status, 400);
  assert.equal(first.body.error.code, "TRANSACTION_REJECTED");
  assert.deepEqual(first.body.error.resultCodes, {
    transaction: "tx_failed",
    operations: ["op_underfunded"],
  });
  assert.equal(first.body.transaction.hash, hash);
  assert.equal(first.body.transaction.state, "rejected");

  assert.equal(second.status, 400);
  assert.deepEqual(second.body.error.resultCodes, first.body.error.resultCodes);
  assert.equal(horizon.calls.submit.length, 1);
});

test("tx_bad_seq resolves to applied when hash lookup shows the transaction already landed", async (t) => {
  const { xdr, hash } = buildClassicTx();
  const horizon = stubHorizon({
    onSubmit: async () => {
      throw horizonError(400, {
        title: "Transaction Failed",
        resultCodes: { transaction: "tx_bad_seq" },
      });
    },
    onLookup: async (lookupHash) => {
      assert.equal(lookupHash, hash);
      return { hash, successful: true, ledger: 8100 };
    },
  });

  const client = await bootApp(t, { horizon });
  const res = await client.post("/api/transactions", { xdr, network: "TESTNET" });

  assert.equal(res.status, 200);
  assert.equal(res.body.state, "applied");
  assert.equal(res.body.ledger, 8100);
  assert.deepEqual(horizon.calls.lookup, [hash]);
});

test("ambiguous Horizon timeout/5xx leaves record pending (202) and reconciler resolves to applied or expired", async (t) => {
  let currentTimeMs = 1_750_000_000_000;
  const maxTimeSec = Math.floor(currentTimeMs / 1000) + 60;
  const txApplied = buildClassicTx({ maxTime: maxTimeSec, memoText: "will-apply" });
  const txExpired = buildClassicTx({ maxTime: maxTimeSec, memoText: "will-expire" });

  let appliedLanded = false;

  const horizon = stubHorizon({
    onSubmit: async () => {
      throw horizonError(504, { title: "Gateway Timeout" });
    },
    onLookup: async (hash) => {
      if (hash === txApplied.hash && appliedLanded) {
        return { hash, successful: true, ledger: 9999 };
      }
      throw horizonError(404, { title: "Resource Missing" });
    },
  });

  const client = await bootApp(t, {
    horizon,
    transactionSubmitOptions: { now: () => currentTimeMs },
  });

  const resA = await client.post("/api/transactions", {
    xdr: txApplied.xdr,
    network: "TESTNET",
  });
  const resB = await client.post("/api/transactions", {
    xdr: txExpired.xdr,
    network: "TESTNET",
  });

  assert.equal(resA.status, 202);
  assert.equal(resA.body.state, "pending");
  assert.equal(resB.status, 202);
  assert.equal(resB.body.state, "pending");

  // First reconcile before landing or expiry keeps both pending.
  await client.app.locals.reconcileTransactions();
  const stillPending = await client.get(`/api/transactions/${txApplied.hash}`);
  assert.equal(stillPending.status, 202);
  assert.equal(stillPending.body.state, "pending");
  assert.equal(stillPending.body.attemptCount, 2);

  // Now txApplied lands on-ledger, and clock advances past txExpired's maxTime.
  appliedLanded = true;
  currentTimeMs = (maxTimeSec + 5) * 1000;
  await client.app.locals.reconcileTransactions();

  const statusA = await client.get(`/api/transactions/${txApplied.hash}`);
  assert.equal(statusA.status, 200);
  assert.equal(statusA.body.state, "applied");
  assert.equal(statusA.body.ledger, 9999);

  const statusB = await client.get(`/api/transactions/${txExpired.hash}`);
  assert.equal(statusB.status, 200);
  assert.equal(statusB.body.state, "expired");
});

test("Soroban envelope routes to RPC, treats TRY_AGAIN_LATER as pending, and reconciler resolves via getTransaction", async (t) => {
  const { xdr, hash } = buildSorobanTx();
  let rpcResult = { status: "NOT_FOUND" };

  const rpc = stubRpc({
    onSend: async () => ({ status: "TRY_AGAIN_LATER", hash }),
    onGetTransaction: async () => rpcResult,
  });

  const client = await bootApp(t, { rpc });
  const submitted = await client.post("/api/transactions", { xdr, network: "TESTNET" });

  assert.equal(submitted.status, 202);
  assert.equal(submitted.body.kind, "soroban");
  assert.equal(submitted.body.state, "pending");
  assert.deepEqual(client.horizon.calls.submit, []);
  assert.deepEqual(rpc.calls.send, [hash]);

  rpcResult = { status: "SUCCESS", ledger: 55555 };
  await client.app.locals.reconcileTransactions();

  const final = await client.post("/api/transactions", { xdr, network: "TESTNET" });
  assert.equal(final.status, 200);
  assert.equal(final.body.state, "applied");
  assert.equal(final.body.ledger, 55555);
  assert.equal(rpc.calls.send.length, 1);
});

test("same inner transaction submitted bare and wrapped in a fee bump keeps separate hashes and reconciles cleanly", async (t) => {
  const bare = buildClassicTx();
  const feeBump = buildFeeBumpTx({ innerTx: bare.tx });

  assert.notEqual(bare.hash, feeBump.hash);
  assert.equal(feeBump.innerHash, bare.hash);

  const horizon = stubHorizon({
    onSubmit: async (tx) => {
      if (tx.hash().toString("hex") === bare.hash) {
        throw horizonError(504, { title: "Timeout" });
      }
      return { hash: feeBump.hash, ledger: 12000 };
    },
  });

  const client = await bootApp(t, { horizon });

  const bareRes = await client.post("/api/transactions", {
    xdr: bare.xdr,
    network: "TESTNET",
  });
  assert.equal(bareRes.status, 202);
  assert.equal(bareRes.body.hash, bare.hash);
  assert.equal(bareRes.body.innerHash, null);

  const bumpRes = await client.post("/api/transactions", {
    xdr: feeBump.xdr,
    network: "TESTNET",
  });
  assert.equal(bumpRes.status, 200);
  assert.equal(bumpRes.body.hash, feeBump.hash);
  assert.equal(bumpRes.body.innerHash, bare.hash);
  assert.equal(bumpRes.body.state, "applied");
  assert.equal(horizon.calls.submit.length, 2);

  // Reconciler resolves the pending bare record once the fee bump wrapping it applied.
  await client.app.locals.reconcileTransactions();
  const bareAfter = await client.get(`/api/transactions/${bare.hash}`);
  assert.equal(bareAfter.status, 200);
  assert.equal(bareAfter.body.state, "applied");
  assert.equal(bareAfter.body.ledger, 12000);
});

test("restart recovery loads persisted pending records from disk and reconciles them on boot", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kitewell-tx-store-"));
  const filePath = path.join(tmpDir, "transactions.json");
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const { xdr, hash } = buildClassicTx();

  // First server instance receives a 503 and persists pending state to disk.
  const store1 = createFileTransactionStore({ filePath });
  const horizon1 = stubHorizon({
    onSubmit: async () => {
      throw horizonError(503, { title: "Service Unavailable" });
    },
  });
  const app1 = createApp({
    horizon: horizon1.server,
    rpc: stubRpc().server,
    env: testEnv(),
    transactionStore: store1,
    transactionSubmitOptions: { reconcileIntervalMs: 0 },
  });
  const server1 = await new Promise((resolve) => {
    const listening = app1.listen(0, () => resolve(listening));
  });
  const port1 = server1.address().port;

  const firstRes = await fetch(`http://127.0.0.1:${port1}/api/transactions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": "restart-key" },
    body: JSON.stringify({ xdr, network: "TESTNET" }),
  });
  assert.equal(firstRes.status, 202);
  app1.locals.closeTransactions?.();
  app1.locals.closeStreams?.();
  await new Promise((resolve) => server1.close(resolve));

  // Second server instance boots from the same file; Horizon now confirms the tx.
  const store2 = createFileTransactionStore({ filePath });
  const horizon2 = stubHorizon({
    onLookup: async (lookupHash) => {
      assert.equal(lookupHash, hash);
      return { hash, successful: true, ledger: 33333 };
    },
  });
  const client2 = await bootApp(t, {
    horizon: horizon2,
    transactionStore: store2,
    transactionSubmitOptions: { reconcileIntervalMs: 0, autoStart: true },
  });

  // Allow startup microtask reconciliation to settle.
  await new Promise((resolve) => setTimeout(resolve, 25));

  const replayed = await client2.post(
    "/api/transactions",
    { xdr, network: "TESTNET" },
    { "Idempotency-Key": "restart-key" },
  );
  assert.equal(replayed.status, 200);
  assert.equal(replayed.body.state, "applied");
  assert.equal(replayed.body.ledger, 33333);
  assert.deepEqual(horizon2.calls.submit, []);
  assert.ok(horizon2.calls.lookup.includes(hash));

  // Persisted Idempotency-Key conflict still holds after restart.
  const otherTx = buildClassicTx({ memoText: "other" });
  const conflict = await client2.post(
    "/api/transactions",
    { xdr: otherTx.xdr, network: "TESTNET" },
    { "Idempotency-Key": "restart-key" },
  );
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, "IDEMPOTENCY_CONFLICT");
});
