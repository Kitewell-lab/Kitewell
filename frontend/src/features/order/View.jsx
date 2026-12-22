import { useLocale } from "../../i18n/localeContext.js";
import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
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
  const { t: localizedText } = useLocale();
  return (
    <>
      <div className="section">
        <div className="section__row">
          <h2><LocalizedMessage id="ui.orderBook2" /></h2>
          <p className="muted"><LocalizedMessage id="ui.placeListAndCancelOffersUsingYourAccountAssets" /></p>
        </div>
        {publicKey ? (
          <>
            <form className="form" onSubmit={handlePlaceOffer}>
              <label className="label" htmlFor="offer-selling-asset"><LocalizedMessage id="ui.sellingAsset" /></label>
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
                <option value="" disabled><LocalizedMessage id="ui.chooseAHeldAsset" /></option>
                {sellableAssets.map((asset) => (
                  <option key={asset.key} value={asset.key}>
                    {asset.isNative
                      ? <LocalizedMessage id="ui.xlmNative" />
                      : <LocalizedMessage id="ui.codeValue2" params={{ code: String(asset.code), value2: String(shortenAddress(asset.issuer)) }} />}
                  </option>
                ))}
              </select>
              <label className="label" htmlFor="offer-buying-asset"><LocalizedMessage id="ui.buyingAsset" /></label>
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
                <option value="" disabled><LocalizedMessage id="ui.chooseAnAssetYouCanReceive" /></option>
                {assetBalances.map((asset) => (
                  <option key={asset.key} value={asset.key}>
                    {asset.isNative
                      ? <LocalizedMessage id="ui.xlmNative" />
                      : <LocalizedMessage id="ui.codeValue2" params={{ code: String(asset.code), value2: String(shortenAddress(asset.issuer)) }} />}
                  </option>
                ))}
              </select>
              <p className="muted"><LocalizedMessage id="ui.priceIsTheBuyingAssetAmountPerOneSellingAssetUnit" /></p>
              <label className="label" htmlFor="offer-price-numerator"><LocalizedMessage id="ui.priceNumerator" /></label>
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
              <label className="label" htmlFor="offer-price-denominator"><LocalizedMessage id="ui.priceDenominator" /></label>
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
              <label className="label" htmlFor="offer-amount"><LocalizedMessage id="ui.amountToSell" /></label>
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
                {loading === "offer-place" ? <LocalizedMessage id="ui.submitting" /> : <LocalizedMessage id="ui.placeOffer" />}
              </button>
            </form>

            <div className="section__row">
              <h3 className="subhead"><LocalizedMessage id="ui.orderBook" /></h3>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleOrderBook}
                disabled={loading === "order-book"}
              >
                {loading === "order-book" ? <LocalizedMessage id="activity.loading" /> : <LocalizedMessage id="ui.loadOrderBook" />}
              </button>
            </div>
            <p className="muted"><LocalizedMessage id="ui.bestBidsAndAsksForTheOfferPairUpToTen" /></p>
            {orderBookError && (
              <p className="muted" role="alert">
                {orderBookError}
              </p>
            )}
            {orderBook && orderBook.isEmpty && (
              <p className="muted"><LocalizedMessage id="ui.noRestingOffersForThisPairYet" /></p>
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
                      <p className="muted"><LocalizedMessage id="ui.no" />{" "}{side.label.toLowerCase()}.</p>
                    ) : (
                      <ul className="order-book__rows">
                        {side.rows.map((row, index) => (
                          <li key={`${side.label}-${index}`}>
                            <button
                              className="order-book__row"
                              type="button"
                              onClick={() => fillOfferPrice(row)}
                              title={localizedText("ui.fillTheOfferPriceFromThisRow")}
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
              <h3 className="subhead"><LocalizedMessage id="ui.activeOffers" /></h3>
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleListOffers}
                disabled={loadingOffers}
              >
                {loadingOffers ? <LocalizedMessage id="activity.loading" /> : <LocalizedMessage id="ui.refreshOffers" />}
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
                        <strong><LocalizedMessage id="ui.offer" />{" "}{offer.offerId}</strong>
                        <p className="muted"><LocalizedMessage id="ui.sell" />{" "}{assetLabel(offer.selling)}{" "}<LocalizedMessage id="ui.for" />{" "}
                          {assetLabel(offer.buying)}{" "}<LocalizedMessage id="ui.at" />{" "}{offer.priceNumerator}/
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
                          ? <LocalizedMessage id="ui.cancelling" />
                          : <LocalizedMessage id="ui.cancel" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="muted"><LocalizedMessage id="ui.noActiveOffersLoaded" /></p>
            )}
          </>
        ) : (
          <p className="muted"><LocalizedMessage id="ui.connectFreighterToManageOffers" /></p>
        )}
      </div>
    </>
  );
}
