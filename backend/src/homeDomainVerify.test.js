import test from "node:test";
import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";

import {
  VERIFICATION_STATUSES,
  createHomeDomainVerifier,
  extractAccountIdFromTomlEntry,
  normalizeHomeDomain,
  parseTomlAccounts,
} from "./homeDomainVerify.js";
import { createApp } from "./app.js";

const CONTRACT_ID = "CCWLNS5HECRJ2GM3Q6JZZDV334ZXYO6EKZLFPLQRXO6SUDAKMS4U3E3X";
const ADDR_A = StellarSdk.Keypair.random().publicKey();
const ADDR_B = StellarSdk.Keypair.random().publicKey();
const ADDR_C = StellarSdk.Keypair.random().publicKey();
const ADDR_D = StellarSdk.Keypair.random().publicKey();
const MUXED_A = new StellarSdk.MuxedAccount(
  new StellarSdk.Account(ADDR_A, "0"),
  "42"
).accountId();

test.beforeEach((t) => {
  t.mock.method(console, "log", () => {});
});

function tomlResponse(body, { status = 200, contentType = "text/plain; charset=utf-8", url } = {}) {
  const headers = new Headers();
  if (contentType) headers.set("content-type", contentType);
  return {
    ok: status >= 200 && status < 300,
    status,
    url: url || "",
    headers,
    async text() {
      return body;
    },
  };
}

function streamingResponse(chunks, { status = 200, contentType = "text/plain", contentLength } = {}) {
  const headers = new Headers({ "content-type": contentType });
  if (contentLength != null) headers.set("content-length", String(contentLength));
  let index = 0;
  return {
    ok: status >= 200 && status < 300,
    status,
    url: "",
    headers,
    body: {
      getReader() {
        return {
          async read() {
            if (index >= chunks.length) return { done: true, value: undefined };
            const value = new TextEncoder().encode(chunks[index]);
            index += 1;
            return { done: false, value };
          },
          async cancel() {},
          releaseLock() {},
        };
      },
    },
  };
}

test("normalizeHomeDomain enforces bare public hostnames and exposes IDN punycode", () => {
  assert.deepEqual(normalizeHomeDomain("  Example.ORG "), {
    domain: "example.org",
    displayDomain: "example.org",
    isIdn: false,
  });

  // Internationalised domain name (Cyrillic 'а' homograph) must stay in ASCII punycode.
  const idn = normalizeHomeDomain("p\u0430ypal.example");
  assert.equal(idn.isIdn, true);
  assert.match(idn.domain, /^xn--/);
  assert.equal(idn.displayDomain, idn.domain);
  assert.ok(!idn.displayDomain.includes("\u0430"));

  for (const bad of [
    "",
    "https://example.org",
    "example.org/path",
    "example.org:443",
    "user@example.org",
    "localhost",
    "service.local",
    "127.0.0.1",
    "<script>alert(1)</script>",
  ]) {
    assert.throws(() => normalizeHomeDomain(bad));
  }
});

test("extractAccountIdFromTomlEntry trims whitespace and resolves muxed addresses", () => {
  assert.equal(extractAccountIdFromTomlEntry(`  ${ADDR_A}  `), ADDR_A);
  assert.equal(extractAccountIdFromTomlEntry(`\t${MUXED_A}\n`), ADDR_A);
  assert.equal(extractAccountIdFromTomlEntry("not-an-account"), null);
  assert.equal(extractAccountIdFromTomlEntry(""), null);
});

test("parseTomlAccounts reads multiline top-level ACCOUNTS and ignores nested tables or HTML", () => {
  const toml = `
# Leading comment
VERSION = "2.0.0"
ACCOUNTS = [
  "  ${ADDR_A}  ", # inline comment
  '${MUXED_A}',
]

[DOCUMENTATION]
ORG_NAME = "<b>Untrusted</b>"
ACCOUNTS = ["${ADDR_B}"]
`;
  const accounts = parseTomlAccounts(toml);
  assert.deepEqual(accounts, [`  ${ADDR_A}  `, MUXED_A]);

  assert.throws(() => parseTomlAccounts("<!DOCTYPE html><html><body>Hi</body></html>"));
  assert.throws(() => parseTomlAccounts('{"accounts": []}'));
  assert.throws(() => parseTomlAccounts("ACCOUNTS = [\u0000]"));
  assert.throws(() => parseTomlAccounts('ACCOUNTS = ["unclosed'));
});

test("verifier covers verified, mismatched, no_home_domain, not_applicable, and fetch_failed", async () => {
  const accountsByAddress = {
    [ADDR_A]: { id: ADDR_A, home_domain: "verified.example" },
    [ADDR_B]: { id: ADDR_B, home_domain: "mismatched.example" },
    [ADDR_C]: { id: ADDR_C, home_domain: "" },
    [ADDR_D]: { id: ADDR_D, home_domain: "broken.example" },
  };

  const tomlByHost = {
    "verified.example": () =>
      tomlResponse(`ACCOUNTS = [\n  "  ${MUXED_A}  "\n]\n[DOCUMENTATION]\nORG_NAME = "<script>x</script>"`),
    "mismatched.example": () =>
      tomlResponse(`ACCOUNTS = ["${ADDR_C}"]`),
    "broken.example": () =>
      tomlResponse("<html>not toml</html>", { contentType: "text/html" }),
  };

  let clock = Date.parse("2026-12-23T12:00:00Z");
  const verifier = createHomeDomainVerifier({
    serverFor: () => ({
      async loadAccount(address) {
        if (!accountsByAddress[address]) {
          throw Object.assign(new Error("Not Found"), { response: { status: 404 } });
        }
        return accountsByAddress[address];
      },
    }),
    fetchFn: async (url) => {
      const host = new URL(url).hostname;
      return tomlByHost[host]();
    },
    now: () => clock,
  });

  const verified = await verifier.verify(ADDR_A, "TESTNET");
  assert.equal(verified.status, VERIFICATION_STATUSES.VERIFIED);
  assert.equal(verified.domain, "verified.example");
  assert.equal(verified.displayDomain, "verified.example");
  assert.equal(verified.checkedAt, "2026-12-23T12:00:00.000Z");
  assert.equal(verified.cached, false);
  assert.ok(!JSON.stringify(verified).includes("<script>"));

  const mismatched = await verifier.verify(ADDR_B, "TESTNET");
  assert.equal(mismatched.status, VERIFICATION_STATUSES.MISMATCHED);
  assert.equal(mismatched.domain, "mismatched.example");

  const noHomeDomain = await verifier.verify(ADDR_C, "TESTNET");
  assert.equal(noHomeDomain.status, VERIFICATION_STATUSES.NO_HOME_DOMAIN);
  assert.equal(noHomeDomain.domain, null);

  const fetchFailed = await verifier.verify(ADDR_D, "TESTNET");
  assert.equal(fetchFailed.status, VERIFICATION_STATUSES.FETCH_FAILED);
  assert.equal(fetchFailed.domain, "broken.example");

  const contractResult = await verifier.verify(CONTRACT_ID, "TESTNET");
  assert.equal(contractResult.status, VERIFICATION_STATUSES.NOT_APPLICABLE);
  assert.equal(contractResult.domain, null);
});

test("guarded fetcher rejects redirects, timeouts, huge bodies, and non-TOML content", async () => {
  const makeVerifier = (fetchFn) =>
    createHomeDomainVerifier({
      serverFor: () => ({
        async loadAccount() {
          return { id: ADDR_A, home_domain: "edge.example" };
        },
      }),
      fetchFn,
      maxBytes: 64,
    });

  // Redirect (302)
  const redirectRes = await makeVerifier(async () =>
    tomlResponse("", { status: 302 })
  ).verify(ADDR_A);
  assert.equal(redirectRes.status, VERIFICATION_STATUSES.FETCH_FAILED);
  assert.match(redirectRes.reason, /redirect/i);

  // Timeout
  const timeoutRes = await makeVerifier(async () => {
    const err = new Error("Timed out");
    err.name = "TimeoutError";
    throw err;
  }).verify(ADDR_A);
  assert.equal(timeoutRes.status, VERIFICATION_STATUSES.FETCH_FAILED);
  assert.match(timeoutRes.reason, /timed out/i);

  // Huge file (streaming chunks exceeding maxBytes)
  const hugeRes = await makeVerifier(async () =>
    streamingResponse(["A".repeat(40), "B".repeat(40)])
  ).verify(ADDR_A);
  assert.equal(hugeRes.status, VERIFICATION_STATUSES.FETCH_FAILED);
  assert.match(hugeRes.reason, /size limit/i);

  // Non-TOML body served as text/plain
  const htmlRes = await makeVerifier(async () =>
    tomlResponse("<!doctype html><html><body>hi</body></html>")
  ).verify(ADDR_A);
  assert.equal(htmlRes.status, VERIFICATION_STATUSES.FETCH_FAILED);
  assert.match(htmlRes.reason, /not valid toml/i);
});

test("caches verified results longer than failures and honors refresh=true", async () => {
  let clock = 1_000_000;
  let horizonCalls = 0;
  let tomlCalls = 0;
  let tomlHasAccount = false;

  const verifier = createHomeDomainVerifier({
    serverFor: () => ({
      async loadAccount(address) {
        horizonCalls += 1;
        return {
          id: address,
          home_domain: address === ADDR_A ? "ok.example" : "flaky.example",
        };
      },
    }),
    fetchFn: async (url) => {
      tomlCalls += 1;
      const host = new URL(url).hostname;
      if (host === "ok.example") {
        return tomlResponse(`ACCOUNTS = ["${ADDR_A}"]`);
      }
      return tomlHasAccount
        ? tomlResponse(`ACCOUNTS = ["${ADDR_B}"]`)
        : tomlResponse(`ACCOUNTS = []`);
    },
    successTtlMs: 300_000,
    failureTtlMs: 60_000,
    now: () => clock,
  });

  // Initial verified check
  const firstOk = await verifier.verify(ADDR_A);
  assert.equal(firstOk.status, "verified");
  assert.equal(firstOk.cached, false);

  // Initial mismatched check
  const firstFail = await verifier.verify(ADDR_B);
  assert.equal(firstFail.status, "mismatched");
  assert.equal(firstFail.cached, false);
  assert.equal(horizonCalls, 2);
  assert.equal(tomlCalls, 2);

  // At +30s both are cached
  clock += 30_000;
  assert.equal((await verifier.verify(ADDR_A)).cached, true);
  assert.equal((await verifier.verify(ADDR_B)).cached, true);
  assert.equal(horizonCalls, 2);
  assert.equal(tomlCalls, 2);

  // At +65s failure cache expired, success cache still live!
  clock += 35_000;
  tomlHasAccount = true;
  assert.equal((await verifier.verify(ADDR_A)).cached, true);
  const refreshedFail = await verifier.verify(ADDR_B);
  assert.equal(refreshedFail.status, "verified");
  assert.equal(refreshedFail.cached, false);
  assert.equal(horizonCalls, 3);
  assert.equal(tomlCalls, 3);

  // Explicit refresh=true bypasses live success cache immediately
  const forced = await verifier.verify(ADDR_A, "TESTNET", { refresh: true });
  assert.equal(forced.cached, false);
  assert.equal(horizonCalls, 4);
  assert.equal(tomlCalls, 4);
});

test("directory route includes verification in one call without changing ordering", async (t) => {
  const rpc = {
    async simulateRead(_id, method, args = []) {
      const values = {
        builder_count: 2,
        // Unverified ADDR_B is first on-chain, verified ADDR_A is second.
        list_builders: [ADDR_B, ADDR_A].slice(args[0], args[0] + args[1]),
        get_builder: args[0] === ADDR_B ? "Bob" : args[0] === ADDR_A ? "Alice" : null,
      };
      return { value: values[method], ledger: 42 };
    },
    async getLatestLedger() {
      return { sequence: 42 };
    },
  };

  const horizon = {
    async loadAccount(address) {
      if (address === ADDR_A) return { id: ADDR_A, home_domain: "alice.example" };
      return { id: ADDR_B, home_domain: "" };
    },
  };

  const app = createApp({
    rpc,
    horizon,
    env: { NETWORK: "TESTNET", KITEWELL_CONTRACT_ID: CONTRACT_ID },
    tomlFetch: async () => tomlResponse(`ACCOUNTS = ["${ADDR_A}"]`),
  });

  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const get = async (path) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
    return { status: res.status, body: await res.json() };
  };

  // Directory with verification in one call preserves exact contract order (Bob, then Alice)
  const dir = await get("/api/registry/builders?start=0&limit=10&includeVerification=1");
  assert.equal(dir.status, 200);
  assert.deepEqual(
    dir.body.rows.map((r) => [r.address, r.name, r.verification.status, r.verification.displayDomain]),
    [
      [ADDR_B, "Bob", "no_home_domain", null],
      [ADDR_A, "Alice", "verified", "alice.example"],
    ]
  );

  // Single verification route handles G... and C... and rejects invalid addresses
  const single = await get(`/api/registry/builders/${ADDR_A}/verification`);
  assert.equal(single.status, 200);
  assert.equal(single.body.status, "verified");
  assert.equal(single.body.cached, true);

  const contractCheck = await get(`/api/registry/builders/${CONTRACT_ID}/verification`);
  assert.equal(contractCheck.status, 200);
  assert.equal(contractCheck.body.status, "not_applicable");

  const invalidCheck = await get("/api/registry/builders/bad-key/verification");
  assert.equal(invalidCheck.status, 400);

  // Batch verifications route verifies a page in one call
  const batch = await get(`/api/registry/verifications?addresses=${ADDR_B},${ADDR_A},${CONTRACT_ID}`);
  assert.equal(batch.status, 200);
  assert.equal(batch.body.rows.length, 3);
  assert.equal(batch.body.results[ADDR_A].status, "verified");
  assert.equal(batch.body.results[ADDR_B].status, "no_home_domain");
  assert.equal(batch.body.results[CONTRACT_ID].status, "not_applicable");
});
