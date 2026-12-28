import test from "node:test";
import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";
import { createMemoryStore } from "./store/memoryStore.js";
import {
  createWebhookDispatcher,
  createWebhookManager,
  retryDelayMs,
  signWebhookPayload,
  verifyWebhookSignature,
} from "./webhooks.js";

const publicResolver = async () => ["93.184.216.34"];
const ALICE = StellarSdk.Keypair.random().publicKey();
const CONTRACT = StellarSdk.Keypair.random().publicKey();

function response(status = 200, text = "ok") {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Map(),
    text: async () => text,
  };
}

async function seedEvent(store, id, overrides = {}) {
  const event = {
    id,
    ledger: 100,
    txHash: `tx-${id}`,
    contractId: "C".repeat(56),
    network: "TESTNET",
    kind: "register",
    address: ALICE,
    payload: { name: "alice", isNew: true },
    ...overrides,
  };
  await store.put(`event:${id}`, event);
  await store.put(`idx:evt:${String(event.ledger).padStart(12, "0")}:${id}`, id);
  return event;
}

test("webhook subscriptions hide secrets, rotate with overlap and validate targets", async () => {
  const store = createMemoryStore();
  let clock = 10_000;
  const manager = createWebhookManager({
    store,
    now: () => clock,
    resolveHost: publicResolver,
    randomSecret: (() => {
      let index = 0;
      return () => `secret-${++index}-padding-0123456789abcdef`;
    })(),
  });

  const created = await manager.createSubscription({
    url: "https://hooks.example.com/kitewell",
    kinds: ["register"],
    address: ALICE,
    network: "TESTNET",
  });
  assert.match(created.secret, /^secret-1/);
  assert.equal(created.url, "https://hooks.example.com/kitewell");

  const listed = await manager.listSubscriptions();
  assert.equal(listed.length, 1);
  assert.equal(manager.subscriptionView(listed[0]).secret, undefined);
  assert.equal(manager.subscriptionView(created).secret, undefined);

  const rotated = await manager.rotateSecret(created.id);
  assert.match(rotated.secret, /^secret-2/);
  assert.equal(rotated.previousSecretExpiresAt, clock + 60 * 60 * 1000);

  await assert.rejects(
    () => manager.createSubscription({ url: "http://hooks.example.com/x" }),
    /Only HTTPS/,
  );
  const privateManager = createWebhookManager({
    store: createMemoryStore(),
    resolveHost: async () => ["127.0.0.1"],
  });
  await assert.rejects(
    () => privateManager.createSubscription({ url: "https://private.example/x" }),
    /private or reserved/,
  );

  assert.equal(await manager.pause(created.id).then((value) => value.state), "paused");
  assert.equal(await manager.resume(created.id).then((value) => value.state), "active");
  assert.equal(await manager.deleteSubscription(created.id), true);
  assert.equal(await manager.deleteSubscription("missing"), false);
  assert.equal(await manager.rotateSecret("missing"), null);
  assert.equal(await manager.getSubscription("missing"), null);
});

test("signed deliveries are verified, delivered once and include both signatures during rotation", async () => {
  const store = createMemoryStore();
  let clock = 100_000;
  const manager = createWebhookManager({
    store,
    now: () => clock,
    resolveHost: publicResolver,
    randomSecret: (() => {
      let value = 0;
      return () => `rotation-secret-${++value}-0123456789abcdef`;
    })(),
  });
  const subscription = await manager.createSubscription({
    url: "https://hooks.example.com/kitewell",
    kinds: ["register"],
    address: ALICE,
    network: "TESTNET",
  });
  const rotated = await manager.rotateSecret(subscription.id);
  await seedEvent(store, "e1");

  const requests = [];
  const dispatcher = createWebhookDispatcher({
    store,
    manager,
    now: () => clock,
    resolveHost: publicResolver,
    fetchFn: async (url, init) => {
      requests.push({ url, init });
      return response(200);
    },
    jitter: () => 0,
  });

  const summary = await dispatcher.runOnce();
  assert.equal(summary.enqueued, 1);
  assert.equal(summary.delivered, 1);
  assert.equal(requests.length, 1);
  const { init } = requests[0];
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "manual");
  const timestamp = init.headers["X-Kitewell-Timestamp"];
  const body = init.body;
  assert.equal(
    verifyWebhookSignature({
      secret: rotated.secret,
      timestamp,
      body,
      signature: init.headers["X-Kitewell-Signature"],
      now: () => clock,
    }),
    true,
  );
  assert.equal(
    verifyWebhookSignature({
      secret: subscription.secret,
      timestamp,
      body,
      signature: init.headers["X-Kitewell-Signature-Previous"],
      now: () => clock,
    }),
    true,
  );
  assert.equal(
    verifyWebhookSignature({
      secret: subscription.secret,
      timestamp,
      body,
      signature: init.headers["X-Kitewell-Signature"],
      now: () => clock,
    }),
    false,
  );
  assert.equal(signWebhookPayload("a", "1", "{}"), signWebhookPayload("a", "1", "{}"));

  // Already enqueued event is not delivered a second time.
  const second = await dispatcher.runOnce();
  assert.equal(second.enqueued, 0);
  assert.equal(requests.length, 1);
});

test("deliveries retry with backoff, dead-letter, pause and replay", async () => {
  const store = createMemoryStore();
  let clock = 1_000_000;
  const manager = createWebhookManager({
    store,
    now: () => clock,
    resolveHost: publicResolver,
  });
  const subscription = await manager.createSubscription({
    url: "https://hooks.example.com/kitewell",
    kinds: ["register"],
    network: "TESTNET",
  });
  await seedEvent(store, "e-retry");

  const failedRetry = { value: false };
  let deadFails = 2;
  const dispatcher = createWebhookDispatcher({
    store,
    manager,
    now: () => clock,
    resolveHost: publicResolver,
    maxAttempts: 2,
    baseDelayMs: 100,
    maxDelayMs: 1000,
    jitter: () => 0.5,
    fetchFn: async (_url, init) => {
      const eventId = JSON.parse(init.body).eventId;
      if (eventId === "e-retry" && !failedRetry.value) {
        failedRetry.value = true;
        return response(500);
      }
      if (eventId === "e-dead-2" && deadFails > 0) {
        deadFails -= 1;
        return response(500);
      }
      return response(204);
    },
  });

  await dispatcher.runOnce();
  let deliveries = await manager.listDeliveries({ subscriptionId: subscription.id });
  assert.equal(deliveries.length, 1);
  const retryDelivery = deliveries.find((item) => item.eventId === "e-retry");
  assert.equal(retryDelivery.status, "pending");
  assert.equal(retryDelivery.attempts, 1);
  assert.ok(retryDelivery.nextAttemptAt > clock);

  // Retry after backoff succeeds.
  clock += 200;
  await dispatcher.processDueDeliveries();
  deliveries = await manager.listDeliveries({ subscriptionId: subscription.id });
  const retried = deliveries.find((item) => item.eventId === "e-retry");
  assert.equal(retried.status, "delivered");

  // An event that keeps failing is dead-lettered and pauses the subscription.
  await seedEvent(store, "e-dead-2", { ledger: 102 });
  await dispatcher.runOnce();
  clock += 200;
  await dispatcher.processDueDeliveries();
  const dead = (await manager.listDeliveries({ subscriptionId: subscription.id })).find(
    (item) => item.eventId === "e-dead-2",
  );
  assert.equal(dead.status, "dead");
  const paused = await manager.getSubscription(subscription.id);
  assert.equal(paused.state, "paused");
  assert.equal(paused.pausedReason, "dead_letter");

  const metrics = await manager.metrics();
  assert.ok(metrics.deadLettered >= 1);
  assert.ok(metrics.pausedSubscriptions >= 1);

  const replay = await manager.replayDelivery(dead.id);
  assert.equal(replay.status, "pending");
  assert.equal((await manager.getSubscription(subscription.id)).state, "active");
  await dispatcher.processDueDeliveries();
  const replayedDead = await manager.getDelivery(dead.id);
  assert.equal(replayedDead.status, "delivered");
  assert.equal(await manager.replayDelivery("missing"), null);
});

test("network, kind and address filters plus private/redirect targets are respected", async () => {
  const store = createMemoryStore();
  const manager = createWebhookManager({ store, resolveHost: publicResolver });
  const testnet = await manager.createSubscription({
    url: "https://hooks.example.com/a",
    kinds: ["register"],
    address: ALICE,
    network: "TESTNET",
  });
  await manager.createSubscription({
    url: "https://hooks.example.com/b",
    kinds: ["paused"],
    network: "TESTNET",
  });
  await seedEvent(store, "wrong-network", { network: "FUTURENET" });
  await seedEvent(store, "wrong-address", { address: StellarSdk.Keypair.random().publicKey() });
  await seedEvent(store, "match", { ledger: 200 });

  const requests = [];
  let mode = "ok";
  const dispatcher = createWebhookDispatcher({
    store,
    manager,
    resolveHost: publicResolver,
    fetchFn: async (url, init) => {
      requests.push({ url, init });
      if (mode === "redirect") return response(302);
      if (mode === "private") return response(500);
      return response(200);
    },
    jitter: () => 0,
  });

  // Only the matching event is delivered to the matching subscription.
  await dispatcher.runOnce();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://hooks.example.com/a");
  assert.equal(JSON.parse(requests[0].init.body).eventId, "match");

  // Redirect responses are treated as failures, not followed.
  await seedEvent(store, "redirect", { ledger: 201 });
  mode = "redirect";
  await dispatcher.runOnce();
  const redirectDelivery = (await manager.listDeliveries({ subscriptionId: testnet.id })).find(
    (item) => item.eventId === "redirect",
  );
  assert.equal(redirectDelivery.status, "pending");
  assert.match(redirectDelivery.lastError, /Redirects are not allowed|HTTP 302/);

  // A DNS answer that becomes private is refused again at delivery time.
  const privateAtDelivery = createWebhookDispatcher({
    store,
    manager,
    resolveHost: async () => ["10.0.0.4"],
    fetchFn: async () => response(200),
    jitter: () => 0,
  });
  await seedEvent(store, "rebind", { ledger: 202 });
  const result = await privateAtDelivery.runOnce();
  assert.ok(result.retried >= 1);
});

test("retryDelayMs grows and stays bounded with jitter", () => {
  assert.equal(retryDelayMs(1, { baseDelayMs: 100, maxDelayMs: 1000, jitter: () => 0 }), 50);
  assert.equal(retryDelayMs(2, { baseDelayMs: 100, maxDelayMs: 1000, jitter: () => 1 }), 200);
  assert.equal(retryDelayMs(10, { baseDelayMs: 100, maxDelayMs: 1000, jitter: () => 1 }), 1000);
});
