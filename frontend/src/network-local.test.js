import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const LOCAL = {
  horizonUrl: "http://127.0.0.1:8000",
  rpcUrl: "http://127.0.0.1:8000/soroban/rpc",
  friendbotUrl: "http://localhost:8000/friendbot",
  passphrase: "Standalone Network ; February 2017",
};

describe("local integration network", () => {
  let network;

  beforeEach(async () => {
    vi.resetModules();
    network = await import("./network");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("does not exist until it is configured", () => {
    expect(network.getNetworkById("LOCAL")).toBeNull();
    expect(network.isSupportedNetwork("LOCAL")).toBe(false);
    expect(() => network.setActiveNetwork("LOCAL")).toThrow("Unsupported network: LOCAL");
    expect(network.getActiveNetworkId()).toBe("TESTNET");
  });

  it("cannot be configured outside the test runner", () => {
    for (const mode of ["production", "development"]) {
      vi.stubEnv("MODE", mode);
      expect(() => network.configureLocalNetwork(LOCAL)).toThrow(
        "only available to the integration suite"
      );
      expect(network.getNetworkById("LOCAL")).toBeNull();
    }
  });

  it("accepts loopback HTTP endpoints only", () => {
    for (const [field, value] of [
      ["horizonUrl", "https://127.0.0.1:8000"],
      ["horizonUrl", "http://horizon.example"],
      ["rpcUrl", "http://10.0.0.5:8000/soroban/rpc"],
      ["rpcUrl", "http://127.0.0.1.example/soroban/rpc"],
      ["friendbotUrl", "http://user@evil.example/friendbot"],
      ["friendbotUrl", "not a url"],
    ]) {
      expect(() => network.configureLocalNetwork({ ...LOCAL, [field]: value })).toThrow(
        "must be a loopback HTTP URL"
      );
    }
    expect(() => network.configureLocalNetwork({ ...LOCAL, passphrase: " " })).toThrow(
      "passphrase is required"
    );
    expect(network.getNetworkById("LOCAL")).toBeNull();
  });

  it("can be activated once configured and is never listed", () => {
    const local = network.configureLocalNetwork(LOCAL);
    expect(local).toEqual({
      id: "LOCAL",
      label: "Local",
      horizonUrl: "http://127.0.0.1:8000",
      rpcUrl: "http://127.0.0.1:8000/soroban/rpc",
      passphrase: LOCAL.passphrase,
      explorerBase: null,
      friendbotUrl: "http://localhost:8000/friendbot",
    });
    expect(Object.isFrozen(local)).toBe(true);
    expect(network.setActiveNetwork("LOCAL")).toBe(local);
    expect(network.getActiveNetwork()).toBe(local);
    expect(network.getAvailableNetworks().map((item) => item.id)).not.toContain("LOCAL");
    expect(Object.keys(network.NETWORKS)).not.toContain("LOCAL");
    network.setActiveNetwork("TESTNET");
  });

  it("does not come back from a stored selection", async () => {
    network.configureLocalNetwork(LOCAL);
    network.setActiveNetwork("LOCAL");
    vi.resetModules();
    const fresh = await import("./network");
    expect(fresh.getActiveNetworkId()).toBe("TESTNET");
    expect(fresh.getNetworkById("LOCAL")).toBeNull();
  });
});
