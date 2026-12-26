/**
 * Issue #861: W3C Trace Context on the frontend.
 *
 * Every user-initiated backend call gets a fresh `traceparent` header (or a
 * `traceparent` query parameter for browser EventSource streams, which do
 * not accept custom headers). The current trace id is kept so a toast or
 * error notice can show it to the user for support.
 */
const TRACEPARENT_RE = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const ZERO_TRACE = "0".repeat(32);
const ZERO_SPAN = "0".repeat(16);

let currentTraceId = null;

function randomHex(byteLength) {
  const bytes = new Uint8Array(byteLength);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function generateTraceId() {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const id = randomHex(16);
    if (id !== ZERO_TRACE) return id;
  }
  throw new Error("Could not generate a trace id");
}

export function generateSpanId() {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const id = randomHex(8);
    if (id !== ZERO_SPAN) return id;
  }
  throw new Error("Could not generate a span id");
}

export function parseTraceparent(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 55) return null;
  const match = TRACEPARENT_RE.exec(value);
  if (!match) return null;
  const [, version, traceId, spanId, flags] = match;
  if (version !== "00" || traceId === ZERO_TRACE || spanId === ZERO_SPAN) return null;
  return { traceId, spanId, flags };
}

export function formatTraceparent({ traceId, spanId, flags = "01" }) {
  return `00-${traceId}-${spanId}-${flags}`;
}

/** Start a new root trace for one user-initiated call. */
export function createTraceparent() {
  const traceId = generateTraceId();
  const spanId = generateSpanId();
  currentTraceId = traceId;
  return { traceId, spanId, header: formatTraceparent({ traceId, spanId, flags: "01" }) };
}

/** Remember the trace id returned in a response header, if it is valid. */
export function rememberTraceId(value) {
  const parsed = parseTraceparent(value);
  if (parsed) currentTraceId = parsed.traceId;
  return parsed?.traceId ?? currentTraceId;
}

export function getCurrentTraceId() {
  return currentTraceId;
}

export function clearCurrentTraceId() {
  currentTraceId = null;
}
