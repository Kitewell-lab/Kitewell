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
  return (
    <>
      <div className="section">
        <h2>Decode envelope</h2>
        <p className="muted">
          Paste a signed or unsigned transaction envelope XDR. A Soroban invoke
          names its contract, function, and arguments; classic envelopes keep
          the fee, sequence, and signatures only.
        </p>
        <form onSubmit={handleDecodeEnvelope} className="form">
          <label className="label" htmlFor="envelope-xdr">
            Envelope XDR
          </label>
          <textarea
            id="envelope-xdr"
            className="input"
            rows={5}
            placeholder="AAAAAgAAAA..."
            value={envelopeXdr}
            onChange={(e) => setEnvelopeXdr(e.target.value)}
          />
          <button
            className="btn btn--primary"
            type="submit"
            disabled={!envelopeXdr.trim()}
          >
            Decode
          </button>
        </form>

        {decodeError && (
          <div className="info-box info-box--warning">
            <span className="eyebrow">Decode failed</span>
            <p className="muted">{decodeError}</p>
          </div>
        )}

        {decodedEnvelope && (
          <div className="section">
            <div className="info-box">
              <span className="eyebrow">Envelope</span>
              <div className="metadata-grid">
                <div>
                  <span className="metadata-label">Kind</span>
                  <span className="metadata-value">
                    {decodedEnvelope.kind === "feeBump"
                      ? "Fee bump"
                      : "Transaction"}
                  </span>
                </div>
                <div>
                  <span className="metadata-label">Fee</span>
                  <span className="metadata-value">
                    {decodedEnvelope.fee} stroops
                  </span>
                </div>
                {decodedEnvelope.innerFee !== null && (
                  <div>
                    <span className="metadata-label">Inner fee</span>
                    <span className="metadata-value">
                      {decodedEnvelope.innerFee} stroops
                    </span>
                  </div>
                )}
                <div>
                  <span className="metadata-label">Sequence</span>
                  <span className="metadata-value">
                    {decodedEnvelope.sequence}
                  </span>
                </div>
                <div>
                  <span className="metadata-label">Source</span>
                  <span className="metadata-value">
                    {shortenAddress(decodedEnvelope.source)}
                  </span>
                </div>
                <div>
                  <span className="metadata-label">Signatures</span>
                  <span className="metadata-value">
                    {decodedEnvelope.signatures.length}
                  </span>
                </div>
              </div>
            </div>

            {decodedEnvelope.operations.map((operation, index) => (
              <div key={`${operation.type}-${index}`} className="info-box">
                <span className="eyebrow">
                  Operation {index + 1} · {operation.type}
                </span>
                {operation.contract && (
                  <div className="metadata-grid">
                    <div>
                      <span className="metadata-label">Contract</span>
                      <span className="metadata-value">
                        {operation.contract.address ?? "No contract address"}
                      </span>
                    </div>
                    <div>
                      <span className="metadata-label">Function</span>
                      <span className="metadata-value">
                        {operation.contract.function ?? "—"}
                      </span>
                    </div>
                    {operation.contract.args.length > 0 && (
                      <div>
                        <span className="metadata-label">Arguments</span>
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
                      <span className="metadata-label">Destination</span>
                      <span className="metadata-value">
                        {shortenAddress(operation.destination)}
                      </span>
                    </div>
                    <div>
                      <span className="metadata-label">Asset</span>
                      <span className="metadata-value">
                        {operation.asset ?? "—"}
                      </span>
                    </div>
                    <div>
                      <span className="metadata-label">Amount</span>
                      <span className="metadata-value">{operation.amount}</span>
                    </div>
                  </div>
                )}
                {operation.type === "changeTrust" && (
                  <div className="metadata-grid">
                    <div>
                      <span className="metadata-label">Asset</span>
                      <span className="metadata-value">
                        {operation.asset ?? "—"}
                      </span>
                    </div>
                    <div>
                      <span className="metadata-label">Limit</span>
                      <span className="metadata-value">{operation.limit}</span>
                    </div>
                  </div>
                )}
              </div>
            ))}
            <div className="subhead">Send SAC asset balance</div>
            <form className="form" onSubmit={handleSacTransfer}>
              <label className="label" htmlFor="sac-asset">
                Credit asset
              </label>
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
                <option value="">Choose held credit asset</option>
                {balances
                  .filter((b) => !b.isNative)
                  .map((b) => (
                    <option key={b.key} value={b.key}>
                      {b.code} · {b.balance}
                    </option>
                  ))}
              </select>
              <label className="label" htmlFor="sac-destination">
                Destination
              </label>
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
              <label className="label" htmlFor="sac-amount">
                Amount
              </label>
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
                    <Spinner /> Signing in Freighter…
                  </>
                ) : (
                  "Send SAC transfer"
                )}
              </button>
            </form>

            <div className="subhead">Fee-bump a pasted envelope</div>
            <form className="form" onSubmit={handleFeeBump}>
              <label className="label" htmlFor="inner-xdr">
                Inner envelope XDR
              </label>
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
                placeholder="Paste inner transaction envelope"
              />
              <button
                className="btn btn--secondary"
                type="button"
                onClick={handleInspectInnerEnvelope}
                disabled={!feeBumpForm.innerXdr.trim()}
              >
                Inspect envelope
              </button>
              {innerEnvelopeInfo && (
                <div className="info-box">
                  <span className="eyebrow">Inner transaction</span>
                  <code>Source: {innerEnvelopeInfo.source}</code>
                  <code>Inner fee: {innerEnvelopeInfo.fee}</code>
                  <code>Operations: {innerEnvelopeInfo.operationCount}</code>
                </div>
              )}
              <label className="label" htmlFor="fee-per-operation">
                Fee per operation (stroops)
              </label>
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
              >
                Build & submit fee-bump
              </button>
            </form>
            {feeBumpResult && (
              <div className="info-box">
                <span className="eyebrow">Fee-bump submitted</span>
                <code>{feeBumpResult.hash}</code>
              </div>
            )}

            {lastRegisterTx && (
              <div className="info-box">
                <span className="eyebrow">Register tx</span>
                <code>{lastRegisterTx.hash}</code>
                <a
                  href={explorerTxUrl(lastRegisterTx.hash)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-link"
                >
                  Explorer ↗
                </a>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
