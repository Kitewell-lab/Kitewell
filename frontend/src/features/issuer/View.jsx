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
          <h2>Issuer controls</h2>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={refreshIssuerPanel}
            disabled={loading === "issuer" || requireWallet}
          >
            {loading === "issuer" ? (
              <>
                <Spinner /> Loading…
              </>
            ) : (
              "Refresh"
            )}
          </button>
        </div>
        <p className="muted">
          Reads auth flags from Horizon and signs <code>setOptions</code> /{" "}
          <code>allowTrust</code> with Freighter.
        </p>

        {requireWallet ? (
          <p className="muted">Connect Freighter to manage an issuer.</p>
        ) : (
          <>
            {issuerConfigError && (
              <div className="info-box info-box--warning">
                <span className="eyebrow">Account flags</span>
                <p className="muted">{issuerConfigError}</p>
              </div>
            )}

            {issuerConfig && (
              <form className="form" onSubmit={handleSetIssuerOptions}>
                <div className="info-box">
                  <span className="eyebrow">Current account flags</span>
                  <div className="metadata-grid">
                    <div>
                      <span className="metadata-label">Home domain</span>
                      <span className="metadata-value">
                        {issuerConfig.homeDomain || "—"}
                      </span>
                    </div>
                    <div>
                      <span className="metadata-label">Auth required</span>
                      <span className="metadata-value">
                        {String(issuerConfig.authRequired)}
                      </span>
                    </div>
                    <div>
                      <span className="metadata-label">Auth revocable</span>
                      <span className="metadata-value">
                        {String(issuerConfig.authRevocable)}
                      </span>
                    </div>
                    <div>
                      <span className="metadata-label">Auth immutable</span>
                      <span className="metadata-value">
                        {String(issuerConfig.authImmutable)}
                      </span>
                    </div>
                  </div>
                </div>

                <label className="label" htmlFor="issuer-home-domain">
                  Home domain (32 bytes max)
                </label>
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
                  />
                  Auth required — holders need approval
                </label>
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
                  />
                  Auth revocable — the issuer can revoke holders
                </label>

                {!issuerConfig.authImmutable && (
                  <div className="info-box info-box--warning">
                    <span className="eyebrow">Irreversible</span>
                    <p className="muted">
                      Auth immutable can never be turned off. It is a separate
                      control from the two flags above.
                    </p>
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
                  />
                  Auth immutable (one-way)
                </label>

                {issuerForm.authImmutable && !issuerConfig.authImmutable && (
                  <>
                    <label className="label" htmlFor="immutable-confirmation">
                      Type {IMMUTABLE_CONFIRMATION} to confirm
                    </label>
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
                      <Spinner /> Signing…
                    </>
                  ) : (
                    "Sign setOptions"
                  )}
                </button>
                {issuerConfig.authImmutable && (
                  <p className="muted">
                    Flags are locked on-chain — auth immutable is already set.
                  </p>
                )}
              </form>
            )}

            <h3 className="subhead">Trustlines you issued</h3>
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
                          ? "status unknown"
                          : entry.isAuthorized
                            ? "authorized"
                            : "not authorized"}
                      </span>
                      <button
                        className="btn btn--secondary btn--sm"
                        type="button"
                        onClick={() => handleAllowTrust(entry, true)}
                        disabled={loading === `allow-${entry.key}`}
                      >
                        Authorize
                      </button>
                      <button
                        className="btn btn--secondary btn--sm"
                        type="button"
                        onClick={() => handleAllowTrust(entry, false)}
                        disabled={loading === `allow-${entry.key}`}
                      >
                        Revoke
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              !issuedTrustlinesError && (
                <p className="muted">
                  No accounts hold an asset issued by this address.
                </p>
              )
            )}
          </>
        )}
      </div>
      <div className="section">
        <h2>Issuer stellar.toml</h2>
        <p className="muted">
          An issuer account is looked up for the home domain it publishes, then
          that domain&apos;s stellar.toml is read over HTTPS only. A file that
          does not parse shows the failure and no rows.
        </p>

        <form className="form" onSubmit={handleIssuerLookup}>
          <label className="label" htmlFor="issuer-account-or-domain">
            Issuer account or home domain
          </label>
          <input
            id="issuer-account-or-domain"
            className="input"
            type="text"
            placeholder="G… or example.org"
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
                <Spinner /> Reading…
              </>
            ) : (
              "Read stellar.toml"
            )}
          </button>
        </form>

        {issuerError && (
          <div className="info-box info-box--warning">
            <span className="eyebrow">stellar.toml</span>
            <p className="muted">{issuerError}</p>
          </div>
        )}

        {issuerResult && (
          <>
            <div className="info-box">
              <span className="eyebrow">
                Published by {issuerResult.homeDomain}
              </span>
              <p className="muted">
                Organisation: {issuerResult.orgName ?? "not published"}
              </p>
              {issuerResult.account && (
                <a
                  className="text-link"
                  href={explorerAccountUrl(issuerResult.account)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Issuer account on explorer ↗
                </a>
              )}
            </div>

            <div className="subhead">DOCUMENTATION</div>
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
              <p className="muted">No DOCUMENTATION table is published.</p>
            )}

            <div className="subhead">Currencies</div>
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
                      <span>
                        display decimals{" "}
                        {row.displayDecimals ?? "not published"}
                      </span>
                      {row.issuer && (
                        <a
                          className="text-link"
                          href={explorerAccountUrl(row.issuer)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Explorer ↗
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No CURRENCIES rows are published.</p>
            )}
          </>
        )}
      </div>
    </>
  );
}
