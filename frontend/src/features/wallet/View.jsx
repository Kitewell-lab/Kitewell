import { useLocale } from "../../i18n/localeContext.js";
import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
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
  const { t: localizedText } = useLocale();
  const enter = useEffectEvent(() => {
    if (publicKey) refreshBalances();
  });
  useEffect(() => {
    enter();
  }, []);
  return (
    <>
      <div className="section">
        <h2><LocalizedMessage id="ui.connectWallet" /></h2>
        {freighterInstalled === false && (
          <div className="info-box info-box--warning">
            <span className="eyebrow"><LocalizedMessage id="ui.freighterNotDetected" /></span>
            <p className="muted"><LocalizedMessage id="ui.installThe" />{" "}
              <a
                href="https://www.freighter.app/"
                target="_blank"
                rel="noreferrer"
              ><LocalizedMessage id="ui.freighterExtension" /></a>{" "}<LocalizedMessage id="ui.andSwitchItTo" />{" "}<strong><LocalizedMessage id="ui.testnet" /></strong>.
            </p>
          </div>
        )}
        {requireWallet ? (
          <>
            <p className="muted"><LocalizedMessage id="ui.kitewellRequestsAccessWithFreighterS" />{" "}
              <code><LocalizedMessage id="ui.setallowed" /></code> / <code><LocalizedMessage id="ui.getaddress" /></code>{" "}<LocalizedMessage id="ui.apisKeysNeverLeaveTheExtension" /></p>
            <button
              className="btn btn--primary"
              type="button"
              onClick={handleConnect}
              disabled={loading === "connect" || freighterInstalled === false}
            >
              {loading === "connect" ? (
                <>
                  <Spinner />{" "}<LocalizedMessage id="ui.connecting" /></>
              ) : (
                <LocalizedMessage id="ui.connectFreighter" />
              )}
            </button>
          </>
        ) : (
          <>
            <div className="info-box">
              <span className="eyebrow"><LocalizedMessage id="ui.connectedAddress" /></span>
              <code>{publicKey}</code>
            </div>
            {accountDetails && (
              <div className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.accountMetadata" /></span>
                <div className="metadata-grid">
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.sequence2" /></span>
                    <span className="metadata-value">
                      {accountDetails.sequence}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.subentries" /></span>
                    <span className="metadata-value">
                      {accountDetails.subentryCount}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.lastModifiedLedger" /></span>
                    <span className="metadata-value">
                      {accountDetails.ledgerStatus?.lastModifiedLedger ??
                        "Unknown"}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.latestHorizonLedger" /></span>
                    <span className="metadata-value">
                      {accountDetails.ledgerStatus?.latestLedger ?? "Unknown"}
                    </span>
                  </div>
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.thresholds" /></span>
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
                  <span className="metadata-label"><LocalizedMessage id="ui.dataEntries" /></span>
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
                              <span className="data-entry-binary"><LocalizedMessage id="ui.binaryHex" /></span>
                            )}
                            {text}
                            {text && (
                              <button
                                type="button"
                                className="btn btn--ghost btn--sm"
                                onClick={() => copyDataValue(entry.value)}
                              ><LocalizedMessage id="ui.copy" /></button>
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
                    ><LocalizedMessage id="ui.noDataEntries" /></span>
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
                ><LocalizedMessage id="ui.stellarexpert" /></a>
              </div>
            )}
            <div className="section__row">
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleDisconnect}
              ><LocalizedMessage id="ui.disconnect" /></button>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleDownloadAccountSnapshot}
                disabled={loading === "snapshot"}
                title={localizedText("ui.downloadAJSONSnapshotOfThisAccount")}
              >
                {loading === "snapshot" ? (
                  <>
                    <Spinner />{" "}<LocalizedMessage id="ui.exporting" /></>
                ) : (
                  <LocalizedMessage id="ui.downloadAccountJSON" />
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
              <h3 className="subhead"><LocalizedMessage id="ui.mergeAccount" /></h3>
              <p className="muted"><LocalizedMessage id="ui.sendAllXLMToAnotherAccountAndCloseThisOneThe" /></p>
              {mergeBlockers.length > 0 && (
                <div className="info-box info-box--warning" role="alert">
                  <span className="eyebrow"><LocalizedMessage id="ui.mergeBlocked" /></span>
                  <ul>
                    {mergeBlockers.map((blocker) => (
                      <li key={blocker}>{blocker}</li>
                    ))}
                  </ul>
                </div>
              )}
              <label className="label" htmlFor="merge-destination"><LocalizedMessage id="ui.destinationPublicKey" /></label>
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
              <label className="label" htmlFor="merge-retype"><LocalizedMessage id="ui.retypeDestinationPublicKey" /></label>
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
                    <Spinner />{" "}<LocalizedMessage id="ui.merging" /></>
                ) : (
                  <LocalizedMessage id="ui.mergeAccount" />
                )}
              </button>
            </form>

            <div className="info-box">
              <span className="eyebrow"><LocalizedMessage id="ui.sponsorshipsGiven" /></span>
              {sponsorshipsError ? (
                <p className="muted">{sponsorshipsError}</p>
              ) : outgoingSponsorships === null ? (
                <p className="muted"><LocalizedMessage id="ui.readingSponsorships" /></p>
              ) : outgoingSponsorships.length === 0 ? (
                <p className="muted"><LocalizedMessage id="ui.noOutgoingSponsorships" /></p>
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
              ><LocalizedMessage id="ui.disconnect" /></button>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleDownloadAccountSnapshot}
                disabled={loading === "snapshot"}
                title={localizedText("ui.downloadAJSONSnapshotOfThisAccount")}
              >
                {loading === "snapshot" ? (
                  <>
                    <Spinner />{" "}<LocalizedMessage id="ui.exporting" /></>
                ) : (
                  <LocalizedMessage id="ui.downloadAccountJSON" />
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
