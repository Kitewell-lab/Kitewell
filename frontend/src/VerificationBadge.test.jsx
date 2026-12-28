import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import VerificationBadge from "./VerificationBadge.jsx";

describe("VerificationBadge", () => {
  it("renders nothing without a result", () => {
    expect(renderToStaticMarkup(<VerificationBadge verification={null} />)).toBe("");
  });

  it("renders text, domain and checked time explanation", () => {
    const html = renderToStaticMarkup(
      <VerificationBadge
        verification={{
          status: "verified",
          homeDomain: "example.com",
          checkedAt: "2026-01-01T00:00:00.000Z",
        }}
      />
    );
    expect(html).toContain("Verified");
    expect(html).toContain("example.com");
    expect(html).toContain("2026-01-01T00:00:00.000Z");
  });

  it("renders failure statuses with a text label", () => {
    const html = renderToStaticMarkup(
      <VerificationBadge verification={{ status: "fetch_failed", error: "timeout" }} />
    );
    expect(html).toContain("Fetch failed");
    expect(html).toContain("timeout");
  });
});
