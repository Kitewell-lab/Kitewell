import test from "node:test";
import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";

import { createApp } from "./app.js";

const PUBLIC_IP = "93.184.216.34";

test.beforeEach((t) => {
  t.mock.method(console, "log", () => {});
});

async function bootApp(t, tomlOptions = {}) {
  const app = createApp({
    env: {
      NETWORK: "TESTNET",
      HORIZON_URL: "https://horizon.test.invalid",
      FRIENDBOT_URL: "https://friendbot.test.invalid",
      EXPLORER_BASE: "https://explorer.test.invalid",
      SOROBAN_RPC_URL: "https://soroban.test.invalid",
    },
    tomlOptions,
  });

  const server = await new Promise((resolve) => {
    const listening = app.listen(0, () => resolve(listening));
  });
  const { port } = server.address();

  t.after(async () => {
    app.locals.closeStreams?.();
    await new Promise((resolve) => server.close(resolve));
  });

  return {
    async get(route) {
      const res = await fetch(`http://127.0.0.1:${port}${route}`);
      return {
        status: res.status,
        headers: res.headers,
        body: await res.json(),
      };
    },
  };
}

test("GET /api/toml returns raw text, resolved URL, fetch time, and parsed top-level fields with positive caching", async (t) => {
  let currentMs = 1_750_000_000_000;
  let transportCalls = 0;

  const sampleToml = [
    'VERSION = "2.0.0"',
    'FEDERATION_SERVER = "https://fed.example.com/federation"',
    'TRANSFER_SERVER = "https://anchor.example.com/sep24"',
    "",
    "[DOCUMENTATION]",
    'ORG_NAME = "Example Anchor"',
    "",
    "[[CURRENCIES]]",
    'code = "USDC"',
    `issuer = "${StellarSdk.Keypair.random().publicKey()}"`,
    "display_decimals = 2",
  ].join("\n");

  const client = await bootApp(t, {
    now: () => currentMs,
    positiveTtlMs: 60_000,
    negativeTtlMs: 10_000,
    lookupAll: async () => [{ address: PUBLIC_IP, family: 4 }],
    transport: async () => {
      transportCalls += 1;
      return {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
        body: sampleToml,
      };
    },
  });

  const first = await client.get("/api/toml?domain=anchor.example.com");
  assert.equal(first.status, 200);
  assert.equal(first.body.domain, "anchor.example.com");
  assert.equal(first.body.url, "https://anchor.example.com/.well-known/stellar.toml");
  assert.equal(first.body.raw, sampleToml);
  assert.equal(first.body.fetchedAt, new Date(1_750_000_000_000).toISOString());
  assert.equal(first.body.fields.VERSION, "2.0.0");
  assert.equal(first.body.fields.FEDERATION_SERVER, "https://fed.example.com/federation");
  assert.equal(first.body.fields.TRANSFER_SERVER, "https://anchor.example.com/sep24");
  assert.equal(first.body.documentation.ORG_NAME, "Example Anchor");
  assert.equal(first.body.currencies.length, 1);
  assert.equal(transportCalls, 1);

  // Within positive TTL: cached response, no second fetch.
  currentMs += 30_000;
  const cached = await client.get("/api/toml?domain=anchor.example.com");
  assert.equal(cached.status, 200);
  assert.equal(cached.body.fetchedAt, first.body.fetchedAt);
  assert.equal(transportCalls, 1);

  // Past positive TTL: refetches cleanly.
  currentMs += 35_000;
  const refreshed = await client.get("/api/toml?domain=anchor.example.com");
  assert.equal(refreshed.status, 200);
  assert.equal(transportCalls, 2);
  assert.equal(refreshed.body.fetchedAt, new Date(currentMs).toISOString());
});

test("GET /api/toml caches negative results for their separate shorter TTL", async (t) => {
  let currentMs = 1_750_000_000_000;
  let transportCalls = 0;
  let shouldSucceed = false;

  const client = await bootApp(t, {
    now: () => currentMs,
    positiveTtlMs: 300_000,
    negativeTtlMs: 15_000,
    lookupAll: async () => [{ address: PUBLIC_IP, family: 4 }],
    transport: async () => {
      transportCalls += 1;
      if (!shouldSucceed) {
        return { status: 404, headers: { "content-type": "text/plain" }, body: "missing" };
      }
      return { status: 200, headers: { "content-type": "text/plain" }, body: 'VERSION = "2.0.0"' };
    },
  });

  const first = await client.get("/api/toml?domain=missing.example.com");
  assert.equal(first.status, 404);
  assert.equal(first.body.error.code, "UPSTREAM_HTTP_ERROR");
  assert.equal(transportCalls, 1);

  // Still inside negative TTL: returns cached failure without hitting transport.
  shouldSucceed = true;
  currentMs += 5_000;
  const second = await client.get("/api/toml?domain=missing.example.com");
  assert.equal(second.status, 404);
  assert.equal(transportCalls, 1);

  // Past negative TTL: retries and succeeds.
  currentMs += 15_000;
  const third = await client.get("/api/toml?domain=missing.example.com");
  assert.equal(third.status, 200);
  assert.equal(transportCalls, 2);
});

test("concurrent GET /api/toml requests for one domain share a single outbound fetch", async (t) => {
  let transportCalls = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });

  const client = await bootApp(t, {
    lookupAll: async () => [{ address: PUBLIC_IP, family: 4 }],
    transport: async () => {
      transportCalls += 1;
      await gate;
      return {
        status: 200,
        headers: { "content-type": "text/plain" },
        body: 'VERSION = "2.0.0"',
      };
    },
  });

  const pending = Promise.all([
    client.get("/api/toml?domain=shared.example.com"),
    client.get("/api/toml?domain=shared.example.com"),
    client.get("/api/toml?domain=shared.example.com"),
  ]);

  await new Promise((resolve) => setTimeout(resolve, 35));
  release();

  const responses = await pending;
  for (const res of responses) {
    assert.equal(res.status, 200);
    assert.equal(res.body.fields.VERSION, "2.0.0");
  }
  assert.equal(transportCalls, 1);
});

test("per-client distinct outbound domain budget returns 429 DOMAIN_BUDGET_EXCEEDED while allowing repeated domains", async (t) => {
  let currentMs = 1_750_000_000_000;

  const client = await bootApp(t, {
    now: () => currentMs,
    domainBudgetMax: 2,
    domainBudgetWindowMs: 60_000,
    lookupAll: async () => [{ address: PUBLIC_IP, family: 4 }],
    transport: async () => ({
      status: 200,
      headers: { "content-type": "text/plain" },
      body: 'VERSION = "2.0.0"',
    }),
  });

  const d1 = await client.get("/api/toml?domain=one.example.com");
  assert.equal(d1.status, 200);
  const d2 = await client.get("/api/toml?domain=two.example.com");
  assert.equal(d2.status, 200);

  // Re-reading an already-fetched domain is still allowed.
  const d1Again = await client.get("/api/toml?domain=one.example.com");
  assert.equal(d1Again.status, 200);

  // Third distinct outbound domain exceeds the client's budget.
  const d3 = await client.get("/api/toml?domain=three.example.com");
  assert.equal(d3.status, 429);
  assert.equal(d3.body.error.code, "DOMAIN_BUDGET_EXCEEDED");
  assert.ok(d3.headers.get("retry-after"));

  // Once the window rolls over, new domains are allowed again.
  currentMs += 61_000;
  const d3After = await client.get("/api/toml?domain=three.example.com");
  assert.equal(d3After.status, 200);
});

test("GET /api/federation resolves name*domain through FEDERATION_SERVER and returns accountId and memo", async (t) => {
  const accountId = StellarSdk.Keypair.random().publicKey();
  const seenUrls = [];

  const client = await bootApp(t, {
    lookupAll: async () => [{ address: PUBLIC_IP, family: 4 }],
    transport: async (req) => {
      seenUrls.push(req.url.toString());
      if (req.url.pathname === "/.well-known/stellar.toml") {
        return {
          status: 200,
          headers: { "content-type": "text/plain" },
          body: 'FEDERATION_SERVER = "https://fed.example.com/federation"',
        };
      }
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          stellar_address: "alice*anchor.example.com",
          account_id: accountId,
          memo_type: "text",
          memo: "order-99",
        }),
      };
    },
  });

  const res = await client.get("/api/federation?address=alice*anchor.example.com");

  assert.equal(res.status, 200);
  assert.equal(res.body.stellarAddress, "alice*anchor.example.com");
  assert.equal(res.body.accountId, accountId);
  assert.equal(res.body.memoType, "text");
  assert.equal(res.body.memo, "order-99");
  assert.equal(res.body.federationServer, "https://fed.example.com/federation");
  assert.ok(res.body.fetchedAt);
  assert.deepEqual(seenUrls, [
    "https://anchor.example.com/.well-known/stellar.toml",
    "https://fed.example.com/federation?type=name&q=alice*anchor.example.com",
  ]);
});

test("GET /api/federation refuses a FEDERATION_SERVER URL targeting a private address", async (t) => {
  let fedTransportHit = false;

  const client = await bootApp(t, {
    lookupAll: async (hostname) => {
      if (hostname === "anchor.example.com") {
        return [{ address: PUBLIC_IP, family: 4 }];
      }
      if (hostname === "private-fed.example.com") {
        return [{ address: "169.254.169.254", family: 4 }];
      }
      return [{ address: PUBLIC_IP, family: 4 }];
    },
    transport: async (req) => {
      if (req.url.hostname === "anchor.example.com") {
        return {
          status: 200,
          headers: { "content-type": "text/plain" },
          body: 'FEDERATION_SERVER = "https://private-fed.example.com/federation"',
        };
      }
      fedTransportHit = true;
      return { status: 200, headers: { "content-type": "application/json" }, body: "{}" };
    },
  });

  const res = await client.get("/api/federation?address=bob*anchor.example.com");

  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, "PRIVATE_ADDRESS_REFUSED");
  assert.equal(fedTransportHit, false);

  const badAddr = await client.get("/api/federation?address=not-a-fed-address");
  assert.equal(badAddr.status, 400);
  assert.equal(badAddr.body.error.code, "INVALID_FEDERATION_ADDRESS");
});
