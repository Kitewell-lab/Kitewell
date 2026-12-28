import { afterEach, describe, expect, it, vi } from "vitest";

const { parseSep7PayUri, checkSorobanRpcHealth } = await import("./freighter");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("restored SEP-7 helper", () => {
  it("parses a native pay request and its memo fields", () => {
    const request = parseSep7PayUri(
      "web+stellar:pay?destination=GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF&amount=2.5&memo=rent&memo_type=text&origin_domain=example.org"
    );

    expect(request).toMatchObject({
      destination: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      amount: "2.5",
      assetKey: "native",
      asset: { isNative: true },
      memo: "rent",
      memoType: "text",
      originDomain: "example.org",
    });
  });

  it("rejects a URI that is not a SEP-7 pay request", () => {
    expect(() => parseSep7PayUri("https://example.org/pay")).toThrow(
      /web\+stellar scheme/
    );
  });
});

describe("restored Soroban RPC health helper", () => {
  it("reports a reachable RPC and its latest ledger", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url, init) => {
        const { method } = JSON.parse(init.body);
        return {
          ok: true,
          json: async () =>
            method === "getHealth"
              ? { result: { status: "HEALTHY" } }
              : { result: { sequence: 1234 } },
        };
      })
    );

    const result = await checkSorobanRpcHealth();

    expect(result).toMatchObject({
      ok: true,
      description: "reachable",
      latestLedger: 1234,
      error: null,
    });
  });

  it("reports an unreachable RPC without throwing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));

    const result = await checkSorobanRpcHealth();

    expect(result.ok).toBe(false);
    expect(result.description).toBe("unreachable");
    expect(result.error).toContain("offline");
  });
});
