import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { Keypair } from "@stellar/stellar-sdk";
import {
  buildServiceWorkerSource,
  computeReleaseHash,
  isCacheableStaticPath,
} from "../pwaPlugin.js";
import { registerServiceWorker } from "./serviceWorkerRegistration";
import { createPersistentStore } from "./persistentStore";

const FRONTEND_DIR = path.resolve(import.meta.dirname, "..");

describe("PWA manifest and self-hosted fonts", () => {
  it("ships a valid web app manifest with /kitewell/ scope, start_url, theme color, and icons", () => {
    const manifestPath = path.join(FRONTEND_DIR, "public", "manifest.webmanifest");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

    expect(manifest.name).toBeTruthy();
    expect(manifest.short_name).toBe("Kitewell");
    expect(manifest.scope).toBe("/kitewell/");
    expect(manifest.start_url).toBe("/kitewell/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);

    const sizes = manifest.icons.map((icon) => icon.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");

    for (const icon of manifest.icons) {
      const fullPath = path.join(FRONTEND_DIR, "public", icon.src);
      expect(fs.existsSync(fullPath)).toBe(true);
    }
  });

  it("removes external Google Fonts from index.html and links manifest + theme color", () => {
    const html = fs.readFileSync(path.join(FRONTEND_DIR, "index.html"), "utf8");
    expect(html).not.toContain("fonts.googleapis.com");
    expect(html).not.toContain("fonts.gstatic.com");
    expect(html).toContain('rel="manifest"');
    expect(html).toContain('name="theme-color"');
  });
});

describe("service worker generation and cache policy", () => {
  it("precaches static shell assets and excludes API, health, well-known, and sw.js", () => {
    expect(isCacheableStaticPath("/kitewell/index.html")).toBe(true);
    expect(isCacheableStaticPath("/kitewell/assets/app.js")).toBe(true);
    expect(isCacheableStaticPath("/kitewell/assets/dm-sans.woff2")).toBe(true);
    expect(isCacheableStaticPath("/kitewell/sw.js")).toBe(false);
    expect(isCacheableStaticPath("/api/account/G123")).toBe(false);
    expect(isCacheableStaticPath("/kitewell/api/account/G123")).toBe(false);
    expect(isCacheableStaticPath("/health")).toBe(false);
    expect(isCacheableStaticPath("/kitewell/health")).toBe(false);
    expect(isCacheableStaticPath("/.well-known/stellar.toml")).toBe(false);
  });

  it("changes release cache name when asset contents change and emits SKIP_WAITING + cleanup", () => {
    const hashA = computeReleaseHash([
      { path: "/kitewell/index.html", content: "<html>v1</html>" },
    ]);
    const hashB = computeReleaseHash([
      { path: "/kitewell/index.html", content: "<html>v2</html>" },
    ]);
    expect(hashA).not.toBe(hashB);

    const sw = buildServiceWorkerSource({
      cacheName: `kitewell-shell-${hashA}`,
      precacheUrls: ["/kitewell/", "/kitewell/index.html", "/kitewell/assets/app.js"],
      base: "/kitewell/",
    });
    expect(sw).toContain(`kitewell-shell-${hashA}`);
    expect(sw).toContain("SKIP_WAITING");
    expect(sw).toContain("caches.delete");
    expect(sw).toContain("url.origin !== self.location.origin");
  });
});

describe("service worker registration lifecycle", () => {
  it("does not register in local development mode", async () => {
    const register = vi.fn();
    const handle = await registerServiceWorker({
      isDev: true,
      navigatorObj: { serviceWorker: { register } },
    });
    expect(handle.supported).toBe(false);
    expect(handle.reason).toBe("dev");
    expect(register).not.toHaveBeenCalled();
  });

  it("handles browsers that block or reject service workers without throwing", async () => {
    const missing = await registerServiceWorker({
      isDev: false,
      navigatorObj: {},
    });
    expect(missing.supported).toBe(false);

    const rejected = await registerServiceWorker({
      isDev: false,
      navigatorObj: {
        serviceWorker: {
          register: vi.fn().mockRejectedValue(new Error("SecurityError")),
        },
      },
    });
    expect(rejected.supported).toBe(false);
    expect(rejected.reason).toBe("rejected");
  });

  it("prompts on waiting update and reloads only after user confirmation", async () => {
    let controllerChangeHandler;
    const postMessage = vi.fn();
    const waiting = { postMessage };
    const registration = {
      waiting,
      installing: null,
      update: vi.fn().mockResolvedValue(undefined),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    const swContainer = {
      controller: {},
      register: vi.fn().mockResolvedValue(registration),
      addEventListener: vi.fn((type, fn) => {
        if (type === "controllerchange") controllerChangeHandler = fn;
      }),
      removeEventListener: vi.fn(),
    };

    const onUpdateAvailable = vi.fn();
    const reload = vi.fn();

    const handle = await registerServiceWorker({
      isDev: false,
      baseUrl: "/kitewell/",
      navigatorObj: { serviceWorker: swContainer },
      windowObj: {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        document: {
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          visibilityState: "visible",
        },
      },
      onUpdateAvailable,
      reload,
    });

    expect(swContainer.register).toHaveBeenCalledWith("/kitewell/sw.js", {
      scope: "/kitewell/",
      updateViaCache: "none",
    });
    expect(onUpdateAvailable).toHaveBeenCalledTimes(1);
    expect(postMessage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    // Unconfirmed controllerchange must not reload.
    controllerChangeHandler?.();
    expect(reload).not.toHaveBeenCalled();

    // User confirms update.
    expect(handle.applyUpdate()).toBe(true);
    expect(postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });

    controllerChangeHandler?.();
    expect(reload).toHaveBeenCalledTimes(1);
    handle.dispose();
  });
});

describe("persistentStore accountSnapshot scoping", () => {
  it("stores snapshots scoped strictly to (network, address) and never leaks across scopes", async () => {
    const now = Date.parse("2026-12-23T12:00:00Z");
    const addrA = Keypair.random().publicKey();
    const addrB = Keypair.random().publicKey();
    const store = createPersistentStore({
      indexedDB: new IDBFactory(),
      now: () => now,
    });
    await store.open();

    await store.saveAccountSnapshot("TESTNET", addrA, {
      capturedAt: new Date(now).toISOString(),
      balances: [{ key: "native", code: "XLM", balance: "100.0000000", isNative: true }],
      accountDetails: { id: addrA, sequence: "42", subentryCount: 1 },
      transactions: [{ id: "tx1", type: "payment", amount: "10", asset: "XLM" }],
    });

    const match = store.readAccountSnapshot("TESTNET", addrA);
    expect(match).toBeDefined();
    expect(match.balances[0].balance).toBe("100.0000000");
    expect(match.transactions).toHaveLength(1);

    // Different network or different address returns undefined.
    expect(store.readAccountSnapshot("FUTURENET", addrA)).toBeUndefined();
    expect(store.readAccountSnapshot("TESTNET", addrB)).toBeUndefined();

    store.close();
  });
});
