import { useLocale } from "../../i18n/localeContext.js";
import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
import { Spinner, shortenAddress } from "../../appSupport.jsx";
export default function WebAuthView({
  handleWebAuth,
  loading,
  requireWallet,
  setWebAuthForm,
  webAuthError,
  webAuthForm,
  webAuthResult,
}) {
  const { dateTime } = useLocale();
  return (
    <>
      <div className="section">
        <h2><LocalizedMessage id="ui.webAuthentication" /></h2>
        <p className="muted"><LocalizedMessage id="ui.askAnAnchorForASignInChallengeCheckItSign" /></p>

        <form className="form" onSubmit={handleWebAuth}>
          <label className="label" htmlFor="webauth-endpoint"><LocalizedMessage id="ui.webAuthEndpoint" /></label>
          <input
            id="webauth-endpoint"
            className="input"
            type="text"
            placeholder="https://auth.example.org/auth"
            value={webAuthForm.endpoint}
            onChange={(e) =>
              setWebAuthForm({
                ...webAuthForm,
                endpoint: e.target.value,
              })
            }
            required
          />
          <label className="label" htmlFor="webauth-server-account"><LocalizedMessage id="ui.endpointSServerAccount" /></label>
          <input
            id="webauth-server-account"
            className="input"
            type="text"
            placeholder="G…"
            value={webAuthForm.serverAccount}
            onChange={(e) =>
              setWebAuthForm({
                ...webAuthForm,
                serverAccount: e.target.value,
              })
            }
            required
          />
          <p className="muted"><LocalizedMessage id="ui.aChallengeWhoseSourceAccountIsNotThisOneIsRefused" /></p>
          <button
            className="btn btn--primary"
            type="submit"
            disabled={loading === "webauth" || requireWallet}
          >
            {loading === "webauth" ? (
              <>
                <Spinner />{" "}<LocalizedMessage id="ui.signingInFreighter" /></>
            ) : (
              <LocalizedMessage id="ui.requestSignChallenge" />
            )}
          </button>
          {requireWallet && <p className="muted"><LocalizedMessage id="ui.connectFreighterToSign" /></p>}
        </form>

        {webAuthError && (
          <div className="info-box info-box--warning">
            <span className="eyebrow"><LocalizedMessage id="ui.webAuthentication" /></span>
            <p className="muted">{webAuthError}</p>
          </div>
        )}

        {webAuthResult && (
          <div className="info-box" role="status" aria-live="polite">
            <span className="eyebrow"><LocalizedMessage id="ui.signedChallenge" /></span>
            <div className="metadata-grid">
              <div>
                <span className="metadata-label"><LocalizedMessage id="ui.server" /></span>
                <span className="metadata-value">
                  {shortenAddress(webAuthResult.serverAccount)}
                </span>
              </div>
              <div>
                <span className="metadata-label"><LocalizedMessage id="ui.operation" /></span>
                <span className="metadata-value">
                  {webAuthResult.operationName} · {webAuthResult.operationCount}
                </span>
              </div>
              <div>
                <span className="metadata-label"><LocalizedMessage id="ui.validUntil" /></span>
                <span className="metadata-value">
                  {dateTime(webAuthResult.expiresAtMs) || "—"}
                </span>
              </div>
              <div>
                <span className="metadata-label"><LocalizedMessage id="ui.sessionSubject" /></span>
                <span className="metadata-value">
                  {shortenAddress(webAuthResult.session.subject)}
                </span>
              </div>
              <div>
                <span className="metadata-label"><LocalizedMessage id="ui.sessionExpires" /></span>
                <span className="metadata-value">
                  {dateTime(webAuthResult.session.expiresAtMs) || "—"}
                </span>
              </div>
            </div>
            <p className="muted">
              {webAuthResult.session.expired
                ? <LocalizedMessage id="ui.theSessionTokenHasAlreadyExpired" />
                : <LocalizedMessage id="ui.theSessionTokenIsCurrent" />}
            </p>
          </div>
        )}
      </div>
    </>
  );
}
