import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAccountViaApi, fetchNetworkInfo } from "./api";
import { gatewayPaymentsStreamUrl } from "./paymentStream";
import { API_BASE } from "./config.js";
import {
  createTraceparent,
  formatTraceparent,
  generateSpanId,
  generateTraceId,
  getCurrentTraceId,
  parseTraceparent,
} from "./tracing";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("frontend trace context", () => {
  it("creates valid W3C traceparent values", () => {
    const trace = createTraceparent();
    const parsed = parseTraceparent(trace.header);
    expect(parsed).toEqual({ traceId: trace.traceId, spanId: trace.spanId, flags: "01" });
    expect(trace.header).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(getCurrentTraceId()).toBe(trace.traceId);
  });

  it("parses only strict lowercase version-00 values", () => {
    const traceId = generateTraceId();
    const spanId = generateSpanId();
    const valid = formatTraceparent({ traceId, spanId });
    expect(parseTraceparent(valid)).not.toBeNull();
    expect(parseTraceparent(valid.toUpperCase())).toBeNull();
    expect(parseTraceparent(`00-${"0".repeat(32)}-${spanId}-01`)).toBeNull();
    expect(parseTraceparent("not-a-traceparent")).toBeNull();
  });

  it("sends a traceparent header on backend calls and keeps the trace id on errors", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      headers: { get: () => null },
      json: () => Promise.resolve({ error: "Account fetch failed" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchAccountViaApi("GTEST")).rejects.toMatchObject({
      message: "Account fetch failed",
      traceId: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
    const [, options] = fetchMock.mock.calls[0];
    expect(options.headers.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(getCurrentTraceId()).toMatch(/^[0-9a-f]{32}$/);
  });

  it("prefers the server response traceparent when present", async () => {
    const serverTraceId = "a".repeat(32);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      headers: { get: (name) => (name === "traceparent" ? `00-${serverTraceId}-${"b".repeat(16)}-01` : null) },
      json: () => Promise.resolve({ ok: true }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await fetchNetworkInfo();
    expect(getCurrentTraceId()).toBe(serverTraceId);
    expect(fetchMock.mock.calls[0][0]).toBe(`${API_BASE}/api/network`);
  });

  it("carries a traceparent query parameter on gateway stream URLs", () => {
    const url = new URL(gatewayPaymentsStreamUrl("GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7", "TESTNET", { cursor: "12" }));
    expect(url.pathname).toContain("/api/stream/account/");
    expect(url.searchParams.get("network")).toBe("TESTNET");
    expect(url.searchParams.get("types")).toBe("payments");
    expect(url.searchParams.get("cursor")).toBe("12");
    expect(parseTraceparent(url.searchParams.get("traceparent"))).not.toBeNull();
  });
});
