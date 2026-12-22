import { messageRef } from "../../i18n/core.js";
import {
  downloadAccountSnapshot,
  mergeAccountWithFreighter,
  explorerTxUrl,
  connectFreighterWallet,
  generateAddressQrCode,
  getAccountBalances,
  getAccountDetails,
  copyToClipboardResult,
  formatDataValue,
} from "../../appSupport.jsx";
export async function handleDownloadAccountSnapshot({
  publicKey,
  setLoading,
  showToast,
}) {
  if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
  setLoading("snapshot");
  try {
    await downloadAccountSnapshot(publicKey);
    showToast(messageRef("activity.accountSnapshotDownloaded"));
  } catch (e) {
    showToast((e.message ? e : messageRef("activity.couldNotDownloadAccountSnapshot")), "error");
  } finally {
    setLoading("");
  }
}
export async function handleMergeAccount(
  {
    mergeForm,
    publicKey,
    setAccountDetails,
    setBalances,
    setLoading,
    setMergeForm,
    setPublicKey,
    setTransactions,
    showToast,
  },
  e,
) {
  e.preventDefault();
  if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
  setLoading("merge");
  try {
    const result = await mergeAccountWithFreighter(
      publicKey,
      mergeForm.destination,
      mergeForm.retypeDestination,
    );
    showToast(
      messageRef("activity.accountMergeSubmittedValue1", { value1: String(result.hash.slice(0, 12)) }),
      "success",
      explorerTxUrl(result.hash),
    );
    setPublicKey(null);
    setBalances([]);
    setTransactions([]);
    setAccountDetails(null);
    setMergeForm({
      destination: "",
      retypeDestination: "",
    });
  } catch (err) {
    showToast((err.message ? err : messageRef("activity.accountMergeFailed")), "error");
  } finally {
    setLoading("");
  }
}
export async function handleConnect({
  setAccountDetails,
  setBalances,
  setClaimableBalances,
  setHistoryError,
  setLoading,
  setNextCursor,
  setOfferPrices,
  setOfferResult,
  setOpenOffers,
  setPageCursors,
  setPendingError,
  setPendingTransactions,
  setPublicKey,
  setQrCodeDataUrl,
  setSimulatedRegisterKey,
  setSimulationFees,
  setSponsoredTrustlines,
  setSponsoredTrustlinesError,
  setSponsoredTrustlinesLoading,
  setTransactions,
  showToast,
  submitGuardRef,
}) {
  setLoading("connect");
  try {
    const address = await connectFreighterWallet();
    submitGuardRef.current.reset();
    setPublicKey(address);
    // Generate a scannable QR code for the connected public address.
    setQrCodeDataUrl(await generateAddressQrCode(address));
    setBalances([]);
    setSponsoredTrustlines([]);
    setSponsoredTrustlinesError(null);
    setSponsoredTrustlinesLoading(false);
    setOpenOffers([]);
    setOfferPrices({});
    setOfferResult(null);
    setClaimableBalances([]);
    setTransactions([]);
    setNextCursor(null);
    setPageCursors([null]);
    setHistoryError(null);
    setSimulationFees(null);
    setSimulatedRegisterKey(null);
    setPendingTransactions([]);
    setPendingError(null);
    showToast(messageRef("activity.freighterConnected"));
    try {
      const next = await getAccountBalances(address);
      setBalances(next);
    } catch {
      /* unfunded until Friendbot */
    }
    try {
      setAccountDetails(await getAccountDetails(address));
    } catch {
      setAccountDetails(null);
    }
  } catch (e) {
    showToast((e.message ? e : messageRef("activity.failedToConnectFreighter")), "error");
  } finally {
    setLoading("");
  }
}
export function handleDisconnect({
  setAccountDetails,
  setBalances,
  setFailedSubmits,
  setHistoryError,
  setIssuedTrustlines,
  setIssuerConfig,
  setNextCursor,
  setOfferPrices,
  setOfferResult,
  setOpenOffers,
  setPageCursors,
  setPendingError,
  setPendingTransactions,
  setPublicKey,
  setQrCodeDataUrl,
  setSelectedSigners,
  setSimulatedRegisterKey,
  setSimulationFees,
  setSponsoredTrustlines,
  setSponsoredTrustlinesError,
  setSponsoredTrustlinesLoading,
  setTrades,
  setTradesNextCursor,
  setTransactions,
  showToast,
}) {
  setFailedSubmits([]);
  setPublicKey(null);
  setQrCodeDataUrl(null);
  setQrCodeDataUrl(null);
  setBalances([]);
  setSponsoredTrustlines([]);
  setSponsoredTrustlinesError(null);
  setSponsoredTrustlinesLoading(false);
  setOpenOffers([]);
  setOfferPrices({});
  setOfferResult(null);
  setTransactions([]);
  setTrades([]);
  setTradesNextCursor(null);
  setNextCursor(null);
  setPageCursors([null]);
  setHistoryError(null);
  setSimulationFees(null);
  setSimulatedRegisterKey(null);
  setPendingTransactions([]);
  setPendingError(null);
  setAccountDetails(null);
  setSelectedSigners([]);
  setIssuerConfig(null);
  setIssuedTrustlines([]);
  showToast(messageRef("activity.disconnected"));
}
export async function copyDataValue({ showToast }, value) {
  const result = await copyToClipboardResult(formatDataValue(value));
  showToast(
    (result.ok ? messageRef("activity.dataValueCopied") : messageRef("activity.couldNotCopySelectTheValueManually")),
    result.ok ? "success" : "error",
  );
}
