import { Spinner, formatCreatedAt, shortenAddress } from "../../appSupport.jsx";
export default function WebAuthView({
  handleWebAuth,
  loading,
  requireWallet,
  setWebAuthForm,
  webAuthError,
  webAuthForm,
  webAuthResult,
}) {
  return (
    <>
      <div className="section">
        <h2>Web authentication</h2>
        <p className="muted">
          Ask an anchor for a sign-in challenge, check it, sign it in Freighter,
          and show what the returned session says. The session lives in this
          panel only — it is never stored.
        </p>

        <form className="form" onSubmit={handleWebAuth}>
          <label className="label" htmlFor="webauth-endpoint">
            Web-auth endpoint
          </label>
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
          <label className="label" htmlFor="webauth-server-account">
            Endpoint&apos;s server account
          </label>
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
          <p className="muted">
            A challenge whose source account is not this one is refused before
            anything is signed, and so is one that has already expired.
          </p>
          <button
            className="btn btn--primary"
            type="submit"
            disabled={loading === "webauth" || requireWallet}
          >
            {loading === "webauth" ? (
              <>
                <Spinner /> Signing in Freighter…
              </>
            ) : (
              "Request & sign challenge"
            )}
          </button>
          {requireWallet && <p className="muted">Connect Freighter to sign.</p>}
        </form>

        {webAuthError && (
          <div className="info-box info-box--warning">
            <span className="eyebrow">Web authentication</span>
            <p className="muted">{webAuthError}</p>
          </div>
        )}

        {webAuthResult && (
          <div className="info-box" role="status" aria-live="polite">
            <span className="eyebrow">Signed challenge</span>
            <div className="metadata-grid">
              <div>
                <span className="metadata-label">Server</span>
                <span className="metadata-value">
                  {shortenAddress(webAuthResult.serverAccount)}
                </span>
              </div>
              <div>
                <span className="metadata-label">Operation</span>
                <span className="metadata-value">
                  {webAuthResult.operationName} · {webAuthResult.operationCount}
                </span>
              </div>
              <div>
                <span className="metadata-label">Valid until</span>
                <span className="metadata-value">
                  {formatCreatedAt(webAuthResult.expiresAtMs) ?? "—"}
                </span>
              </div>
              <div>
                <span className="metadata-label">Session subject</span>
                <span className="metadata-value">
                  {shortenAddress(webAuthResult.session.subject)}
                </span>
              </div>
              <div>
                <span className="metadata-label">Session expires</span>
                <span className="metadata-value">
                  {formatCreatedAt(webAuthResult.session.expiresAtMs) ?? "—"}
                </span>
              </div>
            </div>
            <p className="muted">
              {webAuthResult.session.expired
                ? "The session token has already expired."
                : "The session token is current."}
            </p>
          </div>
        )}
      </div>
    </>
  );
}
