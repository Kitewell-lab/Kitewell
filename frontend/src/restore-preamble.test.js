import { describe, expect, it } from "vitest";
import * as StellarSdk from "@stellar/stellar-sdk";
import {
  ARCHIVE_ENTRY_KIND,
  buildRestoreTransaction,
  buildRestoreTransactionFromKeys,
  contractInstanceKey,
  describeLedgerKey,
  describeRestoreSummary,
  footprintOf,
  footprintOfTransaction,
  ledgerKeyKind,
  summarizeRestorePreamble,
} from "./restorePreamble";

const CONTRACT_ID =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const PUBLIC_KEY =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

function entryKey(name) {
  return StellarSdk.xdr.LedgerKey.contractData(
    new StellarSdk.xdr.LedgerKeyContractData({
      contract: new StellarSdk.Address(CONTRACT_ID).toScAddress(),
      key: StellarSdk.xdr.ScVal.scvSymbol(name),
      durability: StellarSdk.xdr.ContractDataDurability.persistent(),
    })
  );
}

function codeKey() {
  return StellarSdk.xdr.LedgerKey.contractCode(
    new StellarSdk.xdr.LedgerKeyContractCode({
      hash: Buffer.alloc(32, 7),
    })
  );
}

function preambleFor(keys, minResourceFee = "1234") {
  const data = new StellarSdk.SorobanDataBuilder()
    .setReadWrite(keys)
    .setResourceFee(minResourceFee)
    .build();
  return {
    transactionData: data.toXDR("base64"),
    minResourceFee,
  };
}

describe("ledgerKeyKind", () => {
  it("classifies the contract instance key", () => {
    expect(ledgerKeyKind(contractInstanceKey(CONTRACT_ID))).toBe(
      ARCHIVE_ENTRY_KIND.INSTANCE
    );
  });

  it("classifies a builder entry as a data entry", () => {
    expect(ledgerKeyKind(entryKey("builder"))).toBe(ARCHIVE_ENTRY_KIND.ENTRY);
  });

  it("classifies a wasm key as the contract code", () => {
    expect(ledgerKeyKind(codeKey())).toBe(ARCHIVE_ENTRY_KIND.CODE);
  });

  it("labels each kind for the user", () => {
    expect(describeLedgerKey(contractInstanceKey(CONTRACT_ID)).label).toBe(
      "contract instance"
    );
    expect(describeLedgerKey(entryKey("index")).label).toBe(
      "contract data entry"
    );
  });
});

describe("summarizeRestorePreamble", () => {
  it("returns null when the simulation carried no preamble", () => {
    expect(summarizeRestorePreamble(null)).toBe(null);
    expect(summarizeRestorePreamble({})).toBe(null);
  });

  it("names every archived entry, not just the instance", () => {
    const summary = summarizeRestorePreamble(
      preambleFor([contractInstanceKey(CONTRACT_ID), entryKey("builder")])
    );

    expect(summary.totalKeys).toBe(2);
    expect(summary.kinds).toEqual(
      expect.arrayContaining([ARCHIVE_ENTRY_KIND.INSTANCE, ARCHIVE_ENTRY_KIND.ENTRY])
    );
    expect(summary.minResourceFee).toBe("1234");
  });

  it("keeps the footprint the RPC returned", () => {
    const keys = [contractInstanceKey(CONTRACT_ID), codeKey()];
    const { readWrite } = footprintOf(preambleFor(keys).transactionData);

    expect(readWrite).toHaveLength(2);
    expect(readWrite.map(ledgerKeyKind)).toEqual([
      ARCHIVE_ENTRY_KIND.INSTANCE,
      ARCHIVE_ENTRY_KIND.CODE,
    ]);
  });
});

describe("describeRestoreSummary", () => {
  it("counts the entries in plain language", () => {
    const summary = summarizeRestorePreamble(
      preambleFor([contractInstanceKey(CONTRACT_ID)])
    );

    expect(describeRestoreSummary(summary)).toBe(
      "Restoring 1 archived entry (contract instance)."
    );
  });

  it("lists more than one kind", () => {
    const summary = summarizeRestorePreamble(
      preambleFor([contractInstanceKey(CONTRACT_ID), entryKey("builder")])
    );

    expect(describeRestoreSummary(summary)).toMatch(
      /Restoring 2 archived entries \(contract instance and contract data entry\)\./
    );
  });

  it("says nothing when there is nothing to restore", () => {
    expect(describeRestoreSummary(null)).toBe(null);
  });
});

describe("buildRestoreTransaction", () => {
  it("builds the restore from the preamble's own footprint", () => {
    const keys = [contractInstanceKey(CONTRACT_ID), entryKey("builder")];
    const transaction = buildRestoreTransaction({
      sourceAccount: new StellarSdk.Account(PUBLIC_KEY, "1000"),
      preamble: preambleFor(keys),
      networkPassphrase: StellarSdk.Networks.TESTNET,
    });

    expect(transaction.operations).toHaveLength(1);
    expect(transaction.operations[0].type).toBe("restoreFootprint");

    const { readWrite } = footprintOfTransaction(transaction);
    expect(readWrite.map(ledgerKeyKind)).toEqual([
      ARCHIVE_ENTRY_KIND.INSTANCE,
      ARCHIVE_ENTRY_KIND.ENTRY,
    ]);
  });

  it("refuses to build without a preamble", () => {
    expect(() =>
      buildRestoreTransaction({
        sourceAccount: new StellarSdk.Account(PUBLIC_KEY, "1000"),
        preamble: null,
        networkPassphrase: StellarSdk.Networks.TESTNET,
      })
    ).toThrow(/No restore preamble/);
  });
});

describe("buildRestoreTransactionFromKeys", () => {
  it("uses every key it is given", () => {
    const transaction = buildRestoreTransactionFromKeys({
      sourceAccount: new StellarSdk.Account(PUBLIC_KEY, "1000"),
      ledgerKeys: [contractInstanceKey(CONTRACT_ID), codeKey()],
      networkPassphrase: StellarSdk.Networks.TESTNET,
    });

    const { readWrite } = footprintOfTransaction(transaction);
    expect(readWrite).toHaveLength(2);
  });

  it("refuses an empty key list", () => {
    expect(() =>
      buildRestoreTransactionFromKeys({
        sourceAccount: new StellarSdk.Account(PUBLIC_KEY, "1000"),
        ledgerKeys: [],
        networkPassphrase: StellarSdk.Networks.TESTNET,
      })
    ).toThrow(/at least one ledger key/);
  });
});
