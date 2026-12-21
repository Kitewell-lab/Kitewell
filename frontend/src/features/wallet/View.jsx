import { useEffect, useEffectEvent } from "react";
import {
  Spinner,
  explorerAccountUrl,
  formatDataValue,
  isBinaryDataValue,
  shortenAddress,
} from "../../appSupport.jsx";
export default function WalletView({
  accountDetails,
  copyDataValue,
  freighterInstalled,
  handleConnect,
  handleDisconnect,
  handleDownloadAccountSnapshot,
  handleMergeAccount,
  loading,
  mergeBlockers,
  mergeForm,
  outgoingSponsorships,
  publicKey,
  refreshBalances,
  requireWallet,
  setMergeForm,
  sponsorshipsError,
}) {
  const enter = useEffectEvent(() => {
    if (publicKey) refreshBalances();
  });
  useEffect(() => {
    enter();
  }, []);
  return (
    <>
      <div className="section">
        <h2>Connect wallet</h2>
        {freighterInstalled === false && (
          <div className="info-box info-box--warning">
            <span className="eyebrow">Freighter not detected</span>
            <p className="muted">
              Install the{" "}
              <a
                href="https://www.freighter.app/"
                target="_blank"
                rel="noreferrer"
              >
                Freighter extension
              </a>{" "}
              and switch it to <strong>Testnet</strong>.
            </p>
          </div>
        )}
        {requireWallet ? (
          <>
            <p className="muted">
              Kitewell requests access with Freighter&apos;s{" "}
              <code>setAllowed</code> / <code>getAddress</code> APIs. Keys never
              leave the extension.
            </p>
            <button
              className="btn btn--primary"
              type="button"
              onClick={handleConnect}
              disabled={loading === "connect" || freighterInstalled === false}
            >
              {loading === "connect" ? (
                <>
                  <Spinner /> Connecting…
                </>
              ) : (
                "Connect Freighter"
              )}
            </button>
          </>
        ) : (
          <>
            <div className="info-box">
              <span className="eyebrow">Connected address</span>
              <code>{publicKey}</code>
            </div>
            {accountDetails && (
              <div className="info-box">
                <span className="eyebrow">Account metadata</span>
                <div className="metadata-grid">
                  <div>
                    <span className="metadata-label">Sequence</span>
                    <span className="metadata-value">
                      {accountDetails.sequence}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label">Subentries</span>
                    <span className="metadata-value">
                      {accountDetails.subentryCount}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label">Last modified ledger</span>
                    <span className="metadata-value">
                      {accountDetails.ledgerStatus?.lastModifiedLedger ??
                        "Unknown"}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label">
                      Latest Horizon ledger
                    </span>
                    <span className="metadata-value">
                      {accountDetails.ledgerStatus?.latestLedger ?? "Unknown"}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label">Thresholds</span>
                    <span className="metadata-value">
                      {accountDetails.thresholds?.low_threshold ?? "—"},{" "}
                      {accountDetails.thresholds?.med_threshold ?? "—"},{" "}
                      {accountDetails.thresholds?.high_threshold ?? "—"}
                    </span>
                  </div>
                </div>
                <div
                  className="metadata-grid"
                  style={{
                    marginTop: 12,
                  }}
                >
                  <span className="metadata-label">Data entries</span>
                  {accountDetails.dataEntries?.length > 0 ? (
                    accountDetails.dataEntries.map((entry) => {
                      const isBinary = isBinaryDataValue(entry.value);
                      const text = formatDataValue(entry.value);
                      return (
                        <div key={entry.name} className="data-entry-row">
                          <span
                            className="data-entry-name"
                            style={{
                              width: "40%",
                            }}
                          >
                            {entry.name}
                          </span>
                          <span
                            className="data-entry-value"
                            style={{
                              width: "60%",
                            }}
                          >
                            {isBinary && (
                              <span className="data-entry-binary">
                                Binary (hex)
                              </span>
                            )}
                            {text}
                            {text && (
                              <button
                                type="button"
                                className="btn btn--ghost btn--sm"
                                onClick={() => copyDataValue(entry.value)}
                              >
                                Copy
                              </button>
                            )}
                          </span>
                        </div>
                      );
                    })
                  ) : (
                    <span
                      className="muted"
                      style={{
                        width: "60%",
                      }}
                    >
                      No data entries
                    </span>
                  )}
                </div>
                <p
                  className="muted"
                  role="status"
                  style={{
                    marginTop: 8,
                  }}
                >
                  {accountDetails.ledgerStatus?.message ??
                    "Ledger age unknown."}
                </p>
                <a
                  href={explorerAccountUrl(publicKey)}
                  className="text-link"
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    marginTop: 8,
                    display: "inline-block",
                  }}
                >
                  StellarExpert ↗
                </a>
              </div>
            )}
            <div className="section__row">
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleDisconnect}
              >
                Disconnect
              </button>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleDownloadAccountSnapshot}
                disabled={loading === "snapshot"}
                title="Download a JSON snapshot of this account"
              >
                {loading === "snapshot" ? (
                  <>
                    <Spinner /> Exporting…
                  </>
                ) : (
                  "Download account JSON"
                )}
              </button>
            </div>
            <form
              className="form"
              onSubmit={handleMergeAccount}
              style={{
                marginTop: 16,
              }}
            >
              <h3 className="subhead">Merge account</h3>
              <p className="muted">
                Send all XLM to another account and close this one. The account
                can only be merged once it has no trustlines, offers, data
                entries, or created claimable balances.
              </p>
              {mergeBlockers.length > 0 && (
                <div className="info-box info-box--warning" role="alert">
                  <span className="eyebrow">Merge blocked</span>
                  <ul>
                    {mergeBlockers.map((blocker) => (
                      <li key={blocker}>{blocker}</li>
                    ))}
                  </ul>
                </div>
              )}
              <label className="label" htmlFor="merge-destination">
                Destination public key
              </label>
              <input
                id="merge-destination"
                className="input"
                value={mergeForm.destination}
                onChange={(e) =>
                  setMergeForm((prev) => ({
                    ...prev,
                    destination: e.target.value,
                  }))
                }
                placeholder="G..."
                required
              />
              <label className="label" htmlFor="merge-retype">
                Retype destination public key
              </label>
              <input
                id="merge-retype"
                className="input"
                value={mergeForm.retypeDestination}
                onChange={(e) =>
                  setMergeForm((prev) => ({
                    ...prev,
                    retypeDestination: e.target.value,
                  }))
                }
                placeholder="G..."
                required
              />
              <button
                className="btn btn--primary"
                type="submit"
                disabled={loading === "merge" || mergeBlockers.length > 0}
              >
                {loading === "merge" ? (
                  <>
                    <Spinner /> Merging…
                  </>
                ) : (
                  "Merge account"
                )}
              </button>
            </form>

            <div className="info-box">
              <span className="eyebrow">Sponsorships given</span>
              {sponsorshipsError ? (
                <p className="muted">{sponsorshipsError}</p>
              ) : outgoingSponsorships === null ? (
                <p className="muted">Reading sponsorships…</p>
              ) : outgoingSponsorships.length === 0 ? (
                <p className="muted">No outgoing sponsorships.</p>
              ) : (
                <ul className="balance-list">
                  {outgoingSponsorships.map((sponsorship) => (
                    <li
                      key={`${sponsorship.sponsoredAccount}-${sponsorship.entryType}`}
                      className="balance-row"
                    >
                      <div>
                        <strong>
                          {shortenAddress(sponsorship.sponsoredAccount)}
                        </strong>
                        <span className="muted balance-row__issuer">
                          {sponsorship.entryType}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="section__row">
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleDisconnect}
              >
                Disconnect
              </button>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleDownloadAccountSnapshot}
                disabled={loading === "snapshot"}
                title="Download a JSON snapshot of this account"
              >
                {loading === "snapshot" ? (
                  <>
                    <Spinner /> Exporting…
                  </>
                ) : (
                  "Download account JSON"
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
