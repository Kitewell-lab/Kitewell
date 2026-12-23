import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const NETWORK_ONLY_PREFIXES = ["/api/", "/health", "/.well-known/"];

/**
 * Normalize Vite's base path so it always starts and ends with `/`.
 * @param {string} [base="/kitewell/"]
 * @returns {string}
 */
export function normalizeBasePath(base = "/kitewell/") {
  let normalized = String(base || "/").trim();
  if (!normalized.startsWith("/")) normalized = `/${normalized}`;
  if (!normalized.endsWith("/")) normalized = `${normalized}/`;
  return normalized;
}

/**
 * Decide whether a same-origin pathname is a static app-shell asset eligible
 * for precache serving. API, health, well-known, and service-worker endpoints
 * are always network-only.
 *
 * @param {string} pathname
 * @param {string} [base="/kitewell/"]
 * @returns {boolean}
 */
export function isCacheableStaticPath(pathname, base = "/kitewell/") {
  const normalizedBase = normalizeBasePath(base);
  const pathStr = String(pathname || "");
  if (!pathStr.startsWith(normalizedBase)) return false;

  const relative = pathStr.slice(normalizedBase.length);
  if (relative === "sw.js") return false;

  for (const prefix of NETWORK_ONLY_PREFIXES) {
    const trimmed = prefix.slice(1);
    if (pathStr.startsWith(prefix) || relative.startsWith(trimmed)) {
      return false;
    }
  }
  return true;
}

/**
 * Build a deterministic release hash from sorted asset paths and their bytes.
 * @param {Array<{ path: string, content: string | Uint8Array }>} entries
 * @returns {string}
 */
export function computeReleaseHash(entries) {
  const hash = crypto.createHash("sha256");
  const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path));
  for (const entry of sorted) {
    hash.update(entry.path);
    hash.update("\0");
    hash.update(entry.content);
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 12);
}

/**
 * Generate the production service worker script for a single release.
 *
 * - Precaches the built app shell and static assets under a release-scoped cache.
 * - Waits for explicit client confirmation (`SKIP_WAITING`) before replacing an
 *   active worker, so in-progress flows are never interrupted mid-action.
 * - Deletes stale release caches on activate without clearing browser storage.
 * - Never caches API, Horizon, Soroban RPC, Friendbot, or cross-origin requests.
 *
 * @param {{ cacheName: string, precacheUrls: string[], base?: string }} options
 * @returns {string}
 */
export function buildServiceWorkerSource({
  cacheName,
  precacheUrls,
  base = "/kitewell/",
}) {
  const normalizedBase = normalizeBasePath(base);
  const uniqueUrls = Array.from(new Set(precacheUrls)).sort();
  const shellIndexUrl = `${normalizedBase}index.html`;

  return `/* Kitewell release service worker — generated at build time. */
const CACHE_PREFIX = "kitewell-shell-";
const CACHE_NAME = ${JSON.stringify(cacheName)};
const BASE_PATH = ${JSON.stringify(normalizedBase)};
const SHELL_INDEX_URL = ${JSON.stringify(shellIndexUrl)};
const PRECACHE_URLS = ${JSON.stringify(uniqueUrls, null, 2)};
const PRECACHE_SET = new Set(PRECACHE_URLS);

function isNetworkOnlyRequest(request, url) {
  if (request.method !== "GET") return true;
  if (url.origin !== self.location.origin) return true;
  if (!url.pathname.startsWith(BASE_PATH)) return true;

  const rel = url.pathname.slice(BASE_PATH.length);
  if (rel === "sw.js") return true;
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname === "/health" ||
    url.pathname.startsWith("/health/") ||
    url.pathname.startsWith("/.well-known/") ||
    rel.startsWith("api/") ||
    rel === "health" ||
    rel.startsWith("health/") ||
    rel.startsWith(".well-known/")
  ) {
    return true;
  }
  return false;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(
        PRECACHE_URLS.map((url) => new Request(url, { cache: "reload" }))
      )
    )
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (isNetworkOnlyRequest(request, url)) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cachedShell =
          (await cache.match(SHELL_INDEX_URL)) ||
          (await cache.match(BASE_PATH));
        if (cachedShell) return cachedShell;
        return fetch(request);
      })
    );
    return;
  }

  const normalizedPath =
    url.pathname === BASE_PATH ? SHELL_INDEX_URL : url.pathname;
  if (!PRECACHE_SET.has(normalizedPath)) {
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(normalizedPath);
      if (cached) return cached;
      return fetch(request);
    })
  );
});
`;
}

function collectPublicFiles(publicDir, prefix = "") {
  if (!publicDir || !fs.existsSync(publicDir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(publicDir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const fullPath = path.join(publicDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectPublicFiles(fullPath, rel));
    } else if (entry.isFile() && rel !== "sw.js") {
      results.push({ rel, content: fs.readFileSync(fullPath) });
    }
  }
  return results;
}

/**
 * Vite plugin that emits a release-versioned `sw.js` precaching the built
 * app shell, JS/CSS chunks, self-hosted fonts, manifest, and static icons.
 * Runs only during production builds (`vite build`).
 */
export function kitewellPwaPlugin() {
  let resolvedConfig = null;

  return {
    name: "kitewell-pwa-sw",
    apply: "build",
    configResolved(config) {
      resolvedConfig = config;
    },
    generateBundle(_options, bundle) {
      const base = normalizeBasePath(resolvedConfig?.base || "/kitewell/");
      const publicDir = resolvedConfig?.publicDir;

      const entries = [];
      const precacheUrls = new Set([base, `${base}index.html`]);

      for (const [fileName, assetOrChunk] of Object.entries(bundle)) {
        if (fileName === "sw.js" || fileName.endsWith(".map")) continue;
        const url = `${base}${fileName}`;
        if (!isCacheableStaticPath(url, base)) continue;
        precacheUrls.add(url);
        const content =
          assetOrChunk.type === "chunk"
            ? assetOrChunk.code
            : assetOrChunk.source;
        entries.push({ path: url, content });
      }

      for (const file of collectPublicFiles(publicDir)) {
        const url = `${base}${file.rel}`;
        if (!isCacheableStaticPath(url, base)) continue;
        precacheUrls.add(url);
        entries.push({ path: url, content: file.content });
      }

      const releaseHash = computeReleaseHash(entries);
      const cacheName = `kitewell-shell-${releaseHash}`;
      const swSource = buildServiceWorkerSource({
        cacheName,
        precacheUrls: [...precacheUrls],
        base,
      });

      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: swSource,
      });
    },
  };
}
