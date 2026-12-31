import AddressDisplay from "../../AddressDisplay.jsx";
import Spinner from "../../Spinner.jsx";
import { TradeSettlement } from "../../TradeSettlement";
import { formatCreatedAt } from "../../formatCreatedAt.js";
import { counterpartyAddress } from "../../lookalike.js";
import { useWalletSelector } from "../../walletStore.jsx";

/** Trades that filled the connected account's offers, with look-alike counterparties marked. */
export default function TradesView({
  trades,
  displayedTrades,
  hideLookalikeRows,
  onToggleHideLookalikeRows,
  classifyTradeRow,
  tradesNextCursor,
  onRefresh,
  onLoadMore,
  network,
}) {
  const publicKey = useWalletSelector((state) => state.publicKey);
  const loading = useWalletSelector((state) => state.loading);
  return (
    <div className="section">
      <div className="section__row">
        <h2>Trade history</h2>
        <button
          className="btn btn--secondary"
          type="button"
          onClick={onRefresh}
          disabled={loading === "trades" || !publicKey}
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
      <label className="label">
        <input
          type="checkbox"
          checked={hideLookalikeRows}
          onChange={(event) =>
            onToggleHideLookalikeRows(event.target.checked)
          }
        />{" "}
        Hide marked look-alike rows
      </label>
      {displayedTrades.length > 0 ? (
        <div className="tx-list">
          {displayedTrades.map((trade) => {
            const isSeller = trade.base_account === publicKey;
            const soldAsset = isSeller
              ? trade.base_asset_code || "XLM"
              : trade.counter_asset_code || "XLM";
            const boughtAsset = isSeller
              ? trade.counter_asset_code || "XLM"
              : trade.base_asset_code || "XLM";
            const soldAmount = isSeller ? trade.base_amount : trade.counter_amount;
            const boughtAmount = isSeller ? trade.counter_amount : trade.base_amount;
            const price = trade.price?.n && trade.price?.d
              ? (parseFloat(trade.price.n) / parseFloat(trade.price.d)).toFixed(7)
              : "—";
            const tradeTime = formatCreatedAt(trade.ledger_close_time);
            const flag = classifyTradeRow(trade);
            const counterparty = counterpartyAddress(trade, publicKey);

            return (
              <div
                key={trade.id}
                className={`tx-item${flag.marked ? " tx-item--lookalike" : ""}`}
              >
                <div className="tx-item__direction">Trade</div>
                <div className="tx-item__amount">
                  Sold {parseFloat(soldAmount).toLocaleString()} {soldAsset}
                </div>
                <div className="tx-item__amount">
                  Bought {parseFloat(boughtAmount).toLocaleString()} {boughtAsset}
                </div>
                <div className="tx-item__addr muted">
                  Price: {price}
                </div>
                {counterparty && (
                  <div className="tx-item__addr muted">
                    Counterparty:{" "}
                    <AddressDisplay address={counterparty} />
                  </div>
                )}
                {flag.marked && (
                  <div
                    className="lookalike-marker"
                    role="note"
                    aria-label={flag.accessibleLabel}
                  >
                    <strong>Look-alike destination</strong>{" "}
                    <span>
                      This address resembles{" "}
                      {flag.matches[0]?.label ||
                        flag.matches[0]?.address ||
                        "a known contact"}{" "}
                      but is not the same account. The amount is very
                      small.
                    </span>
                  </div>
                )}
                <TradeSettlement trade={trade} network={network} />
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
        !loading && (
          <p className="muted">
            {trades.length > 0 && hideLookalikeRows
              ? "Look-alike trades are hidden by the setting."
              : "No trades yet."}
          </p>
        )
      )}
      {tradesNextCursor && (
        <div className="section__row">
          <button
            className="btn btn--secondary"
            type="button"
            onClick={onLoadMore}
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
  );
}
