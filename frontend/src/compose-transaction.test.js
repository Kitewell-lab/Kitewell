import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * CI-friendly tests for the multi-operation composer helpers.
 * Freighter and Horizon are mocked; the real SDK builds the operations.
 */

const { loadAccountMock, submitTransactionMock, signTransactionMock } =
  vi.hoisted(() => ({
    loadAccountMock: vi.fn(),
    submitTransactionMock: vi.fn(),
    signTransactionMock: vi.fn(),
  }));

const freighterApi = {
  isConnected: vi.fn(),
  setAllowed: vi.fn(),
  getAddress: vi.fn(),
  getNetwork: vi.fn(async () => {
    const { getActiveNetwork } = await import("./network");
    const active = getActiveNetwork();
    return { network: active.id, networkPassphrase: active.passphrase };
  }),
  signTransaction: signTransactionMock,
};
const { installWalletStub } = await import("./walletTestUtils");
installWalletStub(freighterApi);

vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    Horizon: {
      ...actual.Horizon,
      Server: vi.fn(function () {
        return {
          loadAccount: loadAccountMock,
          ledgers: () => ({
            order: () => ({ limit: () => ({ call: async () => ({ records: [{ base_reserve_in_stroops: "5000000" }] }) }) }),
          }),
          submitTransaction: submitTransactionMock,
        };
      }),
    },
  };
});

const StellarSdk = await import("@stellar/stellar-sdk");
const {
  MAX_COMPOSED_OPERATIONS,
  buildComposedOperation,
  buildComposedTransaction,
  buildComposedEnvelope,
  buildSep7TransactionUri,
  deriveRequiredSigners,
  exportCompositionJson,
  importCompositionJson,
  importOperationsFromXdr,
  validateCompositionStructure,
  getFailedOperationIndex,
  submitComposedOperations,
} = await import("./freighter");
const { setActiveNetwork } = await import("./network");

const SOURCE = StellarSdk.Keypair.random().publicKey();
const DESTINATION = StellarSdk.Keypair.random().publicKey();
const ISSUER = StellarSdk.Keypair.random().publicKey();

const paymentEntry = {
  type: "payment",
  destination: DESTINATION,
  amount: "10",
  asset: { isNative: true },
};

const trustEntry = {
  type: "changeTrust",
  code: "usdc",
  issuer: ISSUER,
  limit: "1000",
};

const dataEntry = {
  type: "manageData",
  name: "invoice",
  value: "42",
};

beforeEach(() => {
  setActiveNetwork("TESTNET");
  vi.clearAllMocks();
  loadAccountMock.mockImplementation(async id => Object.assign(new StellarSdk.Account(id, "1"), {
    balances: [{ asset_type: "native", balance: "2000" }],
    subentry_count: 0,
  }));
  submitTransactionMock.mockResolvedValue({ hash: "composedhash", ledger: 12 });
  signTransactionMock.mockImplementation(async (xdr) => ({ signedTxXdr: xdr }));
});

afterEach(() => {
  setActiveNetwork("TESTNET");
});

describe("buildComposedTransaction", () => {
  it("builds a two-operation transaction in the order the user added", () => {
    const transaction = buildComposedTransaction(
      new StellarSdk.Account(SOURCE, "1"),
      [paymentEntry, trustEntry]
    );

    expect(transaction.operations).toHaveLength(2);
    expect(transaction.operations.map((op) => op.type)).toEqual([
      "payment",
      "changeTrust",
    ]);

    const [payment, trust] = transaction.operations;
    expect(payment.destination).toBe(DESTINATION);
    expect(payment.amount).toBe("10.0000000");
    expect(payment.asset.isNative()).toBe(true);
    expect(trust.line.getCode()).toBe("USDC");
    expect(trust.line.getIssuer()).toBe(ISSUER);
    expect(trust.limit).toBe("1000.0000000");
  });

  it("keeps the caller's ordering, including a later payment", () => {
    const transaction = buildComposedTransaction(
      new StellarSdk.Account(SOURCE, "1"),
      [trustEntry, dataEntry, paymentEntry]
    );

    expect(transaction.operations.map((op) => op.type)).toEqual([
      "changeTrust",
      "manageData",
      "payment",
    ]);
  });

  it("builds a manageData operation from a composer row", () => {
    const transaction = buildComposedTransaction(
      new StellarSdk.Account(SOURCE, "1"),
      [dataEntry]
    );

    const operation = transaction.operations[0];
    expect(operation.type).toBe("manageData");
    expect(operation.name).toBe("invoice");
    expect(operation.value.toString()).toBe("42");
  });

  it("rejects an invalid row before building", () => {
    expect(() =>
      buildComposedOperation({ ...paymentEntry, destination: "not-a-key" })
    ).toThrow(/valid Stellar public key/);
    expect(() =>
      buildComposedOperation({ ...dataEntry, value: "x".repeat(65) })
    ).toThrow(/64 UTF-8 bytes/);
  });
});

describe("submitComposedOperations", () => {
  it("blocks Freighter until the user explicitly overrides a projected failure", async () => {
    loadAccountMock.mockImplementation(async id => {
      if (id === DESTINATION) throw Object.assign(new Error("not found"), { response: { status: 404 } });
      return Object.assign(new StellarSdk.Account(id, "1"), {
        balances: [{ asset_type: "native", balance: "100" }],
      });
    });
    const onFindings = vi.fn();
    await expect(submitComposedOperations(SOURCE, [paymentEntry], { onFindings })).rejects.toThrow(/preflight/i);
    expect(onFindings).toHaveBeenCalledWith([expect.objectContaining({ index: 0, code: "op_no_destination" })]);
    expect(signTransactionMock).not.toHaveBeenCalled();
    await submitComposedOperations(SOURCE, [paymentEntry], { allowBlockers: true });
    expect(signTransactionMock).toHaveBeenCalledTimes(1);
  });

  it("signs once and submits the whole ordered list as one transaction", async () => {
    const result = await submitComposedOperations(SOURCE, [
      paymentEntry,
      trustEntry,
      dataEntry,
    ]);

    expect(result.hash).toBe("composedhash");
    expect(signTransactionMock).toHaveBeenCalledTimes(1);
    expect(submitTransactionMock).toHaveBeenCalledTimes(1);

    const submitted = submitTransactionMock.mock.calls[0][0];
    expect(submitted.operations.map((op) => op.type)).toEqual([
      "payment",
      "changeTrust",
      "manageData",
    ]);
  });

  it("does not open Freighter for an empty list", async () => {
    await expect(submitComposedOperations(SOURCE, [])).rejects.toThrow(
      /at least one operation/i
    );

    expect(loadAccountMock).not.toHaveBeenCalled();
    expect(signTransactionMock).not.toHaveBeenCalled();
    expect(submitTransactionMock).not.toHaveBeenCalled();
  });

  it("refuses more than 100 operations before opening Freighter", async () => {
    const entries = Array.from(
      { length: MAX_COMPOSED_OPERATIONS + 1 },
      () => paymentEntry
    );

    await expect(submitComposedOperations(SOURCE, entries)).rejects.toThrow(
      /at most 100 operations/
    );

    expect(loadAccountMock).not.toHaveBeenCalled();
    expect(signTransactionMock).not.toHaveBeenCalled();
    expect(submitTransactionMock).not.toHaveBeenCalled();
  });

  it("accepts exactly 100 operations", async () => {
    const entries = Array.from(
      { length: MAX_COMPOSED_OPERATIONS },
      () => paymentEntry
    );

    await submitComposedOperations(SOURCE, entries);

    expect(submitTransactionMock.mock.calls[0][0].operations).toHaveLength(100);
    expect(signTransactionMock).toHaveBeenCalledTimes(1);
  });

  it("reports the operation index Horizon names on failure", async () => {
    const horizonError = new Error("Transaction Failed");
    horizonError.response = {
      status: 400,
      data: {
        type: "https://stellar.org/horizon-errors/transaction_failed",
        status: 400,
        extras: {
          result_codes: {
            transaction: "tx_failed",
            operations: ["op_success", "op_underfunded"],
          },
        },
      },
    };
    submitTransactionMock.mockRejectedValue(horizonError);

    expect(getFailedOperationIndex(horizonError)).toBe(1);

    await expect(
      submitComposedOperations(SOURCE, [paymentEntry, paymentEntry])
    ).rejects.toMatchObject({
      message: expect.stringContaining("Operation index 1 failed"),
      operationIndex: 1,
    });
  });

  it("propagates a submit error that has no operation index", async () => {
    const submitError = new Error("Horizon submit failed");
    submitTransactionMock.mockRejectedValue(submitError);

    await expect(
      submitComposedOperations(SOURCE, [paymentEntry])
    ).rejects.toBe(submitError);
  });
});

const OTHER = StellarSdk.Keypair.random().publicKey();
const POOL_ID = "ab".repeat(32);
const BALANCE_ID = `00000000${"cd".repeat(32)}`;
const CREDIT = { isNative: false, code: "USDC", issuer: ISSUER };

const operationCases = [
  [
    "createAccount",
    { type: "createAccount", destination: DESTINATION, startingBalance: "2" },
  ],
  ["payment", paymentEntry],
  [
    "pathPaymentStrictSend",
    {
      type: "pathPaymentStrictSend",
      sendAsset: { isNative: true },
      sendAmount: "1",
      destination: DESTINATION,
      destAsset: CREDIT,
      destMin: "0.5",
      path: "XLM",
    },
  ],
  [
    "pathPaymentStrictReceive",
    {
      type: "pathPaymentStrictReceive",
      sendAsset: CREDIT,
      sendMax: "2",
      destination: DESTINATION,
      destAsset: { isNative: true },
      destAmount: "1",
      path: "",
    },
  ],
  [
    "manageSellOffer",
    {
      type: "manageSellOffer",
      selling: { isNative: true },
      buying: CREDIT,
      amount: "5",
      price: "2",
      offerId: "0",
    },
  ],
  [
    "manageBuyOffer",
    {
      type: "manageBuyOffer",
      selling: CREDIT,
      buying: { isNative: true },
      buyAmount: "5",
      price: { n: 1, d: 2 },
      offerId: "0",
    },
  ],
  [
    "createPassiveSellOffer",
    {
      type: "createPassiveSellOffer",
      selling: { isNative: true },
      buying: CREDIT,
      amount: "5",
      price: "0.5",
    },
  ],
  [
    "setOptions",
    {
      type: "setOptions",
      homeDomain: "example.com",
      setFlags: "1",
      masterWeight: "1",
    },
  ],
  ["changeTrust", trustEntry],
  [
    "changeTrust pool share",
    {
      type: "changeTrust",
      poolAssetA: { isNative: true },
      poolAssetB: CREDIT,
      poolFee: "30",
      limit: "100",
    },
  ],
  [
    "allowTrust",
    {
      type: "allowTrust",
      trustor: DESTINATION,
      assetCode: "usdc",
      authorize: true,
    },
  ],
  [
    "setTrustLineFlags",
    {
      type: "setTrustLineFlags",
      trustor: DESTINATION,
      asset: CREDIT,
      flags: { authorized: true },
    },
  ],
  [
    "accountMerge",
    { type: "accountMerge", destination: DESTINATION },
  ],
  ["manageData", dataEntry],
  ["bumpSequence", { type: "bumpSequence", bumpTo: "100" }],
  [
    "createClaimableBalance",
    {
      type: "createClaimableBalance",
      asset: { isNative: true },
      amount: "5",
      claimant: DESTINATION,
      predicateMode: "unconditional",
    },
  ],
  [
    "claimClaimableBalance",
    { type: "claimClaimableBalance", balanceId: BALANCE_ID },
  ],
  [
    "beginSponsoringFutureReserves",
    { type: "beginSponsoringFutureReserves", sponsoredId: DESTINATION },
  ],
  ["endSponsoringFutureReserves", { type: "endSponsoringFutureReserves" }],
  [
    "revokeSponsorship",
    {
      type: "revokeSponsorship",
      entryType: "trustline",
      account: DESTINATION,
      asset: CREDIT,
    },
  ],
  [
    "clawback",
    { type: "clawback", asset: CREDIT, from: DESTINATION, amount: "1" },
  ],
  [
    "clawbackClaimableBalance",
    { type: "clawbackClaimableBalance", balanceId: BALANCE_ID },
  ],
  [
    "liquidityPoolDeposit",
    {
      type: "liquidityPoolDeposit",
      liquidityPoolId: POOL_ID,
      maxAmountA: "1",
      maxAmountB: "2",
      minPrice: "0.5",
      maxPrice: "2",
    },
  ],
  [
    "liquidityPoolWithdraw",
    {
      type: "liquidityPoolWithdraw",
      liquidityPoolId: POOL_ID,
      amount: "1",
      minAmountA: "0.5",
      minAmountB: "0.5",
    },
  ],
];

describe("operation registry builds", () => {
  it.each(operationCases)("builds %s", (_label, entry) => {
    const raw = buildComposedOperation(entry);
    const decoded = StellarSdk.Operation.fromXDRObject(raw);
    expect(decoded.type).toBe(entry.type === "revokeSponsorship" ? "revokeTrustlineSponsorship" : entry.type);
  });

  it("applies an optional operation-level source account", () => {
    const transaction = buildComposedTransaction(
      new StellarSdk.Account(SOURCE, "1"),
      [{ ...paymentEntry, source: OTHER }]
    );
    expect(transaction.operations[0].source).toBe(OTHER);
  });

  it("accepts muxed source and destination accounts", () => {
    const muxedDestination = new StellarSdk.MuxedAccount(
      new StellarSdk.Account(StellarSdk.Keypair.random().publicKey(), "0"),
      "123"
    ).accountId();
    const muxedSource = new StellarSdk.MuxedAccount(
      new StellarSdk.Account(StellarSdk.Keypair.random().publicKey(), "0"),
      "456"
    ).accountId();

    const raw = buildComposedOperation({
      ...paymentEntry,
      destination: muxedDestination,
      source: muxedSource,
    });
    expect(StellarSdk.Operation.fromXDRObject(raw).type).toBe("payment");

    const signers = deriveRequiredSigners(
      [{ ...paymentEntry, destination: muxedDestination, source: muxedSource }],
      SOURCE
    );
    expect(signers).toContain(StellarSdk.extractBaseAddress(muxedSource));
  });

  it("rejects unsupported operation types", () => {
    expect(() => buildComposedOperation({ type: "invokeHostFunction" })).toThrow(
      /Unsupported operation type/
    );
  });
});

describe("composition import/export", () => {
  it("round-trips operations through the JSON format", () => {
    const entries = [paymentEntry, trustEntry, dataEntry];
    const json = exportCompositionJson(entries);
    const parsed = JSON.parse(json);
    expect(parsed.format).toBe("kitewell-composition");
    expect(parsed.version).toBe(1);
    expect(parsed.network).toBe("Test SDF Network ; September 2015");

    expect(importCompositionJson(json)).toEqual(entries);
  });

  it("refuses JSON exported for a different network", () => {
    const json = exportCompositionJson([paymentEntry]);
    expect(() =>
      importCompositionJson(json, { passphrase: "Other Network" })
    ).toThrow(/different network/i);
  });

  it("reverses the registry when importing a pasted transaction XDR", () => {
    const entries = [
      paymentEntry,
      trustEntry,
      { ...dataEntry, value: "hello" },
      {
        type: "pathPaymentStrictSend",
        sendAsset: { isNative: true },
        sendAmount: "1",
        destination: DESTINATION,
        destAsset: CREDIT,
        destMin: "0.5",
        path: "XLM",
      },
      {
        type: "manageSellOffer",
        selling: { isNative: true },
        buying: CREDIT,
        amount: "5",
        price: { n: 1, d: 2 },
        offerId: "0",
      },
    ];
    const transaction = buildComposedTransaction(
      new StellarSdk.Account(SOURCE, "1"),
      entries
    );

    const imported = importOperationsFromXdr(transaction.toXDR());
    expect(imported.map((entry) => entry.type)).toEqual(
      entries.map((entry) => entry.type)
    );
    expect(imported[0].destination).toBe(DESTINATION);
    expect(imported[1].code).toBe("USDC");
    expect(imported[3].path).toEqual(["XLM"]);
    // Every imported entry builds again through the same registry.
    imported.forEach((entry) => expect(() => buildComposedOperation(entry)).not.toThrow());
  });

  it("refuses XDR containing an operation the registry does not know", () => {
    const transaction = new StellarSdk.TransactionBuilder(
      new StellarSdk.Account(SOURCE, "1"),
      { fee: "100", networkPassphrase: StellarSdk.Networks.TESTNET }
    )
      .addOperation(StellarSdk.Operation.restoreFootprint({}))
      .setTimeout(30)
      .build();

    expect(() => importOperationsFromXdr(transaction.toXDR())).toThrow(
      /unsupported operation type/i
    );
  });

  it("round-trips an unsigned composition envelope and builds a SEP-7 link", async () => {
    const xdr = await buildComposedEnvelope(SOURCE, [paymentEntry, trustEntry]);
    const tx = StellarSdk.TransactionBuilder.fromXDR(
      xdr,
      StellarSdk.Networks.TESTNET
    );
    expect(tx.operations.map((op) => op.type)).toEqual(["payment", "changeTrust"]);
    expect(tx.signatures).toHaveLength(0);

    const sep7 = buildSep7TransactionUri(xdr);
    expect(sep7.startsWith("web+stellar:tx?xdr=")).toBe(true);
    expect(decodeURIComponent(sep7.split("xdr=")[1])).toBe(xdr);
  });
});

describe("composition structural rules and signers", () => {
  const account = () => new StellarSdk.Account(SOURCE, "1");

  it("requires a matching end for a begin-sponsoring operation", () => {
    expect(() =>
      buildComposedTransaction(account(), [
        { type: "beginSponsoringFutureReserves", sponsoredId: DESTINATION },
      ])
    ).toThrow(/no matching end/i);
  });

  it("requires the sponsored account to sign the end operation", () => {
    expect(() =>
      buildComposedTransaction(account(), [
        { type: "beginSponsoringFutureReserves", sponsoredId: DESTINATION },
        { type: "endSponsoringFutureReserves", source: OTHER },
      ])
    ).toThrow(/sponsored account/i);
  });

  it("rejects an end operation without a begin", () => {
    expect(() =>
      buildComposedTransaction(account(), [
        { type: "endSponsoringFutureReserves", source: SOURCE },
      ])
    ).toThrow(/no matching begin/i);
  });

  it("rejects nested sponsorship blocks", () => {
    expect(() =>
      buildComposedTransaction(account(), [
        { type: "beginSponsoringFutureReserves", sponsoredId: DESTINATION },
        { type: "beginSponsoringFutureReserves", sponsoredId: OTHER },
        { type: "endSponsoringFutureReserves", source: OTHER },
        { type: "endSponsoringFutureReserves", source: DESTINATION },
      ])
    ).toThrow(/cannot be nested/i);
  });

  it("requires account merge to be last for its source account", () => {
    expect(() =>
      buildComposedTransaction(account(), [
        { type: "accountMerge", destination: DESTINATION },
        paymentEntry,
      ])
    ).toThrow(/last operation/i);

    expect(() =>
      buildComposedTransaction(account(), [
        paymentEntry,
        { type: "accountMerge", destination: DESTINATION },
      ])
    ).not.toThrow();
  });

  it("allows a later operation whose source differs from the merged account", () => {
    expect(() =>
      buildComposedTransaction(account(), [
        { type: "accountMerge", destination: DESTINATION, source: OTHER },
        paymentEntry,
      ])
    ).not.toThrow();
  });

  it("derives every required signer, including sponsored accounts", () => {
    const entries = [
      { ...paymentEntry, source: OTHER },
      { type: "beginSponsoringFutureReserves", sponsoredId: DESTINATION },
      {
        type: "changeTrust",
        code: "USDC",
        issuer: ISSUER,
        limit: "10",
        source: DESTINATION,
      },
      { type: "endSponsoringFutureReserves", source: DESTINATION },
    ];
    const signers = deriveRequiredSigners(entries, SOURCE);
    expect(signers.sort()).toEqual([SOURCE, OTHER, DESTINATION].sort());
  });

  it("rejects a composition that needs more signers than the connected wallet", async () => {
    await expect(
      submitComposedOperations(SOURCE, [{ ...paymentEntry, source: OTHER }])
    ).rejects.toThrow(/requires signatures from/i);
    expect(loadAccountMock).not.toHaveBeenCalled();
    expect(signTransactionMock).not.toHaveBeenCalled();
    expect(submitTransactionMock).not.toHaveBeenCalled();
  });

  it("validates structural rules through the exported helper", () => {
    expect(() =>
      validateCompositionStructure([
        { type: "beginSponsoringFutureReserves", sponsoredId: SOURCE },
      ], { source: SOURCE })
    ).toThrow(/no matching end/i);
  });
});
