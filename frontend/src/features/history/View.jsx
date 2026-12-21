import { useEffect, useEffectEvent } from "react";
import { formatHistoryFee } from "../../historyFee.js";
import {
  Spinner,
  explorerTxUrl,
  formatCreatedAt,
  mapPaymentMemo,
  shortenAddress,
  streamStatusLabel,
} from "../../appSupport.jsx";
export default function HistoryView({
  currentHistoryCursor,
  filteredTransactions,
  handleHistory,
  handleLoadNext,
  handleLoadPrevious,
  historyAssets,
  historyError,
  historyFilters,
  loading,
  nextCursor,
  pageCursors,
  publicKey,
  requireWallet,
  selectedTxHash,
  setHistoryFilters,
  setSelectedTxHash,
  streamState,
  txWatchPanel,
  visibleTransactions,
}) {
  const enter = useEffectEvent(() => {
    handleHistory();
  });
  useEffect(() => {
    enter();
  }, []);
  return (
    <>
      <div className="section">
        <div className="section__row">
          <h2>Payment history</h2>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={handleHistory}
            disabled={loading.startsWith("history") || requireWallet}
          >
            {loading === "history" ? (
              <>
                <Spinner /> Loading…
              </>
            ) : (
              "Refresh"
            )}
          </button>
        </div>
        <p className="muted" aria-live="polite">
          {streamStatusLabel(streamState)}
        </p>
        {historyError && (
          <div className="info-box info-box--warning" role="alert">
            <p className="muted">{historyError}</p>
          </div>
        )}
        <div className="section__row">
          <label className="label">
            Asset
            <select
              className="input"
              aria-label="Filter payment history by asset"
              value={historyFilters.asset}
              onChange={(event) =>
                setHistoryFilters((previous) => ({
                  ...previous,
                  asset: event.target.value,
                }))
              }
            >
              <option value="">All assets</option>
              {historyAssets.map((asset) => (
                <option key={asset} value={asset}>
                  {asset}
                </option>
              ))}
            </select>
          </label>
          <label className="label">
            Direction
            <select
              className="input"
              aria-label="Filter payment history by direction"
              value={historyFilters.direction}
              onChange={(event) =>
                setHistoryFilters((previous) => ({
                  ...previous,
                  direction: event.target.value,
                }))
              }
            >
              <option value="">Sent and received</option>
              <option value="sent">Sent</option>
              <option value="received">Received</option>
            </select>
          </label>
        </div>
        <p className="muted">
          Current cursor: <code>{currentHistoryCursor || "first page"}</code>
        </p>
        {filteredTransactions.length > 0 ? (
          <div className="tx-list">
            {filteredTransactions.map((tx) => {
              const isOutgoing = tx.from === publicKey;
              const createdAt = formatCreatedAt(tx.created_at);
              const memo = mapPaymentMemo(tx);
              return (
                <div
                  key={tx.id}
                  className={`tx-item tx-item--selectable ${isOutgoing ? "tx-item--out" : "tx-item--in"}`}
                  onClick={() => setSelectedTxHash(tx.transaction_hash)}
                >
                  <div className="tx-item__direction">
                    {isOutgoing ? "Sent" : "Received"}
                    <button
                      className="tx-item__details-btn"
                      type="button"
                      aria-pressed={selectedTxHash === tx.transaction_hash}
                    >
                      Details
                    </button>
                  </div>
                  <div className="tx-item__amount">
                    {parseFloat(tx.amount).toLocaleString()}{" "}
                    {tx.asset_code || "XLM"}
                  </div>
                  <div className="tx-item__addr muted">
                    {isOutgoing
                      ? `To ${shortenAddress(tx.to)}`
                      : `From ${shortenAddress(tx.from)}`}
                  </div>
                  <a
                    href={explorerTxUrl(tx.transaction_hash)}
                    target="_blank"
                    rel="noreferrer"
                    className="tx-item__link"
                    onClick={(event) => event.stopPropagation()}
                  >
                    Explorer ↗
                  </a>
                  <div className="tx-item__fee muted">
                    {formatHistoryFee(tx)}
                  </div>
                  <div className="tx-item__memo">
                    <span className="metadata-label">{memo.label}</span>
                    <span className="tx-item__memo-value">{memo.value}</span>
                  </div>
                  {createdAt && (
                    <time className="tx-item__time" dateTime={tx.created_at}>
                      {createdAt}
                    </time>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          !loading && (
            <p className="muted">
              {visibleTransactions.length > 0
                ? "No payments match these filters."
                : "No payments yet."}
            </p>
          )
        )}
        <div className="section__row">
          <button
            className="btn btn--secondary"
            type="button"
            onClick={handleLoadPrevious}
            disabled={pageCursors.length < 2 || loading.startsWith("history")}
          >
            {loading === "history-previous" ? (
              <>
                <Spinner /> Loading…
              </>
            ) : (
              "Previous page"
            )}
          </button>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={handleLoadNext}
            disabled={!nextCursor || loading.startsWith("history")}
          >
            {loading === "history-next" ? (
              <>
                <Spinner /> Loading…
              </>
            ) : (
              "Next page"
            )}
          </button>
        </div>

        {txWatchPanel}
      </div>
    </>
  );
}
