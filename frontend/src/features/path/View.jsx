import { useLocale } from "../../i18n/localeContext.js";
import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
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
  const { t: localizedText } = useLocale();
  return (
    <>
      <div className="section">
        <h2><LocalizedMessage id="ui.pathPayment" /></h2>
        <p className="muted"><LocalizedMessage id="ui.buildsA" />{" "}<code><LocalizedMessage id="ui.pathpaymentstrictsend" /></code> /{" "}
          <code><LocalizedMessage id="ui.pathpaymentstrictreceive" /></code>{" "}<LocalizedMessage id="ui.opSignsItInFreighterThenSubmitsItToHorizonTestnet" /></p>
        <form onSubmit={handlePathPayment} className="form">
          <label className="label" htmlFor="path-mode"><LocalizedMessage id="ui.mode" /></label>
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
            <option value="strictSend"><LocalizedMessage id="ui.strictSendFixTheAmountSent" /></option>
            <option value="strictReceive"><LocalizedMessage id="ui.strictReceiveFixTheAmountReceived" /></option>
          </select>

          <label className="label" htmlFor="path-destination"><LocalizedMessage id="ui.destination" /></label>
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

          <label className="label" htmlFor="path-send-asset"><LocalizedMessage id="ui.sendAsset" /></label>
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
            <option value="native"><LocalizedMessage id="ui.xlmNative" /></option>
            <option value="credit"><LocalizedMessage id="ui.creditAsset" /></option>
          </select>
          {pathForm.sendAssetType === "credit" && (
            <>
              <input
                className="input"
                type="text"
                placeholder={localizedText("ui.assetCodeEGUSDC")}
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
                placeholder={localizedText("ui.sendAssetIssuerG")}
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

          <label className="label" htmlFor="path-dest-asset"><LocalizedMessage id="ui.destinationAsset" /></label>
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
            <option value="native"><LocalizedMessage id="ui.xlmNative" /></option>
            <option value="credit"><LocalizedMessage id="ui.creditAsset" /></option>
          </select>
          {pathForm.destAssetType === "credit" && (
            <>
              <input
                className="input"
                type="text"
                placeholder={localizedText("ui.assetCodeEGUSDC")}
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
                placeholder={localizedText("ui.destinationAssetIssuerG")}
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

          <label className="label" htmlFor="path-hops"><LocalizedMessage id="ui.intermediatePathOptional" /></label>
          <input
            id="path-hops"
            className="input"
            type="text"
            placeholder={localizedText("ui.codeISSUERCODEISSUER")}
            value={pathForm.path}
            onChange={(e) =>
              updatePathForm({
                path: e.target.value,
              })
            }
          />
          <p className="muted"><LocalizedMessage id="ui.leaveEmptyToRouteThroughTheDirectOrderBookIntermediateHops" /></p>

          <button
            className="btn btn--secondary"
            type="button"
            onClick={handlePathQuote}
            disabled={loading === "pathquote"}
          >
            {loading === "pathquote" ? (
              <>
                <Spinner />{" "}<LocalizedMessage id="ui.askingHorizon" /></>
            ) : (
              <LocalizedMessage id="ui.getAHorizonPathQuote" />
            )}
          </button>

          {pathQuote && (
            <div className="info-box">
              <span className="eyebrow"><LocalizedMessage id="ui.horizonPaths" /></span>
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
                        ><LocalizedMessage id="ui.useThisPath" /></button>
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
                <Spinner />{" "}<LocalizedMessage id="ui.signingInFreighter" /></>
            ) : (
              <LocalizedMessage id="ui.signSubmitPathPayment" />
            )}
          </button>
        </form>

        {pathResult && (
          <div className="info-box">
            <span className="eyebrow"><LocalizedMessage id="ui.pathPaymentSubmitted" /></span>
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
            ><LocalizedMessage id="ui.viewOnStellarExpert" /></a>
          </div>
        )}

        {txWatchPanel}
      </div>
    </>
  );
}
