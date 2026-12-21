import { OfferFillSummary } from "../../OfferFillSummary.jsx";
import { describeOfferFill, shortenAddress } from "../../appSupport.jsx";
export default function OrderView({
  assetBalances,
  fillOfferPrice,
  handleCancelOffer,
  handleListOffers,
  handleOrderBook,
  handlePlaceOffer,
  loading,
  loadingOffers,
  offerForm,
  offerList,
  orderBook,
  orderBookError,
  publicKey,
  sellableAssets,
  setOfferForm,
}) {
  return (
    <>
      <div className="section">
        <div className="section__row">
          <h2>Order Book</h2>
          <p className="muted">
            Place, list, and cancel offers using your account assets.
          </p>
        </div>
        {publicKey ? (
          <>
            <form className="form" onSubmit={handlePlaceOffer}>
              <label className="label" htmlFor="offer-selling-asset">
                Selling asset
              </label>
              <select
                id="offer-selling-asset"
                className="input"
                value={offerForm.sellingAssetKey}
                onChange={(e) =>
                  setOfferForm({
                    ...offerForm,
                    sellingAssetKey: e.target.value,
                  })
                }
                required
              >
                <option value="" disabled>
                  Choose a held asset
                </option>
                {sellableAssets.map((asset) => (
                  <option key={asset.key} value={asset.key}>
                    {asset.isNative
                      ? "XLM (native)"
                      : `${asset.code} · ${shortenAddress(asset.issuer)}`}
                  </option>
                ))}
              </select>
              <label className="label" htmlFor="offer-buying-asset">
                Buying asset
              </label>
              <select
                id="offer-buying-asset"
                className="input"
                value={offerForm.buyingAssetKey}
                onChange={(e) =>
                  setOfferForm({
                    ...offerForm,
                    buyingAssetKey: e.target.value,
                  })
                }
                required
              >
                <option value="" disabled>
                  Choose an asset you can receive
                </option>
                {assetBalances.map((asset) => (
                  <option key={asset.key} value={asset.key}>
                    {asset.isNative
                      ? "XLM (native)"
                      : `${asset.code} · ${shortenAddress(asset.issuer)}`}
                  </option>
                ))}
              </select>
              <p className="muted">
                Price is the buying-asset amount per one selling-asset unit.
              </p>
              <label className="label" htmlFor="offer-price-numerator">
                Price numerator
              </label>
              <input
                id="offer-price-numerator"
                className="input"
                type="number"
                min="1"
                step="1"
                value={offerForm.priceNumerator}
                onChange={(e) =>
                  setOfferForm({
                    ...offerForm,
                    priceNumerator: e.target.value,
                  })
                }
                required
              />
              <label className="label" htmlFor="offer-price-denominator">
                Price denominator
              </label>
              <input
                id="offer-price-denominator"
                className="input"
                type="number"
                min="1"
                step="1"
                value={offerForm.priceDenominator}
                onChange={(e) =>
                  setOfferForm({
                    ...offerForm,
                    priceDenominator: e.target.value,
                  })
                }
                required
              />
              <label className="label" htmlFor="offer-amount">
                Amount to sell
              </label>
              <input
                id="offer-amount"
                className="input"
                type="number"
                min="0.0000001"
                step="0.0000001"
                value={offerForm.amount}
                onChange={(e) =>
                  setOfferForm({
                    ...offerForm,
                    amount: e.target.value,
                  })
                }
                required
              />
              <button
                className="btn btn--primary"
                type="submit"
                disabled={loading === "offer-place"}
              >
                {loading === "offer-place" ? "Submitting…" : "Place offer"}
              </button>
            </form>

            <div className="section__row">
              <h3 className="subhead">Order book</h3>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleOrderBook}
                disabled={loading === "order-book"}
              >
                {loading === "order-book" ? "Loading…" : "Load order book"}
              </button>
            </div>
            <p className="muted">
              Best bids and asks for the offer pair, up to ten each. Choosing a
              row fills the offer price; it does not place an offer.
            </p>
            {orderBookError && (
              <p className="muted" role="alert">
                {orderBookError}
              </p>
            )}
            {orderBook && orderBook.isEmpty && (
              <p className="muted">No resting offers for this pair yet.</p>
            )}
            {orderBook && !orderBook.isEmpty && (
              <div className="order-book">
                {[
                  {
                    label: "Bids",
                    rows: orderBook.bids,
                  },
                  {
                    label: "Asks",
                    rows: orderBook.asks,
                  },
                ].map((side) => (
                  <div key={side.label} className="order-book__side">
                    <span className="eyebrow">{side.label}</span>
                    {side.rows.length === 0 ? (
                      <p className="muted">No {side.label.toLowerCase()}.</p>
                    ) : (
                      <ul className="order-book__rows">
                        {side.rows.map((row, index) => (
                          <li key={`${side.label}-${index}`}>
                            <button
                              className="order-book__row"
                              type="button"
                              onClick={() => fillOfferPrice(row)}
                              title="Fill the offer price from this row"
                            >
                              <span>{row.amount}</span>
                              <span>{row.price}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="section__row">
              <h3 className="subhead">Active offers</h3>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleListOffers}
                disabled={loadingOffers}
              >
                {loadingOffers ? "Loading…" : "Refresh offers"}
              </button>
            </div>
            {offerList.length > 0 ? (
              <ul className="balance-list">
                {offerList.map((offer) => {
                  const assetLabel = (asset) =>
                    asset.isNative
                      ? "XLM"
                      : `${asset.code} · ${shortenAddress(asset.issuer)}`;
                  return (
                    <li key={offer.offerId} className="balance-row">
                      <div>
                        <strong>Offer {offer.offerId}</strong>
                        <p className="muted">
                          Sell {assetLabel(offer.selling)} for{" "}
                          {assetLabel(offer.buying)} at {offer.priceNumerator}/
                          {offer.priceDenominator}
                        </p>
                        <OfferFillSummary
                          offer={offer}
                          assetLabel={assetLabel(offer.selling)}
                        />
                      </div>
                      <button
                        className="btn btn--secondary btn--sm"
                        type="button"
                        onClick={() => handleCancelOffer(offer)}
                        disabled={
                          !describeOfferFill(offer).cancellable ||
                          loading === `offer-cancel-${offer.offerId}`
                        }
                      >
                        {loading === `offer-cancel-${offer.offerId}`
                          ? "Cancelling…"
                          : "Cancel"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="muted">No active offers loaded.</p>
            )}
          </>
        ) : (
          <p className="muted">Connect Freighter to manage offers.</p>
        )}
      </div>
    </>
  );
}
