import { defineConfig } from "vitest/config";

// The integration suite needs a running local ledger; `npm run
// test:integration` at the repository root starts one. It is kept out of
// `npm test`, whose config only includes src/ and pwa/.
export default defineConfig({
  test: {
    include: ["integration/**/*.test.js"],
    environment: "node",
    globals: false,
    testTimeout: 240_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
