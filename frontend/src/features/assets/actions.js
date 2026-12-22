import { messageRef } from "../../i18n/core.js";
import {
  clawbackClaimableBalanceWithFreighter,
  getSponsoredClaimableBalances,
  claimClaimableBalanceWithFreighter,
  getAccountBalances,
  explorerTxUrl,
  validateAssetCode,
  changeTrustWithFreighter,
  revokeTrustlineSponsorshipWithFreighter,
} from "../../appSupport.jsx";
export async function handleClawbackClaimable(
  { publicKey, setClaimableBalances, setLoading, showToast, trackFailedSubmit },
  balance,
) {
  if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
  setLoading(`clawback-${balance.id}`);
  try {
    await clawbackClaimableBalanceWithFreighter(publicKey, balance.id);
    const next = await getSponsoredClaimableBalances(publicKey).catch(() => []);
    setClaimableBalances(next);
    showToast(messageRef("activity.codeClaimableBalanceClawedBack", { code: String(balance.code) }));
  } catch (err) {
    trackFailedSubmit("clawbackClaimableBalance", err);
    showToast(err?.message ? err : messageRef("activity.clawbackFailed"), "error");
  } finally {
    setLoading("");
  }
}
export async function handleClaimClaimable(
  {
    handleClaimableRefresh,
    publicKey,
    setBalances,
    setClaimableResult,
    setLoading,
    showToast,
  },
  balance,
) {
  if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
  setLoading(`claimable-${balance.id}`);
  try {
    const result = await claimClaimableBalanceWithFreighter(
      publicKey,
      balance.id,
    );
    setClaimableResult({
      type: "claimed",
      hash: result.hash,
      balanceId: balance.id,
    });
    await handleClaimableRefresh();
    try {
      setBalances(await getAccountBalances(publicKey));
    } catch {
      /* balances refresh separately */
    }
    showToast(
      messageRef("activity.claimableBalanceClaimedValue1", { value1: String(result.hash.slice(0, 12)) }),
      "success",
      explorerTxUrl(result.hash),
    );
  } catch (err) {
    showToast(err?.message ? err : messageRef("activity.claimFailed"), "error");
  } finally {
    setLoading("");
  }
}
export async function handleTrust(
  {
    handleSubmitFailure,
    publicKey,
    setBalances,
    setLoading,
    setTransactionFailure,
    setTrustForm,
    showToast,
    startTxWatch,
    submitGuardRef,
    trackSubmission,
    trustForm,
  },
  e,
) {
  e.preventDefault();
  if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
  if (!trustForm.issuer) {
    return showToast(messageRef("activity.issuerRequired"), "error");
  }
  let code;
  try {
    code = validateAssetCode(trustForm.code);
  } catch (err) {
    setTransactionFailure(null);
    return showToast(err.message, "error");
  }
  setTransactionFailure(null);
  setLoading("trust");
  try {
    const result = await changeTrustWithFreighter(
      publicKey,
      code,
      trustForm.issuer,
      trustForm.limit,
    );
    trackSubmission(result.hash, "changeTrust");
    const next = await getAccountBalances(publicKey);
    setBalances(next);
    setTrustForm({
      code: "",
      issuer: "",
      limit: "1000000",
    });
    showToast(messageRef("activity.trustlineForCodeSubmitted", { code: String(code) }));
    startTxWatch(result.hash);
  } catch (err) {
    await handleSubmitFailure(err, err.message || "Change trust failed.");
  } finally {
    submitGuardRef.current.end("trust");
    setLoading("");
  }
}
export async function handleChangeLimit(
  {
    limitChangeForm,
    publicKey,
    setBalances,
    setLimitChangeForm,
    setLoading,
    showToast,
    startTxWatch,
    trackFailedSubmit,
    trackSubmission,
  },
  asset,
) {
  if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
  const newLimit = limitChangeForm[asset.key];
  if (!newLimit || newLimit.trim() === "") {
    return showToast(messageRef("activity.chooseNewLimit"), "error");
  }
  const limitNum = parseFloat(newLimit);
  if (Number.isNaN(limitNum) || limitNum < 0) {
    return showToast(messageRef("activity.negativeLimit"), "error");
  }
  const balance = parseFloat(asset.balance);
  if (limitNum < balance) {
    return showToast(
      messageRef("activity.limitNewLimitCannotBeBelowCurrentBalanceBalance", { newLimit: String(newLimit), balance: String(asset.balance) }),
      "error",
    );
  }
  setLoading(`limit-${asset.key}`);
  try {
    const result = await changeTrustWithFreighter(
      publicKey,
      asset.code,
      asset.issuer,
      newLimit,
    );
    const next = await getAccountBalances(publicKey);
    setBalances(next);
    setLimitChangeForm({
      ...limitChangeForm,
      [asset.key]: "",
    });
    showToast(messageRef("activity.codeTrustlineLimitUpdatedToNewLimit", { code: String(asset.code), newLimit: String(newLimit) }));
    trackSubmission(result.hash, "changeLimit");
    startTxWatch(result.hash);
  } catch (err) {
    trackFailedSubmit("changeTrust", err);
    showToast(
      (err.message ? err : messageRef("activity.couldNotChangeCodeTrustlineLimit", { code: String(asset.code) })),
      "error",
    );
  } finally {
    setLoading("");
  }
}
export async function handleRemoveTrust(
  {
    handleSubmitFailure,
    publicKey,
    setBalances,
    setLoading,
    setTransactionFailure,
    showToast,
    startTxWatch,
    trackSubmission,
  },
  asset,
) {
  if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
  if (parseFloat(asset.balance) > 0) {
    return showToast(
      messageRef("activity.codeStillHoldsABalanceMoveItTo0BeforeRemoving", { code: String(asset.code) }),
      "error",
    );
  }
  setTransactionFailure(null);
  setLoading(`remove-${asset.key}`);
  try {
    const result = await changeTrustWithFreighter(
      publicKey,
      asset.code,
      asset.issuer,
      "0",
    );
    const next = await getAccountBalances(publicKey);
    setBalances(next);
    showToast(messageRef("activity.codeTrustlineRemoved", { code: String(asset.code) }));
    trackSubmission(result.hash, "removeTrust");
    startTxWatch(result.hash);
  } catch (err) {
    await handleSubmitFailure(
      err,
      err.message || `Could not remove the ${asset.code} trustline.`,
    );
  } finally {
    setLoading("");
  }
}
export async function handleRevokeSponsorship(
  {
    publicKey,
    setBalances,
    setLoading,
    setSponsoredTrustlineRefresh,
    showToast,
    trackFailedSubmit,
  },
  asset,
) {
  if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
  setLoading(`revoke-${asset.key}`);
  try {
    await revokeTrustlineSponsorshipWithFreighter(
      publicKey,
      asset.code,
      asset.issuer,
      asset.holder,
    );
    setSponsoredTrustlineRefresh((refresh) => refresh + 1);
    showToast(messageRef("activity.codeSponsorshipRevoked", { code: String(asset.code) }));
    try {
      const next = await getAccountBalances(publicKey);
      setBalances(next);
    } catch (refreshError) {
      showToast(
        messageRef("activity.sponsorshipWasRevokedButBalancesCouldNotBeRefreshedValue1", { value1: String(refreshError.message || "unknown error") }),
        "error",
      );
    }
  } catch (err) {
    trackFailedSubmit("revokeSponsorship", err);
    showToast(
      (err.message ? err : messageRef("activity.couldNotRevokeTheCodeSponsorship", { code: String(asset.code) })),
      "error",
    );
  } finally {
    setLoading("");
  }
}
