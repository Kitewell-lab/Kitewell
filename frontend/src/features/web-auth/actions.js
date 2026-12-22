import { messageRef } from "../../i18n/core.js";
import {
  completeWebAuthChallenge,
  signChallengeWithFreighter,
} from "../../appSupport.jsx";
export async function handleWebAuth(
  {
    publicKey,
    setLoading,
    setWebAuthError,
    setWebAuthResult,
    showToast,
    webAuthForm,
  },
  e,
) {
  e.preventDefault();
  if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
  setLoading("webauth");
  setWebAuthError(null);
  setWebAuthResult(null);
  try {
    const result = await completeWebAuthChallenge({
      endpoint: webAuthForm.endpoint,
      account: publicKey,
      serverAccount: webAuthForm.serverAccount,
      sign: (unsignedXdr) => signChallengeWithFreighter(unsignedXdr, publicKey),
    });
    setWebAuthResult({
      requestUrl: result.requestUrl,
      ...result.challenge,
      session: result.session,
    });
    showToast(messageRef("activity.webAuthenticationComplete"));
  } catch (err) {
    setWebAuthError(err.message || "Web authentication failed.");
  } finally {
    setLoading("");
  }
}
