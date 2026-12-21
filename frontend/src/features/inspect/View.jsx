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
  return (
    <>
      <div className="section">
        <div className="section__row">
          <h2>Inspect transaction</h2>
        </div>
        <p className="muted">
          Paste a base64 transaction envelope to read it before signing. It is
          decoded locally on {activeNetwork.label}; nothing is submitted.
        </p>
        <form className="form" onSubmit={handleInspect}>
          <label className="label" htmlFor="inspect-xdr">
            Transaction envelope (base64 XDR)
          </label>
          <textarea
            id="inspect-xdr"
            className="input"
            rows={5}
            spellCheck={false}
            placeholder="AAAAAgAAAAA..."
            value={inspectForm.xdr}
            onChange={(e) =>
              setInspectForm({
                ...inspectForm,
                xdr: e.target.value,
              })
            }
          />
          <button className="btn btn--primary" type="submit">
            Decode
          </button>
        </form>
        {inspectError && (
          <div className="info-box info-box--warning" role="alert">
            <span className="eyebrow">Could not decode</span>
            <p className="muted">{inspectError}</p>
          </div>
        )}
        {inspectResult && <DecodedEnvelope decoded={inspectResult} />}
        {!inspectResult && !inspectError && (
          <p className="muted">
            The source, fee, sequence, memo, time bounds, and one block per
            operation will appear here.
          </p>
        )}
        <TransactionHashLookup key={networkId} />
      </div>
    </>
  );
}
