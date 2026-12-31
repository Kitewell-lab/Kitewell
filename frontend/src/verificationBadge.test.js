import { describe, expect, it } from "vitest";
import {
  fetchBuilderVerification,
  fetchDirectoryVerification,
  verificationLabel,
  verificationTitle,
} from "./verificationBadge";

describe("verification badge helpers", () => {
  it("labels every status with text and an icon", () => {
    expect(verificationLabel("verified")).toContain("Verified");
    expect(verificationLabel("mismatched")).toContain("Mismatched");
    expect(verificationLabel("no_home_domain")).toContain("No home domain");
    expect(verificationLabel("fetch_failed")).toContain("Fetch failed");
    expect(verificationLabel("not_applicable")).toContain("Not applicable");
    expect(verificationLabel("unknown")).toContain("Unknown");
  });

  it("describes what was checked and when", () => {
    const title = verificationTitle({
      status: "verified",
      homeDomain: "example.com",
      checkedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(title).toContain("example.com");
    expect(title).toContain("2026-01-01T00:00:00.000Z");
    expect(verificationTitle(null)).toContain("No verification");
    expect(verificationTitle({ status: "fetch_failed", error: "timeout" })).toContain("timeout");
  });

  it("fetches one builder verification and reports API errors", async () => {
    const calls = [];
    const fetchFn = async (url) => {
      calls.push(url);
      return { ok: true, json: async () => ({ status: "verified" }) };
    };
    await expect(
      fetchBuilderVerification("GABC", { network: "TESTNET", apiBase: "https://api.example", fetchFn })
    ).resolves.toEqual({ status: "verified" });
    expect(calls[0]).toBe(
      "https://api.example/api/verification?builderAddress=GABC&network=TESTNET"
    );

    await expect(
      fetchBuilderVerification("GABC", {
        apiBase: "https://api.example",
        fetchFn: async () => ({
          ok: false,
          status: 400,
          json: async () => ({ error: { message: "bad address" } }),
        }),
      })
    ).rejects.toThrow("bad address");

    await expect(
      fetchBuilderVerification("GABC", {
        apiBase: "https://api.example",
        fetchFn: async () => ({ ok: false, status: 502, json: async () => ({}) }),
      })
    ).rejects.toThrow("502");
  });

  it("fetches a directory page in one call and handles an empty list", async () => {
    await expect(fetchDirectoryVerification([], { apiBase: "https://api.example" })).resolves.toEqual({
      entries: [],
      total: 0,
    });
    const calls = [];
    const result = await fetchDirectoryVerification(["G1", "G2"], {
      network: "TESTNET",
      apiBase: "https://api.example",
      fetchFn: async (url) => {
        calls.push(url);
        return { ok: true, json: async () => ({ entries: [], total: 0 }) };
      },
    });
    expect(result).toEqual({ entries: [], total: 0 });
    expect(calls[0]).toContain("addresses=G1%2CG2");
    await expect(
      fetchDirectoryVerification(["G1"], {
        apiBase: "https://api.example",
        fetchFn: async () => ({ ok: false, status: 500 }),
      })
    ).rejects.toThrow("500");
  });
});
