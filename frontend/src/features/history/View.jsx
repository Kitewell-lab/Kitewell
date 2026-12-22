import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
import { useLocale } from "../../i18n/localeContext.js";
import { useEffect, useEffectEvent } from "react";
import { formatHistoryFee } from "../../historyFee.js";
import {
  Spinner,
  explorerTxUrl,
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
  const { t, amount, dateTime, display } = useLocale();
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
          <h2>{t("history.title")}</h2>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={handleHistory}
            disabled={loading.startsWith("history") || requireWallet}
          >
            {loading === "history" ? (
              <>
                <Spinner /> {t("activity.loading")}
              </>
            ) : (
              t("activity.refresh")
            )}
          </button>
        </div>
        <p className="muted" aria-live="polite">
          {streamStatusLabel(streamState)}
        </p>
        {historyError && (
          <div className="info-box info-box--warning" role="alert">
            <p className="muted">{display(historyError)}</p>
          </div>
        )}
        <div className="section__row">
          <label className="label">
            {t("history.asset")}
            <select
              className="input"
              aria-label={t("history.filterAsset")}
              value={historyFilters.asset}
              onChange={(event) =>
                setHistoryFilters((previous) => ({
                  ...previous,
                  asset: event.target.value,
                }))
              }
            >
              <option value="">{t("history.allAssets")}</option>
              {historyAssets.map((asset) => (
                <option key={asset} value={asset}>
                  {asset}
                </option>
              ))}
            </select>
          </label>
          <label className="label">
            {t("history.direction")}
            <select
              className="input"
              aria-label={t("history.filterDirection")}
              value={historyFilters.direction}
              onChange={(event) =>
                setHistoryFilters((previous) => ({
                  ...previous,
                  direction: event.target.value,
                }))
              }
            >
              <option value="">{t("history.sentAndReceived")}</option>
              <option value="sent">{t("history.sent")}</option>
              <option value="received">{t("history.received")}</option>
            </select>
          </label>
        </div>
        <p className="muted">
          {t("history.cursor", { cursor: currentHistoryCursor || t("history.firstPage") })}
        </p>
        {filteredTransactions.length > 0 ? (
          <div className="tx-list">
            {filteredTransactions.map((tx) => {
              const isOutgoing = tx.from === publicKey;
              const createdAt = dateTime(tx.created_at);
              const memo = mapPaymentMemo(tx);
              return (
                <div
                  key={tx.id}
                  className={`tx-item tx-item--selectable ${isOutgoing ? "tx-item--out" : "tx-item--in"}`}
                  onClick={() => setSelectedTxHash(tx.transaction_hash)}
                >
                  <div className="tx-item__direction">
                    {t(isOutgoing ? "history.sent" : "history.received")}
                    <button
                      className="tx-item__details-btn"
                      type="button"
                      aria-pressed={selectedTxHash === tx.transaction_hash}
                    >
                      {t("history.details")}
                    </button>
                  </div>
                  <div className="tx-item__amount">
                    <bdi dir="ltr">{amount(tx.amount)} {tx.asset_code || "XLM"}</bdi>
                  </div>
                  <div className="tx-item__addr muted">
                    {t(isOutgoing ? "history.to" : "history.from", {
                      address: `⁦${shortenAddress(isOutgoing ? tx.to : tx.from)}⁩`,
                    })}
                  </div>
                  <a
                    href={explorerTxUrl(tx.transaction_hash)}
                    target="_blank"
                    rel="noreferrer"
                    className="tx-item__link"
                    onClick={(event) => event.stopPropagation()}
                  >
                    {t("shell.explorer")}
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
                ? t("history.noFiltered")
                : t("history.empty")}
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
                <Spinner /> {t("activity.loading")}
              </>
            ) : (
              t("history.previous")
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
                <Spinner />{" "}<LocalizedMessage id="activity.loading" /></>
            ) : (
              t("history.next")
            )}
          </button>
        </div>

        {txWatchPanel}
      </div>
    </>
  );
}
