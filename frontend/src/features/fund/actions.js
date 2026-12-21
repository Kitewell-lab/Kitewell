import {
  describeFriendbotResult,
  fundWithFriendbot,
  getAccountBalances,
  createAccountWithFreighter,
  explorerTxUrl,
} from "../../appSupport.jsx";
export async function handleFund({
  publicKey,
  setBalances,
  setFriendbotResult,
  setLoading,
  showToast,
}) {
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  setLoading("fund");
  try {
    setFriendbotResult(null);
    const funded = describeFriendbotResult(await fundWithFriendbot(publicKey));
    setFriendbotResult(funded);
    const next = await getAccountBalances(publicKey);
    setBalances(next);
    showToast(funded.message);
  } catch (e) {
    showToast(e.message || "Funding failed.", "error");
  } finally {
    setLoading("");
  }
}
export async function handleCreateAccount(
  {
    createAccountForm,
    publicKey,
    refreshBalances,
    setCreateAccountResult,
    setLoading,
    showToast,
  },
  e,
) {
  e.preventDefault();
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  setLoading("create-account");
  setCreateAccountResult(null);
  try {
    const result = await createAccountWithFreighter(
      publicKey,
      createAccountForm.destination,
      createAccountForm.startingBalance,
    );
    setCreateAccountResult({
      destination: createAccountForm.destination,
      hash: result.hash,
    });
    await refreshBalances();
    showToast(
      `Account created · ${result.hash.slice(0, 12)}…`,
      "success",
      explorerTxUrl(result.hash),
    );
  } catch (err) {
    showToast(err.message || "Create account failed.", "error");
  } finally {
    setLoading("");
  }
}
