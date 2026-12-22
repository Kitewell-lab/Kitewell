import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
export default function OffersView({
  handleWatchOffer,
  offerWatch,
  offerWatchError,
  offerWatchId,
  publicKey,
  setOfferWatchId,
  stopOfferWatch,
}) {
  return (
    <>
      <div className="section">
        <h2><LocalizedMessage id="ui.watchAnOffer" /></h2>
        <p className="muted"><LocalizedMessage id="ui.pasteTheIdReturnedWhenAnOfferWasPlacedThePanel" /></p>

        <form className="form" onSubmit={handleWatchOffer}>
          <label className="label" htmlFor="offer-id"><LocalizedMessage id="ui.offerId" /></label>
          <input
            id="offer-id"
            className="input"
            type="text"
            inputMode="numeric"
            pattern="[0-9]+"
            placeholder="e.g. 123456789"
            value={offerWatchId}
            onChange={(e) => setOfferWatchId(e.target.value)}
            required
          />
          <p className="muted"><LocalizedMessage id="ui.watchingOnlyReadsTheOrderBookOfferPlacementAndCancellationStay" /></p>
          <div className="section__row">
            <button className="btn btn--primary" type="submit"><LocalizedMessage id="ui.watchOffer" /></button>
            {offerWatch &&
              (offerWatch.status === "watching" ||
                offerWatch.status === "open") && (
                <button
                  className="btn btn--secondary"
                  type="button"
                  onClick={stopOfferWatch}
                ><LocalizedMessage id="ui.stopWatching" /></button>
              )}
          </div>
        </form>

        {offerWatchError && (
          <div className="info-box info-box--warning" role="alert">
            <span className="eyebrow"><LocalizedMessage id="ui.offerWatch" /></span>
            <p className="muted">{offerWatchError}</p>
          </div>
        )}

        {offerWatch && (
          <div className="info-box" role="status" aria-live="polite">
            <span className="eyebrow"><LocalizedMessage id="ui.offer" />{" "}{offerWatch.offerId}</span>
            {offerWatch.status === "watching" && (
              <p className="muted"><LocalizedMessage id="ui.waitingForTheFirstPoll" /></p>
            )}
            {offerWatch.status === "open" && (
              <div className="metadata-grid">
                <div>
                  <span className="metadata-label"><LocalizedMessage id="ui.remaining" /></span>
                  <span className="metadata-value">{offerWatch.amount}</span>
                </div>
                <div>
                  <span className="metadata-label"><LocalizedMessage id="ui.price" /></span>
                  <span className="metadata-value">
                    {offerWatch.price ?? "—"}
                  </span>
                </div>
                <div>
                  <span className="metadata-label"><LocalizedMessage id="ui.sellingBuying" /></span>
                  <span className="metadata-value">
                    {offerWatch.selling ?? "—"} / {offerWatch.buying ?? "—"}
                  </span>
                </div>
              </div>
            )}
            {offerWatch.status === "gone" && (
              <>
                <p className="muted"><LocalizedMessage id="ui.theOfferIsNoLongerInTheBook" />{" "}
                  {offerWatch.stillListed === true
                    ? <LocalizedMessage id="ui.thisAccountStillListsIt" />
                    : offerWatch.stillListed === false
                      ? "This account no longer lists it."
                      : publicKey
                        ? "Whether the account still lists it could not be read."
                        : "Connect Freighter to check whether the account still lists it."}
                </p>
                <p className="muted"><LocalizedMessage id="ui.thePanelDoesNotGuessWhetherItFilledOrWasCancelled" /></p>
              </>
            )}
            {offerWatch.status === "stopped" && (
              <p className="muted"><LocalizedMessage id="ui.watchStoppedTheOfferWasNotCancelled" /></p>
            )}
            {offerWatch.status === "still-open" && (
              <p className="muted"><LocalizedMessage id="ui.theWatchWindowEndedWhileTheOfferWasStillInThe" /></p>
            )}
          </div>
        )}
      </div>
    </>
  );
}
