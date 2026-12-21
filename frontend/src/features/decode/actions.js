import {
  sendSacTransferWithFreighter,
  explorerTxUrl,
  inspectInnerEnvelope,
  feeBumpInnerEnvelopeWithFreighter,
  decodeEnvelope,
} from "../../appSupport.jsx";
export async function handleSacTransfer(
  {
    balances,
    handleSubmitFailure,
    publicKey,
    refreshBalances,
    sacForm,
    setLoading,
    setSacForm,
    showToast,
  },
  e,
) {
  e.preventDefault();
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  const asset = balances.find((b) => b.key === sacForm.assetKey && !b.isNative);
  if (!asset) return showToast("Choose a credit asset you hold.", "error");
  if (!sacForm.destination || !sacForm.amount) {
    return showToast("Destination and amount are required.", "error");
  }
  setLoading("sac");
  try {
    const result = await sendSacTransferWithFreighter({
      publicKey,
      destination: sacForm.destination,
      amount: sacForm.amount,
      asset: {
        isNative: false,
        code: asset.code,
        issuer: asset.issuer,
      },
      availableBalance: asset.balance,
    });
    showToast(
      `SAC transfer submitted · ${result.hash.slice(0, 12)}…`,
      "success",
      explorerTxUrl(result.hash),
    );
    setSacForm({
      assetKey: "",
      destination: "",
      amount: "",
    });
    refreshBalances();
  } catch (err) {
    await handleSubmitFailure(err, err.message || "SAC transfer failed.");
  } finally {
    setLoading("");
  }
}
export function handleInspectInnerEnvelope({
  feeBumpForm,
  setFeeBumpResult,
  setInnerEnvelopeInfo,
  showToast,
}) {
  try {
    const info = inspectInnerEnvelope(feeBumpForm.innerXdr);
    setInnerEnvelopeInfo(info);
    setFeeBumpResult(null);
  } catch (err) {
    setInnerEnvelopeInfo(null);
    showToast(err.message || "Invalid inner envelope.", "error");
  }
}
export async function handleFeeBump(
  {
    feeBumpForm,
    handleSubmitFailure,
    publicKey,
    setFeeBumpResult,
    setLoading,
    showToast,
  },
  e,
) {
  e.preventDefault();
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  setLoading("fee-bump");
  try {
    const result = await feeBumpInnerEnvelopeWithFreighter(
      publicKey,
      feeBumpForm.innerXdr,
      feeBumpForm.feePerOperation,
    );
    setFeeBumpResult(result);
    showToast(
      `Fee-bump submitted · ${result.hash.slice(0, 12)}…`,
      "success",
      explorerTxUrl(result.hash),
    );
  } catch (err) {
    await handleSubmitFailure(err, err.message || "Fee-bump failed.");
  } finally {
    setLoading("");
  }
}
export function handleDecodeEnvelope(
  { activeNetwork, envelopeXdr, setDecodeError, setDecodedEnvelope },
  event,
) {
  event.preventDefault();
  setDecodeError(null);
  setDecodedEnvelope(null);
  try {
    setDecodedEnvelope(decodeEnvelope(envelopeXdr, activeNetwork.passphrase));
  } catch (error) {
    setDecodedEnvelope(null);
    setDecodeError(error.message || "Could not decode the envelope.");
  }
}
