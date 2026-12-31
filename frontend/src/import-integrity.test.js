import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findImportFailuresForDirectory } from "../scripts/importIntegrity.js";

const srcDirectory = path.dirname(fileURLToPath(import.meta.url));

describe("frontend import integrity", () => {
  it("resolves every relative named import to a real export", () => {
    const failures = findImportFailuresForDirectory(srcDirectory);
    expect(failures.map((failure) => failure.message)).toEqual([]);
  });
});
