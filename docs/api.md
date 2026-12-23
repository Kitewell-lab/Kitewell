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

## GET /api/toml?domain=

Fetches a home domain's SEP-1 `stellar.toml` server-side through the guarded
outbound fetcher (`https://<domain>/.well-known/stellar.toml`), caches both
positive and negative results, deduplicates concurrent fetches per domain, and
enforces a per-client distinct outbound domain budget.

**Query params**

| Param | Required | Description |
|-------|----------|-------------|
| `domain` | Yes | Bare home domain (ASCII or IDN converted to punycode). Schemes, ports, paths, credentials, IP literals, and trailing dots are refused. |

**Success — 200**

```json
{
  "domain": "anchor.example.com",
  "url": "https://anchor.example.com/.well-known/stellar.toml",
  "fetchedAt": "2026-01-01T00:00:00.000Z",
  "raw": "FEDERATION_SERVER=\"https://fed.example.com/federation\"\n...",
  "fields": {
    "FEDERATION_SERVER": "https://fed.example.com/federation",
    "TRANSFER_SERVER": "https://anchor.example.com/sep24"
  },
  "documentation": {
    "ORG_NAME": "Example Anchor"
  },
  "currencies": [
    { "code": "USDC", "issuer": "G..." }
  ]
}
```

---

## GET /api/federation?address=

Resolves a SEP-2 federation address (`name*domain`) by loading the domain's
`stellar.toml` and querying its published `FEDERATION_SERVER` through the same
guarded outbound fetcher (re-validating the federation host, DNS records,
pinning, redirects, byte cap, and timeout).

**Query params**

| Param | Required | Description |
|-------|----------|-------------|
| `address` | Yes | SEP-2 address formatted as `name*domain`. |

**Success — 200**

```json
{
  "stellarAddress": "alice*example.com",
  "accountId": "G...",
  "memoType": "text",
  "memo": "invoice-42",
  "federationServer": "https://fed.example.com/federation",
  "fetchedAt": "2026-01-01T00:00:00.000Z"
}
```

`memoType` and `memo` are `null` when omitted by the federation server.

**Guarded fetcher protections & caching**

- **Transport rules**: HTTPS only, port `443` only, no embedded credentials, no IP literals, no trailing dots; IDNs are normalized to ASCII punycode.
- **DNS vetting & pinning**: Every resolved A/AAAA record is checked against loopback, link-local, RFC 1918 private, CGNAT, cloud metadata (`169.254.0.0/16`), IPv6 ULA (`fc00::/7`), IPv4-mapped IPv6, multicast, and reserved ranges. If any record is restricted, the entire request is refused. Connections are pinned to the vetted IP address so a second DNS lookup cannot differ.
- **Redirects**: Followed at most `3` times, with full URL, DNS, IP-range, and pinning checks on every hop.
- **Bounds & media type**: Responses are capped at `100 KiB` and `5 s` total duration across redirects and streaming, and must carry an allowed text/TOML (or JSON for federation) `Content-Type`.
- **Caching & single-flight**: Positive results are cached for `5 min` and negative results for `30 s` (`TOML_POSITIVE_TTL_MS`, `TOML_NEGATIVE_TTL_MS`). Concurrent requests for one domain share a single outbound fetch.
- **Distinct domain budget**: Each client IP may trigger outbound fetches to at most `20` distinct domains per `60 s` window (`TOML_DOMAIN_BUDGET_MAX`, `TOML_DOMAIN_BUDGET_WINDOW_MS`) in addition to the general `/api` rate limit.

**Refusal & error codes**

All errors use `{ "error": { "code": "...", "message": "..." } }`:

| Code | Status | Meaning |
|------|--------|---------|
| `INVALID_HOSTNAME` | 400 | Empty, malformed, single-label, or trailing-dot hostname |
| `INVALID_URL` | 400 / 502 | Malformed URL or redirect target |
| `CREDENTIALS_REFUSED` | 400 | Embedded username/password (`user@host`) in input or redirect |
| `IP_LITERAL_REFUSED` | 400 | Direct IPv4, IPv6, or numeric IP literal |
| `INVALID_FEDERATION_ADDRESS` | 400 | Federation address does not match `name*domain` |
| `NON_HTTPS_REFUSED` | 422 | Non-HTTPS URL or redirect to `http:` |
| `INVALID_PORT_REFUSED` | 400 / 422 | Non-443 port specified |
| `PRIVATE_ADDRESS_REFUSED` | 422 | Hostname (or redirect/federation target) resolves to a private, loopback, link-local, metadata, or reserved address |
| `FEDERATION_SERVER_MISSING` | 404 | `stellar.toml` does not declare `FEDERATION_SERVER` |
| `DOMAIN_BUDGET_EXCEEDED` | 429 | Per-client distinct outbound domain budget exceeded (`Retry-After` header included) |
| `DNS_RESOLUTION_FAILED` | 502 | DNS lookup failed or returned no records |
| `TOO_MANY_REDIRECTS` | 502 | Redirect chain exceeded the maximum hop limit |
| `UNSUPPORTED_CONTENT_TYPE` | 502 | Response `Content-Type` is not an allowed text/TOML/JSON type |
| `RESPONSE_TOO_LARGE` | 502 | Response exceeded the byte cap |
| `UPSTREAM_HTTP_ERROR` | 404 / 502 | Remote host returned a non-2xx HTTP status |
| `UPSTREAM_NETWORK_ERROR` | 502 | Transport failure contacting the vetted upstream host |
| `INVALID_FEDERATION_RESPONSE` | 502 | Federation server returned invalid JSON or an invalid Stellar account id |
| `FETCH_TIMEOUT` | 504 | Total duration limit exceeded (including slow/trickle streams) |
