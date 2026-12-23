/**
 * In-memory log of the transactions this browser session submitted.
 *
 * Nothing is persisted: a reload starts with an empty list, and disconnecting
 * clears it. Only successful submissions are recorded by callers. The signed
 * inner envelope is kept in memory so a stuck transaction can be fee-bumped
 * ("speed up") later in the same session.
 */

export const TX_LOG_FILENAME = "kitewell-session-transactions.json";

/**
 * Create a session transaction log.
 *
 * @param {{ now?: () => Date }} [options] Clock override for deterministic tests.
 */
export function createTxLog({ now = () => new Date() } = {}) {
  const entries = [];

  /**
   * Append one successful submission. A repeated hash is stored once.
   *
   * @param {{ hash: string, operationType: string, network: string,
   *   time?: Date|string, fee?: string|number, feePerOperation?: string|number,
   *   operationCount?: number, resourceFee?: string|number,
   *   innerXdr?: string, signedXdr?: string, source?: string }} entry
   */
  function record({
    hash,
    operationType,
    network,
    time,
    fee,
    feePerOperation,
    operationCount,
    resourceFee,
    innerXdr,
    signedXdr,
    source,
  } = {}) {
    if (!hash) return;
    if (entries.some((existing) => existing.hash === hash)) return;

    const submittedAt = time ? new Date(time) : now();
    const entry = {
      hash,
      operationType: operationType || "unknown",
      network: network || "unknown",
      time: submittedAt.toISOString(),
    };
    if (fee !== undefined) entry.fee = String(fee);
    if (feePerOperation !== undefined) entry.feePerOperation = String(feePerOperation);
    if (operationCount !== undefined) entry.operationCount = Number(operationCount);
    if (resourceFee !== undefined) entry.resourceFee = String(resourceFee);
    if (source !== undefined) entry.source = source;
    if (innerXdr !== undefined) entry.innerXdr = innerXdr;
    if (signedXdr !== undefined) entry.signedXdr = signedXdr;
    entries.push(entry);
  }

  /** Link a fee bump to the original inner hash without adding a second row. */
  function linkBump(innerHash, outerHash, fee) {
    const entry = entries.find((row) => row.hash === innerHash);
    if (!entry) return false;
    entry.outerHash = outerHash;
    entry.linkedHashes = [innerHash, outerHash];
    if (fee !== undefined) entry.outerFee = String(fee);
    return true;
  }

  function list() {
    return entries.map((entry) => ({ ...entry }));
  }

  function clear() {
    entries.length = 0;
  }

  function toJSON() {
    return JSON.stringify(
      entries.map((entry) => {
        const copy = { ...entry };
        delete copy.innerXdr;
        delete copy.signedXdr;
        return copy;
      }),
      null,
      2
    );
  }

  return { record, linkBump, list, clear, toJSON };
}

/** Download a log as a JSON file. Browser-only; callers gate on a connected wallet. */
export function downloadTxLog(log, filename = TX_LOG_FILENAME) {
  const blob = new Blob([log.toJSON()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
