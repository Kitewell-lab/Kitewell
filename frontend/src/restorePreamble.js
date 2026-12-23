import * as StellarSdk from "@stellar/stellar-sdk";

/**
 * Restore-preamble helpers.
 *
 * When a Soroban simulation touches an archived ledger entry, the RPC does not
 * return a result: it returns a `restorePreamble` describing exactly the
 * entries that have to be restored, and the resource fee that restore will
 * cost. The Lab used to guess — it built a restore transaction containing one
 * hardcoded key, the contract instance — so a builder entry or the contract
 * code that archived on its own schedule could not be restored at all.
 *
 * These helpers turn the preamble into something the UI can show and into the
 * transaction that restores it, without deciding anything about the network.
 *
 * @module restorePreamble
 */

/**
 * The kind of ledger entry a restore has to touch.
 *
 * - `instance` the contract instance entry
 * - `code`     the contract's Wasm entry
 * - `entry`    any other persistent contract-data entry (a builder name, the
 *              index, …)
 */
export const ARCHIVE_ENTRY_KIND = Object.freeze({
  INSTANCE: "instance",
  CODE: "code",
  ENTRY: "entry",
});

const KIND_LABELS = Object.freeze({
  [ARCHIVE_ENTRY_KIND.INSTANCE]: "contract instance",
  [ARCHIVE_ENTRY_KIND.CODE]: "contract code",
  [ARCHIVE_ENTRY_KIND.ENTRY]: "contract data entry",
});

/**
 * Classify one ledger key.
 *
 * @param {object} key StellarSdk.xdr.LedgerKey
 * @returns {string} one of ARCHIVE_ENTRY_KIND
 */
export function ledgerKeyKind(key) {
  const type = key?.switch?.();
  if (!type) return ARCHIVE_ENTRY_KIND.ENTRY;
  if (type.value === StellarSdk.xdr.LedgerEntryType.contractCode().value) {
    return ARCHIVE_ENTRY_KIND.CODE;
  }
  if (type.value === StellarSdk.xdr.LedgerEntryType.contractData().value) {
    const inner = key.contractData().key();
    if (
      inner.switch().value ===
      StellarSdk.xdr.ScValType.scvLedgerKeyContractInstance().value
    ) {
      return ARCHIVE_ENTRY_KIND.INSTANCE;
    }
  }
  return ARCHIVE_ENTRY_KIND.ENTRY;
}

/**
 * Human-readable description of one ledger key.
 *
 * @param {object} key StellarSdk.xdr.LedgerKey
 * @returns {{ kind: string, label: string }}
 */
export function describeLedgerKey(key) {
  const kind = ledgerKeyKind(key);
  return { kind, label: KIND_LABELS[kind] };
}

/**
 * The instance key for one contract, the key the old restore button always
 * used. Exported so callers can build an explicit key list instead of relying
 * on a hardcoded one.
 *
 * @param {string} contractId Contract id (C…).
 * @returns {object} StellarSdk.xdr.LedgerKey
 */
export function contractInstanceKey(contractId) {
  const contractAddress = new StellarSdk.Address(contractId);
  return StellarSdk.xdr.LedgerKey.contractData(
    new StellarSdk.xdr.LedgerKeyContractData({
      contract: contractAddress.toScAddress(),
      key: StellarSdk.xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: StellarSdk.xdr.ContractDataDurability.persistent(),
    })
  );
}

/**
 * Read the footprint out of a `SorobanTransactionData` payload.
 *
 * @param {string|object} transactionData Base64 XDR or a built
 *   `SorobanTransactionData`.
 * @returns {{ readOnly: object[], readWrite: object[] }}
 */
export function footprintOf(transactionData) {
  const data =
    typeof transactionData === "string"
      ? new StellarSdk.SorobanDataBuilder(transactionData).build()
      : transactionData;
  // js-xdr exposes struct fields as methods. Protocol 23 moved the footprint
  // inside `resources`, and older payloads still carry it at the top level, so
  // read whichever shape the payload has.
  const read = (holder, field) =>
    typeof holder?.[field] === "function" ? holder[field]() : holder?.[field];
  const resources = read(data, "resources");
  const footprint = read(data, "footprint") || read(resources, "footprint");
  const readOnly =
    typeof footprint?.readOnly === "function"
      ? footprint.readOnly()
      : footprint?.readOnly || [];
  const readWrite =
    typeof footprint?.readWrite === "function"
      ? footprint.readWrite()
      : footprint?.readWrite || [];

  return { readOnly, readWrite };
}

/**
 * Read the footprint off a built transaction.
 *
 * The SDK keeps Soroban data on the transaction's envelope extension, not on
 * the transaction object, so tests and callers that want to check a built
 * restore read it here rather than reaching into the envelope themselves.
 *
 * @param {object} transaction StellarSdk.Transaction
 * @returns {{ readOnly: object[], readWrite: object[] }}
 */
export function footprintOfTransaction(transaction) {
  const envelope = transaction?.toEnvelope?.();
  const v1 = envelope?.v1?.();
  const ext = v1?.tx?.().ext?.();
  const sorobanData =
    typeof ext?.sorobanData === "function" ? ext.sorobanData() : null;
  return footprintOf(sorobanData);
}

/**
 * Summarize a simulation's restore preamble: which entries are archived and
 * what restoring them costs.
 *
 * Returns `null` when the simulation carried no preamble, which is the normal
 * case for a live contract — callers treat `null` as "nothing to restore"
 * rather than as an error.
 *
 * @param {{ transactionData?: string, minResourceFee?: string }|null|undefined} preamble
 * @returns {{
 *   keys: { kind: string, label: string }[],
 *   totalKeys: number,
 *   kinds: string[],
 *   minResourceFee: string|null,
 * }|null}
 */
export function summarizeRestorePreamble(preamble) {
  if (!preamble || !preamble.transactionData) return null;
  const { readOnly, readWrite } = footprintOf(preamble.transactionData);
  const keys = [...readOnly, ...readWrite].map(describeLedgerKey);
  return {
    keys,
    totalKeys: keys.length,
    kinds: [...new Set(keys.map((key) => key.kind))],
    minResourceFee: preamble.minResourceFee ? String(preamble.minResourceFee) : null,
  };
}

/**
 * One sentence naming what has to be restored, for the confirmation the user
 * sees before Freighter opens.
 *
 * @param {ReturnType<typeof summarizeRestorePreamble>} summary
 * @returns {string|null}
 */
export function describeRestoreSummary(summary) {
  if (!summary || summary.totalKeys === 0) return null;
  const names = summary.kinds.map((kind) => KIND_LABELS[kind]);
  const list =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const entryWord = summary.totalKeys === 1 ? "entry" : "entries";
  return `Restoring ${summary.totalKeys} archived ${entryWord} (${list}).`;
}

/**
 * Build the restore transaction for a simulation's restore preamble.
 *
 * The footprint and the resource fee come from the preamble the RPC returned,
 * so the restore covers exactly the entries the failed call needed, including
 * builder entries and the contract code, not just the instance.
 *
 * @param {object} input
 * @param {object} input.sourceAccount StellarSdk.Account that pays and signs.
 * @param {{ transactionData: string }} input.preamble The simulation's preamble.
 * @param {string} input.networkPassphrase
 * @param {string} [input.fee] Inclusion fee in stroops.
 * @param {number} [input.timeout] Transaction timeout in seconds.
 * @returns {object} StellarSdk.Transaction
 */
export function buildRestoreTransaction({
  sourceAccount,
  preamble,
  networkPassphrase,
  fee = "100000",
  timeout = 180,
}) {
  if (!preamble?.transactionData) {
    throw new Error("No restore preamble to build a restore transaction from.");
  }

  const sorobanData = new StellarSdk.SorobanDataBuilder(
    preamble.transactionData
  ).build();

  return new StellarSdk.TransactionBuilder(sourceAccount, {
    fee,
    networkPassphrase,
  })
    .addOperation(StellarSdk.Operation.restoreFootprint({}))
    .setSorobanData(sorobanData)
    .setTimeout(timeout)
    .build();
}

/**
 * Build a restore transaction from an explicit list of ledger keys, for the
 * Lab's restore button when there is no simulation to follow.
 *
 * @param {object} input
 * @param {object} input.sourceAccount
 * @param {object[]} input.ledgerKeys StellarSdk.xdr.LedgerKey[]
 * @param {string} input.networkPassphrase
 * @param {string} [input.fee]
 * @param {number} [input.timeout]
 * @returns {object} StellarSdk.Transaction
 */
export function buildRestoreTransactionFromKeys({
  sourceAccount,
  ledgerKeys,
  networkPassphrase,
  fee = "100000",
  timeout = 180,
}) {
  if (!Array.isArray(ledgerKeys) || ledgerKeys.length === 0) {
    throw new Error("A restore needs at least one ledger key.");
  }

  return new StellarSdk.TransactionBuilder(sourceAccount, {
    fee,
    networkPassphrase,
  })
    .addOperation(StellarSdk.Operation.restoreFootprint({}))
    .setSorobanData(
      new StellarSdk.SorobanDataBuilder().setReadWrite(ledgerKeys).build()
    )
    .setTimeout(timeout)
    .build();
}
