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

let app;
try {
  app = createApp();
} catch (err) {
  console.error(`Kitewell backend cannot start: ${err.message}`);
  process.exit(1);
}

const server = app.listen(PORT, () => {
  console.log(`Kitewell backend listening on http://localhost:${PORT}`);
  console.log(`Network: ${network.network} · Horizon: ${network.horizonUrl}`);
  console.log(`Instance: ${app.locals.instanceId} · Shared state: ${app.locals.sharedState?.kind || "memory"}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    app.locals.closeStreams();
    server.close(() => process.exit(0));
  });
}
