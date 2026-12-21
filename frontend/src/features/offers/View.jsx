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
        <h2>Watch an offer</h2>
        <p className="muted">
          Paste the id returned when an offer was placed. The panel polls the
          remaining amount and price until the offer leaves the book or you stop
          watching. Stopping the watch does not cancel the offer.
        </p>

        <form className="form" onSubmit={handleWatchOffer}>
          <label className="label" htmlFor="offer-id">
            Offer id
          </label>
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
          <p className="muted">
            Watching only reads the order book. Offer placement and cancellation
            stay outside this panel.
          </p>
          <div className="section__row">
            <button className="btn btn--primary" type="submit">
              Watch offer
            </button>
            {offerWatch &&
              (offerWatch.status === "watching" ||
                offerWatch.status === "open") && (
                <button
                  className="btn btn--secondary"
                  type="button"
                  onClick={stopOfferWatch}
                >
                  Stop watching
                </button>
              )}
          </div>
        </form>

        {offerWatchError && (
          <div className="info-box info-box--warning" role="alert">
            <span className="eyebrow">Offer watch</span>
            <p className="muted">{offerWatchError}</p>
          </div>
        )}

        {offerWatch && (
          <div className="info-box" role="status" aria-live="polite">
            <span className="eyebrow">Offer {offerWatch.offerId}</span>
            {offerWatch.status === "watching" && (
              <p className="muted">Waiting for the first poll…</p>
            )}
            {offerWatch.status === "open" && (
              <div className="metadata-grid">
                <div>
                  <span className="metadata-label">Remaining</span>
                  <span className="metadata-value">{offerWatch.amount}</span>
                </div>
                <div>
                  <span className="metadata-label">Price</span>
                  <span className="metadata-value">
                    {offerWatch.price ?? "—"}
                  </span>
                </div>
                <div>
                  <span className="metadata-label">Selling / buying</span>
                  <span className="metadata-value">
                    {offerWatch.selling ?? "—"} / {offerWatch.buying ?? "—"}
                  </span>
                </div>
              </div>
            )}
            {offerWatch.status === "gone" && (
              <>
                <p className="muted">
                  The offer is no longer in the book.{" "}
                  {offerWatch.stillListed === true
                    ? "This account still lists it."
                    : offerWatch.stillListed === false
                      ? "This account no longer lists it."
                      : publicKey
                        ? "Whether the account still lists it could not be read."
                        : "Connect Freighter to check whether the account still lists it."}
                </p>
                <p className="muted">
                  The panel does not guess whether it filled or was cancelled.
                </p>
              </>
            )}
            {offerWatch.status === "stopped" && (
              <p className="muted">
                Watch stopped. The offer was not cancelled.
              </p>
            )}
            {offerWatch.status === "still-open" && (
              <p className="muted">
                The watch window ended while the offer was still in the book.
              </p>
            )}
          </div>
        )}
      </div>
    </>
  );
}
