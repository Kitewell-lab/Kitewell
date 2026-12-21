import { resolve } from "node:path";
import { rpc, StrKey } from "@stellar/stellar-sdk";
import { createRegistryIndexer } from "./registryIndexer.js";
import { createRegistryRpc } from "./registryRpc.js";
import { createRegistryStore } from "./registryStore.js";
import { createApp } from "./app.js";
import { resolveNetwork } from "./networkConfig.js";

const PORT = Number(process.env.PORT) || 8787;

/** Unknown NETWORK is fatal: fail fast instead of silently serving Testnet. */
let network;
try {
  network = resolveNetwork(process.env);
} catch (err) {
  console.error(`Kitewell backend cannot start: ${err.message}`);
  process.exit(1);
}

const contractId = process.env.KITEWELL_CONTRACT_ID;
let registryIndexer;
if (contractId && process.env.REGISTRY_INDEX_DIR) {
  const startLedger = Number(process.env.REGISTRY_START_LEDGER ?? 1);
  if (!StrKey.isValidContract(contractId) || !Number.isSafeInteger(startLedger) || startLedger < 1) {
    throw new Error("Registry requires a valid contract ID and positive start ledger");
  }
  const path = resolve(process.env.REGISTRY_INDEX_DIR, `${network.network}-${contractId}.json`);
  registryIndexer = createRegistryIndexer({
    store: createRegistryStore(path, startLedger),
    rpc: createRegistryRpc({
      server: new rpc.Server(network.sorobanRpcUrl, { timeout: 10_000 }),
      contractId,
      passphrase: network.passphrase,
    }),
  });
  const poll = () => registryIndexer.sync().catch((error) =>
    console.error("Registry sync failed", error.message));
  setInterval(poll, 10_000).unref();
  poll();
}
const app = createApp({ registryIndexer });

app.listen(PORT, () => {
  console.log(`Kitewell backend listening on http://localhost:${PORT}`);
  console.log(`Network: ${network.network} · Horizon: ${network.horizonUrl}`);
});
