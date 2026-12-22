import { useLocale } from "../../i18n/localeContext.js";
import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
import { useEffect, useEffectEvent } from "react";
import {
  IMMUTABLE_CONFIRMATION,
  Spinner,
  explorerAccountUrl,
  shortenAddress,
} from "../../appSupport.jsx";
export default function IssuerView({
  handleAllowTrust,
  handleIssuerLookup,
  handleSetIssuerOptions,
  issuedTrustlines,
  issuedTrustlinesError,
  issuerConfig,
  issuerConfigError,
  issuerError,
  issuerForm,
  issuerInput,
  issuerResult,
  loading,
  refreshIssuerPanel,
  requireWallet,
  setIssuerForm,
  setIssuerInput,
}) {
  const { t: localizedText } = useLocale();
  const enter = useEffectEvent(() => {
    refreshIssuerPanel();
  });
  useEffect(() => {
    enter();
  }, []);
  return (
    <>
      <div className="section">
        <div className="section__row">
          <h2><LocalizedMessage id="ui.issuerControls" /></h2>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={refreshIssuerPanel}
            disabled={loading === "issuer" || requireWallet}
          >
            {loading === "issuer" ? (
              <>
                <Spinner />{" "}<LocalizedMessage id="activity.loading" /></>
            ) : (
              <LocalizedMessage id="activity.refresh" />
            )}
          </button>
        </div>
        <p className="muted"><LocalizedMessage id="ui.readsAuthFlagsFromHorizonAndSigns" />{" "}<code><LocalizedMessage id="ui.setoptions" /></code> /{" "}
          <code><LocalizedMessage id="ui.allowtrust" /></code>{" "}<LocalizedMessage id="ui.withFreighter" /></p>

        {requireWallet ? (
          <p className="muted"><LocalizedMessage id="ui.connectFreighterToManageAnIssuer" /></p>
        ) : (
          <>
            {issuerConfigError && (
              <div className="info-box info-box--warning">
                <span className="eyebrow"><LocalizedMessage id="ui.accountFlags" /></span>
                <p className="muted">{issuerConfigError}</p>
              </div>
            )}

            {issuerConfig && (
              <form className="form" onSubmit={handleSetIssuerOptions}>
                <div className="info-box">
                  <span className="eyebrow"><LocalizedMessage id="ui.currentAccountFlags" /></span>
                  <div className="metadata-grid">
                    <div>
                      <span className="metadata-label"><LocalizedMessage id="ui.homeDomain" /></span>
                      <span className="metadata-value">
                        {issuerConfig.homeDomain || "—"}
                      </span>
                    </div>
                    <div>
                      <span className="metadata-label"><LocalizedMessage id="ui.authRequired" /></span>
                      <span className="metadata-value">
                        {String(issuerConfig.authRequired)}
                      </span>
                    </div>
                    <div>
                      <span className="metadata-label"><LocalizedMessage id="ui.authRevocable" /></span>
                      <span className="metadata-value">
                        {String(issuerConfig.authRevocable)}
                      </span>
                    </div>
                    <div>
                      <span className="metadata-label"><LocalizedMessage id="ui.authImmutable" /></span>
                      <span className="metadata-value">
                        {String(issuerConfig.authImmutable)}
                      </span>
                    </div>
                  </div>
                </div>

                <label className="label" htmlFor="issuer-home-domain"><LocalizedMessage id="ui.homeDomain32BytesMax" /></label>
                <input
                  id="issuer-home-domain"
                  className="input"
                  type="text"
                  value={issuerForm.homeDomain}
                  onChange={(e) =>
                    setIssuerForm({
                      ...issuerForm,
                      homeDomain: e.target.value,
                    })
                  }
                  disabled={issuerConfig.authImmutable}
                />

                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={issuerForm.authRequired}
                    onChange={(e) =>
                      setIssuerForm({
                        ...issuerForm,
                        authRequired: e.target.checked,
                      })
                    }
                    disabled={issuerConfig.authImmutable}
                  /><LocalizedMessage id="ui.authRequiredHoldersNeedApproval" /></label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={issuerForm.authRevocable}
                    onChange={(e) =>
                      setIssuerForm({
                        ...issuerForm,
                        authRevocable: e.target.checked,
                      })
                    }
                    disabled={issuerConfig.authImmutable}
                  /><LocalizedMessage id="ui.authRevocableTheIssuerCanRevokeHolders" /></label>

                {!issuerConfig.authImmutable && (
                  <div className="info-box info-box--warning">
                    <span className="eyebrow"><LocalizedMessage id="ui.irreversible" /></span>
                    <p className="muted"><LocalizedMessage id="ui.authImmutableCanNeverBeTurnedOffItIsASeparate" /></p>
                  </div>
                )}
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={
                      issuerConfig.authImmutable || issuerForm.authImmutable
                    }
                    onChange={(e) =>
                      setIssuerForm({
                        ...issuerForm,
                        authImmutable: e.target.checked,
                        confirmation: "",
                      })
                    }
                    disabled={issuerConfig.authImmutable}
                  /><LocalizedMessage id="ui.authImmutableOneWay" /></label>

                {issuerForm.authImmutable && !issuerConfig.authImmutable && (
                  <>
                    <label className="label" htmlFor="immutable-confirmation"><LocalizedMessage id="ui.type" />{" "}{IMMUTABLE_CONFIRMATION}{" "}<LocalizedMessage id="ui.toConfirm" /></label>
                    <input
                      id="immutable-confirmation"
                      className="input"
                      type="text"
                      value={issuerForm.confirmation}
                      onChange={(e) =>
                        setIssuerForm({
                          ...issuerForm,
                          confirmation: e.target.value,
                        })
                      }
                      placeholder={IMMUTABLE_CONFIRMATION}
                    />
                  </>
                )}

                <button
                  className="btn btn--primary"
                  type="submit"
                  disabled={
                    loading === "issuer-update" ||
                    issuerConfig.authImmutable ||
                    (issuerForm.authImmutable &&
                      issuerForm.confirmation !== IMMUTABLE_CONFIRMATION)
                  }
                >
                  {loading === "issuer-update" ? (
                    <>
                      <Spinner />{" "}<LocalizedMessage id="ui.signing" /></>
                  ) : (
                    <LocalizedMessage id="ui.signSetOptions" />
                  )}
                </button>
                {issuerConfig.authImmutable && (
                  <p className="muted"><LocalizedMessage id="ui.flagsAreLockedOnChainAuthImmutableIsAlreadySet" /></p>
                )}
              </form>
            )}

            <h3 className="subhead"><LocalizedMessage id="ui.trustlinesYouIssued" /></h3>
            {issuedTrustlinesError && (
              <div className="info-box info-box--warning">
                <p className="muted">{issuedTrustlinesError}</p>
              </div>
            )}
            {issuedTrustlines.length > 0 ? (
              <ul className="balance-list">
                {issuedTrustlines.map((entry) => (
                  <li key={entry.key} className="balance-row">
                    <div>
                      <strong>{entry.assetCode}</strong>
                      <span className="muted balance-row__issuer">
                        {shortenAddress(entry.holder)} · {entry.balance}
                      </span>
                    </div>
                    <div className="balance-row__actions">
                      <span className="muted">
                        {entry.isAuthorized === null
                          ? <LocalizedMessage id="ui.statusUnknown" />
                          : entry.isAuthorized
                            ? "authorized"
                            : "not authorized"}
                      </span>
                      <button
                        className="btn btn--secondary btn--sm"
                        type="button"
                        onClick={() => handleAllowTrust(entry, true)}
                        disabled={loading === `allow-${entry.key}`}
                      ><LocalizedMessage id="ui.authorize" /></button>
                      <button
                        className="btn btn--secondary btn--sm"
                        type="button"
                        onClick={() => handleAllowTrust(entry, false)}
                        disabled={loading === `allow-${entry.key}`}
                      ><LocalizedMessage id="ui.revoke" /></button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              !issuedTrustlinesError && (
                <p className="muted"><LocalizedMessage id="ui.noAccountsHoldAnAssetIssuedByThisAddress" /></p>
              )
            )}
          </>
        )}
      </div>
      <div className="section">
        <h2><LocalizedMessage id="ui.issuerStellarToml" /></h2>
        <p className="muted"><LocalizedMessage id="ui.anIssuerAccountIsLookedUpForTheHomeDomainIt" /></p>

        <form className="form" onSubmit={handleIssuerLookup}>
          <label className="label" htmlFor="issuer-account-or-domain"><LocalizedMessage id="ui.issuerAccountOrHomeDomain" /></label>
          <input
            id="issuer-account-or-domain"
            className="input"
            type="text"
            placeholder={localizedText("ui.gOrExampleOrg")}
            value={issuerInput}
            onChange={(e) => setIssuerInput(e.target.value)}
            required
          />
          <button
            className="btn btn--primary"
            type="submit"
            disabled={loading === "issuer"}
          >
            {loading === "issuer" ? (
              <>
                <Spinner />{" "}<LocalizedMessage id="ui.reading" /></>
            ) : (
              <LocalizedMessage id="ui.readStellarToml" />
            )}
          </button>
        </form>

        {issuerError && (
          <div className="info-box info-box--warning">
            <span className="eyebrow"><LocalizedMessage id="ui.stellarToml" /></span>
            <p className="muted">{issuerError}</p>
          </div>
        )}

        {issuerResult && (
          <>
            <div className="info-box">
              <span className="eyebrow"><LocalizedMessage id="ui.publishedBy" />{" "}{issuerResult.homeDomain}
              </span>
              <p className="muted"><LocalizedMessage id="ui.organisation" />{" "}{issuerResult.orgName ?? "not published"}
              </p>
              {issuerResult.account && (
                <a
                  className="text-link"
                  href={explorerAccountUrl(issuerResult.account)}
                  target="_blank"
                  rel="noreferrer"
                ><LocalizedMessage id="ui.issuerAccountOnExplorer" /></a>
              )}
            </div>

            <div className="subhead"><LocalizedMessage id="ui.documentation" /></div>
            {Object.keys(issuerResult.documentation ?? {}).length > 0 ? (
              <div className="metadata-grid">
                {Object.entries(issuerResult.documentation).map(
                  ([key, value]) => (
                    <div key={key}>
                      <span className="metadata-label">{key}</span>
                      <span className="metadata-value">{String(value)}</span>
                    </div>
                  ),
                )}
              </div>
            ) : (
              <p className="muted"><LocalizedMessage id="ui.noDOCUMENTATIONTableIsPublished" /></p>
            )}

            <div className="subhead"><LocalizedMessage id="ui.currencies" /></div>
            {issuerResult.rows.length > 0 ? (
              <ul className="balance-list">
                {issuerResult.rows.map((row, index) => (
                  <li
                    key={`${row.code ?? "unspecified"}-${index}`}
                    className="balance-row"
                  >
                    <div>
                      <strong>{row.code ?? "code not published"}</strong>
                      {row.issuer && (
                        <span className="muted balance-row__issuer">
                          {shortenAddress(row.issuer)}
                        </span>
                      )}
                    </div>
                    <div className="balance-row__actions">
                      <span><LocalizedMessage id="ui.displayDecimals" />{" "}
                        {row.displayDecimals ?? "not published"}
                      </span>
                      {row.issuer && (
                        <a
                          className="text-link"
                          href={explorerAccountUrl(row.issuer)}
                          target="_blank"
                          rel="noreferrer"
                        ><LocalizedMessage id="shell.explorer" /></a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted"><LocalizedMessage id="ui.noCURRENCIESRowsArePublished" /></p>
            )}
          </>
        )}
      </div>
    </>
  );
}
