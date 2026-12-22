import { useLocale } from "../../i18n/localeContext.js";
import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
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
  const { t: localizedText, amount, dateTime } = useLocale();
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
        <h2><LocalizedMessage id="ui.balancesTrustlines" /></h2>
        <p className="muted"><LocalizedMessage id="ui.viewHoldingsOpenATrustlineRemoveAnEmptyOneOrRevoke" />{" "}<code><LocalizedMessage id="ui.signtransaction" /></code>.
        </p>
        <div className="info-box">
          <span className="eyebrow"><LocalizedMessage id="ui.minimumXLMCalculator" /></span>
          <label className="label" htmlFor="reserve-subentries"><LocalizedMessage id="ui.subentryCount" /></label>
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
            <p className="muted"><LocalizedMessage id="ui.enterANonNegativeWholeNumberOfSubentries" /></p>
          ) : (
            <p className="muted"><LocalizedMessage id="ui.baseReserveFromTheLatestHorizonLedger" />{" "}
              {formatStroops(baseReserveInStroops)}{" "}<LocalizedMessage id="ui.xlmMinimumBalance" />{" "}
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
          />{" "}<LocalizedMessage id="ui.hideZeroBalanceCreditAssetsTrustlinesRemain" /></label>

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
                      title={localizedText("ui.sellingLiabilitiesOffersSellingThisAsset")}
                    >
                      ▼{" "}
                      {<bdi dir="ltr">{amount(b.sellingLiabilities || "0")}</bdi>}
                    </span>
                    <span
                      className="liability buying"
                      title={localizedText("ui.buyingLiabilitiesOffersBuyingThisAsset")}
                    >
                      ▲{" "}
                      {<bdi dir="ltr">{amount(b.buyingLiabilities || "0")}</bdi>}
                    </span>
                  </div>
                </div>
                <div className="balance-row__actions">
                  <span><LocalizedMessage id="ui.available" />{" "}
                    {<bdi dir="ltr">{amount(b.available || b.balance)}</bdi>}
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
                        {loading === `remove-${b.key}` ? <LocalizedMessage id="ui.removing" /> : <LocalizedMessage id="shell.remove" />}
                      </button>
                    </>
                  )}
                </div>
                {!b.isNative && (
                  <div className="balance-row__actions">
                    <span className="muted"><LocalizedMessage id="ui.limit" />{" "}
                      {b.limit
                        ? <bdi dir="ltr">{amount(b.limit)}</bdi>
                        : "—"}
                    </span>
                    <input
                      className="input"
                      type="number"
                      placeholder={localizedText("ui.newLimit")}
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
                        ? <LocalizedMessage id="ui.changing" />
                        : <LocalizedMessage id="ui.changeLimit" />}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">
            {requireWallet
              ? <LocalizedMessage id="ui.connectAWalletToLoadBalances" />
              : <LocalizedMessage id="ui.noBalancesYetFundTheAccountFirst" />}
          </p>
        )}

        <div className="section">
          <h3 className="subhead"><LocalizedMessage id="ui.trustlinesYouSponsor" /></h3>
          {sponsoredTrustlinesLoading ? (
            <p className="muted"><LocalizedMessage id="ui.loadingSponsoredTrustlines" /></p>
          ) : sponsoredTrustlinesError ? (
            <p className="muted">{sponsoredTrustlinesError}</p>
          ) : sponsoredTrustlines.length === 0 ? (
            <p className="muted"><LocalizedMessage id="ui.youAreNotSponsoringAnyTrustlines" /></p>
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
                        ? <LocalizedMessage id="ui.heldByConnectedAccount" />
                        : <LocalizedMessage id="ui.heldByValue1" params={{ value1: String(shortenAddress(asset.holder)) }} />}
                    </span>
                  </div>
                  <button
                    className="btn btn--secondary btn--sm"
                    type="button"
                    onClick={() => handleRevokeSponsorship(asset)}
                    disabled={loading === `revoke-${asset.key}`}
                  >
                    {loading === `revoke-${asset.key}`
                      ? <LocalizedMessage id="ui.revoking" />
                      : <LocalizedMessage id="ui.revokeSponsorship" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {poolShares.length > 0 && (
          <div className="section">
            <h3 className="subhead"><LocalizedMessage id="ui.liquidityPoolShares" /></h3>
            {poolShares.map((row) => (
              <div key={row.poolId} className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.pool" />{" "}{shortenAddress(row.poolId)}
                </span>
                <div className="metadata-grid">
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.yourShares" /></span>
                    <span className="metadata-value">{row.shares}</span>
                  </div>
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.totalShares" /></span>
                    <span className="metadata-value">
                      {row.totalShares ?? "—"}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.yourShare" /></span>
                    <span className="metadata-value">
                      {row.percentage !== null ? <LocalizedMessage id="ui.percentage" params={{ percentage: String(row.percentage) }} /> : "—"}
                    </span>
                  </div>
                </div>
                {row.loading ? (
                  <p className="muted"><LocalizedMessage id="ui.loadingPoolReserves" /></p>
                ) : row.reservesUnavailable ? (
                  <p className="muted"><LocalizedMessage id="ui.reservesUnavailableHorizonCouldNotLoadThisPool" /></p>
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
          <h3 className="subhead"><LocalizedMessage id="ui.claimableBalancesYouCanClaim" /></h3>
          {claimableToClaim.length > 0 ? (
            <ul className="balance-list">
              {claimableToClaim.map((balance) => (
                <li key={balance.id} className="balance-row">
                  <div>
                    <strong>
                      {balance.amount} {balance.asset}
                    </strong>
                    {balance.claimStatus === "not-yet" ? (
                      <span className="muted"><LocalizedMessage id="ui.notYetClaimableOpens" />{" "}
                        {dateTime(balance.claimOpensAt)}
                      </span>
                    ) : balance.claimStatus === "claimable" ? (
                      <span className="muted"><LocalizedMessage id="ui.claimableNow" /></span>
                    ) : (
                      <span className="muted"><LocalizedMessage id="ui.claimStatusUnknown" /></span>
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
                        ? <LocalizedMessage id="ui.claiming" />
                        : <LocalizedMessage id="ui.claim" />}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted"><LocalizedMessage id="ui.noClaimableBalancesYouCanClaim" /></p>
          )}
        </div>

        <div className="section">
          <h3 className="subhead"><LocalizedMessage id="ui.claimableBalancesYouCreated" /></h3>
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
                        : <LocalizedMessage id="ui.nativeAsset" />}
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
                        ? <LocalizedMessage id="ui.clawingBack" />
                        : <LocalizedMessage id="ui.clawBack" />}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted"><LocalizedMessage id="ui.noClaimableBalancesCreatedByThisAccount" /></p>
          )}
        </div>

        <form onSubmit={handleTrust} className="form">
          <h3 className="subhead"><LocalizedMessage id="ui.addTrustline" /></h3>
          <label className="label" htmlFor="trust-asset-code"><LocalizedMessage id="ui.assetCode" /></label>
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
            placeholder={localizedText("ui.usdc")}
            maxLength={12}
            required
          />
          <label className="label" htmlFor="trust-issuer"><LocalizedMessage id="navigation.issuer" /></label>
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
          <label className="label" htmlFor="trust-limit"><LocalizedMessage id="ui.limit2" /></label>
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
            <span className="eyebrow"><LocalizedMessage id="ui.trustlineReserveCheck" /></span>
            {baseReserveInStroops == null ? (
              <p className="muted">
                {reserveError ||
                  "Load the latest ledger before checking this trustline."}
              </p>
            ) : !accountDetails || trustlineMinimum == null ? (
              <p className="muted"><LocalizedMessage id="ui.connectAndLoadTheSourceAccountIncludingItsSubentryCountTo" /></p>
            ) : trustlineCheckError ? (
              <p className="muted">{trustlineCheckError}</p>
            ) : (
              <>
                <span><LocalizedMessage id="ui.extraReserve" />{" "}
                  {trustlineAlreadyExists
                    ? "0.0000000"
                    : formatStroops(baseReserveInStroops)}{" "}
                  XLM
                </span>
                <span><LocalizedMessage id="ui.requiredAfterTrustlineAndFee" />{" "}
                  {formatStroops(
                    trustlineMinimum + BigInt(TRANSACTION_FEE_STROOPS),
                  )}{" "}
                  XLM
                </span>
                <strong>
                  {trustlineAffordable
                    ? <LocalizedMessage id="ui.sourceCanCoverTheReserveAndFee" />
                    : <LocalizedMessage id="ui.sourceBalanceIsBelowTheRequiredReserveAndFee" />}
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
                <Spinner />{" "}<LocalizedMessage id="ui.signing" /></>
            ) : (
              <LocalizedMessage id="ui.signChangeTrust" />
            )}
          </button>
        </form>

        {txWatchPanel}
      </div>
    </>
  );
}
