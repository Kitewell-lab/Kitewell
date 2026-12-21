import { Spinner, formatPathHops } from "../../appSupport.jsx";
export default function PathView({
  handlePathPayment,
  handlePathQuote,
  handleUsePath,
  loading,
  pathForm,
  pathModeField,
  pathQuote,
  pathResult,
  requireWallet,
  txWatchPanel,
  updatePathForm,
}) {
  return (
    <>
      <div className="section">
        <h2>Path payment</h2>
        <p className="muted">
          Builds a <code>pathPaymentStrictSend</code> /{" "}
          <code>pathPaymentStrictReceive</code> op, signs it in Freighter, then
          submits it to Horizon Testnet.
        </p>
        <form onSubmit={handlePathPayment} className="form">
          <label className="label" htmlFor="path-mode">
            Mode
          </label>
          <select
            id="path-mode"
            className="input"
            value={pathForm.mode}
            onChange={(e) =>
              updatePathForm({
                mode: e.target.value,
              })
            }
          >
            <option value="strictSend">
              Strict send — fix the amount sent
            </option>
            <option value="strictReceive">
              Strict receive — fix the amount received
            </option>
          </select>

          <label className="label" htmlFor="path-destination">
            Destination
          </label>
          <input
            id="path-destination"
            className="input"
            type="text"
            placeholder="G…"
            value={pathForm.destination}
            onChange={(e) =>
              updatePathForm({
                destination: e.target.value,
              })
            }
            required
          />

          <label className="label" htmlFor="path-send-asset">
            Send asset
          </label>
          <select
            id="path-send-asset"
            className="input"
            value={pathForm.sendAssetType}
            onChange={(e) =>
              updatePathForm({
                sendAssetType: e.target.value,
              })
            }
          >
            <option value="native">XLM (native)</option>
            <option value="credit">Credit asset</option>
          </select>
          {pathForm.sendAssetType === "credit" && (
            <>
              <input
                className="input"
                type="text"
                placeholder="Asset code, e.g. USDC"
                maxLength={12}
                value={pathForm.sendCode}
                onChange={(e) =>
                  updatePathForm({
                    sendCode: e.target.value,
                  })
                }
                required
              />
              <input
                className="input"
                type="text"
                placeholder="Send asset issuer G…"
                value={pathForm.sendIssuer}
                onChange={(e) =>
                  updatePathForm({
                    sendIssuer: e.target.value,
                  })
                }
                required
              />
            </>
          )}

          <label className="label" htmlFor="path-dest-asset">
            Destination asset
          </label>
          <select
            id="path-dest-asset"
            className="input"
            value={pathForm.destAssetType}
            onChange={(e) =>
              updatePathForm({
                destAssetType: e.target.value,
              })
            }
          >
            <option value="native">XLM (native)</option>
            <option value="credit">Credit asset</option>
          </select>
          {pathForm.destAssetType === "credit" && (
            <>
              <input
                className="input"
                type="text"
                placeholder="Asset code, e.g. USDC"
                maxLength={12}
                value={pathForm.destCode}
                onChange={(e) =>
                  updatePathForm({
                    destCode: e.target.value,
                  })
                }
                required
              />
              <input
                className="input"
                type="text"
                placeholder="Destination asset issuer G…"
                value={pathForm.destIssuer}
                onChange={(e) =>
                  updatePathForm({
                    destIssuer: e.target.value,
                  })
                }
                required
              />
            </>
          )}

          <label className="label" htmlFor="path-amount">
            {pathModeField.amountLabel}
          </label>
          <input
            id="path-amount"
            className="input"
            type="number"
            step="0.0000001"
            min="0.0000001"
            placeholder="e.g. 10"
            value={pathForm.amount}
            onChange={(e) =>
              updatePathForm({
                amount: e.target.value,
              })
            }
            required
          />

          <label className="label" htmlFor="path-bound">
            {pathModeField.boundLabel}
          </label>
          <input
            id="path-bound"
            className="input"
            type="number"
            step="0.0000001"
            min="0.0000001"
            placeholder="e.g. 9.5"
            value={pathForm.bound}
            onChange={(e) =>
              updatePathForm({
                bound: e.target.value,
              })
            }
            required
          />
          <p className="muted">{pathModeField.boundHint}</p>

          <label className="label" htmlFor="path-hops">
            Intermediate path (optional)
          </label>
          <input
            id="path-hops"
            className="input"
            type="text"
            placeholder="CODE:ISSUER, CODE:ISSUER"
            value={pathForm.path}
            onChange={(e) =>
              updatePathForm({
                path: e.target.value,
              })
            }
          />
          <p className="muted">
            Leave empty to route through the direct order book. Intermediate
            hops add a fixed path to the operation.
          </p>

          <button
            className="btn btn--secondary"
            type="button"
            onClick={handlePathQuote}
            disabled={loading === "pathquote"}
          >
            {loading === "pathquote" ? (
              <>
                <Spinner /> Asking Horizon…
              </>
            ) : (
              "Get a Horizon path quote"
            )}
          </button>

          {pathQuote && (
            <div className="info-box">
              <span className="eyebrow">Horizon paths</span>
              {pathQuote.error ? (
                <p className="muted">{pathQuote.error}</p>
              ) : (
                <div className="tx-list">
                  {pathQuote.paths.map((quote, index) => {
                    const hops = formatPathHops(quote.path);
                    const destLabel =
                      pathForm.destAssetType === "native"
                        ? "XLM"
                        : pathForm.destCode;
                    const sendLabel =
                      pathForm.sendAssetType === "native"
                        ? "XLM"
                        : pathForm.sendCode;
                    const estimate =
                      pathForm.mode === "strictSend"
                        ? `${quote.destinationAmount} ${destLabel} received`
                        : `${quote.sourceAmount} ${sendLabel} spent`;
                    return (
                      <div key={`${hops}-${index}`} className="tx-item">
                        <div className="tx-item__amount">
                          {hops || "Direct path"}
                        </div>
                        <div className="tx-item__addr muted">{estimate}</div>
                        <button
                          className="btn btn--secondary"
                          type="button"
                          onClick={() => handleUsePath(quote.path)}
                        >
                          Use this path
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <button
            className="btn btn--primary"
            type="submit"
            disabled={loading === "path" || requireWallet}
          >
            {loading === "path" ? (
              <>
                <Spinner /> Signing in Freighter…
              </>
            ) : (
              "Sign & submit path payment"
            )}
          </button>
        </form>

        {pathResult && (
          <div className="info-box">
            <span className="eyebrow">Path payment submitted</span>
            <code>{pathResult.hash}</code>
            <a
              className="text-link"
              href={pathResult.explorerUrl}
              target="_blank"
              rel="noreferrer"
              style={{
                marginTop: 6,
                display: "inline-block",
              }}
            >
              View on StellarExpert ↗
            </a>
          </div>
        )}

        {txWatchPanel}
      </div>
    </>
  );
}
