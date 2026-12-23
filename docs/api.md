# Kitewell Backend API

Base URL: `http://localhost:8787` (default).

---

## GET /health

Liveness check.

**Success — 200**

```json
{
  "ok": true,
  "service": "kitewell-backend",
  "network": "TESTNET",
  "horizon": "https://horizon-testnet.stellar.org"
}
```

---

## GET /api/network

Returns network configuration and contract status.

**Success — 200**

```json
{
  "network": "TESTNET",
  "horizonUrl": "https://horizon-testnet.stellar.org",
  "friendbotUrl": "https://friendbot.stellar.org",
  "explorerBase": "https://stellar.expert/explorer/testnet",
  "sorobanRpcUrl": "https://soroban-testnet.stellar.org",
  "passphrase": "Test SDF Network ; September 2015",
  "contract": {
    "kitewell": null,
    "status": "not_deployed"
  }
}
```

When `KITEWELL_CONTRACT_ID` is set, the backend checks its instance ledger key
on the configured network. `contract.status` is `"configured"` for a live
instance, `"not_found"` if that contract is absent, or `"archived"` if a
simulation reports that the instance must be restored. It is `"not_deployed"`
when the id is unset. An RPC outage leaves the status at `"configured"` and
does not fail the network configuration response.

Every other field is derived from `NETWORK` — see [Network configuration](#network-configuration). The same endpoint with `NETWORK=FUTURENET`:

```json
{
  "network": "FUTURENET",
  "horizonUrl": "https://horizon-futurenet.stellar.org",
  "friendbotUrl": null,
  "explorerBase": "https://stellar.expert/explorer/futurenet",
  "sorobanRpcUrl": "https://rpc-futurenet.stellar.org",
  "passphrase": "Test SDF Future Network ; October 2022",
  "contract": {
    "kitewell": null,
    "status": "not_deployed"
  }
}
```

`friendbotUrl` is `null` on Futurenet, which has no Friendbot. Set `FRIENDBOT_URL` on that network to expose one.

---

## Network configuration

`NETWORK` selects a preset; the passphrase and every URL follow it, so `/health` and `/api/network` can never report a passphrase that belongs to a different network than the URLs they return.

| `NETWORK` | `passphrase` | `horizonUrl` | `friendbotUrl` | `explorerBase` | `sorobanRpcUrl` |
|-----------|--------------|--------------|----------------|----------------|-----------------|
| `TESTNET` (default) | Test SDF Network ; September 2015 | `https://horizon-testnet.stellar.org` | `https://friendbot.stellar.org` | `https://stellar.expert/explorer/testnet` | `https://soroban-testnet.stellar.org` |
| `FUTURENET` | Test SDF Future Network ; October 2022 | `https://horizon-futurenet.stellar.org` | `null` | `https://stellar.expert/explorer/futurenet` | `https://rpc-futurenet.stellar.org` |

- `NETWORK` is case-insensitive, and blank or unset means `TESTNET`.
- An unsupported value aborts startup rather than silently serving Testnet:

  ```text
  Kitewell backend cannot start: Unsupported NETWORK "MAINNET". Supported networks: TESTNET, FUTURENET.
  ```

- `HORIZON_URL`, `FRIENDBOT_URL`, `EXPLORER_BASE`, and `SOROBAN_RPC_URL` each override the selected network's default. Blank values are ignored, so an empty variable cannot blank out a URL.
- Resolution lives in `backend/src/networkConfig.js` (`resolveNetwork(env)`); see `backend/.env.example` for the variables.

---

## Selecting a network

Account, payment, and registry routes read from the network the caller selects,
so the frontend can follow the
Testnet / Futurenet switch without a second backend process.

Send either the `network` query parameter or the `x-kitewell-network` header:

```
GET /api/account/GABC…?network=FUTURENET
GET /api/payments/GABC…
X-Kitewell-Network: FUTURENET
```

| Value | Horizon used |
|-------|--------------|
| `TESTNET` | Testnet Horizon (`https://horizon-testnet.stellar.org` by default) |
| `FUTURENET` | Futurenet Horizon (`https://horizon-futurenet.stellar.org` by default) |
| omitted / blank | `TESTNET` (the default) |
| anything else | `400` with `{ "error": "Unsupported network \"…\"…" }` |

The value is case-insensitive and trimmed. The query parameter wins when both
are sent. Explorer URLs in the response follow the selected network.

`HORIZON_URL` / `EXPLORER_BASE` overrides apply to the server's own `NETWORK`;
`SOROBAN_RPC_URL` follows the same rule for registry reads. Every other network
uses its preset URLs. Friendbot stays Testnet-only. The configured contract id
is checked on the requested network; an id deployed only on Testnet will not
serve Futurenet registry data.

---

## GET /api/registry

Reads the configured contract's `lab_name`, `builder_count`, `paused`,
`get_admin`, and `get_pending_admin` methods through Soroban RPC. `ledger` is
the highest ledger reported by those independent simulations (or the latest
ledger when a transport does not include ledger numbers). Values are not an
atomic snapshot.

```json
{
  "contractId": "C…",
  "labName": "Kitewell",
  "builderCount": 2,
  "paused": false,
  "admin": "G…",
  "pendingAdmin": null,
  "ledger": 123456
}
```

## GET /api/registry/builders?start=&limit=

Pages through `list_builders`, then reads each address's nickname using
`get_builder`. `start` defaults to `0`; `limit` defaults to `10` and must be
between `1` and the contract cap of `50`. `nextStart` is `null` after the last
page. Both query values must be nonnegative whole numbers, and `start` must fit
the contract's u32 range.

```json
{
  "start": 0,
  "limit": 10,
  "rows": [{ "address": "G…", "name": "Alice" }],
  "nextStart": null
}
```

## GET /api/registry/builders/:address

Returns `{ "address": "G…", "name": "Alice" }` for a registered builder.
A valid, unregistered address gets `404` with
`{ "error": "Builder not found" }`. An invalid Ed25519 address gets `400`.

All three registry routes accept `?network=TESTNET|FUTURENET` or the
`x-kitewell-network` header; the query value wins. They return `503` with
`{ "error": "Kitewell contract is not configured" }` when the id is unset,
and `502` with `{ "error": "Soroban RPC request failed" }` for an RPC
failure. A simulation that reports archived storage returns `502` with
`{ "error": "Contract or registry entry is archived" }`. These responses
can be retried after RPC recovery or contract restoration. A contract id that
is absent on the selected network returns `404` with
`{ "error": "Contract not found on selected network" }`.

---

## GET /api/account/:address

Loads an account from the selected network's Horizon and returns balances.

**Path params**

| Param | Description |
|-------|-------------|
| `address` | Stellar public key (Ed25519) |

**Query params**

| Param | Default | Description |
|-------|---------|-------------|
| `network` | `TESTNET` | `TESTNET` or `FUTURENET` (see [Selecting a network](#selecting-a-network)) |

**Success — 200**

```json
{
  "id": "GABC…",
  "sequence": "123456789",
  "subentryCount": 0,
  "thresholds": { "low": 0, "med": 0, "high": 0 },
  "balances": [
    {
      "key": "native",
      "code": "XLM",
      "issuer": null,
      "balance": "100.0000000",
      "limit": null,
      "isNative": true
    }
  ],
  "explorerUrl": "https://stellar.expert/explorer/testnet/account/GABC…"
}
```

**Errors**

| Status | Body | When |
|--------|------|------|
| 400 | `{ "error": "Invalid Stellar public key" }` | Bad address format |
| 400 | `{ "error": "Unsupported network \"…\". Supported networks: TESTNET, FUTURENET." }` | Unknown `network` |
| 404 | `{ "error": "Account not found on Testnet. Fund with Friendbot first." }` | Account doesn't exist on the selected network |
| 502 | `{ "error": "Horizon request failed", "detail": "…" }` | Horizon unreachable |

---

## GET /api/payments/:address

Returns recent payments for an account on the selected network, newest first.

**Path params**

| Param | Description |
|-------|-------------|
| `address` | Stellar public key (Ed25519) |

**Query params**

| Param | Default | Max | Description |
|-------|---------|-----|-------------|
| `limit` | 15 | 50 | Number of payments to return |
| `cursor` | _(none)_ | — | Paging token to continue from; pass the previous response's `nextCursor` |
| `network` | `TESTNET` | — | `TESTNET` or `FUTURENET` (see [Selecting a network](#selecting-a-network)) |

**Success — 200**

```json
{
  "records": [
    {
      "id": "123…",
      "from": "GABC…",
      "to": "GDEF…",
      "amount": "10.0000000",
      "asset_type": "native",
      "asset_code": "XLM",
      "transaction_hash": "abc123…",
      "created_at": "2025-01-15T12:00:00Z",
      "explorerUrl": "https://stellar.expert/explorer/testnet/tx/abc123…"
    }
  ],
  "nextCursor": "9876543210-0"
}
```

Only records with `type === "payment"` are returned.

**Pagination**

`nextCursor` is the Horizon `paging_token` of the last **raw** record Horizon returned for this page (before non-payment records are filtered out), so nothing is skipped between pages. It is `null` when fewer than `limit` raw records came back, which means this was the last page. Request older payments by passing it straight back:

```
GET /api/payments/GABC…?limit=15&cursor=9876543210-0
```

**Errors**

| Status | Body | When |
|--------|------|------|
| 400 | `{ "error": "Invalid Stellar public key" }` | Bad address format |
| 400 | `{ "error": "Unsupported network \"…\". Supported networks: TESTNET, FUTURENET." }` | Unknown `network` |
| 400 | `{ "error": "Invalid cursor" }` | Horizon rejected the `cursor` (HTTP 400) |
| 502 | `{ "error": "Could not load payments", "detail": "…" }` | Horizon unreachable |

---

## GET /api/stream/account/:address

An SSE stream of account payments and effects. `address` must be a valid Stellar
public key. `network` selects Testnet or Futurenet as on the read routes.
`types` is a comma-separated list of `payments` and/or `effects` (both by
default). A `cursor` query parameter can start a new payments stream after a
Horizon paging token. On reconnection, `Last-Event-ID` takes precedence.

Each frame has a named event:

| Event | Data |
|-------|------|
| `ready` | `{ "types": ["payments", "effects"] }` |
| `payment` | The same mapped fields as `/api/payments/:address`, including fee and memo fields |
| `effect` | The Horizon effect record |
| `reconnecting` | `{ "type": "payments" }` or `{ "type": "effects" }` while an upstream reconnects |
| `replay-error` | Resume could not be completed; the connection closes |
| `slow-consumer` | The client's send or replay queue is full; the connection closes |
| `shutdown` | The server is stopping; the connection closes |

Record frames carry an `id` containing a base64url-encoded JSON object with
the last delivered Horizon paging token for each selected type, for example
`{"payments":"123","effects":"456"}` before encoding. Pass that exact ID
as `Last-Event-ID` to resume. EventSource does this automatically. The gateway
replays from its 128-record buffer when possible and otherwise pages Horizon
from the token. It queues live records during replay to avoid gaps. A comment
heartbeat is sent every 15 seconds. Responses disable proxy buffering.

The in-process limits are 4 connections per socket peer address, 100 connections
total, 100 upstream account/type streams, and 64 KiB of queued output per
client. Forwarded IP headers do not change the peer address used for limits.
After the last subscriber leaves, an upstream closes after 5 seconds. An
upstream error triggers reconnects with backoff and a `reconnecting` message.

---

## POST /api/transactions

Submits a signed Stellar transaction envelope idempotently and stores a durable
status record before contacting Horizon or Soroban RPC.

**Headers**

| Header | Required | Description |
|--------|----------|-------------|
| `Content-Type` | Yes | `application/json` |
| `Idempotency-Key` | No | Caller key (1–256 chars) bound to `(network, hash)`. Reusing the same key with a different envelope returns `409`. |
| `X-Kitewell-Network` | No | Optional network selector when `network` is omitted from the body/query. |

**Request body**

```json
{
  "xdr": "AAAAAgAAA...",
  "network": "TESTNET"
}
```

- `xdr`: base64-encoded signed transaction or fee-bump envelope (`<= 100,000` bytes).
- `network`: `TESTNET` or `FUTURENET` (defaults to `TESTNET`).

**Validation before any upstream call**

1. Envelope byte length must not exceed `100,000` bytes (`413 ENVELOPE_TOO_LARGE`).
2. `xdr` must parse under the selected network's passphrase (`400 INVALID_XDR`).
3. At least one signature must be present (`400 UNSIGNED_ENVELOPE`).
4. Any signature matching a known source account hint must verify under the selected network's passphrase (`400 NETWORK_MISMATCH` if signed for another network, or `400 INVALID_SIGNATURE`).
5. New envelopes whose `timeBounds.maxTime` has already passed are rejected (`400 TRANSACTION_EXPIRED`). Replays of an already-stored hash return the stored record instead.

**Routing & idempotency**

- Envelopes containing Soroban operations (`invokeHostFunction`, `extendFootprintTtl`, `restoreFootprint`) are routed to Soroban RPC (`sendTransaction`); all other envelopes go to Horizon (`submitTransaction`).
- The transaction hash (`tx.hash()`) is the idempotency identity. A bare transaction and a fee-bump envelope wrapping it have distinct hashes and separate records.
- Repeating `POST /api/transactions` with the same envelope returns the stored record without issuing a second upstream call.
- Concurrent `POST` requests with the same hash coalesce onto a single upstream submission.
- If Horizon or RPC returns `tx_bad_seq`, the backend checks ledger status by hash before marking the transaction rejected so a transaction that actually landed earlier resolves as `applied`.

**Record shape**

```json
{
  "hash": "0123abcd...",
  "innerHash": null,
  "network": "TESTNET",
  "kind": "classic",
  "state": "applied",
  "resultCodes": {
    "transaction": "tx_success",
    "operations": null
  },
  "ledger": 123456,
  "maxTime": 1767225600,
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:01.000Z",
  "attemptCount": 1,
  "errorCode": null,
  "errorMessage": null,
  "explorerUrl": "https://stellar.expert/explorer/testnet/tx/0123abcd..."
}
```

**States**

| State | Meaning | HTTP status on `POST` | HTTP status on `GET` |
|-------|---------|-----------------------|----------------------|
| `pending` | Submitted with an ambiguous outcome (timeout, 5xx, RPC `PENDING` / `TRY_AGAIN_LATER` / `DUPLICATE`). Reconciled in the background by hash lookup. | `202` | `202` |
| `applied` | Confirmed on-ledger. | `200` | `200` |
| `failed` | Confirmed failed on-ledger by reconciliation. | `200` | `200` |
| `expired` | Not confirmed before `timeBounds.maxTime` passed. | `200` | `200` |
| `rejected` | Definitively rejected by Horizon or Soroban RPC. | `400` | `200` |

**Unified error shape**

Rejections return:

```json
{
  "error": {
    "code": "TRANSACTION_REJECTED",
    "message": "Transaction Failed",
    "resultCodes": {
      "transaction": "tx_failed",
      "operations": ["op_underfunded"]
    }
  },
  "transaction": { "...": "stored record when upstream rejected" }
}
```

Error codes: `UNSUPPORTED_NETWORK` (400), `INVALID_JSON` (400), `MISSING_XDR` (400),
`ENVELOPE_TOO_LARGE` (413), `INVALID_XDR` (400), `UNSIGNED_ENVELOPE` (400),
`NETWORK_MISMATCH` (400), `INVALID_SIGNATURE` (400), `TRANSACTION_EXPIRED` (400),
`INVALID_IDEMPOTENCY_KEY` (400), `IDEMPOTENCY_CONFLICT` (409),
`TRANSACTION_REJECTED` (400), `INVALID_TRANSACTION_HASH` (400),
`TRANSACTION_NOT_FOUND` (404).

**Retry & fallback rules**

- Safe to retry `POST /api/transactions` with the same envelope (and optional `Idempotency-Key`) whenever a network error or `202` occurs; the backend guarantees at most one upstream submission per `(network, hash)`.
- While `pending`, poll `GET /api/transactions/:hash?network=TESTNET` (or replay `POST /api/transactions`) until `state` reaches a final state (`applied`, `failed`, `expired`, `rejected`).
- The frontend only falls back to direct Horizon / Soroban RPC submission when the backend is unreachable *before* accepting the request (transport / connection error). Any HTTP response from the backend (including `202`, `400`, `409`, or `5xx`) does not fall back to direct submission.

---

## GET /api/transactions/:hash

Returns the stored submission record for a 64-character hex transaction hash on
the selected network (`?network=TESTNET|FUTURENET` or `X-Kitewell-Network`).

- `200` for any final state (`applied`, `failed`, `expired`, `rejected`).
- `202` while `pending`.
- `404` (`TRANSACTION_NOT_FOUND`) when no record exists.
