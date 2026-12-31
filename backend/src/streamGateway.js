import { randomUUID } from "node:crypto";
import * as StellarSdk from "@stellar/stellar-sdk";
import { mapTransactionFee } from "./transactionFee.js";
import {
  SHARED_STATE_PREFIX,
  createMemorySharedState,
  sharedKey,
} from "./sharedState.js";

export const STREAM_LIMITS = Object.freeze({ perClient: 4, connections: 100, upstreams: 100, sendBytes: 64 * 1024, replay: 128, lingerMs: 5000, heartbeatMs: 15000, leaseMs: 30000 });
const TYPES = ["payments", "effects"];

export function encodeStreamId(cursors) {
  return Buffer.from(JSON.stringify(cursors)).toString("base64url");
}

export function decodeStreamId(value) {
  if (!value) return {};
  const parsed = JSON.parse(Buffer.from(value, "base64url").toString());
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
      Object.entries(parsed).some(([type, token]) => !TYPES.includes(type) || typeof token !== "string" || !/^\d+(?:-\d+)?$/.test(token))) {
    throw new Error("Invalid stream cursor");
  }
  return parsed;
}

function after(left, right) {
  if (!right) return true;
  if (left === right) return false;
  const numeric = /^\d+(?:-\d+)?$/.test(left) && /^\d+(?:-\d+)?$/.test(right);
  if (!numeric) return left !== right;
  const a = left.split("-").map(BigInt);
  const b = right.split("-").map(BigInt);
  return a[0] > b[0] || (a[0] === b[0] && (a[1] ?? 0n) > (b[1] ?? 0n));
}

function payment(record, explorerBase) {
  return {
    id: record.id, from: record.from, to: record.to, amount: record.amount,
    asset_type: record.asset_type, asset_code: record.asset_code || "XLM",
    transaction_hash: record.transaction_hash, created_at: record.created_at,
    ...mapTransactionFee(record.transaction),
    ...(typeof record.transaction?.memo_type === "string" ? {
      memo_type: record.transaction.memo_type, memo: record.transaction.memo ?? null,
      memo_bytes: record.transaction.memo_bytes ?? null,
    } : {}),
    explorerUrl: `${explorerBase}/tx/${record.transaction_hash}`,
  };
}

/** One instance belongs to one Express app. Horizon builders are never shared across requests. */
export function createStreamGateway({
  serverFor,
  invalidate,
  limits = {},
  tracer = null,
  targetHostFor = () => "unknown",
  state,
  prefix = SHARED_STATE_PREFIX,
  instanceId = randomUUID(),
  onStoreError,
  onStoreOk,
}) {
  const settings = { ...STREAM_LIMITS, ...limits };
  const shared = state || createMemorySharedState();
  const streams = new Map();
  const clients = new Set();
  let closed = false;
  const globalClientsKey = sharedKey(prefix, "stream", "clients");
  const addressKey = (address) => sharedKey(prefix, "stream", "clients", address);

  function send(client, type, data, id) {
    if (client.closed) return;
    const frame = `${type ? `event: ${type}\n` : ""}${id ? `id: ${id}\n` : ""}data: ${JSON.stringify(data)}\n\n`;
    // writableLength includes data already queued by Node for this socket.
    if (client.res.writableLength + Buffer.byteLength(frame) > settings.sendBytes) {
      client.res.write('event: slow-consumer\ndata: {"reason":"send buffer exceeded"}\n\n');
      detach(client);
      return;
    }
    client.res.write(frame);
  }

  function releaseLeases(client) {
    if (!client.member) return;
    const member = client.member;
    client.member = null;
    try {
      for (const key of [addressKey(client.address), globalClientsKey]) {
        const result = shared.removeSetMember(key, member);
        if (result && typeof result.then === "function") {
          result.catch((error) => onStoreError?.("streams", error));
        }
      }
    } catch (error) {
      onStoreError?.("streams", error);
    }
  }

  function refreshLeases(client) {
    if (client.closed || !client.member) return;
    const member = client.member;
    for (const key of [addressKey(client.address), globalClientsKey]) {
      try {
        const result = shared.refreshSetMember(key, member, settings.leaseMs);
        if (result && typeof result.then === "function") {
          result.then(
            (refreshed) => {
              if (refreshed === false) onStoreError?.("streams", new Error("stream lease expired"));
              else onStoreOk?.();
            },
            (error) => onStoreError?.("streams", error),
          );
        } else if (result === false) {
          onStoreError?.("streams", new Error("stream lease expired"));
        } else {
          onStoreOk?.();
        }
      } catch (error) {
        onStoreError?.("streams", error);
      }
    }
  }

  function detach(client) {
    if (client.closed) return;
    client.closed = true;
    clearInterval(client.heartbeat);
    clearInterval(client.leaseRefresh);
    clients.delete(client);
    releaseLeases(client);
    for (const stream of client.streams) {
      stream.clients.delete(client);
      if (!stream.clients.size) {
        stream.linger = setTimeout(() => {
          if (stream.clients.size) return;
          stop(stream);
          streams.delete(stream.key);
        }, settings.lingerMs);
        stream.linger.unref?.();
      }
    }
    client.res.end();
  }

  function stop(stream) {
    stream.generation++;
    clearTimeout(stream.retry);
    clearTimeout(stream.linger);
    stream.stop?.();
    stream.stop = null;
    stream.retry = null;
    if (stream.reconnectSpan) {
      tracer?.endSpan(stream.reconnectSpan, { attributes: { outcome: "stopped" } });
      stream.reconnectSpan = null;
    }
  }

  function open(stream) {
    stream.retry = null;
    if (closed || !stream.clients.size) return;
    const generation = ++stream.generation;
    const spanAttributes = {
      "server.address": stream.targetHost,
      "stream.operation": stream.type,
      "stream.type": stream.type,
      "stellar.account": stream.account,
    };
    let openSpan = null;
    if (tracer && stream.trace) {
      // Any pending reconnect span ends now that a connection attempt starts.
      if (stream.reconnectSpan) {
        tracer.endSpan(stream.reconnectSpan, { attributes: { outcome: "connected" } });
        stream.reconnectSpan = null;
      }
      openSpan = tracer.startSpan({
        name: "stream.open",
        kind: "CLIENT",
        parent: stream.trace,
        attributes: spanAttributes,
      });
    }
    try {
      let builder = serverFor(stream.network)[stream.type]().forAccount(stream.account).cursor(stream.lastToken || "now");
      if (stream.type === "payments" && typeof builder.join === "function") builder = builder.join("transactions");
      stream.stop = builder.stream({
        onmessage(record) {
          if (generation !== stream.generation || !record?.paging_token) return;
          const token = String(record.paging_token);
          if (!after(token, stream.lastToken)) return;
          stream.attempt = 0;
          stream.lastToken = token;
          stream.buffer.push(record);
          if (stream.buffer.length > settings.replay) stream.buffer.shift();
          invalidate(stream.network, stream.account);
          for (const client of stream.clients) deliver(client, stream, record);
        },
        onerror() {
          if (generation !== stream.generation || closed) return;
          stream.generation++;
          stream.stop?.();
          stream.stop = null;
          if (tracer && stream.trace && !stream.reconnectSpan) {
            stream.reconnectSpan = tracer.startSpan({
              name: "stream.reconnect",
              kind: "CLIENT",
              parent: stream.trace,
              attributes: { ...spanAttributes, "stream.reason": "upstream-error" },
            });
          }
          for (const client of stream.clients) send(client, "reconnecting", { type: stream.type });
          stream.retry = setTimeout(() => open(stream), Math.min(30000, 500 * 2 ** stream.attempt++));
          stream.retry.unref?.();
        },
      });
      if (openSpan) tracer?.endSpan(openSpan, { attributes: { outcome: "started" } });
    } catch (error) {
      if (openSpan) tracer?.endSpan(openSpan, { error, attributes: { outcome: "error" } });
      if (stream.reconnectSpan) {
        tracer?.endSpan(stream.reconnectSpan, { error, attributes: { outcome: "error" } });
        stream.reconnectSpan = null;
      }
      for (const client of stream.clients) send(client, "reconnecting", { type: stream.type });
      stream.retry = setTimeout(() => open(stream), Math.min(30000, 500 * 2 ** stream.attempt++));
      stream.retry.unref?.();
    }
  }

  function deliver(client, stream, record) {
    if (client.closed) return;
    const token = String(record.paging_token);
    if (!after(token, client.cursors[stream.type])) return;
    if (client.replaying.has(stream.type)) {
      client.pending.get(stream.type).push(record);
      if (client.pending.get(stream.type).length > settings.replay) {
        send(client, "slow-consumer", { reason: "replay queue exceeded" });
        detach(client);
      }
      return;
    }
    client.cursors[stream.type] = token;
    if (stream.type === "payments" && record.type !== "payment") return;
    send(client, stream.type === "payments" ? "payment" : "effect",
      stream.type === "payments" ? payment(record, client.explorerBase) : record,
      encodeStreamId(client.cursors));
  }

  async function replay(client, stream, cursor) {
    if (!cursor) return;
    const snapshot = stream.lastToken;
    if (snapshot && !after(snapshot, cursor)) return;
    // The cursor itself must still be present. Otherwise Horizon supplies the gap.
    const index = stream.buffer.findIndex((record) => String(record.paging_token) === cursor);
    if (index >= 0) {
      for (const record of stream.buffer.slice(index + 1)) deliverReplay(client, stream, record);
      return;
    }
    let token = cursor;
    // Horizon pages after a cursor. Stop at the snapshot, then drain live events.
    while (!client.closed && (!snapshot || after(snapshot, token))) {
      let builder = serverFor(stream.network)[stream.type]().forAccount(stream.account).order("asc").cursor(token).limit(200);
      if (stream.type === "payments" && typeof builder.join === "function") builder = builder.join("transactions");
      const page = await builder.call();
      if (!page.records?.length) break;
      for (const record of page.records) {
        const next = String(record.paging_token);
        if (!after(next, token)) continue;
        token = next;
        if (snapshot && after(next, snapshot)) return;
        deliverReplay(client, stream, record);
      }
      if (page.records.length < 200) break;
    }
  }

  function deliverReplay(client, stream, record) {
    client.replaying.delete(stream.type);
    deliver(client, stream, record);
    client.replaying.add(stream.type);
  }

  async function join(client, stream, cursor) {
    try {
      await replay(client, stream, cursor);
      if (client.closed) return;
      client.replaying.delete(stream.type);
      for (const record of client.pending.get(stream.type)) deliver(client, stream, record);
      client.pending.delete(stream.type);
    } catch {
      send(client, "replay-error", { type: stream.type, reason: "Could not resume from Horizon" });
      detach(client);
    }
  }

  async function handle(req, res, network) {
    if (closed) return res.status(503).json({ error: "Stream gateway is shutting down" });
    const { address: account } = req.params;
    if (!StellarSdk.StrKey.isValidEd25519PublicKey(account)) return res.status(400).json({ error: "Invalid Stellar public key" });
    const rawTypes = req.query.types ?? "payments,effects";
    if (typeof rawTypes !== "string") return res.status(400).json({ error: "Invalid stream types" });
    const types = rawTypes.split(",");
    if (!types.length || new Set(types).size !== types.length || types.some((type) => !TYPES.includes(type))) return res.status(400).json({ error: "Invalid stream types" });
    let cursors;
    try {
      cursors = decodeStreamId(req.get("Last-Event-ID"));
      if (!req.get("Last-Event-ID") && req.query.cursor) {
        if (typeof req.query.cursor !== "string" || !/^\d+(?:-\d+)?$/.test(req.query.cursor)) throw new Error();
        cursors.payments = req.query.cursor;
      }
    } catch { return res.status(400).json({ error: "Invalid stream cursor" }); }
    // req.ip honours the app's trust-proxy setting; when that is off it is the
    // socket peer address and forwarding headers are ignored.
    const address = req.ip || req.socket?.remoteAddress || "unknown";
    const needed = types.filter((type) => !streams.has(`${network.network}:${account}:${type}`));
    if (streams.size + needed.length > settings.upstreams) return res.status(503).json({ error: "Upstream stream limit reached" });

    const member = `${instanceId}:${randomUUID()}`;
    const clientKey = addressKey(address);
    let perAddressAcquired = false;
    try {
      perAddressAcquired = await shared.acquireSetMember(clientKey, member, settings.leaseMs, settings.perClient);
      if (!perAddressAcquired) return res.status(429).json({ error: "Stream connection limit reached" });
      const globalAcquired = await shared.acquireSetMember(globalClientsKey, member, settings.leaseMs, settings.connections);
      if (!globalAcquired) {
        const cleanup = shared.removeSetMember(clientKey, member);
        if (cleanup && typeof cleanup.catch === "function") cleanup.catch(() => {});
        return res.status(429).json({ error: "Stream connection limit reached" });
      }
      onStoreOk?.();
    } catch (error) {
      if (perAddressAcquired) {
        try {
          const cleanup = shared.removeSetMember(clientKey, member);
          if (cleanup && typeof cleanup.catch === "function") cleanup.catch(() => {});
        } catch { /* the store is already unreachable; leases expire on their own */ }
      }
      onStoreError?.("streams", error);
      return res.status(503).json({ error: "Stream state unavailable" });
    }

    res.status(200).set({ "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no", Connection: "keep-alive" });
    res.flushHeaders();
    const client = { res, address, member, explorerBase: network.explorerBase, cursors: { ...cursors }, closed: false,
      streams: [], replaying: new Set(types), pending: new Map(types.map((type) => [type, []])),
      trace: req.trace ? { traceId: req.trace.traceId, spanId: req.trace.spanId, sampled: req.trace.sampled } : null };
    clients.add(client);
    req.on("close", () => detach(client));
    req.on("error", () => detach(client));
    res.on("close", () => detach(client));
    res.on("error", () => detach(client));
    client.heartbeat = setInterval(() => {
      if (client.closed) return;
      // A socket that went away without a close event is cleaned up here as
      // well; its leases would also expire on their own.
      if (res.destroyed || res.writableEnded) {
        detach(client);
        return;
      }
      if (res.writableLength + 13 > settings.sendBytes) {
        res.write('event: slow-consumer\ndata: {"reason":"send buffer exceeded"}\n\n');
        detach(client);
      } else res.write(": heartbeat\n\n");
    }, settings.heartbeatMs);
    client.heartbeat.unref?.();
    client.leaseRefresh = setInterval(
      () => refreshLeases(client),
      Math.max(25, Math.min(settings.heartbeatMs, Math.floor(settings.leaseMs / 3))),
    );
    client.leaseRefresh.unref?.();
    send(client, "ready", { types });
    // A long-lived SSE connection must not hold its request span open for
    // hours: record the connection span now; later upstream work uses short
    // open/reconnect child spans on the same trace.
    if (typeof req.trace?.endServerSpan === "function") req.trace.endServerSpan({});
    for (const type of types) {
      const key = `${network.network}:${account}:${type}`;
      let stream = streams.get(key);
      if (!stream) {
        stream = { key, network: network.network, account, type, clients: new Set(), buffer: [], lastToken: null, generation: 0, attempt: 0,
          trace: client.trace, targetHost: targetHostFor(network.network), reconnectSpan: null };
        streams.set(key, stream);
      }
      clearTimeout(stream.linger);
      stream.clients.add(client);
      client.streams.push(stream);
      if (!stream.stop && !stream.retry) open(stream);
      void join(client, stream, cursors[type]);
    }
  }

  function shutdown() {
    closed = true;
    for (const client of [...clients]) { send(client, "shutdown", { reason: "server stopping" }); detach(client); }
    for (const stream of streams.values()) stop(stream);
    streams.clear();
  }
  return { handle, shutdown };
}
