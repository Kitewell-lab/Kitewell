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
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  setLoading(`clawback-${balance.id}`);
  try {
    await clawbackClaimableBalanceWithFreighter(publicKey, balance.id);
    const next = await getSponsoredClaimableBalances(publicKey).catch(() => []);
    setClaimableBalances(next);
    showToast(`${balance.code} claimable balance clawed back.`);
  } catch (err) {
    trackFailedSubmit("clawbackClaimableBalance", err);
    showToast(err.message || "Clawback failed.", "error");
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
  if (!publicKey) return showToast("Connect Freighter first.", "error");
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
      `Claimable balance claimed · ${result.hash.slice(0, 12)}…`,
      "success",
      explorerTxUrl(result.hash),
    );
  } catch (err) {
    showToast(err.message || "Could not claim balance.", "error");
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
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  if (!trustForm.issuer) {
    return showToast("Issuer is required.", "error");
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
    showToast(`Trustline for ${code} submitted.`);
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
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  const newLimit = limitChangeForm[asset.key];
  if (!newLimit || newLimit.trim() === "") {
    return showToast("Enter a new limit.", "error");
  }
  const limitNum = parseFloat(newLimit);
  if (Number.isNaN(limitNum) || limitNum < 0) {
    return showToast("Limit must be a non-negative number.", "error");
  }
  const balance = parseFloat(asset.balance);
  if (limitNum < balance) {
    return showToast(
      `Limit (${newLimit}) cannot be below current balance (${asset.balance}).`,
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
    showToast(`${asset.code} trustline limit updated to ${newLimit}.`);
    trackSubmission(result.hash, "changeLimit");
    startTxWatch(result.hash);
  } catch (err) {
    trackFailedSubmit("changeTrust", err);
    showToast(
      err.message || `Could not change ${asset.code} trustline limit.`,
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
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  if (parseFloat(asset.balance) > 0) {
    return showToast(
      `${asset.code} still holds a balance. Move it to 0 before removing the trustline.`,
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
    showToast(`${asset.code} trustline removed.`);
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
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  setLoading(`revoke-${asset.key}`);
  try {
    await revokeTrustlineSponsorshipWithFreighter(
      publicKey,
      asset.code,
      asset.issuer,
      asset.holder,
    );
    setSponsoredTrustlineRefresh((refresh) => refresh + 1);
    showToast(`${asset.code} sponsorship revoked.`);
    try {
      const next = await getAccountBalances(publicKey);
      setBalances(next);
    } catch (refreshError) {
      showToast(
        `Sponsorship was revoked, but balances could not be refreshed: ${refreshError.message || "unknown error"}`,
        "error",
      );
    }
  } catch (err) {
    trackFailedSubmit("revokeSponsorship", err);
    showToast(
      err.message || `Could not revoke the ${asset.code} sponsorship.`,
      "error",
    );
  } finally {
    setLoading("");
  }
}
