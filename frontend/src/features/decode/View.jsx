import { useLocale } from "../../i18n/localeContext.js";
import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
import {
  Spinner,
  explorerTxUrl,
  formatArgumentValue,
  shortenAddress,
} from "../../appSupport.jsx";
export default function DecodeView({
  balances,
  decodeError,
  decodedEnvelope,
  envelopeXdr,
  feeBumpForm,
  feeBumpResult,
  handleDecodeEnvelope,
  handleFeeBump,
  handleInspectInnerEnvelope,
  handleSacTransfer,
  innerEnvelopeInfo,
  lastRegisterTx,
  loading,
  requireWallet,
  sacForm,
  setEnvelopeXdr,
  setFeeBumpForm,
  setInnerEnvelopeInfo,
  setSacForm,
}) {
  const { t: localizedText } = useLocale();
  return (
    <>
      <div className="section">
        <h2><LocalizedMessage id="ui.decodeEnvelope" /></h2>
        <p className="muted"><LocalizedMessage id="ui.pasteASignedOrUnsignedTransactionEnvelopeXDRASorobanInvoke" /></p>
        <form onSubmit={handleDecodeEnvelope} className="form">
          <label className="label" htmlFor="envelope-xdr"><LocalizedMessage id="ui.envelopeXDR" /></label>
          <textarea
            id="envelope-xdr"
            className="input"
            rows={5}
            placeholder={localizedText("ui.aaaaagaaaa")}
            value={envelopeXdr}
            onChange={(e) => setEnvelopeXdr(e.target.value)}
          />
          <button
            className="btn btn--primary"
            type="submit"
            disabled={!envelopeXdr.trim()}
          ><LocalizedMessage id="navigation.decode" /></button>
        </form>

        {decodeError && (
          <div className="info-box info-box--warning">
            <span className="eyebrow"><LocalizedMessage id="ui.decodeFailed" /></span>
            <p className="muted">{decodeError}</p>
          </div>
        )}

        {decodedEnvelope && (
          <div className="section">
            <div className="info-box">
              <span className="eyebrow"><LocalizedMessage id="ui.envelope" /></span>
              <div className="metadata-grid">
                <div>
                  <span className="metadata-label"><LocalizedMessage id="ui.kind" /></span>
                  <span className="metadata-value">
                    {decodedEnvelope.kind === "feeBump"
                      ? <LocalizedMessage id="ui.feeBump" />
                      : <LocalizedMessage id="ui.transaction" />}
                  </span>
                </div>
                <div>
                  <span className="metadata-label"><LocalizedMessage id="ui.fee" /></span>
                  <span className="metadata-value">
                    {decodedEnvelope.fee}{" "}<LocalizedMessage id="ui.stroops" /></span>
                </div>
                {decodedEnvelope.innerFee !== null && (
                  <div>
                    <span className="metadata-label"><LocalizedMessage id="ui.innerFee" /></span>
                    <span className="metadata-value">
                      {decodedEnvelope.innerFee}{" "}<LocalizedMessage id="ui.stroops" /></span>
                  </div>
                )}
                <div>
                  <span className="metadata-label"><LocalizedMessage id="ui.sequence2" /></span>
                  <span className="metadata-value">
                    {decodedEnvelope.sequence}
                  </span>
                </div>
                <div>
                  <span className="metadata-label"><LocalizedMessage id="ui.source" /></span>
                  <span className="metadata-value">
                    {shortenAddress(decodedEnvelope.source)}
                  </span>
                </div>
                <div>
                  <span className="metadata-label"><LocalizedMessage id="ui.signatures" /></span>
                  <span className="metadata-value">
                    {decodedEnvelope.signatures.length}
                  </span>
                </div>
              </div>
            </div>

            {decodedEnvelope.operations.map((operation, index) => (
              <div key={`${operation.type}-${index}`} className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.operation" />{" "}{index + 1} · {operation.type}
                </span>
                {operation.contract && (
                  <div className="metadata-grid">
                    <div>
                      <span className="metadata-label"><LocalizedMessage id="ui.contract" /></span>
                      <span className="metadata-value">
                        {operation.contract.address ?? "No contract address"}
                      </span>
                    </div>
                    <div>
                      <span className="metadata-label"><LocalizedMessage id="ui.function" /></span>
                      <span className="metadata-value">
                        {operation.contract.function ?? "—"}
                      </span>
                    </div>
                    {operation.contract.args.length > 0 && (
                      <div>
                        <span className="metadata-label"><LocalizedMessage id="ui.arguments" /></span>
                        <ul className="balance-list">
                          {operation.contract.args.map((argument, argIndex) => (
                            <li
                              key={`${argument.type}-${argIndex}`}
                              className="metadata-value"
                            >
                              <code>{argument.type}</code>
                              {" · "}
                              {formatArgumentValue(argument)}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
                {operation.type === "payment" && (
                  <div className="metadata-grid">
                    <div>
                      <span className="metadata-label"><LocalizedMessage id="ui.destination" /></span>
                      <span className="metadata-value">
                        {shortenAddress(operation.destination)}
                      </span>
                    </div>
                    <div>
                      <span className="metadata-label"><LocalizedMessage id="history.asset" /></span>
                      <span className="metadata-value">
                        {operation.asset ?? "—"}
                      </span>
                    </div>
                    <div>
                      <span className="metadata-label"><LocalizedMessage id="ui.amount2" /></span>
                      <span className="metadata-value">{operation.amount}</span>
                    </div>
                  </div>
                )}
                {operation.type === "changeTrust" && (
                  <div className="metadata-grid">
                    <div>
                      <span className="metadata-label"><LocalizedMessage id="history.asset" /></span>
                      <span className="metadata-value">
                        {operation.asset ?? "—"}
                      </span>
                    </div>
                    <div>
                      <span className="metadata-label"><LocalizedMessage id="ui.limit2" /></span>
                      <span className="metadata-value">{operation.limit}</span>
                    </div>
                  </div>
                )}
              </div>
            ))}
            <div className="subhead"><LocalizedMessage id="ui.sendSACAssetBalance" /></div>
            <form className="form" onSubmit={handleSacTransfer}>
              <label className="label" htmlFor="sac-asset"><LocalizedMessage id="ui.creditAsset" /></label>
              <select
                id="sac-asset"
                className="input"
                value={sacForm.assetKey}
                onChange={(e) =>
                  setSacForm({
                    ...sacForm,
                    assetKey: e.target.value,
                  })
                }
              >
                <option value=""><LocalizedMessage id="ui.chooseHeldCreditAsset" /></option>
                {balances
                  .filter((b) => !b.isNative)
                  .map((b) => (
                    <option key={b.key} value={b.key}>
                      {b.code} · {b.balance}
                    </option>
                  ))}
              </select>
              <label className="label" htmlFor="sac-destination"><LocalizedMessage id="ui.destination" /></label>
              <input
                id="sac-destination"
                className="input"
                placeholder="G…"
                value={sacForm.destination}
                onChange={(e) =>
                  setSacForm({
                    ...sacForm,
                    destination: e.target.value,
                  })
                }
                required
              />
              <label className="label" htmlFor="sac-amount"><LocalizedMessage id="ui.amount2" /></label>
              <input
                id="sac-amount"
                className="input"
                type="number"
                step="0.0000001"
                min="0.0000001"
                value={sacForm.amount}
                onChange={(e) =>
                  setSacForm({
                    ...sacForm,
                    amount: e.target.value,
                  })
                }
                required
              />
              <button
                className="btn btn--primary"
                type="submit"
                disabled={loading === "sac" || requireWallet}
              >
                {loading === "sac" ? (
                  <>
                    <Spinner />{" "}<LocalizedMessage id="ui.signingInFreighter" /></>
                ) : (
                  <LocalizedMessage id="ui.sendSACTransfer" />
                )}
              </button>
            </form>

            <div className="subhead"><LocalizedMessage id="ui.feeBumpAPastedEnvelope" /></div>
            <form className="form" onSubmit={handleFeeBump}>
              <label className="label" htmlFor="inner-xdr"><LocalizedMessage id="ui.innerEnvelopeXDR" /></label>
              <textarea
                id="inner-xdr"
                className="input"
                rows="5"
                value={feeBumpForm.innerXdr}
                onChange={(e) => {
                  setFeeBumpForm({
                    ...feeBumpForm,
                    innerXdr: e.target.value,
                  });
                  setInnerEnvelopeInfo(null);
                }}
                placeholder={localizedText("ui.pasteInnerTransactionEnvelope")}
              />
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleInspectInnerEnvelope}
                disabled={!feeBumpForm.innerXdr.trim()}
              ><LocalizedMessage id="ui.inspectEnvelope" /></button>
              {innerEnvelopeInfo && (
                <div className="info-box">
                  <span className="eyebrow"><LocalizedMessage id="ui.innerTransaction" /></span>
                  <code><LocalizedMessage id="ui.source2" />{" "}{innerEnvelopeInfo.source}</code>
                  <code><LocalizedMessage id="ui.innerFee2" />{" "}{innerEnvelopeInfo.fee}</code>
                  <code><LocalizedMessage id="ui.operations2" />{" "}{innerEnvelopeInfo.operationCount}</code>
                </div>
              )}
              <label className="label" htmlFor="fee-per-operation"><LocalizedMessage id="ui.feePerOperationStroops" /></label>
              <input
                id="fee-per-operation"
                className="input"
                type="number"
                min="1"
                step="1"
                value={feeBumpForm.feePerOperation}
                onChange={(e) =>
                  setFeeBumpForm({
                    ...feeBumpForm,
                    feePerOperation: e.target.value,
                  })
                }
                required
              />
              <button
                className="btn btn--primary"
                type="submit"
                disabled={loading === "fee-bump" || requireWallet}
              ><LocalizedMessage id="ui.buildSubmitFeeBump" /></button>
            </form>
            {feeBumpResult && (
              <div className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.feeBumpSubmitted" /></span>
                <code>{feeBumpResult.hash}</code>
              </div>
            )}

            {lastRegisterTx && (
              <div className="info-box">
                <span className="eyebrow"><LocalizedMessage id="ui.registerTx" /></span>
                <code>{lastRegisterTx.hash}</code>
                <a
                  href={explorerTxUrl(lastRegisterTx.hash)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-link"
                ><LocalizedMessage id="shell.explorer" /></a>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
