import { useEffect, useEffectEvent } from "react";
import { TradeSettlement } from "../../TradeSettlement.jsx";
import { Spinner, formatCreatedAt } from "../../appSupport.jsx";
export default function TradesView({
  activeNetwork,
  handleLoadMoreTrades,
  handleTrades,
  loading,
  publicKey,
  requireWallet,
  trades,
  tradesNextCursor,
}) {
  const enter = useEffectEvent(() => {
    handleTrades();
  });
  useEffect(() => {
    enter();
  }, []);
  return (
    <>
      <div className="section">
        <div className="section__row">
          <h2>Trade history</h2>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={handleTrades}
            disabled={loading === "trades" || requireWallet}
          >
            {loading === "trades" ? (
              <>
                <Spinner /> Loading…
              </>
            ) : (
              "Refresh"
            )}
          </button>
        </div>
        <p className="muted">
          Trades that filled offers on the decentralized exchange. This list is
          separate from payment history.
        </p>
        {trades.length > 0 ? (
          <div className="tx-list">
            {trades.map((trade) => {
              const isSeller = trade.base_account === publicKey;
              const soldAsset = isSeller
                ? trade.base_asset_code || "XLM"
                : trade.counter_asset_code || "XLM";
              const boughtAsset = isSeller
                ? trade.counter_asset_code || "XLM"
                : trade.base_asset_code || "XLM";
              const soldAmount = isSeller
                ? trade.base_amount
                : trade.counter_amount;
              const boughtAmount = isSeller
                ? trade.counter_amount
                : trade.base_amount;
              const price =
                trade.price?.n && trade.price?.d
                  ? (
                      parseFloat(trade.price.n) / parseFloat(trade.price.d)
                    ).toFixed(7)
                  : "—";
              const tradeTime = formatCreatedAt(trade.ledger_close_time);
              return (
                <div key={trade.id} className="tx-item">
                  <div className="tx-item__direction">Trade</div>
                  <div className="tx-item__amount">
                    Sold {parseFloat(soldAmount).toLocaleString()} {soldAsset}
                  </div>
                  <div className="tx-item__amount">
                    Bought {parseFloat(boughtAmount).toLocaleString()}{" "}
                    {boughtAsset}
                  </div>
                  <div className="tx-item__addr muted">Price: {price}</div>
                  <TradeSettlement trade={trade} network={activeNetwork} />
                  {tradeTime && (
                    <time
                      className="tx-item__time"
                      dateTime={trade.ledger_close_time}
                    >
                      {tradeTime}
                    </time>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          !loading && <p className="muted">No trades yet.</p>
        )}
        {tradesNextCursor && (
          <div className="section__row">
            <button
              className="btn btn--secondary"
              type="button"
              onClick={handleLoadMoreTrades}
              disabled={loading === "trades-more"}
            >
              {loading === "trades-more" ? (
                <>
                  <Spinner /> Loading…
                </>
              ) : (
                "Load more"
              )}
            </button>
          </div>
        )}
      </div>
    </>
  );
}
