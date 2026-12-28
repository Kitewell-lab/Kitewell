import { describe, expect, it, vi } from "vitest";
import * as StellarSdk from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { authenticateWebAuthSession } from "./sep10WebAuth.js";
import {
  formatAnchorError,
  listEnabledTransferAssets,
  listenForInteractiveCompletion,
  loadAnchorConfiguration,
  openInteractivePopup,
  prepareWithdrawalPayment,
  startInteractiveTransfer,
  validateInteractiveUrl,
} from "./sep24Transfer.js";

const PASSPHRASE = StellarSdk.Networks.TESTNET;
const SERVER = StellarSdk.Keypair.random();
const CLIENT = StellarSdk.Keypair.random();
const ISSUER = StellarSdk.Keypair.random();
const ANCHOR_ACCOUNT = StellarSdk.Keypair.random();
const NOW_MS = 1_700_000_000_000;
const EXP_SECONDS = Math.floor(NOW_MS / 1000) + 900;

function makeJwt(payload) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode(payload)}.${encode("signature-bytes")}`;
}

function makeChallengeXdr() {
  const tx = new StellarSdk.TransactionBuilder(
    new StellarSdk.Account(SERVER.publicKey(), "1"),
    { fee: StellarSdk.BASE_FEE, networkPassphrase: PASSPHRASE }
  )
    .addOperation(
      StellarSdk.Operation.manageData({
        name: "anchor.example.org auth",
        value: "nonce-123",
        source: CLIENT.publicKey(),
      })
    )
    .setTimebounds(0, EXP_SECONDS)
    .build();
  tx.sign(SERVER);
  return tx.toXDR();
}

async function createSession(token = makeJwt({ sub: CLIENT.publicKey(), exp: EXP_SECONDS })) {
  const challenge = makeChallengeXdr();
  const fetchFn = vi.fn(async (_url, init = {}) => {
    if ((init.method || "GET") === "GET") {
      return { ok: true, status: 200, text: async () => JSON.stringify({ challenge }) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ token }) };
  });
  return authenticateWebAuthSession({
    endpoint: "https://anchor.example.org/auth",
    account: CLIENT.publicKey(),
    serverAccount: SERVER.publicKey(),
    homeDomains: ["anchor.example.org"],
    sign: async (xdr) => {
      const tx = new StellarSdk.Transaction(xdr, PASSPHRASE);
      tx.sign(CLIENT);
      return tx.toXDR();
    },
    fetchFn,
    networkPassphrase: PASSPHRASE,
    nowMs: NOW_MS,
  });
}

describe("authenticateWebAuthSession", () => {
  it("keeps the token in memory only and refuses use after expiry or clear", async () => {
    const token = makeJwt({ sub: CLIENT.publicKey(), exp: EXP_SECONDS });
    const session = await createSession(token);

    expect(JSON.stringify(session)).not.toContain(token);
    expect(session.isExpired(NOW_MS)).toBe(false);
    expect(session.remainingMs(NOW_MS)).toBe(900_000);
    expect(session.getAuthorizationHeader(NOW_MS)).toBe(`Bearer ${token}`);

    expect(session.isExpired(EXP_SECONDS * 1000)).toBe(true);
    expect(() => session.getAuthorizationHeader(EXP_SECONDS * 1000)).toThrow(/expired/i);

    const fresh = await createSession(token);
    fresh.clear();
    expect(fresh.isExpired(NOW_MS)).toBe(true);
    expect(fresh.remainingMs(NOW_MS)).toBe(0);
    expect(() => fresh.getAuthorizationHeader(NOW_MS)).toThrow(/cleared/i);
  });
});

describe("loadAnchorConfiguration and listEnabledTransferAssets", () => {
  const tomlBody = [
    `NETWORK_PASSPHRASE = "${PASSPHRASE}"`,
    `SIGNING_KEY = "${SERVER.publicKey()}"`,
    'WEB_AUTH_ENDPOINT = "https://auth.anchor.example.org/sep10"',
    'TRANSFER_SERVER_SEP0024 = "https://sep24.anchor.example.org"',
    'KYC_SERVER = "https://kyc.anchor.example.org"',
    "",
    "[DOCUMENTATION]",
    'ORG_NAME = "Example Anchor"',
    'ORG_URL = "https://anchor.example.org"',
    "",
    "[[CURRENCIES]]",
    'code = "USDC"',
    `issuer = "${ISSUER.publicKey()}"`,
  ].join("\n");

  const infoPayload = {
    deposit: {
      USDC: { enabled: true, min_amount: 1, max_amount: 5000, fee_fixed: 0.5 },
      DISABLED: { enabled: false },
      native: { enabled: true, min_amount: 10 },
    },
    withdraw: {
      USDC: { enabled: true, min_amount: 5, max_amount: 2000, fee_percent: 1 },
    },
  };

  it("loads stellar.toml, /info, declared origins, and detects network match or mismatch", async () => {
    const fetchFn = vi.fn(async (url) => {
      if (url.endsWith("/.well-known/stellar.toml")) {
        return { ok: true, status: 200, url, text: async () => tomlBody };
      }
      if (url === "https://sep24.anchor.example.org/info") {
        return { ok: true, status: 200, text: async () => JSON.stringify(infoPayload) };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const config = await loadAnchorConfiguration({
      domainOrIssuer: "anchor.example.org",
      networkPassphrase: PASSPHRASE,
      fetchFn,
    });

    expect(config.networkMismatch).toBe(false);
    expect(config.transferServerUrl).toBe("https://sep24.anchor.example.org");
    expect(config.signingKey).toBe(SERVER.publicKey());
    expect(config.declaredOrigins).toContain("https://anchor.example.org");
    expect(config.declaredOrigins).toContain("https://sep24.anchor.example.org");
    expect(config.declaredOrigins).toContain("https://kyc.anchor.example.org");

    const mismatch = await loadAnchorConfiguration({
      domainOrIssuer: "anchor.example.org",
      networkPassphrase: StellarSdk.Networks.FUTURENET,
      fetchFn,
    });
    expect(mismatch.networkMismatch).toBe(true);

    const assetsWithoutTrust = listEnabledTransferAssets(config.info, config.currencies, []);
    expect(assetsWithoutTrust.map((a) => a.code)).toEqual(["USDC", "XLM"]);
    expect(assetsWithoutTrust[0].hasTrustline).toBe(false);
    expect(assetsWithoutTrust[1].hasTrustline).toBe(true);

    const assetsWithTrust = listEnabledTransferAssets(config.info, config.currencies, [
      { code: "USDC", issuer: ISSUER.publicKey(), isNative: false, balance: "42.0" },
    ]);
    expect(assetsWithTrust[0].hasTrustline).toBe(true);
    expect(assetsWithTrust[0].balance).toBe("42.0");
  });

  it("surfaces plain-language info errors when /info fails", async () => {
    const fetchFn = vi.fn(async (url) => {
      if (url.endsWith("/.well-known/stellar.toml")) {
        return { ok: true, status: 200, url, text: async () => tomlBody };
      }
      return {
        ok: false,
        status: 503,
        text: async () => JSON.stringify({ error: "Maintenance window" }),
      };
    });

    const config = await loadAnchorConfiguration({
      domainOrIssuer: "anchor.example.org",
      networkPassphrase: PASSPHRASE,
      fetchFn,
    });
    expect(config.info).toBeNull();
    expect(config.infoError).toContain("503");
    expect(config.infoError).toContain("Maintenance window");
  });
});

describe("validateInteractiveUrl and openInteractivePopup", () => {
  const context = {
    transferServerUrl: "https://sep24.anchor.example.org/v1",
    anchorDomain: "anchor.example.org",
    declaredOrigins: ["https://kyc.anchor.example.org"],
  };

  it("accepts HTTPS URLs matching transfer server or anchor declared origins", () => {
    expect(
      validateInteractiveUrl("https://sep24.anchor.example.org/interactive?id=1", context)
    ).toEqual({
      url: "https://sep24.anchor.example.org/interactive?id=1",
      origin: "https://sep24.anchor.example.org",
    });
    expect(
      validateInteractiveUrl("https://kyc.anchor.example.org/flow", context).origin
    ).toBe("https://kyc.anchor.example.org");
  });

  it("rejects non-HTTPS, credentialed, and untrusted origins", () => {
    expect(() =>
      validateInteractiveUrl("http://sep24.anchor.example.org/interactive", context)
    ).toThrow(/https/i);
    expect(() =>
      validateInteractiveUrl("https://user:pass@sep24.anchor.example.org/interactive", context)
    ).toThrow(/credentials/i);
    expect(() =>
      validateInteractiveUrl("https://evil.example.net/phish", context)
    ).toThrow(/does not match/i);
  });

  it("reports popup-blocked cleanly when window.open returns null", () => {
    const blocked = openInteractivePopup({
      url: "https://sep24.anchor.example.org/interactive",
      origin: "https://sep24.anchor.example.org",
      openWindow: () => null,
    });
    expect(blocked.blocked).toBe(true);
    expect(blocked.opened).toBe(false);

    const opened = openInteractivePopup({
      url: "https://sep24.anchor.example.org/interactive",
      origin: "https://sep24.anchor.example.org",
      openWindow: () => ({ closed: false }),
    });
    expect(opened.opened).toBe(true);
    expect(opened.blocked).toBe(false);
  });
});

describe("startInteractiveTransfer", () => {
  it("starts deposit and withdraw with Authorization Bearer header and returns validated URL", async () => {
    const token = makeJwt({ sub: CLIENT.publicKey(), exp: EXP_SECONDS });
    const session = await createSession(token);
    const calls = [];
    const fetchFn = vi.fn(async (url, init) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            type: "interactive_customer_info_needed",
            id: "tx-836-1",
            url: "https://sep24.anchor.example.org/kyc?transaction_id=tx-836-1",
          }),
      };
    });

    const result = await startInteractiveTransfer({
      transferServerUrl: "https://sep24.anchor.example.org",
      kind: "deposit",
      assetCode: "USDC",
      assetIssuer: ISSUER.publicKey(),
      account: CLIENT.publicKey(),
      session,
      anchorDomain: "anchor.example.org",
      fetchFn,
      nowMs: NOW_MS,
    });

    expect(result).toEqual({
      id: "tx-836-1",
      url: "https://sep24.anchor.example.org/kyc?transaction_id=tx-836-1",
      origin: "https://sep24.anchor.example.org",
      type: "interactive_customer_info_needed",
      kind: "deposit",
      assetCode: "USDC",
    });
    expect(calls[0].url).toBe("https://sep24.anchor.example.org/transactions/deposit/interactive");
    expect(calls[0].init.headers.Authorization).toBe(`Bearer ${token}`);
    expect(JSON.parse(calls[0].init.body)).toMatchObject({
      asset_code: "USDC",
      asset_issuer: ISSUER.publicKey(),
      account: CLIENT.publicKey(),
    });
  });

  it("rejects an untrusted interactive URL origin returned by the anchor", async () => {
    const session = await createSession();
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          type: "interactive_customer_info_needed",
          id: "tx-bad",
          url: "https://phishing.example.com/steal",
        }),
    }));

    await expect(
      startInteractiveTransfer({
        transferServerUrl: "https://sep24.anchor.example.org",
        kind: "withdraw",
        assetCode: "USDC",
        account: CLIENT.publicKey(),
        session,
        anchorDomain: "anchor.example.org",
        fetchFn,
        nowMs: NOW_MS,
      })
    ).rejects.toThrow(/does not match/);
  });

  it("rejects an expired token mid-flow before hitting the anchor", async () => {
    const session = await createSession();
    const fetchFn = vi.fn();

    await expect(
      startInteractiveTransfer({
        transferServerUrl: "https://sep24.anchor.example.org",
        kind: "deposit",
        assetCode: "USDC",
        account: CLIENT.publicKey(),
        session,
        fetchFn,
        nowMs: EXP_SECONDS * 1000 + 1000,
      })
    ).rejects.toThrow(/expired/i);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("clears session on 401 and surfaces plain-language anchor errors on 400/500", async () => {
    const session = await createSession();
    const fetch401 = vi.fn(async () => ({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error: "JWT signature expired" }),
    }));
    await expect(
      startInteractiveTransfer({
        transferServerUrl: "https://sep24.anchor.example.org",
        kind: "deposit",
        assetCode: "USDC",
        account: CLIENT.publicKey(),
        session,
        fetchFn: fetch401,
        nowMs: NOW_MS,
      })
    ).rejects.toMatchObject({ code: "WEB_AUTH_EXPIRED", status: 401 });
    expect(session.isExpired(NOW_MS)).toBe(true);

    const session2 = await createSession();
    const fetch400 = vi.fn(async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: "amount below minimum" }),
    }));
    await expect(
      startInteractiveTransfer({
        transferServerUrl: "https://sep24.anchor.example.org",
        kind: "withdraw",
        assetCode: "USDC",
        account: CLIENT.publicKey(),
        session: session2,
        fetchFn: fetch400,
        nowMs: NOW_MS,
      })
    ).rejects.toThrow("Anchor rejected the request (400): amount below minimum");
  });

  it("refuses when anchor network differs from Lab network", async () => {
    const session = await createSession();
    await expect(
      startInteractiveTransfer({
        transferServerUrl: "https://sep24.anchor.example.org",
        kind: "deposit",
        assetCode: "USDC",
        account: CLIENT.publicKey(),
        session,
        networkMismatch: true,
        nowMs: NOW_MS,
      })
    ).rejects.toThrow(/different Stellar network/i);
  });

  it("refuses a session bound to a different transfer server URL", async () => {
    const session = {
      ...(await createSession()),
      transferServerUrl: "https://sep24.anchor.example.org",
    };
    const fetchFn = vi.fn();

    await expect(
      startInteractiveTransfer({
        transferServerUrl: "https://other.example",
        kind: "deposit",
        assetCode: "USDC",
        account: CLIENT.publicKey(),
        session,
        fetchFn,
        nowMs: NOW_MS,
      })
    ).rejects.toMatchObject({ code: "WEB_AUTH_REQUIRED" });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("listenForInteractiveCompletion and prepareWithdrawalPayment", () => {
  it("accepts postMessage only from the validated origin and matching transaction id", () => {
    const listeners = new Map();
    const fakeWindow = {
      addEventListener: (type, fn) => listeners.set(type, fn),
      removeEventListener: (type) => listeners.delete(type),
    };
    const received = [];
    const dispose = listenForInteractiveCompletion({
      expectedOrigin: "https://sep24.anchor.example.org",
      expectedId: "tx-1",
      targetWindow: fakeWindow,
      onComplete: (tx) => received.push(tx),
    });

    const handler = listeners.get("message");
    handler({ origin: "https://evil.example", data: { transaction: { id: "tx-1", status: "completed" } } });
    handler({ origin: "https://sep24.anchor.example.org", data: { transaction: { id: "tx-other", status: "completed" } } });
    handler({
      origin: "https://sep24.anchor.example.org",
      data: {
        transaction: {
          id: "tx-1",
          status: "pending_user_transfer_start",
          withdraw_anchor_account: ANCHOR_ACCOUNT.publicKey(),
          withdraw_memo: "123456",
          withdraw_memo_type: "id",
          amount_in: "25.0",
        },
      },
    });

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      id: "tx-1",
      rawStatus: "pending_user_transfer_start",
      withdrawAnchorAccount: ANCHOR_ACCOUNT.publicKey(),
      withdrawMemo: "123456",
      withdrawMemoType: "id",
      amountIn: "25.0",
    });

    dispose();
    expect(listeners.size).toBe(0);
  });

  it("prepares withdrawal payment with text, id, and base64 hash memos and checks trustlines", () => {
    const balances = [
      { code: "USDC", issuer: ISSUER.publicKey(), key: `USDC:${ISSUER.publicKey()}`, isNative: false, balance: "100" },
    ];
    const hashBytes = Buffer.alloc(32, 0xab);
    const hashDraft = prepareWithdrawalPayment(
      {
        assetCode: "USDC",
        assetIssuer: ISSUER.publicKey(),
        withdrawAnchorAccount: ANCHOR_ACCOUNT.publicKey(),
        withdrawMemo: hashBytes.toString("base64"),
        withdrawMemoType: "hash",
        amountIn: "15.5",
      },
      { balances }
    );
    expect(hashDraft).toEqual({
      destination: ANCHOR_ACCOUNT.publicKey(),
      amount: "15.5",
      assetKey: `USDC:${ISSUER.publicKey()}`,
      memo: "ab".repeat(32),
      memoType: "hash",
      hasTrustline: true,
      missingTrustlineMessage: null,
    });

    const missingTrust = prepareWithdrawalPayment(
      {
        assetCode: "EURC",
        assetIssuer: ISSUER.publicKey(),
        withdrawAnchorAccount: ANCHOR_ACCOUNT.publicKey(),
        withdrawMemo: "ref-99",
        withdrawMemoType: "text",
      },
      { balances }
    );
    expect(missingTrust.hasTrustline).toBe(false);
    expect(missingTrust.missingTrustlineMessage).toMatch(/trustline/i);
  });

  it("redacts token-like fragments in anchor error text", () => {
    const jwt = makeJwt({ sub: CLIENT.publicKey(), exp: EXP_SECONDS });
    const msg = formatAnchorError(400, `Rejected token ${jwt}`);
    expect(msg).not.toContain(jwt);
    expect(msg).toContain("[redacted]");
  });
});
