/**
 * Issue #861: W3C Trace Context and span recording for the backend.
 *
 * A request carries a `traceparent` header (or, for browser EventSource
 * streams, the same value as a query parameter). Valid inbound values keep
 * their trace id; absent or malformed values start a new trace. Every
 * upstream call (Horizon, Soroban RPC, stream open/reconnect) is a short
 * child span. Spans are exported through a pluggable exporter: no-op by
 * default, console for development, or OTLP over HTTP when configured.
 *
 * Untrusted inbound flags never force sampling: the local ratio decides for
 * a root trace, and a span marked as an error is always kept.
 */
import { randomBytes } from "node:crypto";
import { redactFields } from "./logRedact.js";

export const TRACEPARENT_HEADER = "traceparent";
export const TRACESTATE_HEADER = "tracestate";
export const MAX_TRACEPARENT_LENGTH = 55;

const TRACEPARENT_RE = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const ZERO_TRACE = "0".repeat(32);
const ZERO_SPAN = "0".repeat(16);

export function generateTraceId() {
  do {
    const id = randomBytes(16).toString("hex");
    if (id !== ZERO_TRACE) return id;
  } while (true);
}

export function generateSpanId() {
  do {
    const id = randomBytes(8).toString("hex");
    if (id !== ZERO_SPAN) return id;
  } while (true);
}

/**
 * Strictly parse a W3C `traceparent` value. Returns null for anything that
 * is not exact lowercase version-00 hex with non-zero ids and bounded size.
 */
export function parseTraceparent(value) {
  if (typeof value !== "string") return null;
  if (value.length === 0 || value.length > MAX_TRACEPARENT_LENGTH) return null;
  if (value !== value.trim() || /[\r\n]/.test(value)) return null;
  const match = TRACEPARENT_RE.exec(value);
  if (!match) return null;
  const [, version, traceId, parentId, flags] = match;
  if (version !== "00") return null;
  if (traceId === ZERO_TRACE || parentId === ZERO_SPAN) return null;
  return { traceId, parentId, flags };
}

export function formatTraceparent({ traceId, spanId, flags = "01" }) {
  return `00-${traceId}-${spanId}-${flags}`;
}

export function isSampledFlag(flags) {
  return (parseInt(flags, 16) & 0x01) === 1;
}

/** No-op exporter: keeps spans out of production logs unless configured. */
export const NOOP_EXPORTER = Object.freeze({ export() {} });

/**
 * Console exporter for development: one JSON line per finished span.
 */
export function createConsoleExporter(logger = console) {
  return {
    export(span) {
      try {
        const line = JSON.stringify(span);
        if (typeof logger?.log === "function") logger.log(line);
      } catch {
        /* exporting must never break a request */
      }
    },
  };
}

/**
 * OTLP exporter over HTTP/JSON. Never throws into the request path; a failed
 * export is logged as a warning and the span is dropped.
 */
export function createOtlpExporter({
  endpoint,
  serviceName = "kitewell-backend",
  fetchImpl = globalThis.fetch,
  logger = console,
} = {}) {
  const base = typeof endpoint === "string" ? endpoint.replace(/\/$/, "") : "";
  return {
    async export(span) {
      if (!base || typeof fetchImpl !== "function") return;
      const url = base.endsWith("/v1/traces") ? base : `${base}/v1/traces`;
      const attributes = Object.entries(span.attributes ?? {}).map(([key, value]) => ({
        key,
        value: { stringValue: String(value) },
      }));
      const payload = {
        resourceSpans: [
          {
            resource: {
              attributes: [{ key: "service.name", value: { stringValue: serviceName } }],
            },
            scopeSpans: [
              {
                scope: { name: "kitewell-tracing" },
                spans: [
                  {
                    traceId: span.traceId,
                    spanId: span.spanId,
                    parentSpanId: span.parentSpanId || undefined,
                    name: span.name,
                    kind: span.kind === "CLIENT" ? 3 : 2,
                    startTimeUnixNano: String(BigInt(Math.round(span.startTimeMs)) * 1000000n),
                    endTimeUnixNano: String(
                      BigInt(Math.round(span.startTimeMs + span.durationMs)) * 1000000n,
                    ),
                    attributes,
                    status: { code: span.status === "error" ? 2 : 1 },
                  },
                ],
              },
            ],
          },
        ],
      };
      try {
        await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
      } catch (error) {
        try {
          logger?.warn?.(`[tracing] OTLP export failed: ${error?.message ?? error}`);
        } catch {
          /* best effort */
        }
      }
    },
  };
}

/** In-memory exporter for tests and local inspection. */
export function createMemoryExporter() {
  const spans = [];
  return {
    spans,
    export(span) {
      spans.push(span);
    },
  };
}

function parseRatio(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(1, Math.max(0, number));
}

/**
 * Create a tracer bound to one app instance.
 *
 * @param {object} [options]
 * @param {string|object} [options.exporter] "noop" | "console" | "otlp" |
 *   `{ export(span) }`. If omitted, `TRACE_EXPORTER`/`OTEL_EXPORTER_OTLP_ENDPOINT`
 *   from `env` decide; no-op by default.
 * @param {number} [options.samplingRatio] 0..1; defaults to `TRACE_SAMPLING_RATIO`
 *   or 1.
 * @param {Record<string,string|undefined>} [options.env]
 * @param {Function} [options.random]
 * @param {object} [options.logger]
 */
export function createTracer({
  exporter,
  samplingRatio,
  env = {},
  random = Math.random,
  logger = console,
} = {}) {
  let resolvedExporter = exporter;
  if (resolvedExporter === undefined || resolvedExporter === null) {
    const name = (env.TRACE_EXPORTER || "").trim().toLowerCase();
    if (name === "console") resolvedExporter = createConsoleExporter(logger);
    else if (name === "otlp" || env.OTEL_EXPORTER_OTLP_ENDPOINT || env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) {
      resolvedExporter = createOtlpExporter({
        endpoint: env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || env.OTEL_EXPORTER_OTLP_ENDPOINT,
        serviceName: env.OTEL_SERVICE_NAME || "kitewell-backend",
        logger,
      });
    } else resolvedExporter = NOOP_EXPORTER;
  } else if (typeof resolvedExporter === "string") {
    if (resolvedExporter === "console") resolvedExporter = createConsoleExporter(logger);
    else if (resolvedExporter === "otlp") {
      resolvedExporter = createOtlpExporter({
        endpoint: env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || env.OTEL_EXPORTER_OTLP_ENDPOINT,
        logger,
      });
    } else resolvedExporter = NOOP_EXPORTER;
  }

  const ratio = parseRatio(samplingRatio ?? env.TRACE_SAMPLING_RATIO, 1);

  function exportSpan(span) {
    try {
      const result = resolvedExporter.export(span);
      if (result && typeof result.catch === "function") result.catch(() => {});
    } catch {
      /* exporting must never break a request */
    }
  }

  /**
   * Begin a span. `parent` is `{ traceId, spanId, sampled }` or null. A root
   * span decides its own sampling from the local ratio, ignoring any inbound
   * sampled flag. Error spans are always exported when they end.
   */
  function startSpan({
    name,
    kind = "INTERNAL",
    parent = null,
    traceId,
    attributes = {},
    startTimeMs = Date.now(),
  } = {}) {
    const resolvedTraceId = parent?.traceId || traceId || generateTraceId();
    const spanId = generateSpanId();
    const sampled = parent ? Boolean(parent.sampled) : random() < ratio;
    return {
      traceId: resolvedTraceId,
      spanId,
      parentSpanId: parent?.spanId ?? null,
      name: typeof name === "string" && name ? name : "unnamed",
      kind,
      startTimeMs,
      sampled,
      attributes: { ...attributes },
      ended: false,
    };
  }

  function endSpan(span, { error = null, attributes = {}, now = Date.now() } = {}) {
    if (!span || span.ended) return null;
    span.ended = true;
    Object.assign(span.attributes, attributes);
    const status = error ? "error" : "ok";
    if (error) {
      span.attributes["error.type"] = error?.name || "Error";
      // Errors are always kept, regardless of the sampling ratio.
      span.sampled = true;
    }
    const redacted = redactFields(span.attributes);
    const finished = {
      traceId: span.traceId,
      spanId: span.spanId,
      parentSpanId: span.parentSpanId,
      name: span.name,
      kind: span.kind,
      startTimeMs: span.startTimeMs,
      durationMs: Math.max(0, now - span.startTimeMs),
      status,
      attributes: redacted.ok ? redacted.value : {},
    };
    if (span.sampled) exportSpan(finished);
    return finished;
  }

  /** Run an async operation as a child span, recording its outcome. */
  async function withSpan(parent, name, kind, attributes, run) {
    const span = startSpan({ name, kind, parent, attributes });
    try {
      const result = await run(span);
      endSpan(span, { attributes: { outcome: "ok" } });
      return result;
    } catch (error) {
      endSpan(span, { error, attributes: { outcome: "error" } });
      throw error;
    }
  }

  return { startSpan, endSpan, withSpan, samplingRatio: ratio };
}

/** Host-only target for span attributes: never a full URL with a query. */
export function hostOf(url) {
  try {
    return new URL(String(url)).host;
  } catch {
    return "unknown";
  }
}

/** Route template for a completed request, never the raw query string. */
export function routeTemplate(req) {
  const routePath = req?.route?.path;
  if (typeof routePath === "string" && routePath) {
    return `${req.baseUrl || ""}${routePath}`;
  }
  const raw = String(req?.path || "/");
  return raw;
}

/**
 * Express middleware: accept a valid inbound traceparent (header, or query
 * for browser EventSource streams), start a fresh trace when absent or
 * malformed, expose the trace on `req.trace`, echo a response traceparent,
 * and write one trace-aware JSON log line when the request finishes.
 */
export function tracingMiddleware({ tracer, logger = console } = {}) {
  if (!tracer || typeof tracer.startSpan !== "function") {
    throw new Error("tracingMiddleware requires a tracer");
  }
  return function tracing(req, res, next) {
    const inboundRaw =
      req.headers?.[TRACEPARENT_HEADER] ?? req.headers?.[TRACEPARENT_HEADER.toLowerCase()];
    const queryRaw = typeof req.query?.traceparent === "string" ? req.query.traceparent : undefined;
    const inbound = parseTraceparent(Array.isArray(inboundRaw) ? inboundRaw[0] : inboundRaw) ||
      parseTraceparent(queryRaw);

    const span = tracer.startSpan({
      name: `${req.method} ${routeTemplate(req)}`,
      kind: "SERVER",
      parent: null,
      traceId: inbound?.traceId,
      attributes: {
        "http.method": req.method,
        "http.route": routeTemplate(req),
      },
    });
    // Root sampling is decided locally; an inbound sampled flag is not trusted.
    const trace = {
      traceId: span.traceId,
      spanId: span.spanId,
      sampled: span.sampled,
      span,
      ended: false,
    };
    req.trace = trace;
    if (res.locals && typeof res.locals === "object") {
      res.locals.traceId = trace.traceId;
    }
    const flags = span.sampled ? "01" : "00";
    try {
      res.setHeader(TRACEPARENT_HEADER, formatTraceparent({ traceId: span.traceId, spanId: span.spanId, flags }));
    } catch {
      /* header may already be sent on an exotic response */
    }

    const startedAt = Date.now();

    trace.endServerSpan = ({ error = null } = {}) => {
      if (trace.ended) return;
      trace.ended = true;
      const route = routeTemplate(req);
      const finished = tracer.endSpan(span, {
        error,
        attributes: {
          "http.method": req.method,
          "http.route": route,
          "http.status_code": res.statusCode,
        },
        now: Date.now(),
      });
      const ms = Math.round((Date.now() - startedAt) * 10) / 10;
      try {
        const line = JSON.stringify({
          ts: new Date().toISOString(),
          requestId: req.requestId ?? null,
          method: req.method,
          path: req.originalUrl ?? req.url,
          route,
          status: res.statusCode,
          ms,
          trace_id: trace.traceId,
          span_id: finished?.spanId ?? trace.spanId,
        });
        if (typeof logger === "function") logger(line);
        else if (typeof logger?.log === "function") logger.log(line);
      } catch {
        /* logging is best effort */
      }
    };

    if (typeof res.on === "function") {
      res.on("finish", () => {
        trace.endServerSpan({ error: res.statusCode >= 500 ? new Error("server error") : null });
      });
    }

    if (typeof next === "function") next();
  };
}
