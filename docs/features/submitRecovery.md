# Classic submission recovery

`frontend/src/submitRecovery.js` classifies every classic Horizon submission
as `applied`, `rejected` or `unknown`, for issue #758.

## Behaviour

- **Applied**: Horizon returns the transaction record. The result is returned
  unchanged.
- **Rejected**: Horizon returns `extras.result_codes`. The error keeps the
  parsed `transactionFailure` (operation indexes, codes and explanations).
- **Unknown**: a 504/408 timeout, a timeout error, a dropped connection or
  another ambiguous response. The signed envelope hash comes from the response
  body (`extras.hash` or `hash`) when present, otherwise from the envelope.
  The lab then:
  - reuses `watchTransactionStatus` to follow the hash until applied, failed,
    or the envelope's time bound passes;
  - resubmits the exact same signed envelope with exponential backoff (never
    builds a different envelope);
  - treats `tx_bad_seq` on a resubmission after an unknown outcome as
    "look up the hash" instead of a failure;
  - emits a `pending` event so the UI shows "Submitted, awaiting confirmation"
    with the hash and explorer link while the form's submit button stays
    guarded until the outcome is final;
  - when the time bound passes, fails with `SUBMIT_EXPIRED_CODE` and the
    failed-submit list records `expired`, not a rejection.
- **429 or 503 before acceptance**: retried with the existing backoff rules
  from `frontend/src/stellar.js` (`computeHorizon429WaitSeconds`,
  `recordHorizon429`).

All classic submit paths use `submitClassicTransaction`: payments, path
payments, trustlines, offers, data, merge, claimable balances, sponsorship,
fee bumps, composed operations, multi-sig envelope submission and
single-purpose revoke sponsorship. Soroban RPC submissions are out of scope.

## Public API

- `SUBMIT_OUTCOMES` — `applied`, `rejected`, `unknown`.
- `isSubmitBusyError(error)` / `isUnknownSubmitError(error)`.
- `extractSubmissionHash(error, fallbackHash)`.
- `hashFromSignedTransaction(signedTx)`.
- `submitClassicTransaction(signedTx, options?)` — options accept injected
  `submit`, `loadTransaction`, `sleep`, `nowMs`, `intervalMs`, `windowMs`,
  `networkId` and `networkPassphrase` for tests.
- `subscribeSubmissionEvents(listener)` — UI pending/settled events.
- `getAwaitingSubmission()`.

## Tests

`frontend/src/submitRecovery.test.js` uses a scripted Horizon stub for:
timeout then applied, timeout then expired, timeout body with/without a hash,
bad sequence after an earlier unknown outcome, 429/503 before acceptance,
identical-envelope resubmission only, no upper time bound, and normal
rejection propagation.
