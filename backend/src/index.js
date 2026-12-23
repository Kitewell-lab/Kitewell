import { createApp } from "./app.js";
import { resolveNetwork } from "./networkConfig.js";
import { createFileTransactionStore } from "./transactionStore.js";

const PORT = Number(process.env.PORT) || 8787;

/** Unknown NETWORK is fatal: fail fast instead of silently serving Testnet. */
let network;
try {
  network = resolveNetwork(process.env);
} catch (err) {
  console.error(`Kitewell backend cannot start: ${err.message}`);
  process.exit(1);
}

const txStorePath = process.env.TX_STORE_PATH?.trim() || "./data/transactions.json";
const app = createApp({
  transactionStore: createFileTransactionStore({ filePath: txStorePath }),
});

const server = app.listen(PORT, () => {
  console.log(`Kitewell backend listening on http://localhost:${PORT}`);
  console.log(`Network: ${network.network} · Horizon: ${network.horizonUrl}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    app.locals.closeStreams();
    app.locals.closeTransactions?.();
    server.close(() => process.exit(0));
  });
}
