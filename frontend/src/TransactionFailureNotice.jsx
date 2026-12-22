import { useLocale } from "./i18n/localeContext.js";
import { LocalizedMessage } from "./i18n/LocalizedMessage.jsx";
export default function TransactionFailureNotice({ failure }) {
  const { display } = useLocale();
  if (!failure) return null;

  const operations = failure.operations ?? [];

  return (
    <section className="info-box info-box--warning" role="alert">
      <span className="eyebrow"><LocalizedMessage id="ui.transactionFailed" /></span>
      {operations.length > 0 ? (
        <ul className="transaction-failure__operations">
          {operations.map(({ index, code, explanation }) => (
            <li key={`${index}-${code}`}><LocalizedMessage id="ui.operationIndex" />{" "}{index} · <code>{code}</code>
              {explanation ? <LocalizedMessage id="ui.explanation" params={{ explanation: display(explanation) }} /> : ""}
            </li>
          ))}
        </ul>
      ) : (
        <p><LocalizedMessage id="ui.transactionLevelFailureNoOperationIndexWasReturned" /></p>
      )}
      {failure.transactionCode && (
        <p><LocalizedMessage id="ui.transactionResultCode" />{" "}<code>{failure.transactionCode}</code>
          {failure.transactionExplanation
            ? <LocalizedMessage id="ui.transactionexplanation" params={{ transactionExplanation: display(failure.transactionExplanation) }} />
            : ""}
        </p>
      )}
    </section>
  );
}
