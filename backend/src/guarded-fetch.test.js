import test from "node:test";
import assert from "node:assert/strict";
import {
  GuardedFetchError,
  guardedFetch,
  isPrivateAddress,
  normalizeHost,
  resolvePublicHost,
} from "./guardedFetch.js";

const publicResolver = async () => ["93.184.216.34"];

function response(status, text = "") {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Map(),
    text: async () => text,
  };
}

test("isPrivateAddress rejects loopback, private, link-local and mapped addresses", () => {
  for (const address of [
    "127.0.0.1",
    "10.0.0.5",
    "172.16.0.1",
    "192.168.1.2",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "::",
    "fe80::1",
    "fc00::1",
    "::ffff:127.0.0.1",
    "224.0.0.1",
  ]) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  assert.equal(isPrivateAddress("93.184.216.34"), false);
  assert.equal(isPrivateAddress("2606:2800:220:1:248:1893:25c8:1946"), false);
  assert.equal(isPrivateAddress("not-an-ip"), true);
});

test("normalizeHost accepts bare hostnames and rejects URLs and credentials", () => {
  assert.equal(normalizeHost("Example.COM"), "example.com");
  assert.equal(normalizeHost("example.com."), "example.com");
  for (const bad of [
    "",
    "https://example.com",
    "example.com/path",
    "example.com:443",
    "user@example.com",
    "localhost",
    "intranet",
    "has space.example.com",
  ]) {
    assert.throws(() => normalizeHost(bad), GuardedFetchError, bad);
  }
});

test("resolvePublicHost rejects a host with any private answer", async () => {
  await assert.rejects(
    () => resolvePublicHost("mixed.example", {
      resolveHost: async () => ["93.184.216.34", "10.0.0.1"],
    }),
    /private or reserved/,
  );
  await assert.rejects(
    () => resolvePublicHost("empty.example", { resolveHost: async () => [] }),
    /Could not resolve/,
  );
  await assert.rejects(
    () => resolvePublicHost("dns.example", {
      resolveHost: async () => {
        throw new Error("ENOTFOUND");
      },
    }),
    /Could not resolve/,
  );
});

test("guardedFetch blocks non-HTTPS, private hosts, redirects and oversized bodies", async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    return response(200, "ok");
  };

  await assert.rejects(
    () => guardedFetch("http://example.com/x", { fetchFn, resolveHost: publicResolver }),
    /Only HTTPS/,
  );
  await assert.rejects(
    () => guardedFetch("https://example.com/x", {
      fetchFn,
      resolveHost: async () => ["127.0.0.1"],
    }),
    /private or reserved/,
  );
  await assert.rejects(
    () => guardedFetch("https://example.com/x", {
      fetchFn: async () => response(302, ""),
      resolveHost: publicResolver,
    }),
    /Redirects are not allowed/,
  );
  await assert.rejects(
    () => guardedFetch("https://example.com/x", {
      fetchFn: async () => response(200, "x".repeat(50)),
      resolveHost: publicResolver,
      maxBytes: 10,
    }),
    /larger than the allowed limit/,
  );
  assert.equal(calls, 0);

  const ok = await guardedFetch("https://example.com/x", { fetchFn, resolveHost: publicResolver });
  assert.equal(ok.ok, true);
  assert.equal(ok.text, "ok");
  assert.equal(calls, 1);
});

test("guardedFetch reports timeout and fetch failures as GuardedFetchError", async () => {
  await assert.rejects(
    () => guardedFetch("https://example.com/x", {
      fetchFn: async () => {
        const error = new Error("aborted");
        error.name = "TimeoutError";
        throw error;
      },
      resolveHost: publicResolver,
    }),
    /timed out/,
  );
  await assert.rejects(
    () => guardedFetch("https://example.com/x", {
      fetchFn: async () => {
        throw new Error("network down");
      },
      resolveHost: publicResolver,
    }),
    /network down/,
  );
});
