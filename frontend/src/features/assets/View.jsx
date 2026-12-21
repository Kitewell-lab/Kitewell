import { useEffect, useEffectEvent } from "react";
import {
  Spinner,
  TRANSACTION_FEE_STROOPS,
  calculateMinimumBalance,
  formatStroops,
  persistentStore,
  shortenAddress,
} from "../../appSupport.jsx";
export default function AssetsView({
  accountDetails,
  baseReserveInStroops,
  claimableBalances,
  claimableToClaim,
  handleChangeLimit,
  handleClaimClaimable,
  handleClawbackClaimable,
  handleRemoveTrust,
  handleRevokeSponsorship,
  handleTrust,
  hideZeroCreditAssets,
  limitChangeForm,
  loading,
  poolShares,
  publicKey,
  refreshBalances,
  refreshClawbackAssets,
  refreshReserve,
  requireWallet,
  reserveError,
  reserveSubentryCount,
  setHideZeroCreditAssets,
  setLimitChangeForm,
  setReserveSubentryCount,
  setTrustForm,
  sponsoredTrustlines,
  sponsoredTrustlinesError,
  sponsoredTrustlinesLoading,
  trustForm,
  trustlineAffordable,
  trustlineAlreadyExists,
  trustlineCheckError,
  trustlineMinimum,
  txWatchPanel,
  visibleAssetBalances,
}) {
  const enter = useEffectEvent(() => {
    if (publicKey) refreshBalances();
    else refreshReserve();
    refreshClawbackAssets();
  });
  useEffect(() => {
    enter();
  }, []);
  return (
    <>
      <div className="section">
        <h2>Balances & trustlines</h2>
        <p className="muted">
          View holdings, open a trustline, remove an empty one, or revoke a
          sponsored trustline with Freighter <code>signTransaction</code>.
        </p>
        <div className="info-box">
          <span className="eyebrow">Minimum XLM calculator</span>
          <label className="label" htmlFor="reserve-subentries">
            Subentry count
          </label>
          <input
            id="reserve-subentries"
            className="input"
            type="number"
            min="0"
            step="1"
            value={reserveSubentryCount}
            onChange={(event) => setReserveSubentryCount(event.target.value)}
          />
          {baseReserveInStroops == null ? (
            <p className="muted">
              {reserveError ||
                "Connect a wallet and load the latest ledger to calculate the minimum."}
            </p>
          ) : !/^\d+$/.test(reserveSubentryCount) ? (
            <p className="muted">
              Enter a non-negative whole number of subentries.
            </p>
          ) : (
            <p className="muted">
              Base reserve from the latest Horizon ledger:{" "}
              {formatStroops(baseReserveInStroops)} XLM. Minimum balance:{" "}
              {calculateMinimumBalance(
                baseReserveInStroops,
                reserveSubentryCount,
              )}{" "}
              XLM.
            </p>
          )}
        </div>

        <label className="label">
          <input
            type="checkbox"
            checked={hideZeroCreditAssets}
            onChange={(event) => {
              const checked = event.target.checked;
              setHideZeroCreditAssets(checked);
              persistentStore.writeSetting("hideZeroAssets", checked);
            }}
          />{" "}
          Hide zero-balance credit assets (trustlines remain)
        </label>

        {visibleAssetBalances.length > 0 ? (
          <ul className="balance-list">
            {visibleAssetBalances.map((b) => (
              <li key={b.key} className="balance-row">
                <div>
                  <strong>{b.code}</strong>
                  {!b.isNative && (
                    <span className="muted balance-row__issuer">
                      {shortenAddress(b.issuer)}
                    </span>
                  )}
                  <div className="balance-row__liabilities">
                    <span
                      className="liability selling"
                      title="Selling liabilities (offers selling this asset)"
                    >
                      ▼{" "}
                      {parseFloat(b.sellingLiabilities || "0").toLocaleString(
                        undefined,
                        {
                          maximumFractionDigits: 7,
                        },
                      )}
                    </span>
                    <span
                      className="liability buying"
                      title="Buying liabilities (offers buying this asset)"
                    >
                      ▲{" "}
                      {parseFloat(b.buyingLiabilities || "0").toLocaleString(
                        undefined,
                        {
                          maximumFractionDigits: 7,
                        },
                      )}
                    </span>
                  </div>
                </div>
                <div className="balance-row__actions">
                  <span>
                    Available{" "}
                    {parseFloat(b.available || b.balance).toLocaleString(
                      undefined,
                      {
                        maximumFractionDigits: 7,
                      },
                    )}
                  </span>
                  {!b.isNative && (
                    <>
                      <button
                        className="btn btn--secondary btn--sm"
                        type="button"
                        onClick={() => handleRemoveTrust(b)}
                        disabled={loading === `remove-${b.key}`}
                        title={
                          parseFloat(b.balance) > 0
                            ? "Balance must be 0 before removing this trustline"
                            : `Remove the ${b.code} trustline`
                        }
                      >
                        {loading === `remove-${b.key}` ? "Removing…" : "Remove"}
                      </button>
                    </>
                  )}
                </div>
                {!b.isNative && (
                  <div className="balance-row__actions">
                    <span className="muted">
                      Limit:{" "}
                      {b.limit
                        ? parseFloat(b.limit).toLocaleString(undefined, {
                            maximumFractionDigits: 7,
                          })
                        : "—"}
                    </span>
                    <input
                      className="input"
                      type="number"
                      placeholder="New limit"
                      value={limitChangeForm[b.key] || ""}
                      onChange={(e) =>
                        setLimitChangeForm({
                          ...limitChangeForm,
                          [b.key]: e.target.value,
                        })
                      }
                      disabled={loading === `limit-${b.key}`}
                    />
                    <button
                      className="btn btn--secondary btn--sm"
                      type="button"
                      onClick={() => handleChangeLimit(b)}
                      disabled={
                        loading === `limit-${b.key}` || !limitChangeForm[b.key]
                      }
                    >
                      {loading === `limit-${b.key}`
                        ? "Changing…"
                        : "Change limit"}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">
            {requireWallet
              ? "Connect a wallet to load balances."
              : "No balances yet — fund the account first."}
          </p>
        )}

        <div className="section">
          <h3 className="subhead">Trustlines you sponsor</h3>
          {sponsoredTrustlinesLoading ? (
            <p className="muted">Loading sponsored trustlines…</p>
          ) : sponsoredTrustlinesError ? (
            <p className="muted">{sponsoredTrustlinesError}</p>
          ) : sponsoredTrustlines.length === 0 ? (
            <p className="muted">You are not sponsoring any trustlines.</p>
          ) : (
            <ul className="balance-list">
              {sponsoredTrustlines.map((asset) => (
                <li key={asset.key} className="balance-row">
                  <div>
                    <strong>{asset.code}</strong>
                    <span className="muted balance-row__issuer">
                      {shortenAddress(asset.issuer)}
                    </span>
                    <span className="muted balance-row__issuer">
                      {asset.holder === publicKey
                        ? "Held by connected account"
                        : `Held by ${shortenAddress(asset.holder)}`}
                    </span>
                  </div>
                  <button
                    className="btn btn--secondary btn--sm"
                    type="button"
                    onClick={() => handleRevokeSponsorship(asset)}
                    disabled={loading === `revoke-${asset.key}`}
                  >
                    {loading === `revoke-${asset.key}`
                      ? "Revoking…"
                      : "Revoke sponsorship"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {poolShares.length > 0 && (
          <div className="section">
            <h3 className="subhead">Liquidity pool shares</h3>
            {poolShares.map((row) => (
              <div key={row.poolId} className="info-box">
                <span className="eyebrow">
                  Pool {shortenAddress(row.poolId)}
                </span>
                <div className="metadata-grid">
                  <div>
                    <span className="metadata-label">Your shares</span>
                    <span className="metadata-value">{row.shares}</span>
                  </div>
                  <div>
                    <span className="metadata-label">Total shares</span>
                    <span className="metadata-value">
                      {row.totalShares ?? "—"}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label">Your share</span>
                    <span className="metadata-value">
                      {row.percentage !== null ? `${row.percentage}%` : "—"}
                    </span>
                  </div>
                </div>
                {row.loading ? (
                  <p className="muted">Loading pool reserves…</p>
                ) : row.reservesUnavailable ? (
                  <p className="muted">
                    Reserves unavailable — Horizon could not load this pool.
                  </p>
                ) : (
                  <div className="metadata-grid">
                    {row.reserves.map((reserve) => (
                      <div key={reserve.label}>
                        <span className="metadata-label">{reserve.label}</span>
                        <span className="metadata-value">
                          {reserve.balance}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="section">
          <h3 className="subhead">Claimable balances you can claim</h3>
          {claimableToClaim.length > 0 ? (
            <ul className="balance-list">
              {claimableToClaim.map((balance) => (
                <li key={balance.id} className="balance-row">
                  <div>
                    <strong>
                      {balance.amount} {balance.asset}
                    </strong>
                    {balance.claimStatus === "not-yet" ? (
                      <span className="muted">
                        Not yet claimable — opens{" "}
                        {new Date(balance.claimOpensAt).toLocaleString()}
                      </span>
                    ) : balance.claimStatus === "claimable" ? (
                      <span className="muted">Claimable now</span>
                    ) : (
                      <span className="muted">Claim status unknown</span>
                    )}
                  </div>
                  {balance.claimStatus === "claimable" && (
                    <button
                      className="btn btn--primary btn--sm"
                      type="button"
                      onClick={() => handleClaimClaimable(balance)}
                      disabled={loading === `claimable-${balance.id}`}
                    >
                      {loading === `claimable-${balance.id}`
                        ? "Claiming…"
                        : "Claim"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No claimable balances you can claim.</p>
          )}
        </div>

        <div className="section">
          <h3 className="subhead">Claimable balances you created</h3>
          {claimableBalances.length > 0 ? (
            <ul className="balance-list">
              {claimableBalances.map((balance) => (
                <li key={balance.id} className="balance-row">
                  <div>
                    <strong>
                      {balance.amount} {balance.code}
                    </strong>
                    <span className="muted balance-row__issuer">
                      {balance.issuer
                        ? shortenAddress(balance.issuer)
                        : "Native asset"}
                    </span>
                  </div>
                  {balance.clawbackEnabled && balance.issuer === publicKey && (
                    <button
                      className="btn btn--secondary btn--sm"
                      type="button"
                      onClick={() => handleClawbackClaimable(balance)}
                      disabled={loading === `clawback-${balance.id}`}
                    >
                      {loading === `clawback-${balance.id}`
                        ? "Clawing back…"
                        : "Claw back"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">
              No claimable balances created by this account.
            </p>
          )}
        </div>

        <form onSubmit={handleTrust} className="form">
          <h3 className="subhead">Add trustline</h3>
          <label className="label" htmlFor="trust-asset-code">
            Asset code
          </label>
          <input
            id="trust-asset-code"
            className="input"
            value={trustForm.code}
            onChange={(e) =>
              setTrustForm({
                ...trustForm,
                code: e.target.value,
              })
            }
            placeholder="USDC"
            maxLength={12}
            required
          />
          <label className="label" htmlFor="trust-issuer">
            Issuer
          </label>
          <input
            id="trust-issuer"
            className="input"
            value={trustForm.issuer}
            onChange={(e) =>
              setTrustForm({
                ...trustForm,
                issuer: e.target.value,
              })
            }
            placeholder="G…"
            required
          />
          <label className="label" htmlFor="trust-limit">
            Limit
          </label>
          <input
            id="trust-limit"
            className="input"
            type="number"
            min="0"
            step="any"
            value={trustForm.limit}
            onChange={(e) =>
              setTrustForm({
                ...trustForm,
                limit: e.target.value,
              })
            }
          />
          <div className="info-box" aria-live="polite">
            <span className="eyebrow">Trustline reserve check</span>
            {baseReserveInStroops == null ? (
              <p className="muted">
                {reserveError ||
                  "Load the latest ledger before checking this trustline."}
              </p>
            ) : !accountDetails || trustlineMinimum == null ? (
              <p className="muted">
                Connect and load the source account, including its subentry
                count, to check its reserve.
              </p>
            ) : trustlineCheckError ? (
              <p className="muted">{trustlineCheckError}</p>
            ) : (
              <>
                <span>
                  Extra reserve:{" "}
                  {trustlineAlreadyExists
                    ? "0.0000000"
                    : formatStroops(baseReserveInStroops)}{" "}
                  XLM
                </span>
                <span>
                  Required after trustline and fee:{" "}
                  {formatStroops(
                    trustlineMinimum + BigInt(TRANSACTION_FEE_STROOPS),
                  )}{" "}
                  XLM
                </span>
                <strong>
                  {trustlineAffordable
                    ? "Source can cover the reserve and fee."
                    : "Source balance is below the required reserve and fee."}
                </strong>
              </>
            )}
          </div>
          <button
            className="btn btn--primary"
            type="submit"
            disabled={
              loading === "trust" ||
              requireWallet ||
              !accountDetails ||
              baseReserveInStroops == null ||
              !trustlineAffordable
            }
          >
            {loading === "trust" ? (
              <>
                <Spinner /> Signing…
              </>
            ) : (
              "Sign changeTrust"
            )}
          </button>
        </form>

        {txWatchPanel}
      </div>
    </>
  );
}
