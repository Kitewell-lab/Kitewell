import test from "node:test";
import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";
import {
  VERIFICATION_STATUS,
  createVerificationService,
  normalizeAccountEntry,
  parseAccountsToml,
} from "./verification.js";

const ADDRESS = StellarSdk.Keypair.random().publicKey();
const OTHER = StellarSdk.Keypair.random().publicKey();
const CONTRACT = StellarSdk.StrKey.encodeContract(Buffer.alloc(32, 7));
const publicResolver = async () => ["93.184.216.34"];

function response(status, text) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Map(),
    text: async () => text,
  };
}

test("parseAccountsToml reads only top-level ACCOUNTS and ignores account_id lines", () => {
  const toml = `
# issuer section
ACCOUNTS = [
  # comment
  "${ADDRESS}",
  '  ${OTHER}  ',
]

[[CURRENCIES]]
code = "ABC"
issuer = "${OTHER}"
account_id = "${OTHER}"
`;
  const accounts = parseAccountsToml(toml);
  assert.deepEqual(accounts, [ADDRESS, `  ${OTHER}  `]);

  const nestedOnly = `
[[CURRENCIES]]
account_id = "${ADDRESS}"
`;
  assert.equal(parseAccountsToml(nestedOnly), null);
  assert.throws(() => parseAccountsToml("ACCOUNTS = [\n\"unclosed\""), /not closed/);
  assert.throws(() => parseAccountsToml("ACCOUNTS = [123]"), /must be strings/);
  assert.throws(() => parseAccountsToml("ACCOUNTS = \"nope\""), /array of strings/);
});

test("normalizeAccountEntry trims and maps muxed addresses to their base account", () => {
  assert.equal(normalizeAccountEntry(`  ${ADDRESS}  `), ADDRESS);
  assert.equal(normalizeAccountEntry("not-an-account"), null);
  assert.equal(normalizeAccountEntry(""), null);
  const base = StellarSdk.Keypair.random();
  const muxedAddress = StellarSdk.StrKey.encodeMed25519PublicKey(
    Buffer.concat([base.rawPublicKey(), Buffer.alloc(8, 0)])
  );
  assert.equal(normalizeAccountEntry(muxedAddress), base.publicKey());
});

test("verification reads home_domain from the ledger and checks the ACCOUNTS list", async () => {
  let fetchCalls = 0;
  let account = { id: ADDRESS, home_domain: "example.com" };
  const service = createVerificationService({
    fetchFn: async (url) => {
      fetchCalls += 1;
      assert.equal(url, "https://example.com/.well-known/stellar.toml");
      return response(200, `ACCOUNTS = ["${ADDRESS}"]\n`);
    },
    resolveHost: publicResolver,
    now: () => 1_000,
  });
  const horizon = { loadAccount: async () => account };

  const verified = await service.verify({ address: ADDRESS, network: "TESTNET", horizon });
  assert.equal(verified.status, VERIFICATION_STATUS.VERIFIED);
  assert.equal(verified.homeDomain, "example.com");
  assert.equal(verified.checkedAt, new Date(1_000).toISOString());

  // Same address + home domain uses the cache.
  const cached = await service.verify({ address: ADDRESS, network: "TESTNET", horizon });
  assert.equal(cached.status, VERIFICATION_STATUS.VERIFIED);
  assert.equal(cached.cached, true);
  assert.equal(fetchCalls, 1);

  // A changed on-ledger home_domain does not reuse the old cache entry.
  account = { id: ADDRESS, home_domain: "other.example" };
  const changed = await service.verify({ address: ADDRESS, network: "TESTNET", horizon });
  assert.equal(changed.status, VERIFICATION_STATUS.FETCH_FAILED);
  assert.equal(changed.homeDomain, "other.example");
  assert.equal(fetchCalls, 2);
});

test("verification covers no home domain, mismatched, fetch failed, parse failure and contract accounts", async () => {
  const cases = [
    {
      name: "no home domain",
      account: { id: ADDRESS },
      fetchFn: async () => response(200, ""),
      expected: VERIFICATION_STATUS.NO_HOME_DOMAIN,
    },
    {
      name: "mismatched",
      account: { id: ADDRESS, home_domain: "example.com" },
      fetchFn: async () => response(200, `ACCOUNTS = ["${OTHER}"]`),
      expected: VERIFICATION_STATUS.MISMATCHED,
    },
    {
      name: "no ACCOUNTS list",
      account: { id: ADDRESS, home_domain: "example.com" },
      fetchFn: async () => response(200, "FEDERATION_SERVER = \"https://example.com\""),
      expected: VERIFICATION_STATUS.MISMATCHED,
    },
    {
      name: "invalid toml",
      account: { id: ADDRESS, home_domain: "example.com" },
      fetchFn: async () => response(200, "ACCOUNTS = [123]"),
      expected: VERIFICATION_STATUS.FETCH_FAILED,
    },
    {
      name: "http error",
      account: { id: ADDRESS, home_domain: "example.com" },
      fetchFn: async () => response(404, "not found"),
      expected: VERIFICATION_STATUS.FETCH_FAILED,
    },
    {
      name: "redirect",
      account: { id: ADDRESS, home_domain: "example.com" },
      fetchFn: async () => response(301, ""),
      expected: VERIFICATION_STATUS.FETCH_FAILED,
    },
    {
      name: "unresolvable",
      account: { id: ADDRESS, home_domain: "example.com" },
      fetchFn: async () => response(200, ""),
      resolver: async () => ["127.0.0.1"],
      expected: VERIFICATION_STATUS.FETCH_FAILED,
    },
    {
      name: "account lookup error",
      accountError: new Error("horizon down"),
      expected: VERIFICATION_STATUS.FETCH_FAILED,
    },
  ];

  for (const item of cases) {
    const service = createVerificationService({
      fetchFn: item.fetchFn,
      resolveHost: item.resolver ?? publicResolver,
    });
    const horizon = {
      loadAccount: async () => {
        if (item.accountError) throw item.accountError;
        return item.account;
      },
    };
    const result = await service.verify({ address: ADDRESS, network: "TESTNET", horizon });
    assert.equal(result.status, item.expected, item.name);
  }

  const service = createVerificationService({ fetchFn: async () => response(200, ""), resolveHost: publicResolver });
  const contract = await service.verify({ address: CONTRACT, network: "TESTNET" });
  assert.equal(contract.status, VERIFICATION_STATUS.NOT_APPLICABLE);
  const unavailable = await service.verify({ address: ADDRESS, network: "TESTNET", horizon: {} });
  assert.equal(unavailable.status, VERIFICATION_STATUS.FETCH_FAILED);
  await assert.rejects(
    () => service.verify({ address: "bad", network: "TESTNET" }),
    /valid Stellar address/,
  );
});
