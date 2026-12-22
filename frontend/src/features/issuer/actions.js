import { messageRef } from "../../i18n/core.js";
import {
  loadIssuerCurrencyList,
  getAccountAuthConfig,
  getIssuedAssetTrustlines,
  setAccountOptionsWithFreighter,
  allowTrustWithFreighter,
  shortenAddress,
} from "../../appSupport.jsx";
export async function handleIssuerLookup(
  { issuerInput, setIssuerError, setIssuerResult, setLoading },
  e,
) {
  e.preventDefault();
  setLoading("issuer");
  setIssuerError(null);
  setIssuerResult(null);
  try {
    setIssuerResult(
      await loadIssuerCurrencyList({
        accountOrDomain: issuerInput,
      }),
    );
  } catch (err) {
    setIssuerError(err.message || "Could not read the issuer's stellar.toml.");
  } finally {
    setLoading("");
  }
}
export async function refreshIssuerPanel({
  publicKey,
  setIssuedTrustlines,
  setIssuedTrustlinesError,
  setIssuerConfig,
  setIssuerConfigError,
  setIssuerForm,
  setLoading,
}) {
  if (!publicKey) return;
  setLoading("issuer");
  try {
    const config = await getAccountAuthConfig(publicKey);
    setIssuerConfig(config);
    setIssuerConfigError(null);
    setIssuerForm({
      homeDomain: config.homeDomain || "",
      authRequired: config.authRequired,
      authRevocable: config.authRevocable,
      authImmutable: config.authImmutable,
      confirmation: "",
    });
  } catch (err) {
    setIssuerConfig(null);
    setIssuerConfigError(err.message || "Could not read account flags.");
  }
  try {
    setIssuedTrustlines(await getIssuedAssetTrustlines(publicKey));
    setIssuedTrustlinesError(null);
  } catch (err) {
    setIssuedTrustlines([]);
    setIssuedTrustlinesError(
      err.message || "Could not read issued trustlines.",
    );
  }
  setLoading("");
}
export async function handleSetIssuerOptions(
  {
    issuerConfig,
    issuerForm,
    publicKey,
    refreshBalances,
    refreshIssuerPanel,
    setLoading,
    showToast,
  },
  e,
) {
  e.preventDefault();
  if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
  setLoading("issuer-update");
  try {
    await setAccountOptionsWithFreighter(publicKey, {
      current: issuerConfig || {},
      homeDomain: issuerForm.homeDomain,
      authRequired: issuerForm.authRequired,
      authRevocable: issuerForm.authRevocable,
      authImmutable: issuerForm.authImmutable,
      immutableConfirmation: issuerForm.confirmation,
    });
    showToast(messageRef("activity.flagsUpdated"));
    // A successful update refreshes both the flags and the account balances.
    await refreshIssuerPanel();
    await refreshBalances();
  } catch (err) {
    showToast(err?.message ? err : messageRef("activity.flagsFailed"), "error");
  } finally {
    setLoading("");
  }
}
export async function handleAllowTrust(
  { publicKey, refreshIssuerPanel, setLoading, showToast },
  entry,
  authorize,
) {
  if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
  setLoading(`allow-${entry.key}`);
  try {
    await allowTrustWithFreighter(publicKey, {
      holder: entry.holder,
      assetCode: entry.assetCode,
      assetIssuer: entry.assetIssuer,
      authorize,
    });
    showToast(
      messageRef("activity.value1Value2ForAssetCode", { value1: String(authorize ? "Authorized" : "Revoked"), value2: String(shortenAddress(entry.holder)), assetCode: String(entry.assetCode) }),
    );
    await refreshIssuerPanel();
  } catch (err) {
    showToast(err?.message ? err : messageRef("activity.trustlineFailed"), "error");
  } finally {
    setLoading("");
  }
}
