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
  const enter = useEffectEvent(() => {
    if (publicKey) refreshBalances();
  });
  useEffect(() => {
    enter();
  }, []);
  return (
    <>
      <div className="section">
        <h2>Send payment</h2>
        <p className="muted">
          Builds a payment op for XLM or a credit asset you hold. Review the
          unsigned envelope XDR, then sign in Freighter to submit it to Horizon
          Testnet.
        </p>
        <div className="section__row">
          <p className="muted">
            The last destination and asset are remembered in this browser.
          </p>
          <button
            className="btn btn--secondary btn--sm"
            type="button"
            onClick={handleClearSendFormMemory}
          >
            Clear remembered details
          </button>
        </div>
        <form onSubmit={handleSend} className="form">
          <label className="label" htmlFor="sep7-uri">
            SEP-7 payment URI
          </label>
          <input
            id="sep7-uri"
            className="input"
            type="text"
            placeholder="web+stellar:pay?destination=G..."
            value={sep7Uri}
            onChange={(e) => handleSep7UriChange(e.target.value)}
          />
          {sep7Request && (
            <div className="muted">
              <p>Payment details imported from SEP-7.</p>
              <p>Origin domain: {sep7Request.originDomain || "Not provided"}</p>
              <p>Signature: {sep7Request.signature || "Not provided"}</p>
            </div>
          )}
          <label className="label" htmlFor="send-destination">
            Destination (G… or M…)
          </label>
          <input
            id="send-destination"
            className="input"
            type="text"
            placeholder="G… or M…"
            value={sendForm.destination}
            onChange={(e) =>
              updateSendForm({
                destination: e.target.value,
              })
            }
            required
          />
          {muxedSendBase && (
            <p className="muted">
              Muxed payment arrives at {shortenAddress(muxedSendBase)} (the base
              account).
            </p>
          )}
          <label className="label" htmlFor="send-asset">
            Asset
          </label>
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
            <option value="">Choose an asset</option>
            <option value="native">XLM (native)</option>
            {sep7Request?.assetKey &&
              sep7Request.assetKey !== "native" &&
              !balances.some((b) => b.key === sep7Request.assetKey) && (
                <option value={sep7Request.assetKey}>
                  {sep7Request.assetCode} · requested by SEP-7
                </option>
              )}
            {balances
              .filter((b) => !b.isNative)
              .map((b) => {
                const available =
                  parseFloat(b.balance) -
                  parseFloat(b.sellingLiabilities || "0");
                return (
                  <option key={b.key} value={b.key}>
                    {b.code} ·{" "}
                    {available.toLocaleString(undefined, {
                      maximumFractionDigits: 4,
                    })}
                  </option>
                );
              })}
          </select>
          {selectedSendAsset?.isAuthorized === false && (
            <p className="muted" role="alert">
              {selectedSendAsset.code} is unauthorized by its issuer, so it
              cannot be selected as a send asset.
            </p>
          )}
          <label className="label" htmlFor="send-amount">
            Amount ({selectedSendAsset?.code ?? "XLM"})
            {selectedSendAssetAvailable !== null
              ? ` · Available: ${selectedSendAssetAvailable.toFixed(7)}`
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
          <label className="label" htmlFor="send-memo-type">
            Memo type
          </label>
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
            <option value="text">Text</option>
            <option value="id">ID</option>
            <option value="hash">Hash</option>
          </select>
          <label className="label" htmlFor="send-memo">
            Memo (optional)
          </label>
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
              <span className="eyebrow">Unsigned envelope XDR</span>
              <code
                style={{
                  wordBreak: "break-all",
                }}
              >
                {unsignedEnvelope}
              </code>
              <p className="muted">
                Copy this envelope to hand it to another signer or the decoder.
                Copying does not sign or submit it.
              </p>
              <button
                className="btn btn--secondary btn--sm"
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(unsignedEnvelope);
                  showToast(
                    "Unsigned envelope copied. Nothing was signed or submitted.",
                    "info",
                  );
                }}
              >
                Copy XDR
              </button>
            </div>
          )}
          {signingConfirmationOpen && (
            <SigningPassphraseConfirmation
              network={activeNetwork}
              onConfirm={handleConfirmedSend}
              onCancel={() => {
                setSigningConfirmationOpen(false);
                showToast("Signing cancelled. Nothing was signed.", "info");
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
                  <Spinner /> Building…
                </>
              ) : (
                "Build unsigned envelope"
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
                  <Spinner /> Signing in Freighter…
                </>
              ) : (
                "Sign & send"
              )}
            </button>
          </div>
        </form>

        {sendPrepared && (
          <div className="info-box">
            <span className="eyebrow">Review payment</span>

            <p>
              <strong>Destination:</strong>
              <br />
              {sendPrepared.summary.destination}
            </p>

            <p>
              <strong>Amount:</strong>
              <br />
              {sendPrepared.summary.amount}
            </p>

            <p>
              <strong>Asset:</strong>
              <br />
              {sendPrepared.summary.asset}
            </p>

            <p>
              <strong>Memo:</strong>
              <br />
              {sendPrepared.summary.memo}
            </p>

            <p>
              <strong>Network fee:</strong>
              <br />
              {sendPrepared.summary.fee} stroops
            </p>

            <div className="info-box__actions">
              <button
                className="btn btn--primary"
                type="button"
                onClick={handleConfirmSend}
                disabled={loading === "send"}
              >
                {loading === "send" ? (
                  <>
                    <Spinner /> Waiting for Freighter…
                  </>
                ) : (
                  "Confirm in Freighter"
                )}
              </button>

              <button
                className="btn btn--secondary"
                type="button"
                disabled={loading === "send"}
                onClick={() => setSendPrepared(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
