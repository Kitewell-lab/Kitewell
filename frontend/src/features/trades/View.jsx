import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
import { useEffect, useEffectEvent } from "react";
import { TradeSettlement } from "../../TradeSettlement.jsx";
import { useLocale } from "../../i18n/localeContext.js";
import { Spinner } from "../../appSupport.jsx";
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
  const { amount, dateTime } = useLocale();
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
          <h2><LocalizedMessage id="ui.tradeHistory" /></h2>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={handleTrades}
            disabled={loading === "trades" || requireWallet}
          >
            {loading === "trades" ? (
              <>
                <Spinner />{" "}<LocalizedMessage id="activity.loading" /></>
            ) : (
              <LocalizedMessage id="activity.refresh" />
            )}
          </button>
        </div>
        <p className="muted"><LocalizedMessage id="ui.tradesThatFilledOffersOnTheDecentralizedExchangeThisListIs" /></p>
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
              const tradeTime = dateTime(trade.ledger_close_time);
              return (
                <div key={trade.id} className="tx-item">
                  <div className="tx-item__direction"><LocalizedMessage id="ui.trade" /></div>
                  <div className="tx-item__amount"><LocalizedMessage id="ui.sold" />{" "}<bdi dir="ltr">{amount(soldAmount)}</bdi> {soldAsset}
                  </div>
                  <div className="tx-item__amount"><LocalizedMessage id="ui.bought" />{" "}<bdi dir="ltr">{amount(boughtAmount)}</bdi>{" "}
                    {boughtAsset}
                  </div>
                  <div className="tx-item__addr muted"><LocalizedMessage id="ui.price2" />{" "}<bdi dir="ltr">{amount(price)}</bdi></div>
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
          !loading && <p className="muted"><LocalizedMessage id="ui.noTradesYet" /></p>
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
                  <Spinner />{" "}<LocalizedMessage id="activity.loading" /></>
              ) : (
                <LocalizedMessage id="ui.loadMore" />
              )}
            </button>
          </div>
        )}
      </div>
    </>
  );
}
