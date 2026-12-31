/**
 * Integration suite against a local Stellar ledger (Quickstart `--local`).
 *
 * Run it with `npm run test:integration` from the repository root, which
 * starts the ledger, builds the kitewell Wasm and sets the environment this
 * file reads. Nothing here talks to a public network.
 *
 * The suite drives the frontend's own modules: the Kitewell client and the
 * wallet flows in `src/freighter.js` sign through the wallet adapter boundary
 * with local keypairs, and the Express app is started against the same
 * ledger. Every test funds its own accounts and deploys its own contract.
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const options = vi.hoisted(() => ({
  horizon: process.env.KITEWELL_INTEGRATION_HORIZON,
  friendbot: process.env.KITEWELL_INTEGRATION_FRIENDBOT,
  rpc: process.env.KITEWELL_INTEGRATION_RPC,
  passphrase: process.env.KITEWELL_INTEGRATION_PASSPHRASE,
  wasm: process.env.KITEWELL_INTEGRATION_WASM,
}));

// The app refuses plain-HTTP Horizon and RPC servers. The local ledger only
// speaks HTTP, so inside this suite (and nowhere else) the SDK servers allow
// it for loopback URLs. Production code is not changed for this.
vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const actual = await importOriginal();
  const loopback = (url) => /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/.test(String(url));
  const allow = (url, opts = {}) => (loopback(url) ? { ...opts, allowHttp: true } : opts);
  class HorizonServer extends actual.Horizon.Server {
    constructor(url, opts) {
      super(url, allow(url, opts));
    }
  }
  class RpcServer extends actual.rpc.Server {
    constructor(url, opts) {
      super(url, allow(url, opts));
    }
  }
  return {
    ...actual,
    Horizon: { ...actual.Horizon, Server: HorizonServer },
    rpc: { ...actual.rpc, Server: RpcServer },
  };
});

const sdk = await import("@stellar/stellar-sdk");
const { createApp } = await import("../../backend/src/app.js");
const { configureLocalNetwork, getActiveNetwork, setActiveNetwork } = await import("../src/network.js");
const { setWalletAdapter } = await import("../src/walletAdapter.js");
const { createKitewellClient } = await import("../src/kitewellClient.js");
const wallet = await import("../src/freighter.js");

/** Keypairs of the accounts this run created, by public key. */
const signers = new Map();

/**
 * Wallet adapter for the suite: signs with the local keypair of the address
 * the app asked for, the way a wallet holding several accounts would.
 */
const keyringWallet = {
  id: "integration-keyring",
  name: "Integration keyring",
  async isAvailable() {
    return true;
  },
  async connect() {
    return null;
  },
  async getAddress() {
    return null;
  },
  async getNetwork() {
    return { network: "STANDALONE", networkPassphrase: options.passphrase };
  },
  async signTransaction(xdr, { address, networkPassphrase } = {}) {
    if (networkPassphrase !== options.passphrase) throw new Error("Wrong signer network");
    const keypair = signers.get(address);
    if (!keypair) throw new Error(`No local key for ${address}`);
    const transaction = sdk.TransactionBuilder.fromXDR(xdr, options.passphrase);
    transaction.sign(keypair);
    return transaction.toXDR();
  },
  async signAuthEntry() {
    throw new Error("Unexpected authorization entry request");
  },
  subscribe() {
    return () => {};
  },
};

let horizon;
let rpc;
const servers = [];

async function fundedAccount() {
  const keypair = sdk.Keypair.random();
  const address = keypair.publicKey();
  signers.set(address, keypair);
  const response = await fetch(`${options.friendbot}?addr=${address}`, { signal: AbortSignal.timeout(30_000) });
  expect(response.ok, `Friendbot refused ${address}`).toBe(true);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      await horizon.loadAccount(address);
      return address;
    } catch (error) {
      if (error.response?.status !== 404 || attempt === 39) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return address;
}

/** Deploy the built Wasm with `admin` as constructor argument; returns the contract id. */
function deployRegistry(admin) {
  const contractId = execFileSync("stellar", [
    "contract", "deploy",
    "--wasm", options.wasm,
    "--rpc-url", options.rpc,
    "--network-passphrase", options.passphrase,
    "--source-account", signers.get(admin).secret(),
    "--", "--admin", admin,
  ], { encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] }).trim().split("\n").at(-1);
  expect(sdk.StrKey.isValidContract(contractId), `deploy printed ${contractId}`).toBe(true);
  console.log(`Deployed kitewell registry ${contractId}`);
  return contractId;
}

function readClient(contractId) {
  const network = getActiveNetwork();
  return createKitewellClient({ contractId, rpcUrl: network.rpcUrl, networkPassphrase: network.passphrase });
}

async function confirmed(submission) {
  const result = await submission;
  expect(result.hash).toMatch(/^[0-9a-f]{64}$/);
  expect(result.confirmed).toBe(true);
  return result;
}

beforeAll(() => {
  if (options.passphrase !== sdk.Networks.STANDALONE || !options.wasm || !options.horizon) {
    throw new Error("Run this suite with `npm run test:integration` from the repository root.");
  }
  // The same configuration path the app reads: the active network and the wallet adapter.
  configureLocalNetwork({
    horizonUrl: options.horizon,
    rpcUrl: options.rpc,
    friendbotUrl: options.friendbot,
    passphrase: options.passphrase,
  });
  setActiveNetwork("LOCAL");
  setWalletAdapter(keyringWallet);
  horizon = new sdk.Horizon.Server(options.horizon);
  rpc = new sdk.rpc.Server(options.rpc);
});

afterAll(async () => {
  await Promise.all(servers.map(({ app, server }) => (async () => {
    await app.locals.closeStreams?.();
    await new Promise((resolve) => server.close(resolve));
  })()));
  signers.clear();
});

describe("local Stellar ledger integration", () => {
  it("deploys the built registry and drives it through the frontend contract flows", async () => {
    const [admin, successor, builder] = await Promise.all([fundedAccount(), fundedAccount(), fundedAccount()]);
    const contractId = deployRegistry(admin);
    const client = readClient(contractId);
    const firstLedger = (await rpc.getLatestLedger()).sequence;

    expect(await client.getAdmin()).toBe(admin);
    expect(await client.builderCount()).toBe(0);

    await confirmed(wallet.registerBuilderWithFreighter(builder, contractId, "Initial"));
    expect(await client.getBuilder(builder)).toBe("Initial");
    expect(await client.builderCount()).toBe(1);
    const listed = await wallet.listKitewellBuilders(contractId);
    expect(JSON.stringify(listed)).toContain(builder);

    await confirmed(wallet.renameBuilderWithFreighter(builder, contractId, "Renamed"));
    expect(await client.getBuilder(builder)).toBe("Renamed");

    expect(await wallet.readKitewellState(contractId, builder)).toMatchObject({
      builderCount: 1, builder: "Renamed", admin, archived: false,
    });

    // An admin transfer is queued behind the contract's delay (720 ledgers by
    // default), so within a test run it can be proposed but not completed.
    await confirmed(wallet.proposeAdminWithFreighter(admin, contractId, successor));
    const queued = await client.pendingActions(0, 10);
    expect(queued).toHaveLength(1);
    await expect(wallet.acceptAdminWithFreighter(successor, contractId))
      .rejects.toThrow(/no pending admin/i);
    await expect(wallet.executeActionWithFreighter(admin, contractId, queued[0].id))
      .rejects.toThrow();
    expect(await client.getAdmin()).toBe(admin);

    const ttl = await wallet.readContractInstanceTtl(contractId);
    expect(ttl.ledgersRemaining).toBeGreaterThan(0);
    await confirmed(wallet.extendContractTtlWithFreighter(admin, contractId, ttl.liveUntilLedgerSeq + 5_000));
    expect((await wallet.readContractInstanceTtl(contractId)).liveUntilLedgerSeq)
      .toBeGreaterThan(ttl.liveUntilLedgerSeq);

    await confirmed(wallet.unregisterBuilderWithFreighter(builder, contractId));
    expect(await client.getBuilder(builder)).toBeNull();
    expect(await client.builderCount()).toBe(0);

    // Pausing is immediate. Unpausing is queued behind the contract's delay,
    // so the registry stays paused and the request shows up as pending.
    await confirmed(wallet.setPausedWithFreighter(admin, contractId, true));
    expect(await wallet.readPausedState(contractId)).toBe(true);
    await expect(wallet.registerBuilderWithFreighter(builder, contractId, "While paused"))
      .rejects.toThrow(/paused/i);
    await confirmed(wallet.setPausedWithFreighter(admin, contractId, false));
    expect(await wallet.readPausedState(contractId)).toBe(true);
    expect(await client.pendingActions(0, 10)).toHaveLength(2);

    const { events } = await wallet.readKitewellEvents(contractId, { startLedger: firstLedger });
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "register", caller: builder, name: "Initial", isNew: true }),
      expect.objectContaining({ type: "paused", paused: true }),
    ]));
  });

  it("submits payments, trustlines, offers, claimable balances and fee bumps built by the frontend", async () => {
    const [issuer, payer, receiver] = await Promise.all([fundedAccount(), fundedAccount(), fundedAccount()]);
    const asset = new sdk.Asset("KWTEST", issuer);

    await wallet.changeTrustWithFreighter(payer, asset.code, issuer, "10000");
    await wallet.sendPaymentWithFreighter(issuer, payer, "20", { isNative: false, code: asset.code, issuer }, "none");
    expect((await horizon.loadAccount(payer)).balances).toEqual(expect.arrayContaining([
      expect.objectContaining({ asset_code: asset.code, asset_issuer: issuer, balance: "20.0000000" }),
    ]));

    const offer = new sdk.TransactionBuilder(await horizon.loadAccount(payer), {
      fee: sdk.BASE_FEE,
      networkPassphrase: options.passphrase,
    }).addOperation(sdk.Operation.manageSellOffer({
      selling: asset, buying: sdk.Asset.native(), amount: "3", price: "2", offerId: "0",
    })).setTimeout(60).build();
    offer.sign(signers.get(payer));
    await horizon.submitTransaction(offer);
    const offers = await horizon.offers().forAccount(payer).call();
    expect(offers.records).toHaveLength(1);
    const repriced = await wallet.changeOfferPriceWithFreighter(payer, offers.records[0], "3");
    expect(repriced.hash).toBeTruthy();
    expect((await horizon.offers().forAccount(payer).call()).records[0].price).toBe("3.0000000");

    const created = await wallet.createClaimableBalanceWithFreighter({
      publicKey: payer, claimant: receiver, amount: "1", asset: { isNative: true },
    });
    expect(created.hash).toBeTruthy();
    const balances = await horizon.claimableBalances().claimant(receiver).call();
    expect(balances.records).toHaveLength(1);
    const claimed = await wallet.claimClaimableBalanceWithFreighter(receiver, balances.records[0].id);
    expect(claimed.hash).toBeTruthy();
    expect((await horizon.claimableBalances().claimant(receiver).call()).records).toHaveLength(0);

    const paymentXdr = await wallet.buildPaymentEnvelope(payer, receiver, "2", null, "text", "local");
    const inner = sdk.TransactionBuilder.fromXDR(paymentXdr, options.passphrase);
    inner.sign(signers.get(payer));
    const bumped = await wallet.feeBumpInnerEnvelopeWithFreighter(receiver, inner.toXDR(), "200");
    expect(bumped.hash).toBeTruthy();
    const record = await horizon.transactions().transaction(bumped.hash).call();
    expect(record.successful).toBe(true);
    expect(record.fee_account).toBe(receiver);
  });

  it("serves registry, account and payment data from the ledger through the Express API", async () => {
    const [admin, payer, receiver] = await Promise.all([fundedAccount(), fundedAccount(), fundedAccount()]);
    const contractId = deployRegistry(admin);
    await confirmed(wallet.registerBuilderWithFreighter(payer, contractId, "API builder"));
    const payment = await wallet.sendPaymentWithFreighter(payer, receiver, "4", null, "text", "api-test");
    expect(payment.hash).toBeTruthy();

    // The backend has no local preset and refuses plain HTTP, so it keeps its
    // default configuration and receives clients for the local ledger through
    // the same options its unit tests use.
    const app = createApp({
      horizon,
      rpc,
      env: { KITEWELL_CONTRACT_ID: contractId, STORE_DRIVER: "memory", LOG_LEVEL: "silent" },
    });
    const server = createServer(app);
    servers.push({ app, server });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const api = `http://127.0.0.1:${server.address().port}`;
    const get = async (path) => {
      const response = await fetch(api + path);
      const body = await response.json();
      expect(response.status, `${path} -> ${JSON.stringify(body)}`).toBe(200);
      return body;
    };

    expect(await get("/api/network")).toMatchObject({ contract: { kitewell: contractId } });
    expect(await get("/api/registry")).toMatchObject({ admin, builderCount: 1, paused: false });
    expect(JSON.stringify(await get("/api/registry/builders"))).toContain(payer);
    expect(await get(`/api/registry/builders/${payer}`)).toMatchObject({ address: payer, name: "API builder" });
    expect(await get(`/api/account/${receiver}`)).toMatchObject({ id: receiver });
    expect((await get(`/api/payments/${receiver}`)).records).toEqual(expect.arrayContaining([
      expect.objectContaining({
        transaction_hash: payment.hash, from: payer, to: receiver, amount: "4.0000000", asset_code: "XLM",
      }),
    ]));
  });
});
