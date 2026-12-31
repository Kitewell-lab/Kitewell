/**
 * Shared-state interface for running several Kitewell backend instances.
 *
 * Three operations cover what the backend needs, all with relative TTLs so
 * instances do not depend on their own clocks matching:
 *
 *   - incr(key, ttlMs)                  atomic counter increment with expiry
 *   - add/refresh/acquire/remove/set    set membership with per-member expiry
 *   - get/set(key, value, ttlMs)        value with expiry
 *
 * Two implementations exist:
 *   - createMemorySharedState(): single-process Maps, used by default and in
 *     tests. Methods are synchronous so existing in-memory behaviour is kept.
 *   - createNetworkedSharedState(): HTTP JSON commands compatible with a
 *     Redis REST key-value store (for example Upstash). Methods are async.
 *
 * Failure policy (enforced by callers and documented in .env.example):
 *   - rate limits fail open to local in-memory state;
 *   - new stream connections fail closed with HTTP 503;
 *   - health reports degraded until the store answers again.
 */
import { randomUUID } from "node:crypto";

export const SHARED_STATE_PREFIX = "kitewell";

/** Build a key under the configured namespace. */
export function sharedKey(prefix, ...parts) {
  return [prefix || SHARED_STATE_PREFIX, ...parts].join(":");
}

function liveCountAndPurge(members, now) {
  for (const [member, expiresAt] of members) {
    if (expiresAt <= now) members.delete(member);
  }
  return members.size;
}

/**
 * In-memory implementation. Stores relative TTLs against its own injectable
 * clock. Methods are synchronous; callers accept values or promises.
 */
export function createMemorySharedState({ now = Date.now, kind = "memory" } = {}) {
  const values = new Map(); // key -> { value, expiresAt }
  const counters = new Map(); // key -> { count, expiresAt }
  const sets = new Map(); // key -> Map(member -> expiresAt)

  function liveValue(key) {
    const entry = values.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now()) {
      values.delete(key);
      return undefined;
    }
    return entry.value;
  }

  function liveSet(key) {
    let members = sets.get(key);
    if (!members) {
      members = new Map();
      sets.set(key, members);
    }
    liveCountAndPurge(members, now());
    return members;
  }

  return {
    kind,
    incr(key, ttlMs) {
      const current = now();
      let entry = counters.get(key);
      if (!entry || entry.expiresAt <= current) {
        entry = { count: 0, expiresAt: current + ttlMs };
        counters.set(key, entry);
      }
      entry.count += 1;
      // Keep counters readable through get() too, matching a Redis store
      // where INCR and GET share the same key.
      values.set(key, { value: String(entry.count), expiresAt: entry.expiresAt });
      return { count: entry.count, ttlMs: Math.max(0, entry.expiresAt - current) };
    },
    get(key) {
      return liveValue(key) ?? null;
    },
    set(key, value, ttlMs) {
      values.set(key, { value: String(value), expiresAt: now() + ttlMs });
      return true;
    },
    del(key) {
      counters.delete(key);
      return values.delete(key);
    },
    addSetMember(key, member, ttlMs) {
      const members = liveSet(key);
      members.set(member, now() + ttlMs);
      return true;
    },
    refreshSetMember(key, member, ttlMs) {
      const current = now();
      const members = liveSet(key);
      if (!members.has(member)) return false;
      members.set(member, current + ttlMs);
      return true;
    },
    acquireSetMember(key, member, ttlMs, limit) {
      const current = now();
      const members = liveSet(key);
      if (members.has(member)) {
        members.set(member, current + ttlMs);
        return true;
      }
      if (members.size >= limit) return false;
      members.set(member, current + ttlMs);
      return true;
    },
    removeSetMember(key, member) {
      const members = sets.get(key);
      if (!members) return false;
      const removed = members.delete(member);
      if (members.size === 0) sets.delete(key);
      return removed;
    },
    getSetMembers(key) {
      const members = sets.get(key);
      if (!members) return [];
      liveCountAndPurge(members, now());
      return [...members.keys()];
    },
    ping() {
      return true;
    },
    close() {},
  };
}

const INCR_SCRIPT = [
  "local c = redis.call('INCR', KEYS[1])",
  "if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end",
  "local t = redis.call('PTTL', KEYS[1])",
  "return {c, t}",
].join("; ");

const ACQUIRE_SCRIPT = [
  "local base = ARGV[1]",
  "local member = ARGV[2]",
  "local ttl = ARGV[3]",
  "local limit = tonumber(ARGV[4])",
  "local ms = redis.call('SMEMBERS', KEYS[1])",
  "local live = 0",
  "for _, m in ipairs(ms) do",
  "  if m == member or redis.call('EXISTS', base .. m) == 1 then",
  "    if m ~= member then live = live + 1 end",
  "  else",
  "    redis.call('SREM', KEYS[1], m)",
  "  end",
  "end",
  "if live >= limit then return 0 end",
  "redis.call('SET', base .. member, '1', 'PX', ttl)",
  "redis.call('SADD', KEYS[1], member)",
  "return 1",
].join("; ");

const REFRESH_SCRIPT = [
  "if redis.call('SET', KEYS[1], '1', 'PX', ARGV[1], 'XX') then return 1 end",
  "return 0",
].join("; ");

const MEMBERS_SCRIPT = [
  "local base = ARGV[1]",
  "local out = {}",
  "for _, m in ipairs(redis.call('SMEMBERS', KEYS[1])) do",
  "  if redis.call('EXISTS', base .. m) == 1 then out[#out + 1] = m",
  "  else redis.call('SREM', KEYS[1], m) end",
  "end",
  "return out",
].join("; ");

/**
 * Networked key-value implementation speaking the Redis REST command format:
 * POST <url> with a JSON array such as ["GET", "kitewell:key"]. Works with
 * Upstash Redis REST or any compatible endpoint. Relative millisecond TTLs are
 * evaluated by the store, never by the instance clock.
 */
export function createNetworkedSharedState({
  url,
  token,
  prefix = SHARED_STATE_PREFIX,
  fetchImpl = globalThis.fetch,
  timeoutMs = 2_000,
} = {}) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
    throw new TypeError("SHARED_STATE_URL must be an http(s) URL");
  }
  if (typeof fetchImpl !== "function") {
    throw new TypeError("A fetch implementation is required for networked shared state");
  }
  const endpoint = url.replace(/\/+$/, "");
  const keyFor = (key) => sharedKey(prefix, key);
  const memberPrefix = (key) => `${keyFor(key)}:m:`;
  const memberKey = (key, member) => `${memberPrefix(key)}${encodeURIComponent(member)}`;
  const indexKey = (key) => `${keyFor(key)}:set`;

  async function command(args) {
    const headers = { "content-type": "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    const options = {
      method: "POST",
      headers,
      body: JSON.stringify(args),
    };
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      options.signal = AbortSignal.timeout(timeoutMs);
    }
    const response = await fetchImpl(endpoint, options);
    if (!response.ok) {
      throw new Error(`Shared state store responded with ${response.status}`);
    }
    const payload = await response.json();
    if (payload && typeof payload === "object" && "error" in payload && payload.error) {
      throw new Error("Shared state store rejected the command");
    }
    return payload?.result;
  }

  return {
    kind: "networked",
    async incr(key, ttlMs) {
      const result = await command([
        "EVAL", INCR_SCRIPT, "1", keyFor(key), String(Math.max(1, Math.ceil(ttlMs))),
      ]);
      const count = Number(Array.isArray(result) ? result[0] : result);
      const remaining = Array.isArray(result) ? Number(result[1]) : ttlMs;
      return {
        count: Number.isFinite(count) ? count : 1,
        ttlMs: Number.isFinite(remaining) && remaining >= 0 ? remaining : ttlMs,
      };
    },
    async get(key) {
      const result = await command(["GET", keyFor(key)]);
      return result == null ? null : String(result);
    },
    async set(key, value, ttlMs) {
      await command(["SET", keyFor(key), String(value), "PX", String(Math.max(1, Math.ceil(ttlMs)))]);
      return true;
    },
    async del(key) {
      return Boolean(await command(["DEL", keyFor(key)]));
    },
    async addSetMember(key, member, ttlMs) {
      await command(["SET", memberKey(key, member), "1", "PX", String(Math.max(1, Math.ceil(ttlMs)))]);
      await command(["SADD", indexKey(key), member]);
      return true;
    },
    async refreshSetMember(key, member, ttlMs) {
      const result = await command([
        "EVAL", REFRESH_SCRIPT, "1", memberKey(key, member), String(Math.max(1, Math.ceil(ttlMs))),
      ]);
      return Boolean(Number(result));
    },
    async acquireSetMember(key, member, ttlMs, limit) {
      const result = await command([
        "EVAL", ACQUIRE_SCRIPT, "1", indexKey(key),
        memberPrefix(key), member, String(Math.max(1, Math.ceil(ttlMs))), String(limit),
      ]);
      return Boolean(Number(result));
    },
    async removeSetMember(key, member) {
      await command(["DEL", memberKey(key, member)]);
      return Boolean(await command(["SREM", indexKey(key), member]));
    },
    async getSetMembers(key) {
      const result = await command(["EVAL", MEMBERS_SCRIPT, "1", indexKey(key), memberPrefix(key)]);
      return Array.isArray(result) ? result.map(String) : [];
    },
    async ping() {
      const result = await command(["PING"]);
      return result === "PONG" || result === "pong" || result === true;
    },
    close() {},
  };
}

/**
 * Pick the shared-state backend from configuration. Leaving
 * SHARED_STATE_URL unset keeps the single-process in-memory implementation.
 */
export function createSharedStateFromEnv(env = {}) {
  const url = typeof env.SHARED_STATE_URL === "string" ? env.SHARED_STATE_URL.trim() : "";
  if (!url) return createMemorySharedState();
  return createNetworkedSharedState({
    url,
    token: env.SHARED_STATE_TOKEN,
    prefix: env.SHARED_STATE_PREFIX || SHARED_STATE_PREFIX,
  });
}

/** Default instance id: INSTANCE_ID when set, otherwise a random id. */
export function resolveInstanceId(env = {}, fallback = randomUUID()) {
  const configured = typeof env.INSTANCE_ID === "string" ? env.INSTANCE_ID.trim() : "";
  return configured || fallback;
}

/**
 * A store for `createRateLimiter` that counts in shared state, so every
 * instance draws on one quota. It keeps a fixed window per group and client
 * (one atomic increment with a relative expiry). When the shared store fails
 * the request is counted in `fallback`, this instance's own store.
 */
export function createSharedRateLimitStore({
  state,
  prefix = SHARED_STATE_PREFIX,
  fallback,
  onStoreError,
  onStoreOk,
} = {}) {
  if (!state) throw new TypeError("A shared state is required");
  if (!fallback) throw new TypeError("A fallback store is required");
  return {
    async consume(request) {
      const { group, client, max, windowMs } = request;
      let counted;
      try {
        counted = await state.incr(sharedKey(prefix, "rl", group, client), windowMs);
      } catch (error) {
        onStoreError?.("rateLimit", error);
        return fallback.consume(request);
      }
      onStoreOk?.();
      const allowed = counted.count <= max;
      return {
        allowed,
        remaining: Math.max(0, max - counted.count),
        resetMs: counted.ttlMs,
        retryAfterMs: allowed ? 0 : counted.ttlMs,
      };
    },
  };
}
