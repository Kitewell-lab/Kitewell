import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  VERIFICATION_STATUSES,
  buildSelfVerificationGuide,
  describeVerificationBadge,
  safeDomainText,
} from "./homeDomainBadge";
import {
  fetchBuilderVerificationViaApi,
  fetchBuilderVerificationsBatchViaApi,
  fetchBuildersPageViaApi,
} from "./api";

const ADDRESS = Keypair.random().publicKey();

describe("home-domain verification badge helpers", () => {
  it("describes verified badges with domain, two-way proof details, and check time", () => {
    const badge = describeVerificationBadge({
      status: VERIFICATION_STATUSES.VERIFIED,
      domain: "stellar-builder.example",
      displayDomain: "stellar-builder.example",
      checkedAt: "2026-12-23T12:34:56.000Z",
      isIdn: false,
    });

    expect(badge.tone).toBe("verified");
    expect(badge.label).toBe("Verified · stellar-builder.example");
    expect(badge.tooltip).toContain("stellar-builder.example");
    expect(badge.tooltip).toContain("ACCOUNTS");
    expect(badge.tooltip).toContain("2026-12-23 12:34:56 UTC");
  });

  it("displays IDNs in ASCII punycode form and notes it in the tooltip", () => {
    const badge = describeVerificationBadge({
      status: VERIFICATION_STATUSES.VERIFIED,
      domain: "xn--pypal-4ve.example",
      displayDomain: "xn--pypal-4ve.example",
      checkedAt: "2026-12-23T12:00:00.000Z",
      isIdn: true,
    });

    expect(badge.label).toBe("Verified · xn--pypal-4ve.example");
    expect(badge.isIdn).toBe(true);
    expect(badge.tooltip).toContain("ASCII punycode");
  });

  it("handles mismatched, no_home_domain, fetch_failed, and contract not_applicable", () => {
    expect(
      describeVerificationBadge({
        status: VERIFICATION_STATUSES.MISMATCHED,
        domain: "example.org",
        displayDomain: "example.org",
        checkedAt: "2026-12-23T12:00:00.000Z",
      })
    ).toMatchObject({
      tone: "warning",
      label: "Unmatched · example.org",
    });

    expect(
      describeVerificationBadge({
        status: VERIFICATION_STATUSES.NO_HOME_DOMAIN,
        checkedAt: "2026-12-23T12:00:00.000Z",
      })
    ).toMatchObject({
      tone: "muted",
      label: "No home domain",
    });

    expect(
      describeVerificationBadge({
        status: VERIFICATION_STATUSES.FETCH_FAILED,
        reason: "Domain redirected instead of serving stellar.toml directly.",
        checkedAt: "2026-12-23T12:00:00.000Z",
      })
    ).toMatchObject({
      tone: "warning",
      label: "Check failed",
    });

    expect(
      describeVerificationBadge({
        status: VERIFICATION_STATUSES.NOT_APPLICABLE,
        checkedAt: "2026-12-23T12:00:00.000Z",
      })
    ).toMatchObject({
      tone: "neutral",
      label: "Not applicable",
    });
  });

  it("refuses untrusted HTML or script content in domain values", () => {
    expect(
      safeDomainText({ displayDomain: "<img src=x onerror=alert(1)>" })
    ).toBeNull();
    expect(
      safeDomainText({ domain: "javascript:alert(1)" })
    ).toBeNull();
    expect(
      describeVerificationBadge({
        status: VERIFICATION_STATUSES.VERIFIED,
        displayDomain: "<script>alert(1)</script>",
      }).label
    ).toBe("Not checked");
  });

  it("builds a guided self-check with setOptions and stellar.toml ACCOUNTS instructions", () => {
    const guide = buildSelfVerificationGuide(ADDRESS, {
      status: VERIFICATION_STATUSES.NO_HOME_DOMAIN,
    });
    expect(guide.isVerified).toBe(false);
    expect(guide.setOptionsInstruction).toContain("setOptions");
    expect(guide.tomlPath).toContain("/.well-known/stellar.toml");
    expect(guide.tomlSnippet).toContain("ACCOUNTS = [");
    expect(guide.tomlSnippet).toContain(ADDRESS);
  });
});

describe("builder verification API helpers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("requests builder pages, single checks with refresh, and batch verifications", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      async json() {
        return { rows: [], results: {}, status: "verified" };
      },
    });
    vi.stubGlobal("fetch", fetchMock);

    await fetchBuildersPageViaApi({
      start: 0,
      limit: 10,
      network: "TESTNET",
      includeVerification: true,
    });
    expect(fetchMock.mock.calls[0][0]).toContain(
      "/api/registry/builders?start=0&limit=10&network=TESTNET&includeVerification=1"
    );

    await fetchBuilderVerificationViaApi(ADDRESS, "TESTNET", { refresh: true });
    expect(fetchMock.mock.calls[1][0]).toContain(
      `/api/registry/builders/${ADDRESS}/verification?network=TESTNET&refresh=1`
    );

    await fetchBuilderVerificationsBatchViaApi([ADDRESS], "FUTURENET");
    expect(fetchMock.mock.calls[2][0]).toContain(
      `/api/registry/verifications?addresses=${ADDRESS}&network=FUTURENET`
    );
  });
});
