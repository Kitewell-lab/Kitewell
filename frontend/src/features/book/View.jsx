import { clearStoredOrderBookPair } from "../../appSupport.jsx";
export default function BookView({
  bookClearGenerationRef,
  bookPair,
  currentBookResult,
  parsedBookPair,
  setBookPair,
}) {
  return (
    <>
      <div className="section">
        <div className="section__row">
          <h2>Order book</h2>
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
          >
            Clear pair
          </button>
        </div>
        <p className="muted">Enter XLM or CODE:ISSUER for each asset.</p>
        <div className="form">
          <label className="label" htmlFor="book-selling">
            Selling asset
          </label>
          <input
            id="book-selling"
            className="input"
            type="text"
            placeholder="XLM"
            value={bookPair.selling}
            onChange={(event) =>
              setBookPair((pair) => ({
                ...pair,
                selling: event.target.value,
              }))
            }
          />
          <label className="label" htmlFor="book-buying">
            Buying asset
          </label>
          <input
            id="book-buying"
            className="input"
            type="text"
            placeholder="USDC:G…"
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
          <p className="muted">
            Choose two different valid assets to load the book.
          </p>
        )}
        {parsedBookPair && !currentBookResult && (
          <p className="muted" role="status">
            Loading order book…
          </p>
        )}
        {currentBookResult?.error && (
          <p className="muted" role="alert">
            {currentBookResult.error}
          </p>
        )}
        {currentBookResult?.data && (
          <div className="info-box">
            <strong>Asks</strong>
            {currentBookResult.data.asks?.length ? (
              currentBookResult.data.asks.slice(0, 10).map((offer, index) => (
                <span key={index}>
                  Price {offer.price} · Amount {offer.amount}
                </span>
              ))
            ) : (
              <span className="muted">No asks</span>
            )}
            <strong>Bids</strong>
            {currentBookResult.data.bids?.length ? (
              currentBookResult.data.bids.slice(0, 10).map((offer, index) => (
                <span key={index}>
                  Price {offer.price} · Amount {offer.amount}
                </span>
              ))
            ) : (
              <span className="muted">No bids</span>
            )}
          </div>
        )}
      </div>
    </>
  );
}
