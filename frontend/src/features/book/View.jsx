import { useLocale } from "../../i18n/localeContext.js";
import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
import { clearStoredOrderBookPair } from "../../appSupport.jsx";
export default function BookView({
  bookClearGenerationRef,
  bookPair,
  currentBookResult,
  parsedBookPair,
  setBookPair,
}) {
  const { t: localizedText } = useLocale();
  return (
    <>
      <div className="section">
        <div className="section__row">
          <h2><LocalizedMessage id="ui.orderBook" /></h2>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={() => {
              bookClearGenerationRef.current += 1;
              clearStoredOrderBookPair();
              setBookPair({
                selling: "",
                buying: "",
              });
            }}
          ><LocalizedMessage id="ui.clearPair" /></button>
        </div>
        <p className="muted"><LocalizedMessage id="ui.enterXLMOrCODEISSUERForEachAsset" /></p>
        <div className="form">
          <label className="label" htmlFor="book-selling"><LocalizedMessage id="ui.sellingAsset" /></label>
          <input
            id="book-selling"
            className="input"
            type="text"
            placeholder={localizedText("ui.xlm")}
            value={bookPair.selling}
            onChange={(event) =>
              setBookPair((pair) => ({
                ...pair,
                selling: event.target.value,
              }))
            }
          />
          <label className="label" htmlFor="book-buying"><LocalizedMessage id="ui.buyingAsset" /></label>
          <input
            id="book-buying"
            className="input"
            type="text"
            placeholder={localizedText("ui.usdcG")}
            value={bookPair.buying}
            onChange={(event) =>
              setBookPair((pair) => ({
                ...pair,
                buying: event.target.value,
              }))
            }
          />
        </div>
        {!parsedBookPair && (
          <p className="muted"><LocalizedMessage id="ui.chooseTwoDifferentValidAssetsToLoadTheBook" /></p>
        )}
        {parsedBookPair && !currentBookResult && (
          <p className="muted" role="status"><LocalizedMessage id="ui.loadingOrderBook" /></p>
        )}
        {currentBookResult?.error && (
          <p className="muted" role="alert">
            {currentBookResult.error}
          </p>
        )}
        {currentBookResult?.data && (
          <div className="info-box">
            <strong><LocalizedMessage id="ui.asks" /></strong>
            {currentBookResult.data.asks?.length ? (
              currentBookResult.data.asks.slice(0, 10).map((offer, index) => (
                <span key={index}><LocalizedMessage id="ui.price" />{" "}{offer.price}{" "}<LocalizedMessage id="ui.amount" />{" "}{offer.amount}
                </span>
              ))
            ) : (
              <span className="muted"><LocalizedMessage id="ui.noAsks" /></span>
            )}
            <strong><LocalizedMessage id="ui.bids" /></strong>
            {currentBookResult.data.bids?.length ? (
              currentBookResult.data.bids.slice(0, 10).map((offer, index) => (
                <span key={index}><LocalizedMessage id="ui.price" />{" "}{offer.price}{" "}<LocalizedMessage id="ui.amount" />{" "}{offer.amount}
                </span>
              ))
            ) : (
              <span className="muted"><LocalizedMessage id="ui.noBids" /></span>
            )}
          </div>
        )}
      </div>
    </>
  );
}
