import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as StellarSdk from "@stellar/stellar-sdk";

const { stellarTomlResolveMock } = vi.hoisted(() => ({
  stellarTomlResolveMock: vi.fn(),
}));

vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    StellarTomlResolver: {
      resolve: stellarTomlResolveMock,
    },
  };
});

const { loadIssuerCurrencyList } = await import("./issuerToml");
const { fetchAnchorInfo, resolveFederationAddress } = await import("./stellar");

const ISSUER = StellarSdk.Keypair.random().publicKey();

const SAMPLE_TOML = [
  'TRANSFER_SERVER = "https://anchor.example.com/sep24"',
  'FEDERATION_SERVER = "https://fed.example.com/federation"',
  "[DOCUMENTATION]",
  'ORG_NAME = "Guarded Anchor"',
  "[[CURRENCIES]]",
  'code = "USDC"',
  `issuer = "${ISSUER}"`,
  "display_decimals = 2",
].join("\n");

beforeEach(() => {
  vi.clearAllMocks();
  stellarTomlResolveMock.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loadIssuerCurrencyList backend-first resolution with fallback", () => {
  it("uses GET /api/toml first and reports source: backend", async () => {
    const directFetch = vi.fn();
    const backendFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        domain: "anchor.example.com",
        url: "https://anchor.example.com/.well-known/stellar.toml",
        fetchedAt: "2026-01-01T00:00:00.000Z",
        raw: SAMPLE_TOML,
        fields: { TRANSFER_SERVER: "https://anchor.example.com/sep24" },
      }),
    });

    const result = await loadIssuerCurrencyList({
      accountOrDomain: "anchor.example.com",
      backendFetchFn: backendFetch,
      fetchFn: directFetch,
    });

    expect(backendFetch).toHaveBeenCalledTimes(1);
    expect(backendFetch.mock.calls[0][0]).toContain("/api/toml?domain=anchor.example.com");
    expect(directFetch).not.toHaveBeenCalled();
    expect(result.source).toBe("backend");
    expect(result.fetchedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(result.orgName).toBe("Guarded Anchor");
    expect(result.rows).toEqual([
      { code: "USDC", issuer: ISSUER, displayDecimals: 2 },
    ]);
  });

  it("falls back to direct browser fetch when backend is unavailable and reports source: direct", async () => {
    const backendFetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const directFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      url: "https://anchor.example.com/.well-known/stellar.toml",
      text: async () => SAMPLE_TOML,
    });

    const result = await loadIssuerCurrencyList({
      accountOrDomain: "anchor.example.com",
      backendFetchFn: backendFetch,
      fetchFn: directFetch,
    });

    expect(backendFetch).toHaveBeenCalledTimes(1);
    expect(directFetch).toHaveBeenCalledTimes(1);
    expect(directFetch.mock.calls[0][0]).toBe(
      "https://anchor.example.com/.well-known/stellar.toml"
    );
    expect(result.source).toBe("direct");
    expect(result.orgName).toBe("Guarded Anchor");
  });

  it("surfaces backend security refusals instead of bypassing them directly", async () => {
    const backendFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({
        error: {
          code: "PRIVATE_ADDRESS_REFUSED",
          message: "Refused connection to internal.example.com: resolved to a non-public address.",
        },
      }),
    });
    const directFetch = vi.fn();

    await expect(
      loadIssuerCurrencyList({
        accountOrDomain: "internal.example.com",
        backendFetchFn: backendFetch,
        fetchFn: directFetch,
      })
    ).rejects.toThrow("Refused connection to internal.example.com");
    expect(directFetch).not.toHaveBeenCalled();
  });
});

describe("fetchAnchorInfo backend-first resolution with fallback", () => {
  it("uses backend toml first and reports source: backend", async () => {
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes("/api/toml")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            domain: "anchor.example.com",
            url: "https://anchor.example.com/.well-known/stellar.toml",
            fetchedAt: "2026-01-01T00:00:00.000Z",
            raw: SAMPLE_TOML,
            fields: { TRANSFER_SERVER: "https://anchor.example.com/sep24" },
            currencies: [{ code: "USDC", issuer: ISSUER }],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ deposit: { USDC: { enabled: true } } }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchAnchorInfo("anchor.example.com");

    expect(result.source).toBe("backend");
    expect(result.toml.TRANSFER_SERVER).toBe("https://anchor.example.com/sep24");
    expect(result.transferServerInfo).toEqual({ deposit: { USDC: { enabled: true } } });
    expect(stellarTomlResolveMock).not.toHaveBeenCalled();
  });

  it("falls back to direct StellarTomlResolver when backend is offline and reports source: direct", async () => {
    stellarTomlResolveMock.mockResolvedValue({
      TRANSFER_SERVER: "https://anchor.example.com/sep24",
    });

    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes("/api/toml")) {
        throw new TypeError("Backend offline");
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ deposit: { USDC: { enabled: true } } }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchAnchorInfo("anchor.example.com");

    expect(result.source).toBe("direct");
    expect(stellarTomlResolveMock).toHaveBeenCalledWith("anchor.example.com", {
      allowHttp: false,
    });
    expect(result.transferServerInfo).toEqual({ deposit: { USDC: { enabled: true } } });
  });
});

describe("resolveFederationAddress backend-first resolution with fallback", () => {
  it("resolves through GET /api/federation when backend is available", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        stellarAddress: "alice*anchor.example.com",
        accountId: ISSUER,
        memoType: null,
        memo: null,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const resolved = await resolveFederationAddress("alice*anchor.example.com");

    expect(resolved).toBe(ISSUER);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("/api/federation?address=alice*anchor.example.com");
  });

  it("falls back to direct stellar.toml + federation fetch when backend is unavailable", async () => {
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes("/api/federation")) {
        throw new TypeError("Backend offline");
      }
      if (String(url).includes("/.well-known/stellar.toml")) {
        return { ok: true, text: async () => SAMPLE_TOML };
      }
      return { ok: true, json: async () => ({ account: ISSUER }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    const resolved = await resolveFederationAddress("alice*anchor.example.com");

    expect(resolved).toBe(ISSUER);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
