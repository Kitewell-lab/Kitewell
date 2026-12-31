# Multi-operation composer

The **Compose** tab builds one Stellar transaction from any number of classic
operations (up to Stellar's 100-operation limit). Each operation can carry its
own optional `source` account. The panel shows which accounts must sign,
validates structural rules before signing, can copy the unsigned envelope XDR,
and can produce a SEP-7 transaction-request link.

## Operation registry

`frontend/src/operationRegistry.js` is the single registry used by the composer,
the JSON/XDR importers, and the single-purpose Lab flows. Each definition
declares:

- `type`: the SDK operation type (also the JSON discriminator)
- `label`: the composer heading
- `fields`: field schema (`name`, `label`, `kind`, `required`, `placeholder`,
  `options`, `defaultValue`) that generates the composer form
- `build`: validates the entry and returns an SDK operation
- `describe`: one-line summary shown in the operation list

Supported classic operations: create account, payment, path payment strict
send/receive, manage sell/buy offer, create passive sell offer, set options,
change trust (asset trustline and pool share), allow trust, set trustline
flags, account merge, manage data, bump sequence, create/claim claimable
balance, begin/end sponsoring future reserves, revoke sponsorship, clawback,
clawback claimable balance, and liquidity pool deposit/withdraw.

Every entry accepts an optional `source` account (G… or M…). Muxed accounts are
reduced to their base G… account when deriving required signers.

## Structural rules

Checked before signing and before building an unsigned envelope:

- 1 to 100 operations, each valid through the registry.
- A `beginSponsoringFutureReserves` block must be closed by
  `endSponsoringFutureReserves` whose source is the sponsored account.
- Sponsorship blocks cannot be nested.
- `accountMerge` must be the last operation for its source account.

A composition that needs signatures from accounts other than the connected
wallet is refused by the sign-and-submit path: Freighter can only sign for the
connected account. Use **Build unsigned XDR** to produce the envelope for
separate signing.

## JSON composition format

Export and import use this envelope:

```json
{
  "format": "kitewell-composition",
  "version": 1,
  "network": "<active network passphrase>",
  "networkId": "TESTNET",
  "operations": [
    {
      "type": "payment",
      "destination": "G...",
      "asset": { "isNative": true },
      "amount": "10",
      "source": "G... (optional)"
    },
    {
      "type": "changeTrust",
      "code": "USDC",
      "issuer": "G...",
      "limit": "1000000"
    }
  ]
}
```

- `format` and `version` must be `kitewell-composition` and `1` when present.
- `network` is the passphrase of the network the composition was exported for.
  Importing a file whose `network` does not match the active network is
  refused.
- `operations` is a non-empty list of operation entries (at most 100). Entry
  field names match the registry schema/SDK operation parameters. Assets are
  `{ "isNative": true }` or `{ "isNative": false, "code": "USDC", "issuer": "G..." }`.
  Prices can be a decimal string (`"0.5"`), a fraction (`"1/2"`), or
  `{ "n": 1, "d": 2 }`.

Pasting a transaction envelope XDR imports the same entries by reversing the
registry. Unknown operations (for example Soroban host functions) are refused
with an explicit error.

## SEP-7 link

When an unsigned envelope is built, the composer also shows a SEP-7
transaction-request URI: `web+stellar:tx?xdr=<url-encoded envelope XDR>`. It
works for any composition because SEP-7 carries the full transaction XDR.
