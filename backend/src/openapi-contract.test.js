import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "./app.js";
import { assertOpenApiResponse, openApi } from "./openapi-validation.js";

test("the OpenAPI surface lists every registered HTTP route", () => {
  const app = createApp();
  const routes = app.router.stack.filter((layer) => layer.route)
    .flatMap(({ route }) => Object.keys(route.methods)
      .map((method) => `${method} ${route.path.replace(/:(\w+)/g, "{$1}")}`));
  const documented = Object.entries(openApi.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map((method) => `${method} ${path}`));
  assert.deepEqual(routes.sort(), documented.sort());
});

test("serves the source specification and documents the rate-limit response", async (t) => {
  t.mock.method(console, "log", () => {});
  const app = createApp({ env: { RATE_LIMIT_MAX: "1" } });
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const specification = await fetch(base + "/openapi.json");
  assert.equal(specification.status, 200);
  assert.deepEqual(await specification.json(), openApi);

  const first = await fetch(base + "/api/network");
  assertOpenApiResponse("/api/network", first.status, await first.json());
  const limited = await fetch(base + "/api/network");
  assert.equal(limited.status, 429);
  assertOpenApiResponse("/api/network", limited.status, await limited.json());
});
