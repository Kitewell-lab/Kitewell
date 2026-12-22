import { useLocale } from "./i18n/localeContext.js";
import { LocalizedMessage } from "./i18n/LocalizedMessage.jsx";
import { useEffect, useState } from "react";
import { getTransactionDetails, explorerTxUrl } from "./stellar";
import { describeEffect, operationName } from "./txDetails";

export function TransactionDetailsView({ details, error, loading }) {
  const { locale, display } = useLocale();
  if (loading) return <p className="muted"><LocalizedMessage id="ui.loadingTransaction" /></p>;
  if (error) {
    return <div className="info-box info-box--warning" role="alert">{display(error)}</div>;
  }
  if (!details) return null;

  const { transaction, operations, effects } = details;
  return (
    <div className="info-box tx-details" aria-live="polite">
      <span className="eyebrow"><LocalizedMessage id="ui.transaction2" />{" "}{transaction.successful ? <LocalizedMessage id="ui.success" /> : <LocalizedMessage id="ui.failed" />}
      </span>
      <a href={explorerTxUrl(transaction.hash)} target="_blank" rel="noreferrer"><LocalizedMessage id="ui.viewOnStellarExpert" /></a>
      <h4><LocalizedMessage id="ui.operations" /></h4>
      <ol className="tx-details__list">
        {operations.map((operation, index) => (
          <li key={operation.id ?? index}>
            {operationName(operation.type, locale)}
            {operation.transaction_successful === false && <>{" · "}<LocalizedMessage id="ui.failed" /></>}
          </li>
        ))}
      </ol>
      <h4><LocalizedMessage id="ui.effects" /></h4>
      {effects.length > 0 ? (
        <ul className="tx-details__list">
          {effects.map((effect, index) => (
            <li key={effect.id ?? index}>{describeEffect(effect)}</li>
          ))}
        </ul>
      ) : (
        <p className="muted"><LocalizedMessage id="ui.noEffects" /></p>
      )}
    </div>
  );
}

/** Loads a transaction once per hash; selecting the same hash again never refetches. */
export default function TransactionDetails({ hash }) {
  const [state, setState] = useState({ hash: null, details: null, error: null });

  useEffect(() => {
    let current = true;
    getTransactionDetails(hash)
      .then((details) => current && setState({ hash, details, error: null }))
      .catch((cause) =>
        current &&
        setState({ hash, details: null, error: cause.message || "Could not load transaction." })
      );
    return () => {
      current = false;
    };
  }, [hash]);

  return (
    <TransactionDetailsView
      loading={state.hash !== hash}
      details={state.details}
      error={state.error}
    />
  );
}
