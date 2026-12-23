/**
 * The state of a Soroban contract, as far as the Lab can tell before it
 * submits an RPC call.
 *
 * - `live`             the entry was read and is usable
 * - `archived`         the contract instance entry is archived, so every call
 *                      would fail until it is restored
 * - `code-archived`    the contract's Wasm entry is archived, so every call
 *                      would fail until it is restored
 * - `entry-archived`   some other persistent entry the call needs (a builder
 *                      name, the index) is archived
 * - `unknown`          no read has completed, or the read failed (RPC
 *                      unreachable), so the panel must not pretend the
 *                      contract is live
 * - `missing`          no contract id is configured
 *
 * The three archive states are kept apart because the restore is different in
 * each case and the user is told which one they are looking at.
 */
export const CONTRACT_STATUS = Object.freeze({
  LIVE: "live",
  ARCHIVED: "archived",
  CODE_ARCHIVED: "code-archived",
  ENTRY_ARCHIVED: "entry-archived",
  UNKNOWN: "unknown",
  MISSING: "missing",
});

/**
 * Resolve the contract status from the last contract-state read.
 *
 * `state.archivedKind` names which entry archived (`instance`, `code` or
 * `entry`), as classified from the simulation's restore preamble. A read that
 * only knows "archived" keeps the instance status, which is what the Lab
 * assumed before the preamble was read.
 *
 * @param {object} input
 * @param {string|undefined} input.contractId contract id configured for the network
 * @param {{ archived?: boolean, archivedKind?: string }|null} [input.state] last successful read
 * @param {string|Error|null} [input.error] error from the last read
 * @param {boolean} [input.rpcReachable] whether the Soroban RPC answered
 * @returns {string} one of CONTRACT_STATUS
 */
export function resolveContractStatus({
  contractId,
  state = null,
  error = null,
  rpcReachable = true,
}) {
  if (!contractId) return CONTRACT_STATUS.MISSING;
  if (!rpcReachable || error) return CONTRACT_STATUS.UNKNOWN;
  if (state?.archived) {
    if (state.archivedKind === "code") return CONTRACT_STATUS.CODE_ARCHIVED;
    if (state.archivedKind === "entry") return CONTRACT_STATUS.ENTRY_ARCHIVED;
    return CONTRACT_STATUS.ARCHIVED;
  }
  if (state) return CONTRACT_STATUS.LIVE;
  return CONTRACT_STATUS.UNKNOWN;
}

const LABELS = Object.freeze({
  [CONTRACT_STATUS.LIVE]: "Live",
  [CONTRACT_STATUS.ARCHIVED]: "Archived",
  [CONTRACT_STATUS.CODE_ARCHIVED]: "Archived — contract code",
  [CONTRACT_STATUS.ENTRY_ARCHIVED]: "Archived — data entry",
  [CONTRACT_STATUS.UNKNOWN]: "Unknown — no RPC response",
  [CONTRACT_STATUS.MISSING]: "No contract instance",
});

/**
 * @param {string} status one of CONTRACT_STATUS
 * @returns {string} short label for the panel
 */
export function contractStatusLabel(status) {
  return LABELS[status] || LABELS[CONTRACT_STATUS.UNKNOWN];
}

/**
 * RPC calls are only allowed against a live contract.
 *
 * @param {string} status one of CONTRACT_STATUS
 * @returns {boolean}
 */
export function canCallContract(status) {
  return status === CONTRACT_STATUS.LIVE;
}

/**
 * Why the call button is disabled, or null when calls are allowed.
 *
 * Each archive state gets its own sentence, because "restore the instance"
 * does not fix an archived code entry or an archived builder entry.
 *
 * @param {string} status one of CONTRACT_STATUS
 * @returns {string|null}
 */
export function rpcCallBlockReason(status) {
  switch (status) {
    case CONTRACT_STATUS.LIVE:
      return null;
    case CONTRACT_STATUS.ARCHIVED:
      return "This contract instance is archived — restore it before making RPC calls.";
    case CONTRACT_STATUS.CODE_ARCHIVED:
      return "The contract code entry is archived — restore it before making RPC calls.";
    case CONTRACT_STATUS.ENTRY_ARCHIVED:
      return "A data entry this call needs is archived — restore it before making RPC calls.";
    case CONTRACT_STATUS.MISSING:
      return "No contract id configured — deploy first (contracts/README.md).";
    default:
      return "The Soroban RPC did not respond, so the contract status is unknown. Calls are disabled until it recovers.";
  }
}
