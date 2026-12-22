import { useLocale } from "../../i18n/localeContext.js";
import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
import { DecodedEnvelope, TransactionHashLookup } from "../../appSupport.jsx";
export default function InspectView({
  activeNetwork,
  handleInspect,
  inspectError,
  inspectForm,
  inspectResult,
  networkId,
  setInspectForm,
}) {
  const { t: localizedText } = useLocale();
  return (
    <>
      <div className="section">
        <div className="section__row">
          <h2><LocalizedMessage id="ui.inspectTransaction" /></h2>
        </div>
        <p className="muted"><LocalizedMessage id="ui.pasteABase64TransactionEnvelopeToReadItBeforeSigningIt" />{" "}{activeNetwork.label}<LocalizedMessage id="ui.nothingIsSubmitted" /></p>
        <form className="form" onSubmit={handleInspect}>
          <label className="label" htmlFor="inspect-xdr"><LocalizedMessage id="ui.transactionEnvelopeBase64XDR" /></label>
          <textarea
            id="inspect-xdr"
            className="input"
            rows={5}
            spellCheck={false}
            placeholder={localizedText("ui.aaaaagaaaaa")}
            value={inspectForm.xdr}
            onChange={(e) =>
              setInspectForm({
                ...inspectForm,
                xdr: e.target.value,
              })
            }
          />
          <button className="btn btn--primary" type="submit"><LocalizedMessage id="navigation.decode" /></button>
        </form>
        {inspectError && (
          <div className="info-box info-box--warning" role="alert">
            <span className="eyebrow"><LocalizedMessage id="ui.couldNotDecode" /></span>
            <p className="muted">{inspectError}</p>
          </div>
        )}
        {inspectResult && <DecodedEnvelope decoded={inspectResult} />}
        {!inspectResult && !inspectError && (
          <p className="muted"><LocalizedMessage id="ui.theSourceFeeSequenceMemoTimeBoundsAndOneBlockPer" /></p>
        )}
        <TransactionHashLookup key={networkId} />
      </div>
    </>
  );
}
