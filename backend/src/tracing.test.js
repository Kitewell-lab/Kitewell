import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as StellarSdk from "@stellar/stellar-sdk";

import { createApp } from "./app.js";
import {
  createMemoryExporter,
  createOtlpExporter,
  createTracer,
  parseTraceparent,
  formatTraceparent,
  generateTraceId,
  generateSpanId,
} from "./tracing.js";

const ACCOUNT = StellarSdk.Keypair.random().publicKey();
const CONTRACT = StellarSdk.StrKey.encodeContract(randomBytes(32));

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

async function startApp(app) {
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });
  const { port } = server.address();
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function stubHorizon() {
  const subscriptions = [];
  const server = {
    async loadAccount() {
      return {
        id: ACCOUNT,
        sequenceNumber: () => "123",
        subentry_count: 0,
        last_modified_ledger: 10,
        thresholds: {},
        balances: [],
        signers: [],
        data_attr: {},
      };
    },
  };
  server.payments = () => {
    const builder = {
      forAccount() { return builder; },
      limit() { return builder; },
      order() { return builder; },
      cursor() { return builder; },
      join() { return builder; },
      async call() { return { records: [] }; },
      stream(callbacks) {
        const subscription = { callbacks, closed: false };
        subscriptions.push(subscription);
        return () => { subscription.closed = true; };
      },
    };
    return builder;
  };
  server.effects = server.payments;
  return { server, subscriptions };
}

function stubRpc() {
  return {
    async simulateRead(_contractId, method) {
      const value = method === "builder_count" || method === "paused" ? 0 : method === "get_pending_admin" ? null : "value";
      return { value, ledger: 42 };
    },
    async getLedgerEntries() { return { entries: [{}] }; },
    async getLatestLedger() { return { sequence: 42 }; },
  };
}

test("parseTraceparent accepts only strict W3C lowercase version-00 values", () => {
  const traceId = generateTraceId();
  const spanId = generateSpanId();
  const valid = formatTraceparent({ traceId, spanId, flags: "01" });
  assert.deepEqual(parseTraceparent(valid), { traceId, parentId: spanId, flags: "01" });

  assert.equal(parseTraceparent(""), null);
  assert.equal(parseTraceparent(null), null);
  assert.equal(parseTraceparent(valid.toUpperCase()), null);
  assert.equal(parseTraceparent(valid.replace("00-", "01-")), null);
  assert.equal(parseTraceparent(`00-${"0".repeat(32)}-${spanId}-01`), null);
  assert.equal(parseTraceparent(`00-${traceId}-${"0".repeat(16)}-01`), null);
  assert.equal(parseTraceparent(`${valid}-extra`), null);
  assert.equal(parseTraceparent(`${valid}\n`), null);
  assert.equal(parseTraceparent(`${valid}${"a".repeat(10)}`), null);
});

test("middleware keeps a valid inbound trace, records the Horizon child span, and logs trace ids", async (t) => {
  const exporter = createMemoryExporter();
  const logs = [];
  t.mock.method(console, "log", (line) => logs.push(line));
  const horizon = stubHorizon();
  const app = createApp({ horizon: horizon.server, env: testEnv(), exporter });
  const client = await startApp(app);
  t.after(client.close);

  const traceId = generateTraceId();
  const parentId = generateSpanId();
  const inbound = `00-${traceId}-${parentId}-00`;
  const response = await fetch(`${client.base}/api/account/${ACCOUNT}?network=TESTNET&secret=query-value`, {
    headers: { traceparent: inbound },
  });
  assert.equal(response.status, 200);
  const responseTrace = parseTraceparent(response.headers.get("traceparent"));
  assert.ok(responseTrace);
  assert.equal(responseTrace.traceId, traceId, "the inbound trace id is preserved");

  const serverSpan = exporter.spans.find((span) => span.name.startsWith("GET /api/account") && span.kind === "SERVER");
  assert.ok(serverSpan, "a server span was exported");
  assert.equal(serverSpan.traceId, traceId);
  assert.equal(serverSpan.parentSpanId, null);
  assert.equal(serverSpan.attributes["http.route"], "/api/account/:address");
  assert.ok(!JSON.stringify(serverSpan.attributes).includes("query-value"), "query strings never enter span attributes");

  const horizonSpan = exporter.spans.find((span) => span.name === "horizon.loadAccount");
  assert.ok(horizonSpan, "the Horizon read is a child span");
  assert.equal(horizonSpan.traceId, traceId);
  assert.equal(horizonSpan.parentSpanId, serverSpan.spanId, "child span points at its parent");
  assert.equal(horizonSpan.kind, "CLIENT");
  assert.equal(horizonSpan.attributes["server.address"], "horizon.test.invalid");
  assert.equal(horizonSpan.attributes.outcome, "ok");

  const logLine = logs.map((line) => { try { return JSON.parse(line); } catch { return null; } }).find((line) => line?.trace_id);
  assert.ok(logLine, "a trace-aware log line was written");
  assert.equal(logLine.trace_id, traceId);
  assert.equal(logLine.span_id, serverSpan.spanId);
});

test("malformed or missing traceparent starts a fresh trace with no error", async (t) => {
  const exporter = createMemoryExporter();
  t.mock.method(console, "log", () => {});
  const horizon = stubHorizon();
  const app = createApp({ horizon: horizon.server, env: testEnv(), exporter });
  const client = await startApp(app);
  t.after(client.close);

  for (const header of ["not-a-traceparent", "", "00-0-0-0"]) {
    const response = await fetch(`${client.base}/api/account/${ACCOUNT}`, {
      headers: { traceparent: header },
    });
    assert.equal(response.status, 200);
    const parsed = parseTraceparent(response.headers.get("traceparent"));
    assert.ok(parsed, "fresh trace header returned");
    assert.match(parsed.traceId, /^[0-9a-f]{32}$/);
    assert.notEqual(parsed.traceId, "0".repeat(32));
  }
  const serverSpans = exporter.spans.filter((span) => span.kind === "SERVER");
  assert.equal(serverSpans.length, 3);
  assert.equal(new Set(serverSpans.map((span) => span.traceId)).size, 3);
});

test("Soroban RPC reads are child spans of the registry request", async (t) => {
  const exporter = createMemoryExporter();
  t.mock.method(console, "log", () => {});
  const app = createApp({
    rpc: stubRpc(),
    env: testEnv({ KITEWELL_CONTRACT_ID: CONTRACT }),
    exporter,
  });
  const client = await startApp(app);
  t.after(client.close);

  const response = await fetch(`${client.base}/api/registry?network=TESTNET`);
  assert.equal(response.status, 200);
  const serverSpan = exporter.spans.find((span) => span.kind === "SERVER" && span.name.startsWith("GET /api/registry"));
  assert.ok(serverSpan);
  const clientSpans = exporter.spans.filter((span) => span.kind === "CLIENT");
  assert.ok(clientSpans.length >= 5, "every RPC read produced a span");
  assert.ok(clientSpans.every((span) => span.parentSpanId === serverSpan.spanId));
  assert.ok(clientSpans.every((span) => span.traceId === serverSpan.traceId));
  const labName = clientSpans.find((span) => span.name === "soroban.rpc.simulateRead lab_name");
  assert.ok(labName);
  assert.equal(labName.attributes["server.address"], "soroban.test.invalid");
  assert.equal(labName.attributes["rpc.method"], "lab_name");
  assert.equal(labName.attributes.outcome, "ok");
});

test("sampling ratio skips normal spans, errors are always kept, and attributes are redacted", () => {
  const exporter = createMemoryExporter();
  const tracer = createTracer({ exporter, samplingRatio: 0, random: () => 0.99 });
  const normal = tracer.startSpan({ name: "normal", attributes: {} });
  tracer.endSpan(normal);
  assert.equal(exporter.spans.length, 0);

  const errored = tracer.startSpan({
    name: "errored",
    attributes: { apiKey: "super-secret", safe: "visible" },
  });
  tracer.endSpan(errored, { error: new Error("boom") });
  assert.equal(exporter.spans.length, 1);
  assert.equal(exporter.spans[0].status, "error");
  assert.equal(exporter.spans[0].attributes.apiKey, "[redacted]");
  assert.equal(exporter.spans[0].attributes.safe, "visible");
});

test("inbound sampled flag does not force export when the local ratio is zero", async (t) => {
  const exporter = createMemoryExporter();
  t.mock.method(console, "log", () => {});
  const app = createApp({ horizon: stubHorizon().server, env: testEnv(), exporter, samplingRatio: 0 });
  const client = await startApp(app);
  t.after(client.close);

  const inbound = `00-${generateTraceId()}-${generateSpanId()}-01`;
  const response = await fetch(`${client.base}/health`, { headers: { traceparent: inbound } });
  assert.equal(response.status, 200);
  assert.equal(exporter.spans.length, 0);
});

test("OTLP exporter posts OTLP JSON to the traces endpoint", async () => {
  const calls = [];
  const exporter = createOtlpExporter({
    endpoint: "https://otel.test.invalid",
    serviceName: "kitewell-test",
    fetchImpl: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return { ok: true };
    },
  });
  await exporter.export({
    traceId: "a".repeat(32),
    spanId: "b".repeat(16),
    parentSpanId: null,
    name: "test",
    kind: "CLIENT",
    startTimeMs: 1000,
    durationMs: 5,
    status: "ok",
    attributes: { "server.address": "horizon.test.invalid" },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://otel.test.invalid/v1/traces");
  const span = calls[0].body.resourceSpans[0].scopeSpans[0].spans[0];
  assert.equal(span.traceId, "a".repeat(32));
  assert.equal(span.kind, 3);
});

test("stream connection records short open and reconnect spans instead of holding the request span", async (t) => {
  const exporter = createMemoryExporter();
  t.mock.method(console, "log", () => {});
  const horizon = stubHorizon();
  const app = createApp({ horizon: horizon.server, env: testEnv(), exporter });
  const client = await startApp(app);
  t.after(async () => {
    app.locals.closeStreams();
    await client.close();
  });

  const traceId = generateTraceId();
  const controller = new AbortController();
  const streamTraceparent = `00-${traceId}-${generateSpanId()}-01`;
  // Browser EventSource cannot send headers: the trace travels in the query.
  const response = await fetch(
    `${client.base}/api/stream/account/${ACCOUNT}?types=payments&traceparent=${streamTraceparent}`,
    { signal: controller.signal },
  );
  assert.equal(response.status, 200);
  await new Promise((resolve) => setTimeout(resolve, 30));

  const serverSpan = exporter.spans.find((span) => span.kind === "SERVER" && span.name.startsWith("GET /api/stream/account"));
  assert.ok(serverSpan, "the stream connection span ended right after ready");
  assert.equal(serverSpan.traceId, traceId);

  const openSpan = exporter.spans.find((span) => span.name === "stream.open");
  assert.ok(openSpan);
  assert.equal(openSpan.parentSpanId, serverSpan.spanId);
  assert.equal(openSpan.attributes["server.address"], "horizon.test.invalid");
  assert.equal(openSpan.attributes.outcome, "started");

  horizon.subscriptions[0].callbacks.onerror();
  app.locals.closeStreams();
  const reconnectSpan = exporter.spans.find((span) => span.name === "stream.reconnect");
  assert.ok(reconnectSpan, "reconnect event recorded as a span");
  assert.equal(reconnectSpan.traceId, traceId);
  assert.equal(typeof reconnectSpan.durationMs, "number");
  assert.equal(reconnectSpan.attributes.outcome, "stopped");
  controller.abort();
});
