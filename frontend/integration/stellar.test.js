import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import * as sdk from "@stellar/stellar-sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../backend/src/app.js";
import { configureLocalNetwork, setActiveNetwork } from "../src/network.js";
import { createKitewellClient } from "../src/kitewellClient.js";
import * as wallet from "../src/freighter.js";

const options = vi.hoisted(() => ({
  horizon: process.env.KITEWELL_INTEGRATION_HORIZON,
  friendbot: process.env.KITEWELL_INTEGRATION_FRIENDBOT,
  rpc: process.env.KITEWELL_INTEGRATION_RPC,
  passphrase: process.env.KITEWELL_INTEGRATION_PASSPHRASE,
  wasm: process.env.KITEWELL_INTEGRATION_WASM,
  signers: new Map(),
}));

vi.mock("@stellar/freighter-api", () => ({
  isConnected: async () => ({ isConnected: true }),
  getNetwork: async () => ({ network: "CUSTOM", networkPassphrase: options.passphrase }),
  getNetworkDetails: async () => ({ network: "CUSTOM", networkPassphrase: options.passphrase }),
  setAllowed: async () => ({ isAllowed: true }),
  getAddress: async () => ({ address: null }),
  signAuthEntry: async () => { throw new Error("Unexpected Freighter auth entry request"); },
  signTransaction: async (xdr, { address, networkPassphrase }) => {
    if (networkPassphrase !== options.passphrase) throw new Error("Wrong signer network");
    return { signedTxXdr: sign(address, xdr).toXDR() };
  },
}));

function sign(address, envelope) {
  const keypair = options.signers.get(address);
  if (!keypair) throw new Error("Unknown ephemeral test signer");
  const transaction = sdk.TransactionBuilder.fromXDR(envelope, options.passphrase);
  transaction.sign(keypair);
  return transaction;
}

let horizon;
let rpc;
let api;
let server;
let contractId;

async function fundedAccount() {
  const keypair = sdk.Keypair.random();
  const address = keypair.publicKey();
  options.signers.set(address, keypair);
  const response = await fetch(`${options.friendbot}?addr=${address}`, { signal: AbortSignal.timeout(20_000) });
  expect(response.ok, await response.text()).toBe(true);
  for (let attempt = 0; attempt < 25; attempt += 1) {
    try {
      await horizon.loadAccount(address);
      return address;
    } catch (error) {
      if (error.response?.status !== 404 || attempt === 24) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
}

async function get(path) {
  const response = await fetch(api + path);
  expect(response.status, path).toBe(200);
  return response.json();
}

beforeAll(() => {
  if (options.passphrase !== sdk.Networks.STANDALONE || !options.wasm) {
    throw new Error("Run this suite with npm run test:integration from the repository root.");
  }
  configureLocalNetwork({ horizonUrl: options.horizon, rpcUrl: options.rpc, friendbotUrl: options.friendbot });
  setActiveNetwork("LOCAL");
  horizon = new sdk.Horizon.Server(options.horizon, { allowHttp: true });
  rpc = new sdk.rpc.Server(options.rpc, { allowHttp: true });
});

afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  options.signers.clear();
});

describe.sequential("local Stellar ledger integration", () => {
  it("deploys the built registry and drives the frontend contract client, event tail, and TTL", async () => {
    const admin = await fundedAccount();
    const successor = await fundedAccount();
    const builder = await fundedAccount();
    contractId = execFileSync("stellar", [
      "contract", "deploy", "--wasm", options.wasm, "--optimize=false",
      "--rpc-url", options.rpc, "--network-passphrase", options.passphrase,
    ], {
      encoding: "utf8",
      env: { ...process.env, STELLAR_ACCOUNT: options.signers.get(admin).secret() },
      timeout: 60_000,
    }).trim();
    expect(sdk.StrKey.isValidContract(contractId)).toBe(true);
    console.log(`Registry ${contractId}`);

    const client = createKitewellClient({ contractId, networkPassphrase: options.passphrase, server: rpc });
    const signedBy = (address) => async (xdr) => sign(address, xdr);
    const verify = async (submission) => expect((await submission).confirmed).toBe(true);
    await verify(client.init(admin, signedBy(admin)));
    const first = (await rpc.getLatestLedger()).sequence;
    await verify(client.register(builder, "Initial", signedBy(builder)));
    expect(await client.listBuilders(0, 10)).toContain(builder);
    await verify(client.rename(builder, "Renamed", signedBy(builder)));
    expect(await client.getBuilder(builder)).toBe("Renamed");
    await verify(client.setPaused(admin, true, signedBy(admin)));
    expect(await client.paused()).toBe(true);
    await verify(client.setPaused(admin, false, signedBy(admin)));
    await verify(client.proposeAdmin(admin, successor, signedBy(admin)));
    expect(await client.getPendingAdmin()).toBe(successor);
    await verify(client.acceptAdmin(successor, signedBy(successor)));
    expect(await client.getAdmin()).toBe(successor);
    expect(await client.getPendingAdmin()).toBeNull();

    const events = await wallet.readKitewellEvents(contractId, { startLedger: first });
    expect(events.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "register", caller: builder, name: "Initial", isNew: true }),
      expect.objectContaining({ type: "paused", paused: true }),
      expect.objectContaining({ type: "paused", paused: false }),
    ]));
    const ttl = await wallet.readContractInstanceTtl(contractId);
    expect(ttl.ledgersRemaining).toBeGreaterThan(0);
    await verify(wallet.extendContractTtlWithFreighter(admin, contractId, ttl.liveUntilLedgerSeq + 5_000));
    expect((await wallet.readContractInstanceTtl(contractId)).liveUntilLedgerSeq).toBeGreaterThan(ttl.liveUntilLedgerSeq);

    await verify(client.unregister(builder, signedBy(builder)));
    expect(await client.listBuilders(0, 10)).not.toContain(builder);
  });

  it("submits classic frontend payments, trustlines, offers, claimable balances and fee bumps to Horizon", async () => {
    const issuer = await fundedAccount();
    const payer = await fundedAccount();
    const receiver = await fundedAccount();
    const asset = new sdk.Asset("KWTEST", issuer);
    const submit = async (address, source) => horizon.submitTransaction(sign(address, source.toXDR()));
    const build = async (address, op) => new sdk.TransactionBuilder(await horizon.loadAccount(address), {
      fee: sdk.BASE_FEE, networkPassphrase: options.passphrase,
    }).addOperation(op).setTimeout(60).build();

    const trust = await wallet.buildComposedTransaction(await horizon.loadAccount(payer), [
      { type: "changeTrust", code: asset.code, issuer, limit: "10000" },
    ]);
    await submit(payer, trust);
    const credit = await wallet.buildPaymentEnvelope(issuer, payer, "20", { isNative: false, code: asset.code, issuer }, "none");
    await horizon.submitTransaction(sign(issuer, credit));
    expect((await horizon.loadAccount(payer)).balances).toEqual(expect.arrayContaining([
      expect.objectContaining({ asset_code: asset.code, balance: "20.0000000" }),
    ]));

    const created = await submit(payer, await build(payer, sdk.Operation.manageSellOffer({
      selling: asset, buying: sdk.Asset.native(), amount: "3", price: "2", offerId: "0",
    })));
    expect(created.hash).toBeTruthy();
    const offers = await horizon.offers().forAccount(payer).call();
    const repriced = await wallet.changeOfferPriceWithFreighter(payer, offers.records[0], "3");
    expect(repriced.hash).toBeTruthy();
    expect((await horizon.offers().offer(offers.records[0].id).call()).price).toBe("3.0000000");

    const claimable = await wallet.createClaimableBalanceWithFreighter({
      publicKey: payer, claimant: receiver, amount: "1", asset: { isNative: true },
    });
    expect(claimable.hash).toBeTruthy();
    const balances = await horizon.claimableBalances().claimant(receiver).call();
    expect(balances.records).toHaveLength(1);
    const claim = await wallet.claimClaimableBalanceWithFreighter(receiver, balances.records[0].id);
    expect(claim.hash).toBeTruthy();

    const payment = await wallet.buildPaymentEnvelope(payer, receiver, "2", null, "text", "local");
    const result = await wallet.feeBumpInnerEnvelopeWithFreighter(receiver, sign(payer, payment).toXDR(), "200");
    expect(result.hash).toBeTruthy();
    expect((await horizon.transactions().transaction(result.hash).call()).successful).toBe(true);
  });

  it("serves real registry, account and payment data through the Express API", async () => {
    const admin = await fundedAccount();
    const payer = await fundedAccount();
    const receiver = await fundedAccount();
    const ownContractId = execFileSync("stellar", [
      "contract", "deploy", "--wasm", options.wasm, "--optimize=false",
      "--rpc-url", options.rpc, "--network-passphrase", options.passphrase,
    ], {
      encoding: "utf8", timeout: 60_000,
      env: { ...process.env, STELLAR_ACCOUNT: options.signers.get(admin).secret() },
    }).trim();
    const client = createKitewellClient({ contractId: ownContractId, networkPassphrase: options.passphrase, server: rpc });
    await client.init(admin, async (xdr) => sign(admin, xdr));
    await client.register(payer, "API builder", async (xdr) => sign(payer, xdr));
    const paymentXdr = await wallet.buildPaymentEnvelope(payer, receiver, "4", null, "text", "api-test");
    const payment = await horizon.submitTransaction(sign(payer, paymentXdr));

    server = createServer(createApp({ env: {
      NETWORK: "LOCAL", KITEWELL_CONTRACT_ID: ownContractId,
      HORIZON_URL: options.horizon, SOROBAN_RPC_URL: options.rpc, FRIENDBOT_URL: options.friendbot,
    } }));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    api = `http://127.0.0.1:${server.address().port}`;
    expect(await get("/api/network")).toMatchObject({ network: "LOCAL", contract: { kitewell: ownContractId } });
    expect(await get("/api/registry")).toMatchObject({ admin, builderCount: 1, paused: false });
    expect(await get("/api/registry/builders")).toMatchObject({ rows: [{ address: payer, name: "API builder" }] });
    expect(await get(`/api/registry/builders/${payer}`)).toEqual({ address: payer, name: "API builder" });
    expect(await get(`/api/account/${receiver}`)).toMatchObject({ id: receiver });
    expect((await get(`/api/payments/${receiver}`)).records).toEqual(expect.arrayContaining([
      expect.objectContaining({ transaction_hash: payment.hash, amount: "4.0000000", memo: "api-test" }),
    ]));
  });
});
