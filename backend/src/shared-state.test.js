import test from "node:test";
import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";
import { createApp } from "./app.js";
import {
  createMemorySharedState,
  createNetworkedSharedState,
  createSharedStateFromEnv,
  resolveInstanceId,
} from "./sharedState.js";

const ACCOUNT = StellarSdk.Keypair.random().publicKey();
const OTHER = StellarSdk.Keypair.random().publicKey();
const BASE_ENV = {
  NETWORK: "TESTNET",
  HORIZON_URL: "https://horizon.test.invalid",
  FRIENDBOT_URL: "https://friendbot.test.invalid",
  EXPLORER_BASE: "https://explorer.test.invalid",
  SOROBAN_RPC_URL: "https://soroban.test.invalid",
};

function fakeClock(start = 1_000_000) {
  let time = start;
  return { now: () => time, advance: (ms) => { time += ms; } };
}

/** Wrap a synchronous shared-state store in promises, like a networked one. */
function asyncState(inner) {
  const wrap = (name) => (...args) => Promise.resolve().then(() => inner[name](...args));
  return {
    kind: "fake-networked",
    incr: wrap("incr"),
    get: wrap("get"),
    set: wrap("set"),
    del: wrap("del"),
    addSetMember: wrap("addSetMember"),
    refreshSetMember: wrap("refreshSetMember"),
    acquireSetMember: wrap("acquireSetMember"),
    removeSetMember: wrap("removeSetMember"),
    getSetMembers: wrap("getSetMembers"),
    ping: wrap("ping"),
    close: () => {},
  };
}

function brokenState() {
  const fail = () => Promise.reject(new Error("store unreachable"));
  return {
    kind: "broken",
    incr: fail,
    get: fail,
    set: fail,
    del: fail,
    addSetMember: fail,
    refreshSetMember: fail,
    acquireSetMember: fail,
    removeSetMember: fail,
    getSetMembers: fail,
    ping: fail,
    close: () => {},
  };
}

function paymentRecord(token) {
  return {
    id: `payment-${token}`,
    paging_token: token,
    type: "payment",
    from: OTHER,
    to: ACCOUNT,
    amount: "1.0000000",
    asset_type: "native",
    transaction_hash: "a".repeat(64),
    created_at: "2026-12-21T00:00:00Z",
    transaction: { fee_charged: "100", memo_type: "text", memo: "hi" },
  };
}

function stubHorizon() {
  const subscriptions = [];
  const history = { payments: [], effects: [] };
  const server = {
    async loadAccount() {
      return { id: ACCOUNT, sequenceNumber: () => "1", sub_entries: 0, thresholds: {}, balances: [] };
    },
  };
  for (const type of ["payments", "effects"]) {
    server[type] = () => {
      const builder = {
        point: "0",
        forAccount() { return builder; },
        cursor(value) { builder.point = value; return builder; },
        order() { return builder; },
        limit() { return builder; },
        join() { return builder; },
        async call() {
          const records = history[type].filter((item) => BigInt(item.paging_token) > BigInt(builder.point));
          return { records };
        },
        stream(callbacks) {
          const subscription = { type, callbacks, closed: false };
          subscriptions.push(subscription);
          return () => { subscription.closed = true; };
        },
      };
      return builder;
    };
  }
  return {
    server,
    subscriptions,
    emit(type, record) {
      history[type].push(record);
      for (const sub of subscriptions) {
        if (sub.type === type && !sub.closed) sub.callbacks.onmessage(record);
      }
    },
  };
}

async function boot(t, { sharedState, instanceId, limits, env = {}, horizon } = {}) {
  const upstream = horizon || stubHorizon();
  const app = createApp({
    horizon: upstream.server,
    env: { ...BASE_ENV, ...env },
    streamLimits: limits,
    sharedState,
    instanceId,
  });
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const close = async () => {
    app.locals.closeStreams();
    await new Promise((resolve) => server.close(resolve));
  };
  t.after(close);
  return { upstream, app, base, close };
}

async function connectStream(base, path = `/api/stream/account/${ACCOUNT}?types=payments`, headers = {}) {
  const abort = new AbortController();
  const response = await fetch(base + path, { headers, signal: abort.signal });
  if (!response.ok) return { response, close: () => abort.abort() };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const frames = [];
  let pending = "";
  let done = false;
  const pump = (async () => {
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        pending += decoder.decode(chunk.value, { stream: true });
        while (pending.includes("\n\n")) {
          const end = pending.indexOf("\n\n");
          const raw = pending.slice(0, end);
          pending = pending.slice(end + 2);
          if (raw.startsWith(":")) continue;
          const fields = Object.fromEntries(raw.split("\n").map((line) => {
            const index = line.indexOf(":");
            return [line.slice(0, index), line.slice(index + 2)];
          }));
          frames.push({ event: fields.event, id: fields.id, data: JSON.parse(fields.data) });
        }
      }
    } catch {
      done = true;
    }
  })();
  return {
    response,
    async next() {
      const deadline = Date.now() + 2000;
      while (!frames.length) {
        if (done) throw new Error("SSE closed");
        if (Date.now() > deadline) throw new Error("Timed out waiting for SSE frame");
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return frames.shift();
    },
    close() {
      abort.abort();
      void pump;
    },
  };
}

test("memory shared state honours relative expiry for counters, values and members", () => {
  const clock = fakeClock();
  const state = createMemorySharedState({ now: clock.now });

  assert.deepEqual(state.incr("rate:ip", 1000), { count: 1, ttlMs: 1000 });
  assert.equal(state.get("rate:ip"), "1");
  clock.advance(400);
  assert.deepEqual(state.incr("rate:ip", 1000), { count: 2, ttlMs: 600 });
  clock.advance(601);
  assert.equal(state.get("rate:ip"), null);
  assert.deepEqual(state.incr("rate:ip", 1000), { count: 1, ttlMs: 1000 });

  state.set("cache:k", "v", 50);
  assert.equal(state.get("cache:k"), "v");
  clock.advance(51);
  assert.equal(state.get("cache:k"), null);

  assert.equal(state.acquireSetMember("clients", "a", 100, 1), true);
  assert.equal(state.acquireSetMember("clients", "b", 100, 1), false);
  assert.equal(state.refreshSetMember("clients", "a", 100), true);
  clock.advance(60);
  assert.deepEqual(state.getSetMembers("clients"), ["a"]);
  assert.equal(state.acquireSetMember("clients", "b", 100, 1), false);
  clock.advance(41);
  // "a" expired without a close event, so its lease released the slot.
  assert.deepEqual(state.getSetMembers("clients"), []);
  assert.equal(state.acquireSetMember("clients", "b", 100, 1), true);
  assert.equal(state.refreshSetMember("clients", "missing", 100), false);
  assert.equal(state.removeSetMember("clients", "b"), true);
  assert.deepEqual(state.getSetMembers("clients"), []);
});

test("networked shared state sends Redis REST commands and parses results", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const command = JSON.parse(init.body);
    calls.push({ url, init, command });
    if (command[0] === "EVAL" && command[1].includes("INCR")) return { ok: true, json: async () => ({ result: [2, 59000] }) };
    if (command[0] === "GET") return { ok: true, json: async () => ({ result: "cached" }) };
    if (command[0] === "SET") return { ok: true, json: async () => ({ result: "OK" }) };
    if (command[0] === "PING") return { ok: true, json: async () => ({ result: "PONG" }) };
    return { ok: true, json: async () => ({ result: 1 }) };
  };
  const state = createNetworkedSharedState({
    url: "https://kv.example.test/",
    token: "secret-token",
    prefix: "kw",
    fetchImpl,
  });

  assert.deepEqual(await state.incr("rate:1", 60000), { count: 2, ttlMs: 59000 });
  assert.equal(calls[0].url, "https://kv.example.test");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.authorization, "Bearer secret-token");
  assert.equal(calls[0].command[0], "EVAL");
  assert.equal(calls[0].command[3], "kw:rate:1");
  assert.equal(await state.get("cache:1"), "cached");
  assert.equal(calls[1].command[0], "GET");
  assert.equal(await state.set("cache:1", "v", 5000), true);
  assert.deepEqual(calls[2].command.slice(0, 3), ["SET", "kw:cache:1", "v"]);
  assert.equal(await state.ping(), true);
});

test("createSharedStateFromEnv keeps memory by default and selects networked state from URL", () => {
  const memory = createSharedStateFromEnv({});
  assert.equal(memory.kind, "memory");
  const networked = createSharedStateFromEnv({
    SHARED_STATE_URL: "https://kv.example.test",
    SHARED_STATE_TOKEN: "tok",
    SHARED_STATE_PREFIX: "custom",
  });
  assert.equal(networked.kind, "networked");
  assert.throws(() => createSharedStateFromEnv({ SHARED_STATE_URL: "not-a-url" }), TypeError);
  assert.equal(resolveInstanceId({ INSTANCE_ID: "abc" }), "abc");
  assert.ok(resolveInstanceId({}).length > 0);
});

test("two app instances share one rate-limit quota", async (t) => {
  const state = asyncState(createMemorySharedState());
  const env = { RATE_LIMIT_MAX: "2", RATE_LIMIT_WINDOW_MS: "60000" };
  const first = await boot(t, { sharedState: state, instanceId: "a", env });
  const second = await boot(t, { sharedState: state, instanceId: "b", env });

  assert.equal((await fetch(`${first.base}/api/network`)).status, 200);
  assert.equal((await fetch(`${second.base}/api/network`)).status, 200);
  const limited = await fetch(`${second.base}/api/network`);
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).error, "Too many requests");
});

test("two app instances share the per-address stream connection cap", async (t) => {
  const state = asyncState(createMemorySharedState());
  const limits = { perClient: 1, connections: 10, lingerMs: 10 };
  const env = { RATE_LIMIT_MAX: "100" };
  const first = await boot(t, { sharedState: state, instanceId: "a", limits, env });
  const second = await boot(t, { sharedState: state, instanceId: "b", limits, env });

  const client = await connectStream(first.base);
  assert.equal((await client.next()).event, "ready");
  const rejected = await fetch(`${second.base}/api/stream/account/${ACCOUNT}?types=payments`);
  assert.equal(rejected.status, 429);

  client.close();
  await new Promise((resolve) => setTimeout(resolve, 80));
  const resumed = await connectStream(second.base);
  assert.equal((await resumed.next()).event, "ready");
  resumed.close();
  await first.app.locals.closeStreams();
  await second.app.locals.closeStreams();
});

test("a stream slot is released when its lease expires without a close event", async (t) => {
  const clock = fakeClock();
  const state = asyncState(createMemorySharedState({ now: clock.now }));
  const limits = { perClient: 1, connections: 10, heartbeatMs: 15000, leaseMs: 30000, lingerMs: 10 };
  const env = { RATE_LIMIT_MAX: "100" };
  const first = await boot(t, { sharedState: state, instanceId: "a", limits, env });
  const second = await boot(t, { sharedState: state, instanceId: "b", limits, env });

  const client = await connectStream(first.base);
  assert.equal((await client.next()).event, "ready");
  assert.equal((await fetch(`${second.base}/api/stream/account/${ACCOUNT}?types=payments`)).status, 429);

  // Advance the shared store clock past the lease TTL without a close event or
  // a heartbeat refresh, as if the first instance had crashed.
  clock.advance(31000);
  const resumed = await connectStream(second.base);
  assert.equal((await resumed.next()).event, "ready");
  resumed.close();
  client.close();
  await first.app.locals.closeStreams();
  await second.app.locals.closeStreams();
});

test("resume ids stay valid when a client reconnects to another instance", async (t) => {
  const state = asyncState(createMemorySharedState());
  const upstream = stubHorizon();
  const env = { RATE_LIMIT_MAX: "100" };
  const first = await boot(t, { sharedState: state, instanceId: "a", env, horizon: upstream });
  const second = await boot(t, { sharedState: state, instanceId: "b", env, horizon: upstream });

  const client = await connectStream(first.base);
  assert.equal((await client.next()).event, "ready");
  upstream.emit("payments", paymentRecord("1"));
  const received = await client.next();
  assert.equal(received.event, "payment");
  assert.equal(received.data.id, "payment-1");
  client.close();
  await new Promise((resolve) => setTimeout(resolve, 30));

  upstream.emit("payments", paymentRecord("2"));
  const resumed = await connectStream(
    second.base,
    `/api/stream/account/${ACCOUNT}?types=payments`,
    { "Last-Event-ID": received.id },
  );
  assert.equal((await resumed.next()).event, "ready");
  const next = await resumed.next();
  assert.equal(next.event, "payment");
  assert.equal(next.data.id, "payment-2", "replay starts after the Last-Event-ID cursor");
  resumed.close();
  await first.app.locals.closeStreams();
  await second.app.locals.closeStreams();
});

test("an unreachable shared store fails open for reads, fails closed for streams, and reports degraded health", async (t) => {
  const state = brokenState();
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "log", () => {});
  const app = await boot(t, {
    sharedState: state,
    instanceId: "degraded-instance",
    env: { RATE_LIMIT_MAX: "100" },
  });

  const read = await fetch(`${app.base}/api/network`);
  assert.equal(read.status, 200, "reads continue under local limits during a store outage");

  const health = await fetch(`${app.base}/health`);
  assert.equal(health.status, 200);
  const body = await health.json();
  assert.equal(body.ok, true, "liveness is not tied to the shared store");
  assert.equal(body.degraded, true);
  assert.equal(body.instanceId, "degraded-instance");
  assert.deepEqual(body.sharedState, { kind: "broken", healthy: false });

  const stream = await fetch(`${app.base}/api/stream/account/${ACCOUNT}?types=payments`);
  assert.equal(stream.status, 503);
  assert.equal((await stream.json()).error, "Stream state unavailable");
});

test("each instance reports its instance id in /health", async (t) => {
  t.mock.method(console, "log", () => {});
  const app = await boot(t, { sharedState: asyncState(createMemorySharedState()), instanceId: "instance-a" });

  const health = await (await fetch(`${app.base}/health`)).json();
  assert.equal(health.instanceId, "instance-a");
});

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const streamPath = `/api/stream/account/${ACCOUNT}?types=payments`;

test("a held stream keeps its lease past the TTL and the global cap spans instances", async (t) => {
  for (const state of [createMemorySharedState(), asyncState(createMemorySharedState())]) {
    const limits = { perClient: 5, connections: 1, leaseMs: 90, heartbeatMs: 1000, lingerMs: 10 };
    const env = { RATE_LIMIT_MAX: "100" };
    const first = await boot(t, { sharedState: state, instanceId: "a", limits, env });
    const second = await boot(t, { sharedState: state, instanceId: "b", limits, env });

    const client = await connectStream(first.base);
    assert.equal((await client.next()).event, "ready");
    assert.equal((await fetch(second.base + streamPath)).status, 429);
    // Longer than the lease: only the periodic refresh keeps the slot.
    await pause(200);
    assert.equal((await fetch(second.base + streamPath)).status, 429);
    assert.equal((await (await fetch(`${first.base}/health`)).json()).degraded, false);

    client.close();
    await pause(60);
    const next = await connectStream(second.base);
    assert.equal((await next.next()).event, "ready");
    next.close();
    await first.close();
    await second.close();
  }
});

test("a lease that cannot be refreshed or released is reported as degraded", async (t) => {
  t.mock.method(console, "warn", () => {});
  const failures = {
    rejects: () => Promise.reject(new Error("store unreachable")),
    throws: () => { throw new Error("store unreachable"); },
    expired: () => false,
    "expired (async)": () => Promise.resolve(false),
  };
  for (const [name, refreshSetMember] of Object.entries(failures)) {
    const state = { ...asyncState(createMemorySharedState()), refreshSetMember, removeSetMember: refreshSetMember };
    const limits = { leaseMs: 90, heartbeatMs: 1000, lingerMs: 10 };
    const app = await boot(t, { sharedState: state, instanceId: name, limits, env: { RATE_LIMIT_MAX: "100" } });
    const client = await connectStream(app.base);
    assert.equal((await client.next()).event, "ready");
    await pause(80);
    assert.equal((await (await fetch(`${app.base}/health`)).json()).degraded, true, name);
    client.close();
    await pause(30);
    await app.close();
  }
});
