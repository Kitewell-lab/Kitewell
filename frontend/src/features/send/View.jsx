import { formatStroops, toStroops } from "../../amountFormat.js";
import { messageRef } from "../../i18n/core.js";
import { useLocale } from "../../i18n/localeContext.js";
import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
import { useEffect, useEffectEvent } from "react";
import {
  SigningPassphraseConfirmation,
  Spinner,
  shortenAddress,
} from "../../appSupport.jsx";
export default function SendView({
  activeNetwork,
  balances,
  handleClearSendFormMemory,
  handleConfirmSend,
  handleConfirmedSend,
  handlePreviewEnvelope,
  handleSend,
  handleSep7UriChange,
  loading,
  memoField,
  muxedSendBase,
  publicKey,
  refreshBalances,
  requireWallet,
  selectedSendAsset,
  selectedSendAssetAvailable,
  sendForm,
  sendPrepared,
  sep7Request,
  sep7Uri,
  setSendPrepared,
  setSigningConfirmationOpen,
  showToast,
  signingConfirmationOpen,
  unsignedEnvelope,
  updateSendForm,
}) {
  const { t: localizedText, amount } = useLocale();
  const enter = useEffectEvent(() => {
    if (publicKey) refreshBalances();
  });
  useEffect(() => {
    enter();
  }, []);
  return (
    <>
      <div className="section">
        <h2><LocalizedMessage id="ui.sendPayment" /></h2>
        <p className="muted"><LocalizedMessage id="ui.buildsAPaymentOpForXLMOrACreditAssetYou" /></p>
        <div className="section__row">
          <p className="muted"><LocalizedMessage id="ui.theLastDestinationAndAssetAreRememberedInThisBrowser" /></p>
          <button
            className="btn btn--secondary btn--sm"
            type="button"
            onClick={handleClearSendFormMemory}
          ><LocalizedMessage id="ui.clearRememberedDetails" /></button>
        </div>
        <form onSubmit={handleSend} className="form">
          <label className="label" htmlFor="sep7-uri"><LocalizedMessage id="ui.sep7PaymentURI" /></label>
          <input
            id="sep7-uri"
            className="input"
            type="text"
            placeholder={localizedText("ui.webStellarPayDestinationG")}
            value={sep7Uri}
            onChange={(e) => handleSep7UriChange(e.target.value)}
          />
          {sep7Request && (
            <div className="muted">
              <p><LocalizedMessage id="ui.paymentDetailsImportedFromSEP7" /></p>
              <p><LocalizedMessage id="ui.originDomain" />{" "}{sep7Request.originDomain || "Not provided"}</p>
              <p><LocalizedMessage id="ui.signature" />{" "}{sep7Request.signature || "Not provided"}</p>
            </div>
          )}
          <label className="label" htmlFor="send-destination"><LocalizedMessage id="ui.destinationGOrM" /></label>
          <input
            id="send-destination"
            className="input"
            type="text"
            placeholder={localizedText("ui.gOrM")}
            value={sendForm.destination}
            onChange={(e) =>
              updateSendForm({
                destination: e.target.value,
              })
            }
            required
          />
          {muxedSendBase && (
            <p className="muted"><LocalizedMessage id="ui.muxedPaymentArrivesAt" />{" "}{shortenAddress(muxedSendBase)}{" "}<LocalizedMessage id="ui.theBaseAccount" /></p>
          )}
          <label className="label" htmlFor="send-asset"><LocalizedMessage id="history.asset" /></label>
          <select
            id="send-asset"
            className="input"
            value={sendForm.assetKey}
            onChange={(e) =>
              updateSendForm({
                assetKey: e.target.value,
              })
            }
          >
            <option value=""><LocalizedMessage id="ui.chooseAnAsset" /></option>
            <option value="native"><LocalizedMessage id="ui.xlmNative" /></option>
            {sep7Request?.assetKey &&
              sep7Request.assetKey !== "native" &&
              !balances.some((b) => b.key === sep7Request.assetKey) && (
                <option value={sep7Request.assetKey}>
                  {sep7Request.assetCode}{" "}<LocalizedMessage id="ui.requestedBySEP7" /></option>
              )}
            {balances
              .filter((b) => !b.isNative)
              .map((b) => {
                const spendable = toStroops(String(b.balance)) -
                  toStroops(String(b.sellingLiabilities || "0"));
                const available = spendable < 0n
                  ? `-${formatStroops(-spendable)}`
                  : formatStroops(spendable);
                return (
                  <option key={b.key} value={b.key}>
                    {b.code} ·{" "}
                    {amount(available)}
                  </option>
                );
              })}
          </select>
          {selectedSendAsset?.isAuthorized === false && (
            <p className="muted" role="alert">
              {selectedSendAsset.code}{" "}<LocalizedMessage id="ui.isUnauthorizedByItsIssuerSoItCannotBeSelectedAs" /></p>
          )}
          <label className="label" htmlFor="send-amount"><LocalizedMessage id="ui.amount3" />{selectedSendAsset?.code ?? "XLM"})
            {selectedSendAssetAvailable !== null
              ? <LocalizedMessage id="ui.availableValue1" params={{ value1: String(selectedSendAssetAvailable.toFixed(7)) }} />
              : ""}
          </label>
          <input
            id="send-amount"
            className="input"
            type="number"
            step="0.0000001"
            min="0.0000001"
            placeholder="e.g. 10"
            value={sendForm.amount}
            onChange={(e) =>
              updateSendForm({
                amount: e.target.value,
              })
            }
            required
          />
          <label className="label" htmlFor="send-memo-type"><LocalizedMessage id="ui.memoType" /></label>
          <select
            id="send-memo-type"
            className="input"
            value={sendForm.memoType}
            onChange={(e) =>
              updateSendForm({
                memoType: e.target.value,
                memo: "",
              })
            }
          >
            <option value="text"><LocalizedMessage id="ui.text" /></option>
            <option value="id">ID</option>
            <option value="hash"><LocalizedMessage id="ui.hash" /></option>
          </select>
          <label className="label" htmlFor="send-memo"><LocalizedMessage id="ui.memoOptional" /></label>
          <input
            id="send-memo"
            className="input"
            type="text"
            maxLength={memoField.maxLength}
            pattern={memoField.pattern}
            inputMode={memoField.inputMode}
            placeholder={memoField.placeholder}
            value={sendForm.memo}
            onChange={(e) =>
              updateSendForm({
                memo: e.target.value,
              })
            }
          />
          {unsignedEnvelope && (
            <div className="info-box">
              <span className="eyebrow"><LocalizedMessage id="ui.unsignedEnvelopeXDR" /></span>
              <code
                style={{
                  wordBreak: "break-all",
                }}
              >
                {unsignedEnvelope}
              </code>
              <p className="muted"><LocalizedMessage id="ui.copyThisEnvelopeToHandItToAnotherSignerOrThe" /></p>
              <button
                className="btn btn--secondary btn--sm"
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(unsignedEnvelope);
                  showToast(
                    messageRef("activity.unsignedEnvelopeCopiedNothingWasSignedOrSubmitted"),
                    "info",
                  );
                }}
              ><LocalizedMessage id="ui.copyXDR" /></button>
            </div>
          )}
          {signingConfirmationOpen && (
            <SigningPassphraseConfirmation
              network={activeNetwork}
              onConfirm={handleConfirmedSend}
              onCancel={() => {
                setSigningConfirmationOpen(false);
                showToast(messageRef("activity.signingCancelledNothingWasSigned"), "info");
              }}
            />
          )}
          <div className="section__row">
            <button
              className="btn btn--secondary"
              type="button"
              onClick={handlePreviewEnvelope}
              disabled={loading === "preview" || requireWallet}
            >
              {loading === "preview" ? (
                <>
                  <Spinner />{" "}<LocalizedMessage id="ui.building" /></>
              ) : (
                <LocalizedMessage id="ui.buildUnsignedEnvelope" />
              )}
            </button>
            <button
              className="btn btn--primary"
              type="submit"
              disabled={
                loading === "send" ||
                loading === "preview" ||
                signingConfirmationOpen ||
                requireWallet
              }
            >
              {loading === "send" ? (
                <>
                  <Spinner />{" "}<LocalizedMessage id="ui.signingInFreighter" /></>
              ) : (
                <LocalizedMessage id="ui.signSend" />
              )}
            </button>
          </div>
        </form>

        {sendPrepared && (
          <div className="info-box">
            <span className="eyebrow"><LocalizedMessage id="ui.reviewPayment" /></span>

            <p>
              <strong><LocalizedMessage id="ui.destination2" /></strong>
              <br />
              {sendPrepared.summary.destination}
            </p>

            <p>
              <strong><LocalizedMessage id="ui.amount4" /></strong>
              <br />
              {sendPrepared.summary.amount}
            </p>

            <p>
              <strong><LocalizedMessage id="ui.asset" /></strong>
              <br />
              {sendPrepared.summary.asset}
            </p>

            <p>
              <strong><LocalizedMessage id="ui.memo2" /></strong>
              <br />
              {sendPrepared.summary.memo}
            </p>

            <p>
              <strong><LocalizedMessage id="ui.networkFee2" /></strong>
              <br />
              {sendPrepared.summary.fee}{" "}<LocalizedMessage id="ui.stroops" /></p>

            <div className="info-box__actions">
              <button
                className="btn btn--primary"
                type="button"
                onClick={handleConfirmSend}
                disabled={loading === "send"}
              >
                {loading === "send" ? (
                  <>
                    <Spinner />{" "}<LocalizedMessage id="ui.waitingForFreighter" /></>
                ) : (
                  <LocalizedMessage id="ui.confirmInFreighter" />
                )}
              </button>

              <button
                className="btn btn--secondary"
                type="button"
                disabled={loading === "send"}
                onClick={() => setSendPrepared(null)}
              ><LocalizedMessage id="ui.cancel" /></button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
