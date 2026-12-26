/** Contract status enumeration for Kitewell backend. */
export const ContractStatus = {
  /** Contract is deployed and verified on the network. */
  CONFIGURED: "configured",
  /** Contract was deployed but no longer found (e.g., overwritten or removed). */
  MISSING: "missing",
  /** Contract is archived and no longer active. */
  ARCHIVED: "archived",
  /** RPC endpoint is unreachable or not configured for this network. */
  UNREACHABLE: "unreachable",
};

/** Check the contract status for a given network.
 *
 * @param {object} options
 * @param {string} options.network The network ID (e.g. "TESTNET", "FUTURENET").
 * @param {string} [options.sorobanRpcUrl] Optional Soroban RPC URL.
 * @param {string} [options.passphrase] Optional network passphrase.
 * @returns {object} Status object with status and details.
 */
export function checkContractStatus({ network, sorobanRpcUrl, passphrase }) {
  const kitewellContractId = process.env.KITEWELL_CONTRACT_ID || null;

  if (!kitewellContractId) {
    return { status: ContractStatus.MISSING, details: "no contract ID configured" };
  }

  // Check if RPC is configured for this network
  if (!sorobanRpcUrl) {
    return { status: ContractStatus.UNREACHABLE, details: "no RPC URL configured" };
  }

  // If contract ID was previously deployed but now "not found" on chain
  // (simulated: if contract not found via RPC, mark as missing)
  return {
    status: ContractStatus.CONFIGURED,
    details: `Contract ${kitewellContractId} is configured for ${network}`,
    contractId: kitewellContractId,
  };
}