import { useEffect, useState } from "react";
import {
  inspectMultisigEnvelope,
  addSignatureToEnvelopeWithFreighter,
  submitMultisigEnvelope,
} from "./multisigEnvelope";
import {
  fetchMultisigProposals,
  createMultisigProposal,
  signMultisigProposal,
  submitMultisigProposal,
} from "./api";

/** Paste a multi-sig envelope, co-sign it with Freighter, submit at medium threshold. */
export default function MultisigCosignPanel({ publicKey, onToast }) {
  const [xdr, setXdr] = useState("");
  const [summary, setSummary] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const [proposals, setProposals] = useState([]);
  const [inboxError, setInboxError] = useState("");
  const [description, setDescription] = useState("");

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

  const refreshInbox = async () => {
    if (!publicKey) {
      setProposals([]);
      return;
    }
    setInboxError("");
    try {
      const rows = await fetchMultisigProposals(publicKey);
      setProposals(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setInboxError(err?.message || String(err));
    }
  };

  useEffect(() => {
    if (!publicKey) {
      const timer = setTimeout(() => setProposals([]), 0);
      return () => clearTimeout(timer);
    }
    let active = true;
    fetchMultisigProposals(publicKey)
      .then((rows) => {
        if (active) setProposals(Array.isArray(rows) ? rows : []);
      })
      .catch((err) => {
        if (active) setInboxError(err?.message || String(err));
      });
    return () => {
      active = false;
    };
  }, [publicKey]);

  const me = summary?.signers.find((s) => s.key === publicKey);
  const canSign = Boolean(publicKey && me && !me.signed);

  const createProposalFromEnvelope = () =>
    run("create", async () => {
      if (!summary) throw new Error("Check an envelope first.");
      const created = await createMultisigProposal({
        unsignedXdr: summary.xdr,
        sourceAccount: summary.source,
        creator: publicKey,
        description: description.trim() || null,
      });
      await refreshInbox();
      onToast?.(`Proposal ${created.id || created.proposal?.id || ""} created.`);
    });

  const signProposalRow = (proposal) =>
    run(`sign-${proposal.id}`, async () => {
      const next = await addSignatureToEnvelopeWithFreighter(
        proposal.collectedXdr || proposal.unsignedXdr,
        publicKey
      );
      await signMultisigProposal(proposal.id, next.xdr, { caller: publicKey });
      await refreshInbox();
      onToast?.("Signature added to proposal.");
    });

  const submitProposalRow = (proposal) =>
    run(`submit-${proposal.id}`, async () => {
      await submitMultisigProposal(proposal.id, { caller: publicKey });
      await refreshInbox();
      onToast?.("Proposal submitted.");
    });

  return (
    <div className="section" id="multisig-cosign-section">
      <div className="section__row">
        <h2>Co-sign a multi-sig envelope</h2>
        <p className="muted">
          Paste an envelope to see who has signed. Existing signatures are kept.
        </p>
      </div>
      <label className="label" htmlFor="multisig-envelope-xdr">
        Transaction envelope XDR
      </label>
      <textarea
        id="multisig-envelope-xdr"
        rows={4}
        value={xdr}
        placeholder="Transaction envelope XDR (base64)"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "multisig-error" : undefined}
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
          {busy === "inspect" ? "Checking…" : "Check signatures"}
        </button>
      </div>
      {error && (
        <p className="error" id="multisig-error" role="alert">
          {error}
        </p>
      )}
      {summary && (
        <>
          <h3 className="subhead">Signatures on this envelope</h3>
          {summary.signatures.length > 0 ? (
            <ul className="signature-list">
              {summary.signatures.map((signature, index) => (
                <li key={`${signature.hint}-${index}`}>
                  <code>hint {signature.hint}</code> ·{" "}
                  {signature.matched ? (
                    <>
                      <code>{signature.signer}</code>
                      {signature.isConnected && " (connected wallet)"}
                    </>
                  ) : (
                    <span>
                      {signature.status === "invalid"
                        ? "unmatched (does not verify on this network)"
                        : "unmatched"}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">This envelope has no signatures yet.</p>
          )}
          <h3 className="subhead">Signers on the source account</h3>
          <ul className="signature-list">
            {summary.signers.map((s) => (
              <li key={s.key}>
                <code>{s.key}</code> · weight {s.weight} ·{" "}
                {s.signed ? "signed" : "not signed"}
                {s.key === publicKey ? " (you)" : ""}
              </li>
            ))}
          </ul>
          {summary.unknown > 0 && (
            <p className="muted">
              {summary.unknown} signature(s) could not be matched to a signer on
              the source account.
            </p>
          )}
          <p>
            Weight {summary.totalWeight} — low ({summary.thresholds.low}):{" "}
            {summary.meets.low ? "met" : "not met"}, medium ({summary.thresholds.medium}):{" "}
            {summary.meets.medium ? "met" : "not met"}, high ({summary.thresholds.high}):{" "}
            {summary.meets.high ? "met" : "not met"}
          </p>
          {publicKey && !me && (
            <p className="muted">The connected account is not a signer on this envelope.</p>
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
              {busy === "sign" ? "Signing in Freighter…" : "Add my signature"}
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
              {busy === "submit" ? "Submitting…" : "Submit"}
            </button>
          </div>
          <div className="section__row">
            <input
              type="text"
              placeholder="Proposal description (optional)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <button
              type="button"
              disabled={!publicKey || busy}
              onClick={createProposalFromEnvelope}
            >
              {busy === "create" ? "Creating…" : "Create proposal from envelope"}
            </button>
          </div>
        </>
      )}

      <h3 className="subhead">Proposal inbox</h3>
      {inboxError && <p className="error">{inboxError}</p>}
      <button type="button" disabled={busy || !publicKey} onClick={refreshInbox}>
        {busy ? "Refreshing…" : "Refresh proposals"}
      </button>
      {proposals.length === 0 ? (
        <p className="muted">No proposals where you are a signer.</p>
      ) : (
        <ul className="proposal-list">
          {proposals.map((proposal) => (
            <li key={proposal.id}>
              <code>{proposal.id}</code> · {proposal.state} · weight{" "}
              {proposal.collectedWeight}/{proposal.neededWeight}
              <div className="section__row">
                <button
                  type="button"
                  disabled={busy || proposal.state !== "collecting"}
                  onClick={() => signProposalRow(proposal)}
                >
                  Sign
                </button>
                <button
                  type="button"
                  disabled={busy || proposal.state !== "ready"}
                  onClick={() => submitProposalRow(proposal)}
                >
                  Submit
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}