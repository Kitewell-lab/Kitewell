import {
  submitEnvelopeWithFreighter,
  saveSendFormMemory,
  explorerTxUrl,
  confirmPaymentWithFreighter,
  getAccountBalances,
  clearSendFormMemory,
} from "../../appSupport.jsx";
import { parseSep7PayUri } from "../../sep7Pay.js";
export function updateSendForm(
  {
    setSendForm,
    setSendPrepared,
    setSigningConfirmationOpen,
    setUnsignedEnvelope,
  },
  changes,
) {
  setSendForm((previous) => ({
    ...previous,
    ...changes,
  }));
  setSendPrepared(null);
  // Any edit changes the operation list, so the previewed envelope is stale.
  setUnsignedEnvelope(null);
  setSigningConfirmationOpen(false);
}
export async function handlePreviewEnvelope({
  buildSendEnvelope,
  setLoading,
  setUnsignedEnvelope,
  showToast,
}) {
  setLoading("preview");
  try {
    const xdr = await buildSendEnvelope();
    if (!xdr) return;
    setUnsignedEnvelope(xdr);
    showToast(
      "Unsigned envelope ready. Nothing was signed or submitted.",
      "info",
    );
  } catch (err) {
    showToast(err.message || "Could not build the unsigned envelope.", "error");
  } finally {
    setLoading("");
  }
}
export async function handleSend(
  {
    buildSendEnvelope,
    sendFormArgs,
    setSigningConfirmationOpen,
    setUnsignedEnvelope,
    showToast,
    unsignedEnvelope,
  },
  e,
) {
  e.preventDefault();
  const args = sendFormArgs();
  if (!args) return;

  // Show the envelope before Freighter opens so it can be copied or handed
  // to another signer. The same XDR is signed on the next click.
  if (!unsignedEnvelope) {
    try {
      const xdr = await buildSendEnvelope();
      if (!xdr) return;
      setUnsignedEnvelope(xdr);
      showToast(
        "Review the unsigned envelope, then click Sign & send to sign this exact XDR.",
        "info",
      );
    } catch (err) {
      showToast(
        err.message || "Could not build the unsigned envelope.",
        "error",
      );
    }
    return;
  }
  setSigningConfirmationOpen(true);
}
export async function handleConfirmedSend({
  balances,
  handleSubmitFailure,
  publicKey,
  refreshBalances,
  sendForm,
  setLoading,
  setSigningConfirmationOpen,
  setUnsignedEnvelope,
  showToast,
  startTxWatch,
  trackSubmission,
  unsignedEnvelope,
}) {
  if (!unsignedEnvelope || !publicKey) return;
  setSigningConfirmationOpen(false);
  setLoading("send");
  try {
    const result = await submitEnvelopeWithFreighter(
      unsignedEnvelope,
      publicKey,
    );
    trackSubmission(result.hash, "payment");
    saveSendFormMemory(
      {
        destination: sendForm.destination,
        assetKey: sendForm.assetKey,
      },
      balances,
    );
    setUnsignedEnvelope(null);
    startTxWatch(result.hash);
    showToast("Payment submitted.", "success", explorerTxUrl(result.hash));
    await refreshBalances();
  } catch (err) {
    await handleSubmitFailure(err, err.message || "Payment failed.");
  } finally {
    setLoading("");
  }
}
export async function handleConfirmSend({
  handleSubmitFailure,
  publicKey,
  sendForm,
  sendPrepared,
  setBalances,
  setLoading,
  setSendForm,
  setSendPrepared,
  showToast,
  startTxWatch,
  submitGuardRef,
  trackSubmission,
}) {
  if (!publicKey) {
    return showToast("Connect Freighter first.", "error");
  }
  if (!sendPrepared?.transaction) {
    return showToast("No payment prepared.", "error");
  }
  setLoading("send");
  try {
    const result = await confirmPaymentWithFreighter(sendPrepared, publicKey);
    const next = await getAccountBalances(publicKey);
    setBalances(next);
    saveSendFormMemory(
      {
        destination: sendForm.destination,
        assetKey: sendForm.assetKey,
      },
      next,
    );
    setSendPrepared(null);
    trackSubmission(result.hash, "payment");
    setSendForm({
      destination: "",
      amount: "",
      assetKey: "native",
      memoType: "text",
      memo: "",
      minTime: "",
      maxTime: "",
    });
    showToast(
      `Payment submitted · ${result.hash.slice(0, 12)}…`,
      "success",
      explorerTxUrl(result.hash),
    );
    startTxWatch(result.hash);
  } catch (err) {
    await handleSubmitFailure(err, err.message || "Payment failed.");
  } finally {
    submitGuardRef.current.end("send");
    setLoading("");
  }
}
export function handleClearSendFormMemory({ showToast, updateSendForm }) {
  clearSendFormMemory();
  updateSendForm({
    destination: "",
    assetKey: "native",
  });
  showToast("Cleared the remembered destination and asset.", "info");
}
export function handleSep7UriChange(
  { setSendForm, setSep7Request, setSep7Uri, showToast },
  value,
) {
  setSep7Uri(value);
  if (!value.trim()) {
    setSep7Request(null);
    return;
  }
  try {
    const request = parseSep7PayUri(value);
    setSep7Request(request);
    setSendForm((previous) => ({
      ...previous,
      destination: request.destination,
      amount: request.amount,
      assetKey: request.assetKey,
      memoType: request.memoType,
      memo: request.memo,
    }));
  } catch (error) {
    setSep7Request(null);
    showToast(error.message || "Invalid SEP-7 pay URI.", "error");
  }
}
