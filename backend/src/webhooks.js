import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { GuardedFetchError, assertPublicHttpsUrl, guardedFetch } from "./guardedFetch.js";

export const WEBHOOK_SUBSCRIPTION_PREFIX = "webhook:sub:";
export const WEBHOOK_DELIVERY_PREFIX = "webhook:delivery:";
export const DEFAULT_WEBHOOK_KINDS = Object.freeze([
  "register",
  "rename",
  "unregister",
  "paused",
]);
export const ROTATION_OVERLAP_MS = 60 * 60 * 1000;
export const DEFAULT_MAX_ATTEMPTS = 5;
export const DEFAULT_BASE_DELAY_MS = 1_000;
export const DEFAULT_MAX_DELAY_MS = 60_000;
export const DEFAULT_DELIVERY_TIMEOUT_MS = 5_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024;
export const MAX_SUBSCRIPTIONS_PER_OWNER = 10;

/** HMAC signature over `${timestamp}.${body}`. */
export function signWebhookPayload(secret, timestamp, body) {
  return createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");
}

/** Verify a signature header (`sha256=<hex>` or plain hex). */
export function verifyWebhookSignature({
  secret,
  timestamp,
  body,
  signature,
  now = () => Date.now(),
  toleranceSec = 300,
}) {
  if (!secret || !timestamp || typeof body !== "string" || !signature) return false;
  const timestampNumber = Number(timestamp);
  if (!Number.isFinite(timestampNumber)) return false;
  if (toleranceSec > 0) {
    const ageSec = Math.abs(now() / 1000 - timestampNumber);
    if (ageSec > toleranceSec) return false;
  }
  const raw = String(signature).startsWith("sha256=")
    ? String(signature).slice("sha256=".length)
    : String(signature);
  const expected = signWebhookPayload(secret, timestamp, body);
  const left = Buffer.from(raw, "utf8");
  const right = Buffer.from(expected, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/** Exponential backoff with jitter, in milliseconds. */
export function retryDelayMs(attempt, {
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
  maxDelayMs = DEFAULT_MAX_DELAY_MS,
  jitter = Math.random,
} = {}) {
  const exponent = Math.min(baseDelayMs * 2 ** Math.max(0, attempt - 1), maxDelayMs);
  const random = Math.min(1, Math.max(0, Number(jitter()) || 0));
  return Math.round(exponent * (0.5 + 0.5 * random));
}

function subscriptionView(record) {
  const { secret: _secret, previousSecret: _previousSecret, ...view } = record;
  return view;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Persisted webhook subscription and delivery manager.
 */
export function createWebhookManager({
  store,
  now = () => Date.now(),
  resolveHost,
  randomSecret = () => randomBytes(32).toString("hex"),
  rotationOverlapMs = ROTATION_OVERLAP_MS,
  maxSubscriptionsPerOwner = MAX_SUBSCRIPTIONS_PER_OWNER,
} = {}) {
  if (!store) throw new Error("Webhook manager requires a store.");

  // `owner` is the authenticated subject. When it is given, only that
  // subject's records are visible; the dispatcher passes none and sees all.
  async function listSubscriptions({ owner } = {}) {
    const rows = await store.range({ prefix: WEBHOOK_SUBSCRIPTION_PREFIX });
    const records = rows.map((row) => row.value);
    return owner === undefined ? records : records.filter((record) => record.owner === owner);
  }

  async function getSubscription(id, { owner } = {}) {
    if (typeof id !== "string" || !id) return null;
    const record = (await store.get(`${WEBHOOK_SUBSCRIPTION_PREFIX}${id}`)) ?? null;
    if (record && owner !== undefined && record.owner !== owner) return null;
    return record;
  }

  async function createSubscription({ url, kinds, address = null, network = null, owner = null }) {
    if (owner !== null && (await listSubscriptions({ owner })).length >= maxSubscriptionsPerOwner) {
      throw Object.assign(
        new Error(`At most ${maxSubscriptionsPerOwner} subscriptions are allowed per account.`),
        { status: 409, code: "subscription_limit" },
      );
    }
    if (typeof url !== "string" || !url.trim()) {
      throw Object.assign(new Error("A target URL is required."), { status: 400, code: "invalid_url" });
    }
    let normalizedUrl;
    try {
      normalizedUrl = (await assertPublicHttpsUrl(url.trim(), { resolveHost })).url.toString();
    } catch (error) {
      throw Object.assign(
        new Error(error?.message || "The target URL is not allowed."),
        { status: 400, code: error?.code || "invalid_url" },
      );
    }
    const normalizedKinds = Array.isArray(kinds) && kinds.length > 0
      ? [...new Set(kinds.map((kind) => String(kind).trim()).filter(Boolean))]
      : [...DEFAULT_WEBHOOK_KINDS];
    if (normalizedKinds.length === 0) {
      throw Object.assign(new Error("At least one event kind is required."), { status: 400, code: "invalid_kinds" });
    }
    const id = randomBytes(12).toString("hex");
    const secret = randomSecret();
    const record = {
      id,
      owner,
      url: normalizedUrl,
      kinds: normalizedKinds,
      address: typeof address === "string" && address.trim() ? address.trim() : null,
      network: typeof network === "string" && network ? network : null,
      state: "active",
      createdAt: new Date(now()).toISOString(),
      secret,
      previousSecret: null,
      previousSecretExpiresAt: null,
      rotatedAt: null,
      cursor: null,
    };
    await store.put(`${WEBHOOK_SUBSCRIPTION_PREFIX}${id}`, record);
    return { ...subscriptionView(record), secret };
  }

  async function rotateSecret(id, scope) {
    const record = await getSubscription(id, scope);
    if (!record) return null;
    const secret = randomSecret();
    const updated = {
      ...record,
      previousSecret: record.secret,
      previousSecretExpiresAt: now() + rotationOverlapMs,
      secret,
      rotatedAt: new Date(now()).toISOString(),
    };
    await store.put(`${WEBHOOK_SUBSCRIPTION_PREFIX}${id}`, updated);
    return {
      ...subscriptionView(updated),
      secret,
      previousSecretExpiresAt: updated.previousSecretExpiresAt,
    };
  }

  async function deleteSubscription(id, scope) {
    const record = await getSubscription(id, scope);
    if (!record) return false;
    await store.delete(`${WEBHOOK_SUBSCRIPTION_PREFIX}${id}`);
    return true;
  }

  async function setState(id, state, scope) {
    const record = await getSubscription(id, scope);
    if (!record) return null;
    const updated = { ...record, state };
    await store.put(`${WEBHOOK_SUBSCRIPTION_PREFIX}${id}`, updated);
    return subscriptionView(updated);
  }

  async function listDeliveries({ subscriptionId, status, limit = 100, owner } = {}) {
    const rows = await store.range({ prefix: WEBHOOK_DELIVERY_PREFIX });
    const deliveries = rows.map((row) => row.value);
    const owned = owner === undefined
      ? null
      : new Set((await listSubscriptions({ owner })).map((record) => record.id));
    const filtered = deliveries.filter((delivery) => {
      if (owned && !owned.has(delivery.subscriptionId)) return false;
      if (subscriptionId && delivery.subscriptionId !== subscriptionId) return false;
      if (status && delivery.status !== status) return false;
      return true;
    });
    // Newest first for the dead-letter view.
    filtered.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return filtered.slice(0, Math.min(Math.max(Number(limit) || 100, 1), 500));
  }

  async function getDelivery(id) {
    return (await store.get(`${WEBHOOK_DELIVERY_PREFIX}${id}`)) ?? null;
  }

  async function replayDelivery(id, scope) {
    const delivery = await getDelivery(id);
    if (!delivery) return null;
    const subscription = await getSubscription(delivery.subscriptionId, scope);
    if (!subscription) return null;
    const updated = {
      ...delivery,
      status: "pending",
      attempts: 0,
      nextAttemptAt: now(),
      lastError: null,
      lastStatusCode: null,
      replayedAt: new Date(now()).toISOString(),
    };
    await store.transaction(async (tx) => {
      tx.put(`${WEBHOOK_DELIVERY_PREFIX}${id}`, updated);
      if (subscription.state === "paused") {
        tx.put(`${WEBHOOK_SUBSCRIPTION_PREFIX}${subscription.id}`, {
          ...subscription,
          state: "active",
        });
      }
    });
    return updated;
  }

  async function metrics({ owner } = {}) {
    const subscriptions = await listSubscriptions({ owner });
    const ids = new Set(subscriptions.map((record) => record.id));
    const deliveries = (await store.range({ prefix: WEBHOOK_DELIVERY_PREFIX }))
      .map((row) => row.value)
      .filter((delivery) => owner === undefined || ids.has(delivery.subscriptionId));
    const counts = { pending: 0, delivered: 0, dead: 0 };
    let attempts = 0;
    for (const delivery of deliveries) {
      counts[delivery.status] = (counts[delivery.status] || 0) + 1;
      attempts += Number(delivery.attempts) || 0;
    }
    return {
      subscriptions: subscriptions.length,
      activeSubscriptions: subscriptions.filter((sub) => sub.state === "active").length,
      pausedSubscriptions: subscriptions.filter((sub) => sub.state === "paused").length,
      deliveries: deliveries.length,
      pending: counts.pending,
      delivered: counts.delivered,
      deadLettered: counts.dead,
      attempts,
    };
  }

  return {
    listSubscriptions,
    getSubscription,
    createSubscription,
    rotateSecret,
    deleteSubscription,
    pause: (id, scope) => setState(id, "paused", scope),
    resume: (id, scope) => setState(id, "active", scope),
    listDeliveries,
    getDelivery,
    replayDelivery,
    metrics,
    subscriptionView,
  };
}

/**
 * Delivery worker reading the indexer's ordered event log with a durable
 * cursor per subscription.
 */
export function createWebhookDispatcher({
  store,
  manager,
  now = () => Date.now(),
  sleep = defaultSleep,
  fetchFn,
  resolveHost,
  timeoutMs = DEFAULT_DELIVERY_TIMEOUT_MS,
  maxBytes = DEFAULT_MAX_RESPONSE_BYTES,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
  maxDelayMs = DEFAULT_MAX_DELAY_MS,
  jitter = Math.random,
  intervalMs = 5_000,
} = {}) {
  if (!store) throw new Error("Webhook dispatcher requires a store.");
  const subscriptions = manager ?? createWebhookManager({ store, now, resolveHost });
  let stopped = true;
  let running = null;

  function eventMatches(subscription, event) {
    if (subscription.network && event.network && event.network !== subscription.network) {
      return false;
    }
    if (Array.isArray(subscription.kinds) && !subscription.kinds.includes(event.kind)) {
      return false;
    }
    if (subscription.address && event.address !== subscription.address) {
      return false;
    }
    return true;
  }

  async function enqueueNewEvents() {
    const created = [];
    const allSubscriptions = await subscriptions.listSubscriptions();
    for (const subscription of allSubscriptions) {
      const start = subscription.cursor ? `${subscription.cursor}\0` : "idx:evt:";
      const rows = await store.range({ prefix: "idx:evt:", start, limit: 10_000 });
      let cursor = subscription.cursor;
      for (const row of rows) {
        const event = await store.get(`event:${row.value}`);
        cursor = row.key;
        if (!event) continue;
        if (subscription.state === "paused") continue;
        if (!eventMatches(subscription, event)) continue;
        const deliveryId = `${subscription.id}:${encodeURIComponent(event.id)}`;
        const key = `${WEBHOOK_DELIVERY_PREFIX}${deliveryId}`;
        const existing = await store.get(key);
        if (existing) continue;
        const delivery = {
          id: deliveryId,
          subscriptionId: subscription.id,
          eventId: event.id,
          ledger: event.ledger,
          kind: event.kind,
          address: event.address ?? null,
          status: "pending",
          attempts: 0,
          maxAttempts,
          nextAttemptAt: now(),
          createdAt: new Date(now()).toISOString(),
          lastAttemptAt: null,
          lastError: null,
          lastStatusCode: null,
          deliveredAt: null,
          deadAt: null,
          history: [],
        };
        await store.transaction(async (tx) => {
          tx.put(key, delivery);
          tx.put(`${WEBHOOK_SUBSCRIPTION_PREFIX}${subscription.id}`, {
            ...subscription,
            cursor,
          });
        });
        created.push(delivery);
      }
      if (cursor && cursor !== subscription.cursor) {
        // Advance past skipped/unmatched rows too, so old events are not
        // rescanned forever.
        const latest = await subscriptions.getSubscription(subscription.id);
        if (latest && latest.cursor !== cursor) {
          await store.put(`${WEBHOOK_SUBSCRIPTION_PREFIX}${subscription.id}`, {
            ...latest,
            cursor,
          });
        }
      }
    }
    return created;
  }

  function buildPayload(subscription, event) {
    return {
      id: event.id,
      eventId: event.id,
      ledger: event.ledger,
      contractId: event.contractId,
      kind: event.kind,
      address: event.address ?? null,
      payload: event.payload ?? null,
      network: event.network ?? subscription.network ?? null,
      subscriptionId: subscription.id,
    };
  }

  async function deliverOne(delivery) {
    const subscription = await subscriptions.getSubscription(delivery.subscriptionId);
    if (!subscription) {
      const missing = {
        ...delivery,
        status: "dead",
        lastError: "Subscription no longer exists.",
        deadAt: new Date(now()).toISOString(),
      };
      await store.put(`${WEBHOOK_DELIVERY_PREFIX}${delivery.id}`, missing);
      return { outcome: "dead", delivery: missing };
    }
    const event = await store.get(`event:${delivery.eventId}`);
    if (!event) {
      const missing = {
        ...delivery,
        status: "dead",
        lastError: "Indexed event no longer exists.",
        deadAt: new Date(now()).toISOString(),
      };
      await store.put(`${WEBHOOK_DELIVERY_PREFIX}${delivery.id}`, missing);
      return { outcome: "dead", delivery: missing };
    }
    const payload = JSON.stringify(buildPayload(subscription, event));
    const timestamp = String(Math.floor(now() / 1000));
    const signature = signWebhookPayload(subscription.secret, timestamp, payload);
    const headers = {
      "Content-Type": "application/json",
      "User-Agent": "Kitewell-Webhooks/1",
      "X-Kitewell-Event-Id": String(event.id),
      "X-Kitewell-Delivery-Id": delivery.id,
      "X-Kitewell-Timestamp": timestamp,
      "X-Kitewell-Signature": `sha256=${signature}`,
    };
    if (
      subscription.previousSecret &&
      Number(subscription.previousSecretExpiresAt) > now()
    ) {
      headers["X-Kitewell-Signature-Previous"] =
        `sha256=${signWebhookPayload(subscription.previousSecret, timestamp, payload)}`;
    }
    const attempt = Number(delivery.attempts || 0) + 1;
    const attemptedAt = new Date(now()).toISOString();
    let statusCode = null;
    let error = null;
    let succeeded = false;
    try {
      await assertPublicHttpsUrl(subscription.url, { resolveHost });
      const response = await guardedFetch(subscription.url, {
        fetchFn,
        resolveHost,
        timeoutMs,
        maxBytes,
        headers,
        method: "POST",
        body: payload,
      });
      statusCode = response.status;
      if (response.ok) succeeded = true;
      else error = `Subscriber returned HTTP ${response.status}`;
    } catch (cause) {
      if (cause instanceof GuardedFetchError) {
        error = cause.message;
      } else {
        error = cause?.message || "Delivery failed.";
      }
    }
    const historyEntry = {
      attempt,
      at: attemptedAt,
      statusCode,
      ok: succeeded,
      error,
    };
    let updated;
    if (succeeded) {
      updated = {
        ...delivery,
        status: "delivered",
        attempts: attempt,
        lastAttemptAt: attemptedAt,
        lastError: null,
        lastStatusCode: statusCode,
        deliveredAt: attemptedAt,
        nextAttemptAt: null,
        history: [...(delivery.history || []), historyEntry].slice(-20),
      };
      await store.put(`${WEBHOOK_DELIVERY_PREFIX}${delivery.id}`, updated);
      return { outcome: "delivered", delivery: updated };
    }
    if (attempt >= maxAttempts) {
      updated = {
        ...delivery,
        status: "dead",
        attempts: attempt,
        lastAttemptAt: attemptedAt,
        lastError: error,
        lastStatusCode: statusCode,
        deadAt: attemptedAt,
        nextAttemptAt: null,
        history: [...(delivery.history || []), historyEntry].slice(-20),
      };
      await store.transaction(async (tx) => {
        tx.put(`${WEBHOOK_DELIVERY_PREFIX}${delivery.id}`, updated);
        const current = await tx.get(`${WEBHOOK_SUBSCRIPTION_PREFIX}${subscription.id}`);
        if (current) {
          tx.put(`${WEBHOOK_SUBSCRIPTION_PREFIX}${subscription.id}`, {
            ...current,
            state: "paused",
            pausedReason: "dead_letter",
            pausedAt: new Date(now()).toISOString(),
          });
        }
      });
      return { outcome: "dead", delivery: updated };
    }
    updated = {
      ...delivery,
      status: "pending",
      attempts: attempt,
      lastAttemptAt: attemptedAt,
      lastError: error,
      lastStatusCode: statusCode,
      nextAttemptAt: now() + retryDelayMs(attempt, { baseDelayMs, maxDelayMs, jitter }),
      history: [...(delivery.history || []), historyEntry].slice(-20),
    };
    await store.put(`${WEBHOOK_DELIVERY_PREFIX}${delivery.id}`, updated);
    return { outcome: "retry", delivery: updated };
  }

  async function processDueDeliveries() {
    const rows = await store.range({ prefix: WEBHOOK_DELIVERY_PREFIX });
    const results = [];
    for (const row of rows) {
      const delivery = row.value;
      if (delivery.status !== "pending") continue;
      if (Number(delivery.nextAttemptAt ?? 0) > now()) continue;
      const result = await deliverOne(delivery);
      results.push(result);
    }
    return results;
  }

  async function runOnce() {
    const created = await enqueueNewEvents();
    const attempts = await processDueDeliveries();
    return {
      enqueued: created.length,
      delivered: attempts.filter((item) => item.outcome === "delivered").length,
      retried: attempts.filter((item) => item.outcome === "retry").length,
      dead: attempts.filter((item) => item.outcome === "dead").length,
    };
  }

  async function loop() {
    while (!stopped) {
      try {
        await runOnce();
      } catch (error) {
        console.error("webhooks:", error?.message);
      }
      await sleep(intervalMs);
    }
  }

  return {
    manager: subscriptions,
    enqueueNewEvents,
    processDueDeliveries,
    deliverOne,
    runOnce,
    start() {
      if (!running) {
        stopped = false;
        running = loop();
      }
      return running;
    },
    async stop() {
      stopped = true;
      if (running) await running.catch(() => {});
      running = null;
    },
  };
}
