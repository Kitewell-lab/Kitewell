import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";

export function createRegistryStore(path, startLedger) {
  return {
    async read() {
      try {
        const state = JSON.parse(await readFile(path, "utf8"));
        if (state.version !== 1) throw new Error("Unsupported registry index format");
        return state;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return {
          version: 1, nextLedger: startLedger, cursor: null, snapshotLedger: null,
          deployed: false, gaps: [], events: [], builders: [],
        };
      }
    },
    async write(state) {
      const directory = dirname(path);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        const file = await open(temporary, "wx", 0o600);
        try {
          await file.writeFile(JSON.stringify(state));
          await file.sync();
        } finally {
          await file.close();
        }
        await rename(temporary, path);
        const parent = await open(directory, "r");
        try {
          await parent.sync();
        } finally {
          await parent.close();
        }
      } finally {
        await rm(temporary, { force: true });
      }
    },
  };
}
