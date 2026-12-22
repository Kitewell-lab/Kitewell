import { useLocale } from "./i18n/localeContext.js";
import { LocalizedMessage } from "./i18n/LocalizedMessage.jsx";
import { useState } from "react";
import {
  inspectMultisigEnvelope,
  addSignatureToEnvelopeWithFreighter,
  submitMultisigEnvelope,
} from "./multisigEnvelope";

/** Paste a multi-sig envelope, co-sign it with Freighter, submit at medium threshold. */
export default function MultisigCosignPanel({ publicKey, onToast }) {
  const { t: localizedText } = useLocale();
  const [xdr, setXdr] = useState("");
  const [summary, setSummary] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const run = async (label, fn) => {
    setBusy(label);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      setBusy("");
    }
  };

  const inspect = (value = xdr) => {
    // A failed decode must never leave the previous envelope's signers on screen.
    setSummary(null);
    return run("inspect", async () =>
      setSummary(await inspectMultisigEnvelope(value, publicKey))
    );
  };

  const me = summary?.signers.find((s) => s.key === publicKey);
  const canSign = Boolean(publicKey && me && !me.signed);

  return (
    <div className="section" id="multisig-cosign-section">
      <div className="section__row">
        <h2><LocalizedMessage id="ui.coSignAMultiSigEnvelope" /></h2>
        <p className="muted"><LocalizedMessage id="ui.pasteAnEnvelopeToSeeWhoHasSignedExistingSignaturesAre" /></p>
      </div>
      <textarea
        rows={4}
        value={xdr}
        placeholder={localizedText("ui.transactionEnvelopeXDRBase64")}
        onChange={(e) => {
          setXdr(e.target.value);
          setSummary(null);
        }}
        onPaste={(e) => {
          const pasted = e.clipboardData?.getData("text")?.trim();
          if (!pasted) return;
          e.preventDefault();
          setXdr(pasted);
          inspect(pasted);
        }}
      />
      <div className="section__row">
        <button type="button" disabled={!xdr.trim() || busy} onClick={() => inspect()}>
          {busy === "inspect" ? <LocalizedMessage id="ui.checking" /> : <LocalizedMessage id="ui.checkSignatures" />}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {summary && (
        <>
          <h3 className="subhead"><LocalizedMessage id="ui.signaturesOnThisEnvelope" /></h3>
          {summary.signatures.length > 0 ? (
            <ul className="signature-list">
              {summary.signatures.map((signature, index) => (
                <li key={`${signature.hint}-${index}`}>
                  <code><LocalizedMessage id="ui.hint" />{" "}{signature.hint}</code> ·{" "}
                  {signature.matched ? (
                    <>
                      <code>{signature.signer}</code>
                      {signature.isConnected && " (connected wallet)"}
                    </>
                  ) : (
                    <span>
                      {signature.status === "invalid"
                        ? <LocalizedMessage id="ui.unmatchedDoesNotVerifyOnThisNetwork" />
                        : <LocalizedMessage id="ui.unmatched" />}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted"><LocalizedMessage id="ui.thisEnvelopeHasNoSignaturesYet" /></p>
          )}
          <h3 className="subhead"><LocalizedMessage id="ui.signersOnTheSourceAccount" /></h3>
          <ul className="signature-list">
            {summary.signers.map((s) => (
              <li key={s.key}>
                <code>{s.key}</code>{" "}<LocalizedMessage id="ui.weight" />{" "}{s.weight} ·{" "}
                {s.signed ? <LocalizedMessage id="ui.signed" /> : <LocalizedMessage id="ui.notSigned" />}
                {s.key === publicKey ? <LocalizedMessage id="ui.you" /> : ""}
              </li>
            ))}
          </ul>
          {summary.unknown > 0 && (
            <p className="muted">
              {summary.unknown}{" "}<LocalizedMessage id="ui.signatureSCouldNotBeMatchedToASignerOnThe" /></p>
          )}
          <p><LocalizedMessage id="ui.weight2" />{" "}{summary.totalWeight}{" "}<LocalizedMessage id="ui.low" />{summary.thresholds.low}):{" "}
            {summary.meets.low ? <LocalizedMessage id="ui.met" /> : <LocalizedMessage id="ui.notMet" />}<LocalizedMessage id="ui.medium" />{summary.thresholds.medium}):{" "}
            {summary.meets.medium ? <LocalizedMessage id="ui.met" /> : <LocalizedMessage id="ui.notMet" />}<LocalizedMessage id="ui.high" />{summary.thresholds.high}):{" "}
            {summary.meets.high ? <LocalizedMessage id="ui.met" /> : <LocalizedMessage id="ui.notMet" />}
          </p>
          {publicKey && !me && (
            <p className="muted"><LocalizedMessage id="ui.theConnectedAccountIsNotASignerOnThisEnvelope" /></p>
          )}
          <div className="section__row">
            <button
              type="button"
              disabled={!canSign || busy}
              onClick={() =>
                run("sign", async () => {
                  const next = await addSignatureToEnvelopeWithFreighter(summary.xdr, publicKey);
                  setXdr(next.xdr);
                  setSummary(next);
                  onToast?.("Signature added.");
                })
              }
            >
              {busy === "sign" ? <LocalizedMessage id="ui.signingInFreighter" /> : <LocalizedMessage id="ui.addMySignature" />}
            </button>
            <button
              type="button"
              disabled={!summary.meets.medium || busy}
              onClick={() =>
                run("submit", async () => {
                  const result = await submitMultisigEnvelope(summary.xdr);
                  onToast?.(`Submitted ${result.hash}`);
                })
              }
            >
              {busy === "submit" ? <LocalizedMessage id="ui.submitting" /> : <LocalizedMessage id="ui.submit" />}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
