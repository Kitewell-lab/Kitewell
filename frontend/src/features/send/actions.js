import { messageRef } from "../../i18n/core.js";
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
      messageRef("activity.unsignedEnvelopeReadyNothingWasSignedOrSubmitted"),
      "info",
    );
  } catch (err) {
    showToast((err.message ? err : messageRef("activity.couldNotBuildTheUnsignedEnvelope")), "error");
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
        messageRef("activity.reviewTheUnsignedEnvelopeThenClickSignSendToSignThis"),
        "info",
      );
    } catch (err) {
      showToast(
        (err.message ? err : messageRef("activity.couldNotBuildTheUnsignedEnvelope")),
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
    showToast(messageRef("activity.paymentSubmitted"), "success", explorerTxUrl(result.hash));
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
    return showToast(messageRef("shell.connectFirst"), "error");
  }
  if (!sendPrepared?.transaction) {
    return showToast(messageRef("activity.noPaymentPrepared"), "error");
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
      messageRef("activity.paymentSubmittedValue1", { value1: String(result.hash.slice(0, 12)) }),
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
  showToast(messageRef("activity.clearedTheRememberedDestinationAndAsset"), "info");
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
    showToast((error.message ? error : messageRef("activity.invalidSEP7PayURI")), "error");
  }
}
