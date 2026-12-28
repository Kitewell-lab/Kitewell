/**
 * Plain-language versions of the contract's `Error` enum
 * (`contracts/kitewell/src/lib.rs`).
 */
export const CONTRACT_ERROR_MESSAGES = Object.freeze({
  1: "Enter a builder name to register.",
  2: "This contract has already been initialised.",
  3: "Only the lab admin can do that. The transaction was not submitted.",
  4: "Registration is paused by the lab admin. Unpause it to register.",
  5: "There is no pending admin to accept.",
  6: "This builder is not registered, so there is nothing to remove.",
});

/**
 * Turn a Soroban host error into a user-facing sentence.
 *
 * Simulation and submission both report contract errors as
 * `Error(Contract, #N)`; unknown errors keep their original message so a real
 * failure is never hidden.
 */
export function describeContractError(error) {
  const message = error?.message || String(error ?? "");
  const match = message.match(/Error\(Contract,\s*#(\d+)\)/i);
  if (match) {
    const mapped = CONTRACT_ERROR_MESSAGES[Number(match[1])];
    if (mapped) return mapped;
  }
  return message || "Contract invoke failed.";
}
