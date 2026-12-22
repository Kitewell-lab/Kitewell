# Kitewell Backend API

Generated from [OpenAPI](openapi.json). The running backend serves the same document on `/openapi.json`.

Base URL `http://localhost:8787`.

## GET /health

Read service liveness.

- **200** — Success.

## GET /api/network

Read the configured network and registry status.

- **200** — Success.
- **429** — Rate limit exceeded.

## GET /api/account/{address}

Read a Stellar account and its balances.

| Parameter | Location | Description |
| --- | --- | --- |
| `address` | path | Stellar public key |
| `network` | query | Requested network. Overrides the x-kitewell-network header. Defaults to Testnet. |
| `x-kitewell-network` | header | Requested network when the network query parameter is omitted. |

- **200** — Success.
- **400** — Invalid address or network.
- **404** — Account not found.
- **429** — Rate limit exceeded.
- **502** — Horizon unavailable.

## GET /api/payments/{address}

Read a backward-paged list of Stellar payments.

| Parameter | Location | Description |
| --- | --- | --- |
| `address` | path | Stellar public key |
| `network` | query | Requested network. Overrides the x-kitewell-network header. Defaults to Testnet. |
| `x-kitewell-network` | header | Requested network when the network query parameter is omitted. |
| `limit` | query | Maximum page size of 50, default 15. |
| `cursor` | query | Previous page cursor. |

- **200** — Success.
- **400** — Invalid address, network or cursor.
- **429** — Rate limit exceeded.
- **502** — Horizon unavailable.

## GET /openapi.json

Download the machine-readable API specification.

- **200** — Success.

## Network configuration

`NETWORK` selects Testnet or Futurenet. The default is Testnet.
Set `HORIZON_URL`, `SOROBAN_RPC_URL`, `FRIENDBOT_URL` or `EXPLORER_BASE` to override the selected preset.
Futurenet has no preset Friendbot. Account and payment requests use the selected network's URLs.
