import { createSorobanRpcClient, readContractInstance } from "./sorobanRpc.js";

/** Contract status enumeration for Kitewell backend. */
export const ContractStatus = Object.freeze({
  /** Contract is deployed and verified on the network. */
  CONFIGURED: "configured",
  /** Contract id is configured but the instance is not found on this network. */
  MISSING: "missing",
  /** Contract is archived and no longer active. */
  ARCHIVED: "archived",
  /** RPC endpoint is unreachable or not configured for this network. */
  UNREACHABLE: "unreachable",
});

/**
 * Check the contract status by reading the contract instance from Soroban RPC.
 *
 * @param {object} options
 * @param {string} options.network The network ID (e.g. "TESTNET", "FUTURENET").
 * @param {string} [options.sorobanRpcUrl] Soroban RPC URL.
 * @param {string} [options.passphrase] Network passphrase.
 * @param {string} [options.contractId] Contract id override.
 * @param {object} [options.rpc] Injectable Soroban RPC client.
 * @param {Record<string, string|undefined>} [options.env] Env source for the id.
 * @returns {Promise<object>} Status object with status and details.
 */
export async function checkContractStatus({
  network,
  sorobanRpcUrl,
  passphrase,
  contractId,
  rpc,
  env = process.env,
} = {}) {
  const configuredId = contractId ?? env.KITEWELL_CONTRACT_ID ?? null;
  if (!configuredId) {
    return {
      status: ContractStatus.MISSING,
      contractId: null,
      details: "no contract ID configured",
    };
  }
  if (!rpc && !sorobanRpcUrl) {
    return {
      status: ContractStatus.UNREACHABLE,
      contractId: configuredId,
      details: "no RPC URL configured",
    };
  }
  try {
    const client = rpc ?? createSorobanRpcClient({ rpcUrl: sorobanRpcUrl, passphrase });
    const instance = await readContractInstance(client, configuredId);
    if (instance.status === "archived") {
      return {
        status: ContractStatus.ARCHIVED,
        contractId: configuredId,
        wasmHash: null,
        details: `Contract ${configuredId} is archived on ${network}`,
      };
    }
    if (instance.status === "not_found") {
      return {
        status: ContractStatus.MISSING,
        contractId: configuredId,
        wasmHash: null,
        details: `Contract ${configuredId} was not found on ${network}`,
      };
    }
    return {
      status: ContractStatus.CONFIGURED,
      contractId: configuredId,
      wasmHash: instance.wasmHash ?? null,
      details: `Contract ${configuredId} is configured for ${network}`,
    };
  } catch (error) {
    return {
      status: ContractStatus.UNREACHABLE,
      contractId: configuredId,
      details: error?.message || "Soroban RPC request failed",
    };
  }
}
