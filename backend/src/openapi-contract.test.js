import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "./app.js";
import { assertOpenApiResponse, openApi, schemaErrors } from "./openapi-validation.js";

const METHODS = ["get", "post", "put", "patch", "delete"];

function operations() {
  return Object.entries(openApi.paths).flatMap(([path, item]) =>
    Object.entries(item).map(([method, operation]) => ({ path, method, operation })));
}

async function start(t, options) {
  t.mock.method(console, "log", () => {});
  const app = createApp(options);
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(async () => {
    await app.locals.closeStreams?.();
    await new Promise((resolve) => server.close(resolve));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return async (path) => {
    const response = await fetch(base + path);
    return { status: response.status, body: await response.json() };
  };
}

test("the OpenAPI document lists every registered route and nothing else", () => {
  const app = createApp({ env: {} });
  const routes = app.router.stack.filter((layer) => layer.route)
    .flatMap(({ route }) => Object.keys(route.methods)
      .filter((method) => route.methods[method])
      .map((method) => `${method} ${route.path.replace(/:(\w+)/g, "{$1}")}`));
  const documented = operations().map(({ method, path }) => `${method} ${path}`);
  assert.ok(routes.length > 40, "expected the full route table");
  assert.deepEqual([...new Set(routes)].sort(), documented.sort());
});

test("every operation names its authentication, parameters and responses", () => {
  const ids = new Set();
  const schemes = Object.keys(openApi.components.securitySchemes);
  for (const { path, method, operation } of operations()) {
    const label = `${method} ${path}`;
    assert.ok(METHODS.includes(method), label);
    assert.ok(operation.operationId && !ids.has(operation.operationId), `${label} needs a unique operationId`);
    ids.add(operation.operationId);
    assert.ok(operation.summary?.trim(), `${label} needs a summary`);
    assert.ok(operation["x-kitewell-auth"]?.trim(), `${label} needs x-kitewell-auth`);
    assert.ok(["full", "listed"].includes(operation["x-kitewell-schema"]), `${label} needs x-kitewell-schema`);
    assert.ok(Array.isArray(operation.security), `${label} needs security`);
    assert.equal(operation.security.length === 0, operation["x-kitewell-auth"] === "none", `${label} auth mismatch`);
    for (const requirement of operation.security) {
      for (const name of Object.keys(requirement)) assert.ok(schemes.includes(name), `${label} uses unknown scheme ${name}`);
    }
    const declared = (operation.parameters ?? []).filter((parameter) => parameter.in === "path").map((parameter) => parameter.name);
    const inPath = [...path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
    assert.deepEqual(declared.sort(), inPath.sort(), `${label} path parameters`);
    assert.ok(Object.keys(operation.responses).length > 0, `${label} needs a response`);
    if (path.startsWith("/api/")) assert.ok(operation.responses[429], `${label} is rate limited and needs 429`);
    if (operation["x-kitewell-schema"] === "full") {
      for (const [status, response] of Object.entries(operation.responses)) {
        assert.ok(response.content?.["application/json"]?.schema, `${label} ${status} needs a schema`);
      }
    }
  }
});

test("serves the document and matches the schemas of fully described routes", async (t) => {
  const get = await start(t, { env: {} });

  const document = await get("/openapi.json");
  assert.equal(document.status, 200);
  assert.deepEqual(document.body, openApi);
  assertOpenApiResponse("get", "/openapi.json", 200, document.body);

  const health = await get("/health");
  assertOpenApiResponse("get", "/health", health.status, health.body);

  const network = await get("/api/network");
  assert.equal(network.status, 200);
  assertOpenApiResponse("get", "/api/network", 200, network.body);

  const unsupported = await get("/api/network?network=NOPE");
  assert.equal(unsupported.status, 400);
  assertOpenApiResponse("get", "/api/network", 400, unsupported.body);

  const account = await get("/api/account/not-a-key");
  assert.equal(account.status, 400);
  assertOpenApiResponse("get", "/api/account/not-a-key", 400, account.body);

  const payments = await get("/api/payments/not-a-key");
  assert.equal(payments.status, 400);
  assertOpenApiResponse("get", "/api/payments/not-a-key", 400, payments.body);
});

test("documents the rate-limit response", async (t) => {
  const get = await start(t, { env: { RATE_LIMIT_MAX: "1" } });
  const first = await get("/api/network");
  assert.equal(first.status, 200);
  const limited = await get("/api/network");
  assert.equal(limited.status, 429);
  assertOpenApiResponse("get", "/api/network", 429, limited.body);
});

test("the validator rejects undocumented fields, wrong types and unknown routes", () => {
  const { Health, RateLimited } = openApi.components.schemas;
  const health = {
    ok: true, service: "kitewell-backend", network: "TESTNET", horizon: "https://h.invalid",
    instanceId: "a", degraded: false, sharedState: { kind: "memory", healthy: true },
  };
  assert.deepEqual(schemaErrors(Health, health), []);
  assert.deepEqual(schemaErrors(Health, { ...health, extra: 1 }), ["body: undocumented field extra"]);
  assert.deepEqual(schemaErrors(Health, { ...health, degraded: "no" }), ["body.degraded: expected boolean, got string"]);
  assert.deepEqual(schemaErrors(RateLimited, { error: "Too many requests" }), ["body: missing retryAfterMs"]);
  assert.throws(() => schemaErrors({ pattern: "x" }, "x"), /Unsupported schema keyword/);
  assert.throws(() => assertOpenApiResponse("get", "/api/nope", 200, {}), /Undocumented route/);
  assert.throws(() => assertOpenApiResponse("get", "/health", 500, {}), /undocumented status 500/);
  assert.throws(() => assertOpenApiResponse("get", "/api/registry", 200, {}), /undocumented status|no schema/);
});
