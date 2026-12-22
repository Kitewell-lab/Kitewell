import { messageRef } from "../../i18n/core.js";
import {
  fetchPathQuote,
  formatPathHops,
  validateStrictReceiveCap,
  checkPathPaymentDestination,
  pathPaymentWithFreighter,
  explorerTxUrl,
  getAccountBalances,
} from "../../appSupport.jsx";
export function updatePathForm({ setPathForm, setPathQuote }, changes) {
  setPathForm((prev) => ({
    ...prev,
    ...changes,
  }));
  // Editing the request invalidates any quote from the previous form state.
  setPathQuote(null);
}
export async function handlePathQuote({
  pathDestAsset,
  pathForm,
  pathSendAsset,
  setLoading,
  setPathQuote,
  showToast,
}) {
  if (!pathForm.destination || !pathForm.amount) {
    return showToast(
      messageRef("activity.destinationAndAmountAreRequiredForAQuote"),
      "error",
    );
  }
  if (
    pathForm.sendAssetType === "credit" &&
    (!pathForm.sendCode || !pathForm.sendIssuer)
  ) {
    return showToast(messageRef("activity.sendAssetCodeAndIssuerAreRequired"), "error");
  }
  if (
    pathForm.destAssetType === "credit" &&
    (!pathForm.destCode || !pathForm.destIssuer)
  ) {
    return showToast(
      messageRef("activity.destinationAssetCodeAndIssuerAreRequired"),
      "error",
    );
  }
  setLoading("pathquote");
  setPathQuote(null);
  try {
    const paths = await fetchPathQuote({
      mode: pathForm.mode,
      sendAsset: pathSendAsset,
      destAsset: pathDestAsset,
      destination: pathForm.destination,
      amount: pathForm.amount,
    });
    setPathQuote({
      paths,
      error: paths.length
        ? null
        : "Horizon found no path for this asset pair and amount.",
    });
  } catch (err) {
    setPathQuote({
      paths: [],
      error: err.message || "Path lookup failed.",
    });
  } finally {
    setLoading("");
  }
}
export function handleUsePath({ setPathForm, showToast }, path) {
  const hops = formatPathHops(path);
  setPathForm((prev) => ({
    ...prev,
    path: hops,
  }));
  showToast((hops ? messageRef("activity.pathAppliedHops", { hops: String(hops) }) : messageRef("activity.directPathApplied")), "info");
}
export async function handlePathPayment(
  {
    handleSubmitFailure,
    pathDestAsset,
    pathForm,
    pathQuote,
    pathSendAsset,
    publicKey,
    setBalances,
    setLoading,
    setPathResult,
    setTransactionFailure,
    showToast,
    startTxWatch,
    submitGuardRef,
    trackSubmission,
  },
  e,
) {
  e.preventDefault();
  if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
  if (!pathForm.destination || !pathForm.amount || !pathForm.bound) {
    return showToast(
      messageRef("activity.destinationAmountAndSlippageBoundAreRequired"),
      "error",
    );
  }
  if (
    pathForm.sendAssetType === "credit" &&
    (!pathForm.sendCode || !pathForm.sendIssuer)
  ) {
    return showToast(messageRef("activity.sendAssetCodeAndIssuerAreRequired"), "error");
  }
  if (
    pathForm.destAssetType === "credit" &&
    (!pathForm.destCode || !pathForm.destIssuer)
  ) {
    return showToast(
      messageRef("activity.destinationAssetCodeAndIssuerAreRequired"),
      "error",
    );
  }
  const fingerprint = [
    pathForm.mode,
    pathForm.destination,
    pathForm.amount,
    pathForm.bound,
    pathForm.sendAssetType,
    pathForm.sendCode,
    pathForm.sendIssuer,
    pathForm.destAssetType,
    pathForm.destCode,
    pathForm.destIssuer,
    pathForm.path,
  ].join("|");
  const gate = submitGuardRef.current.begin("path", fingerprint);
  if (!gate.allowed) return;
  if (
    gate.duplicate &&
    !window.confirm(
      "You submitted this exact path payment in the last 15 seconds. Submit it again?",
    )
  ) {
    submitGuardRef.current.end("path");
    return;
  }
  const capCheck = validateStrictReceiveCap({
    mode: pathForm.mode,
    sendMax: pathForm.bound,
    quotes: pathQuote?.paths,
  });
  if (!capCheck.ok) {
    submitGuardRef.current.end("path");
    return showToast(capCheck.message, "error");
  }
  setLoading("path");
  setTransactionFailure(null);
  setPathResult(null);
  try {
    const destinationCheck = await checkPathPaymentDestination(
      pathForm.destination,
      pathDestAsset,
    );
    if (!destinationCheck.ok) {
      const blocked = new Error(destinationCheck.message);
      blocked.preSign = true;
      throw blocked;
    }
    const result = await pathPaymentWithFreighter({
      publicKey,
      destination: pathForm.destination,
      mode: pathForm.mode,
      sendAsset: pathSendAsset,
      destAsset: pathDestAsset,
      amount: pathForm.amount,
      destMin: pathForm.mode === "strictSend" ? pathForm.bound : undefined,
      sendMax: pathForm.mode === "strictReceive" ? pathForm.bound : undefined,
      path: pathForm.path,
    });
    trackSubmission(result.hash, "pathPayment");
    setPathResult({
      hash: result.hash,
      explorerUrl: explorerTxUrl(result.hash),
    });
    try {
      const next = await getAccountBalances(publicKey);
      setBalances(next);
    } catch {
      /* balance refresh is best-effort */
    }
    showToast(messageRef("activity.pathPaymentSubmittedValue1", { value1: String(result.hash.slice(0, 12)) }));
    startTxWatch(result.hash);
  } catch (err) {
    await handleSubmitFailure(err, err.message || "Path payment failed.");
  } finally {
    submitGuardRef.current.end("path");
    setLoading("");
  }
}
