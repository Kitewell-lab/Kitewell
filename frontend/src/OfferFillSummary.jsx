import { LocalizedMessage } from "./i18n/LocalizedMessage.jsx";
import { describeOfferFill } from "./stellar";

/**
 * How much of one of the account's open offers is still open, read from the
 * offer itself (its open amount plus its own fills), never from the book.
 */
export function OfferFillSummary({ offer, assetLabel }) {
  const fill = describeOfferFill(offer);
  const unit = assetLabel ? ` ${assetLabel}` : "";

  if (fill.state === "unknown") {
    return (
      <p className="muted" data-fill="unknown"><LocalizedMessage id="ui.openAmountUnknownThisOfferCannotBeCancelledFromHere" /></p>
    );
  }

  if (fill.state === "original-unknown") {
    return (
      <p className="muted" data-fill="original-unknown">
        {fill.remaining}
        {unit}{" "}<LocalizedMessage id="ui.stillOpenOriginalAmountUnknown" /></p>
    );
  }

  if (fill.state === "open") {
    return (
      <p className="muted" data-fill="open"><LocalizedMessage id="ui.fullyOpen" />{" "}{fill.remaining}{" "}<LocalizedMessage id="ui.of" />{" "}{fill.original}
        {unit}
      </p>
    );
  }

  return (
    <p className="muted" data-fill="partial">
      {fill.remaining}{" "}<LocalizedMessage id="ui.of" />{" "}{fill.original}
      {unit}{" "}<LocalizedMessage id="ui.stillOpen" />{" "}{fill.filled}
      {unit}{" "}<LocalizedMessage id="ui.filled" /></p>
  );
}
