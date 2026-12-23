import test from "node:test";
import assert from "node:assert/strict";

import {
  createGuardedFetcher,
  GuardedFetchError,
  isRestrictedIpAddress,
  REFUSAL_CODES,
  validateDomainInput,
} from "./guardedFetch.js";

const PUBLIC_IP = "93.184.216.34";
const PUBLIC_IPV6 = "2606:2800:220:1:248:1893:25c8:1946";

function stubLookup(map = {}) {
  const calls = [];
  return {
    calls,
    async lookupAll(hostname) {
      calls.push(hostname);
      if (hostname in map) {
        const entry = map[hostname];
        if (entry instanceof Error) throw entry;
        return entry;
      }
      return [{ address: PUBLIC_IP, family: 4 }];
    },
  };
}

function makeTextResponse(body, { status = 200, headers = {} } = {}) {
  return {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", ...headers },
    body,
    destroy() {},
  };
}

test("isRestrictedIpAddress classifies loopback, private, link-local, metadata, CGNAT, multicast, and IPv6 ranges", () => {
  const restricted = [
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "127.0.0.1",
    "127.255.255.254",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:10.0.0.5",
    "64:ff9b::10.0.0.1",
    "fc00::1",
    "fd12:3456:789a::1",
    "fe80::1",
    "ff02::1",
    "2001:db8::1",
  ];
  for (const ip of restricted) {
    assert.equal(isRestrictedIpAddress(ip), true, `expected ${ip} to be restricted`);
  }

  const allowed = [PUBLIC_IP, "1.1.1.1", "8.8.8.8", "151.101.1.69", PUBLIC_IPV6];
  for (const ip of allowed) {
    assert.equal(isRestrictedIpAddress(ip), false, `expected ${ip} to be public`);
  }
});

test("validateDomainInput accepts ASCII and IDN domains and rejects IP literals, trailing dots, credentials, ports, and schemes", () => {
  assert.equal(validateDomainInput("Anchor.Example.COM"), "anchor.example.com");
  assert.equal(validateDomainInput("bücher.example"), "xn--bcher-kva.example");

  const cases = [
    ["", REFUSAL_CODES.INVALID_HOSTNAME],
    ["example.com.", REFUSAL_CODES.INVALID_HOSTNAME],
    ["localhost", REFUSAL_CODES.INVALID_HOSTNAME],
    ["foo.localhost", REFUSAL_CODES.PRIVATE_ADDRESS_REFUSED],
    ["user:pass@example.com", REFUSAL_CODES.CREDENTIALS_REFUSED],
    ["127.0.0.1", REFUSAL_CODES.IP_LITERAL_REFUSED],
    ["[::1]", REFUSAL_CODES.IP_LITERAL_REFUSED],
    ["2130706433", REFUSAL_CODES.IP_LITERAL_REFUSED],
    ["example.com:8443", REFUSAL_CODES.INVALID_PORT_REFUSED],
    ["https://example.com", REFUSAL_CODES.INVALID_HOSTNAME],
    ["example.com/path", REFUSAL_CODES.INVALID_HOSTNAME],
  ];

  for (const [input, expectedCode] of cases) {
    assert.throws(
      () => validateDomainInput(input),
      (err) => err instanceof GuardedFetchError && err.code === expectedCode,
      `expected ${input} to fail with ${expectedCode}`,
    );
  }
});

test("guardedGet refuses non-HTTPS, non-443 port, credentials, IP literals, and trailing dots before DNS", async () => {
  const dns = stubLookup();
  const transportCalls = [];
  const { guardedGet } = createGuardedFetcher({
    lookupAll: dns.lookupAll,
    transport: async (req) => {
      transportCalls.push(req);
      return makeTextResponse("ok");
    },
  });

  const cases = [
    ["http://example.com/.well-known/stellar.toml", REFUSAL_CODES.NON_HTTPS_REFUSED],
    ["https://example.com:8443/.well-known/stellar.toml", REFUSAL_CODES.INVALID_PORT_REFUSED],
    ["https://alice:secret@example.com/.well-known/stellar.toml", REFUSAL_CODES.CREDENTIALS_REFUSED],
    ["https://93.184.216.34/.well-known/stellar.toml", REFUSAL_CODES.IP_LITERAL_REFUSED],
    ["https://[::1]/.well-known/stellar.toml", REFUSAL_CODES.IP_LITERAL_REFUSED],
    ["https://example.com./.well-known/stellar.toml", REFUSAL_CODES.INVALID_HOSTNAME],
  ];

  for (const [url, expectedCode] of cases) {
    await assert.rejects(
      () => guardedGet(url),
      (err) => err instanceof GuardedFetchError && err.code === expectedCode,
      `expected ${url} to fail with ${expectedCode}`,
    );
  }

  assert.deepEqual(dns.calls, []);
  assert.deepEqual(transportCalls, []);
});

test("guardedGet refuses hostnames resolving to mixed public and private addresses", async () => {
  const dns = stubLookup({
    "dual.example.com": [
      { address: PUBLIC_IP, family: 4 },
      { address: "10.0.0.8", family: 4 },
    ],
    "metadata.example.com": [{ address: "169.254.169.254", family: 4 }],
    "v6loop.example.com": [{ address: "::1", family: 6 }],
    "v4mapped.example.com": [{ address: "::ffff:127.0.0.1", family: 6 }],
    "nxdomain.example.com": Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }),
  });

  let transportInvoked = false;
  const { guardedGet } = createGuardedFetcher({
    lookupAll: dns.lookupAll,
    transport: async () => {
      transportInvoked = true;
      return makeTextResponse("ok");
    },
  });

  for (const host of [
    "dual.example.com",
    "metadata.example.com",
    "v6loop.example.com",
    "v4mapped.example.com",
  ]) {
    await assert.rejects(
      () => guardedGet(`https://${host}/.well-known/stellar.toml`),
      (err) =>
        err instanceof GuardedFetchError &&
        err.code === REFUSAL_CODES.PRIVATE_ADDRESS_REFUSED,
    );
  }

  await assert.rejects(
    () => guardedGet("https://nxdomain.example.com/.well-known/stellar.toml"),
    (err) =>
      err instanceof GuardedFetchError &&
      err.code === REFUSAL_CODES.DNS_RESOLUTION_FAILED,
  );

  assert.equal(transportInvoked, false);
});

test("guardedGet pins connection to vetted IP so a second resolution cannot occur", async () => {
  let lookupCount = 0;
  const seenPins = [];

  const { guardedGet } = createGuardedFetcher({
    lookupAll: async (hostname) => {
      lookupCount += 1;
      assert.equal(hostname, "xn--bcher-kva.example");
      // If a second lookup were ever called, it would return a private IP!
      if (lookupCount > 1) return [{ address: "127.0.0.1", family: 4 }];
      return [{ address: PUBLIC_IP, family: 4 }];
    },
    transport: async (req) => {
      seenPins.push({
        host: req.url.hostname,
        ip: req.pinnedAddress,
        family: req.pinnedFamily,
      });
      return makeTextResponse('ORG_NAME="IDN Anchor"');
    },
  });

  const result = await guardedGet("https://bücher.example/.well-known/stellar.toml");

  assert.equal(lookupCount, 1);
  assert.deepEqual(seenPins, [
    { host: "xn--bcher-kva.example", ip: PUBLIC_IP, family: 4 },
  ]);
  assert.equal(result.url, "https://xn--bcher-kva.example/.well-known/stellar.toml");
  assert.equal(result.pinnedAddress, PUBLIC_IP);
  assert.equal(result.text, 'ORG_NAME="IDN Anchor"');
});

test("guardedGet follows bounded HTTPS redirects with per-hop revalidation and blocks unsafe redirects", async () => {
  const dns = stubLookup({
    "start.example.com": [{ address: PUBLIC_IP, family: 4 }],
    "hop1.example.com": [{ address: "151.101.1.69", family: 4 }],
    "internal.example.com": [{ address: "192.168.1.50", family: 4 }],
    "loop.example.com": [{ address: PUBLIC_IP, family: 4 }],
  });

  const seenRequests = [];
  const { guardedGet } = createGuardedFetcher({
    lookupAll: dns.lookupAll,
    maxRedirects: 2,
    transport: async (req) => {
      seenRequests.push({ url: req.url.toString(), ip: req.pinnedAddress });
      if (req.url.hostname === "start.example.com" && req.url.pathname === "/ok") {
        return {
          status: 302,
          headers: { location: "https://hop1.example.com/.well-known/stellar.toml" },
          body: "",
        };
      }
      if (req.url.hostname === "hop1.example.com") {
        return makeTextResponse('VERSION="2.0.0"');
      }
      if (req.url.pathname === "/to-http") {
        return {
          status: 301,
          headers: { location: "http://hop1.example.com/.well-known/stellar.toml" },
          body: "",
        };
      }
      if (req.url.pathname === "/to-private") {
        return {
          status: 302,
          headers: { location: "https://internal.example.com/secret" },
          body: "",
        };
      }
      if (req.url.hostname === "loop.example.com") {
        return {
          status: 302,
          headers: { location: "https://loop.example.com/next" },
          body: "",
        };
      }
      return makeTextResponse("ok");
    },
  });

  const ok = await guardedGet("https://start.example.com/ok");
  assert.equal(ok.url, "https://hop1.example.com/.well-known/stellar.toml");
  assert.equal(ok.pinnedAddress, "151.101.1.69");
  assert.equal(ok.text, 'VERSION="2.0.0"');

  await assert.rejects(
    () => guardedGet("https://start.example.com/to-http"),
    (err) =>
      err instanceof GuardedFetchError &&
      err.code === REFUSAL_CODES.NON_HTTPS_REFUSED,
  );

  await assert.rejects(
    () => guardedGet("https://start.example.com/to-private"),
    (err) =>
      err instanceof GuardedFetchError &&
      err.code === REFUSAL_CODES.PRIVATE_ADDRESS_REFUSED,
  );

  await assert.rejects(
    () => guardedGet("https://loop.example.com/start"),
    (err) =>
      err instanceof GuardedFetchError &&
      err.code === REFUSAL_CODES.TOO_MANY_REDIRECTS,
  );
});

test("guardedGet enforces content-type, byte limits (header and stream), and total duration timeout on slow trickle streams", async () => {
  const dns = stubLookup();

  // 1. Non-text Content-Type refused
  const binaryFetcher = createGuardedFetcher({
    lookupAll: dns.lookupAll,
    transport: async () => ({
      status: 200,
      headers: { "content-type": "application/octet-stream" },
      body: "binary",
    }),
  });
  await assert.rejects(
    () => binaryFetcher.guardedGet("https://example.com/.well-known/stellar.toml"),
    (err) =>
      err instanceof GuardedFetchError &&
      err.code === REFUSAL_CODES.UNSUPPORTED_CONTENT_TYPE,
  );

  // 2. HTML Content-Type refused
  const htmlFetcher = createGuardedFetcher({
    lookupAll: dns.lookupAll,
    transport: async () => ({
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: "<html></html>",
    }),
  });
  await assert.rejects(
    () => htmlFetcher.guardedGet("https://example.com/.well-known/stellar.toml"),
    (err) =>
      err instanceof GuardedFetchError &&
      err.code === REFUSAL_CODES.UNSUPPORTED_CONTENT_TYPE,
  );

  // 3. Declared Content-Length over cap refused immediately
  let headerDestroyed = false;
  const headerSizeFetcher = createGuardedFetcher({
    lookupAll: dns.lookupAll,
    maxBytes: 64,
    transport: async () => ({
      status: 200,
      headers: { "content-type": "text/plain", "content-length": "1024" },
      body: "x".repeat(1024),
      destroy() {
        headerDestroyed = true;
      },
    }),
  });
  await assert.rejects(
    () => headerSizeFetcher.guardedGet("https://example.com/.well-known/stellar.toml"),
    (err) =>
      err instanceof GuardedFetchError &&
      err.code === REFUSAL_CODES.RESPONSE_TOO_LARGE,
  );
  assert.equal(headerDestroyed, true);

  // 4. Streaming body exceeding byte cap cut off mid-stream
  let streamDestroyed = false;
  const streamSizeFetcher = createGuardedFetcher({
    lookupAll: dns.lookupAll,
    maxBytes: 50,
    transport: async () => ({
      status: 200,
      headers: { "content-type": "text/plain" },
      body: (async function* () {
        yield Buffer.alloc(30, "a");
        yield Buffer.alloc(30, "b");
        yield Buffer.alloc(30, "c");
      })(),
      destroy() {
        streamDestroyed = true;
      },
    }),
  });
  await assert.rejects(
    () =>
      streamSizeFetcher.guardedGet(
        "https://example.com/.well-known/stellar.toml",
      ),
    (err) =>
      err instanceof GuardedFetchError &&
      err.code === REFUSAL_CODES.RESPONSE_TOO_LARGE,
  );
  assert.equal(streamDestroyed, true);

  // 5. Slow trickle server streaming bytes forever cut off by total duration timeout
  let trickleDestroyed = false;
  const slowFetcher = createGuardedFetcher({
    lookupAll: dns.lookupAll,
    timeoutMs: 80,
    transport: async ({ signal }) => ({
      status: 200,
      headers: { "content-type": "text/plain" },
      body: (async function* () {
        while (!signal.aborted) {
          yield Buffer.from("a");
          await new Promise((resolve) => {
            const t = setTimeout(resolve, 25);
            signal.addEventListener("abort", () => {
              clearTimeout(t);
              resolve();
            }, { once: true });
          });
        }
      })(),
      destroy() {
        trickleDestroyed = true;
      },
    }),
  });
  await assert.rejects(
    () => slowFetcher.guardedGet("https://example.com/.well-known/stellar.toml"),
    (err) =>
      err instanceof GuardedFetchError &&
      err.code === REFUSAL_CODES.FETCH_TIMEOUT,
  );
  assert.equal(trickleDestroyed, true);
});
