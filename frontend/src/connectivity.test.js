import { describe, expect, it, vi } from "vitest";
import {
  OFFLINE_NOTICE_MESSAGE,
  classifyRequestError,
  createConnectivityMonitor,
  createOfflineError,
  createReconnectCoordinator,
  describeRequestNotice,
  isOfflineError,
} from "./connectivity";

function makeWindowMock() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      for (const fn of listeners.get(type) ?? []) fn();
    },
  };
}

describe("request error classification", () => {
  it("classifies tagged offline errors and transport failures as offline", () => {
    const tagged = createOfflineError("No connection");
    expect(isOfflineError(tagged)).toBe(true);
    expect(classifyRequestError(tagged, { online: true }).kind).toBe("offline");

    expect(
      classifyRequestError(new TypeError("Failed to fetch"), { online: true }).kind
    ).toBe("offline");

    expect(
      classifyRequestError(Object.assign(new Error("connect failed"), { code: "ERR_NETWORK" }), {
        online: true,
      }).kind
    ).toBe("offline");

    expect(
      classifyRequestError(new Error("anything"), { online: false }).kind
    ).toBe("offline");
  });

  it("distinguishes upstream HTTP errors, rate limits, 404s, and aborts from offline", () => {
    const serverErr = Object.assign(new Error("Internal Server Error"), { status: 500 });
    expect(classifyRequestError(serverErr, { online: true })).toMatchObject({
      kind: "upstream_error",
      status: 500,
      retryable: true,
    });

    const horizonErr = Object.assign(new Error("Bad Gateway"), {
      response: { status: 502 },
    });
    expect(classifyRequestError(horizonErr, { online: true }).kind).toBe("upstream_error");

    const rateLimit = Object.assign(new Error("Too Many Requests"), {
      response: { status: 429 },
    });
    expect(classifyRequestError(rateLimit, { online: true }).kind).toBe("rate_limit");

    const notFound = Object.assign(new Error("Not Found"), {
      response: { status: 404 },
    });
    expect(classifyRequestError(notFound, { online: true }).kind).toBe("not_found");

    const aborted = Object.assign(new Error("Aborted"), { name: "AbortError" });
    expect(classifyRequestError(aborted, { online: false }).kind).toBe("aborted");

    const timeoutOnline = Object.assign(new Error("Timed out"), { name: "TimeoutError" });
    expect(classifyRequestError(timeoutOnline, { online: true }).kind).toBe("upstream_error");
    expect(classifyRequestError(timeoutOnline, { online: false }).kind).toBe("offline");
  });

  it("formats distinct notices for offline vs upstream errors", () => {
    const offlineNotice = describeRequestNotice(new TypeError("Failed to fetch"), {
      online: false,
    });
    expect(offlineNotice).toEqual({
      kind: "offline",
      tone: "info",
      message: OFFLINE_NOTICE_MESSAGE,
    });

    const upstreamNotice = describeRequestNotice(
      Object.assign(new Error("Horizon 503"), { status: 503 }),
      { online: true }
    );
    expect(upstreamNotice).toEqual({
      kind: "upstream_error",
      tone: "error",
      message: "Horizon 503",
    });
  });
});

describe("connectivity monitor", () => {
  it("tracks browser online/offline events and classified request failures", () => {
    let navOnline = true;
    const navigatorObj = {
      get onLine() {
        return navOnline;
      },
    };
    const windowObj = makeWindowMock();
    let clock = 1000;
    const monitor = createConnectivityMonitor({
      navigatorObj,
      windowObj,
      now: () => (clock += 100),
    });

    const seen = [];
    const unsubscribe = monitor.subscribe((s) => seen.push(s.status));

    expect(monitor.getState().status).toBe("online");

    // Upstream 500 must NOT flip connectivity offline.
    monitor.reportRequestFailure(Object.assign(new Error("Server error"), { status: 500 }));
    expect(monitor.getState().online).toBe(true);
    expect(monitor.getState().status).toBe("online");
    expect(monitor.getState().lastErrorKind).toBe("upstream_error");

    // Transport error flips connectivity offline.
    monitor.reportRequestFailure(new TypeError("Failed to fetch"));
    expect(monitor.getState().online).toBe(false);
    expect(monitor.getState().status).toBe("offline");
    expect(monitor.getState().reason).toBe("network-unreachable");

    // Successful request recovers online state.
    monitor.reportRequestSuccess();
    expect(monitor.getState().online).toBe(true);
    expect(monitor.getState().status).toBe("online");

    // Browser offline/online events transition state cleanly.
    navOnline = false;
    windowObj.dispatch("offline");
    expect(monitor.getState().status).toBe("offline");
    expect(monitor.getState().reason).toBe("browser-offline");

    navOnline = true;
    windowObj.dispatch("online");
    expect(monitor.getState().status).toBe("online");

    monitor.setReconciling(true);
    expect(monitor.getState().status).toBe("reconnecting");
    monitor.setReconciling(false);
    expect(monitor.getState().status).toBe("online");

    expect(seen).toEqual([
      "online",
      "offline",
      "online",
      "offline",
      "online",
      "reconnecting",
      "online",
    ]);
    unsubscribe();
    monitor.dispose();
  });
});

describe("reconnect coordinator", () => {
  it("runs exactly one refresh and reconciles pending submissions before unlocking", async () => {
    const events = [];
    let resolveRefresh;
    let resolveReconcile;

    const runRefresh = vi.fn(
      () =>
        new Promise((resolve) => {
          events.push("refresh:start");
          resolveRefresh = () => {
            events.push("refresh:end");
            resolve();
          };
        })
    );
    const reconcilePending = vi.fn(
      () =>
        new Promise((resolve) => {
          events.push("reconcile:start");
          resolveReconcile = () => {
            events.push("reconcile:end");
            resolve({ settled: [{ hash: "a".repeat(64) }] });
          };
        })
    );

    const coordinator = createReconnectCoordinator({
      runRefresh,
      reconcilePending,
      onReconcilingChange: (flag) => events.push(`reconciling:${flag}`),
    });

    const p1 = coordinator.trigger();
    const p2 = coordinator.trigger();
    expect(p1).toBe(p2);
    expect(coordinator.isReconciling()).toBe(true);
    expect(runRefresh).toHaveBeenCalledTimes(1);

    resolveRefresh();
    await Promise.resolve();
    expect(coordinator.isReconciling()).toBe(true);
    expect(reconcilePending).toHaveBeenCalledTimes(1);

    resolveReconcile();
    const result = await p1;

    expect(coordinator.isReconciling()).toBe(false);
    expect(result.refreshed).toBe(true);
    expect(result.reconciled).toBe(true);
    expect(events).toEqual([
      "reconciling:true",
      "refresh:start",
      "refresh:end",
      "reconcile:start",
      "reconcile:end",
      "reconciling:false",
    ]);
  });
});
