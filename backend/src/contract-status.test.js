import test from "node:test";
import assert from "node:assert/strict";
import { ContractStatus, checkContractStatus } from "./contractStatus.js";

const CONTRACT = "CCWLNS5HECRJ2GM3Q6JZZDV334ZXYO6EKZLFPLQRXO6SUDAKMS4U3E3X";

test("contract status reads RPC and distinguishes configured, missing, archived and unreachable", async () => {
  const configured = await checkContractStatus({
    network: "TESTNET",
    sorobanRpcUrl: "https://rpc.test.invalid",
    contractId: CONTRACT,
    rpc: {
      async getLedgerEntries() {
        return { entries: [{}] };
      },
    },
  });
  assert.equal(configured.status, ContractStatus.CONFIGURED);
  assert.equal(configured.contractId, CONTRACT);

  const missing = await checkContractStatus({
    network: "TESTNET",
    sorobanRpcUrl: "https://rpc.test.invalid",
    contractId: CONTRACT,
    rpc: {
      async getLedgerEntries() {
        return { entries: [] };
      },
      async simulateRead() {
        throw Object.assign(new Error("contract not found"), { simulation: true });
      },
    },
  });
  assert.equal(missing.status, ContractStatus.MISSING);

  const archived = await checkContractStatus({
    network: "TESTNET",
    sorobanRpcUrl: "https://rpc.test.invalid",
    contractId: CONTRACT,
    rpc: {
      async getLedgerEntries() {
        return { entries: [] };
      },
      async simulateRead() {
        throw Object.assign(new Error("archived; restore required"), { simulation: true });
      },
    },
  });
  assert.equal(archived.status, ContractStatus.ARCHIVED);

  const unreachable = await checkContractStatus({
    network: "TESTNET",
    sorobanRpcUrl: "https://rpc.test.invalid",
    contractId: CONTRACT,
    rpc: {
      async getLedgerEntries() {
        throw new Error("timeout");
      },
    },
  });
  assert.equal(unreachable.status, ContractStatus.UNREACHABLE);

  const noId = await checkContractStatus({ network: "TESTNET", sorobanRpcUrl: "https://rpc.test.invalid" });
  assert.equal(noId.status, ContractStatus.MISSING);
  const noRpc = await checkContractStatus({ network: "TESTNET", contractId: CONTRACT });
  assert.equal(noRpc.status, ContractStatus.UNREACHABLE);
});
