import { beforeEach, describe, expect, it, vi } from "vitest";

const { sorobanServerMock, signTransactionMock } = vi.hoisted(() => ({
  sorobanServerMock: {
    simulateTransaction: vi.fn(),
    getAccount: vi.fn(),
    prepareTransaction: vi.fn(),
    sendTransaction: vi.fn(),
    getTransaction: vi.fn(),
  },
  signTransactionMock: vi.fn(),
}));

vi.mock("@stellar/freighter-api", () => ({
  isConnected: vi.fn(),
  setAllowed: vi.fn(),
  getAddress: vi.fn(),
  getNetwork: vi.fn().mockResolvedValue({}),
  getNetworkDetails: vi.fn().mockResolvedValue({
    network: "TESTNET",
    networkPassphrase: "Test SDF Network ; September 2015",
  }),
  signTransaction: signTransactionMock,
}));

vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    rpc: {
      ...actual.rpc,
      Server: vi.fn(function () {
        return sorobanServerMock;
      }),
    },
  };
});

const StellarSdk = await import("@stellar/stellar-sdk");
const { simulateEndorsement } = await import("./freighter");

const CONTRACT_ID =
  "CCWLNS5HECRJ2GM3Q6JZZDV334ZXYO6EKZLFPLQRXO6SUDAKMS4U3E3X";
const USER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const TARGET = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("simulateEndorsement", () => {
  it("returns the endorse simulation result without signing", async () => {
    sorobanServerMock.getAccount.mockResolvedValue(
      new StellarSdk.Account(USER, "7")
    );
    sorobanServerMock.simulateTransaction.mockResolvedValue({
      error: null,
      minResourceFee: "2100",
      result: {
        auth: [],
        retval: StellarSdk.xdr.ScVal.scvVoid(),
      },
    });

    const result = await simulateEndorsement(USER, CONTRACT_ID, TARGET, "endorse");

    expect(result).toMatchObject({
      error: null,
      inclusionFee: "100",
      resourceFee: "2100",
      totalFee: "2200",
      returnValue: null,
      action: "endorse",
      target: TARGET,
    });
    expect(sorobanServerMock.simulateTransaction).toHaveBeenCalledTimes(1);
    expect(signTransactionMock).not.toHaveBeenCalled();
    expect(sorobanServerMock.sendTransaction).not.toHaveBeenCalled();
  });

  it("surfaces a contract simulation error and still does not sign", async () => {
    sorobanServerMock.getAccount.mockResolvedValue(
      new StellarSdk.Account(USER, "7")
    );
    sorobanServerMock.simulateTransaction.mockResolvedValue({
      error: "Error(Contract, #11)",
    });

    await expect(
      simulateEndorsement(USER, CONTRACT_ID, TARGET, "endorse")
    ).resolves.toMatchObject({
      error: "Error(Contract, #11)",
      returnValue: null,
    });
    expect(signTransactionMock).not.toHaveBeenCalled();
  });
});
