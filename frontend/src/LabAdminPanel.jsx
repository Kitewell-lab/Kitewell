import { useLocale } from "./i18n/localeContext.js";
import { LocalizedMessage } from "./i18n/LocalizedMessage.jsx";
export default function LabAdminPanel({
  adminState,
  publicKey,
  proposeAdminForm,
  setProposeAdminForm,
  onProposeAdmin,
  onAcceptAdmin,
  loading,
  Spinner,
}) {
  const { t: localizedText } = useLocale();
  if (!adminState) return null;

  const isAdmin = Boolean(publicKey && adminState.admin && publicKey === adminState.admin);

  return (
    <div className="info-box">
      <span className="eyebrow"><LocalizedMessage id="ui.admin" /></span>
      <div style={{ marginBottom: 12 }}>
        <span className="metadata-label"><LocalizedMessage id="ui.currentAdmin" /></span>
        <code style={{ display: "block", marginTop: 4, overflowWrap: "anywhere" }}>
          {adminState.admin || "Unset"}
        </code>
      </div>
      <p className="muted">
        {!adminState.admin
          ? <LocalizedMessage id="ui.theContractAdminIsUnset" />
          : !publicKey
            ? "Connect a wallet to check whether it is the admin."
            : isAdmin
              ? "Connected wallet is the contract admin."
              : "Connected wallet is not the contract admin."}
      </p>
      {adminState.pendingAdmin && (
        <div style={{ marginBottom: 12 }}>
          <span className="metadata-label"><LocalizedMessage id="ui.pendingAdmin" /></span>
          <code style={{ display: "block", marginTop: 4, overflowWrap: "anywhere" }}>
            {adminState.pendingAdmin}
          </code>
        </div>
      )}
      {isAdmin && (
        <form onSubmit={onProposeAdmin} style={{ marginTop: 12 }}>
          <label className="label" htmlFor="propose-admin-address"><LocalizedMessage id="ui.proposeSuccessorAdmin" /></label>
          <input
            id="propose-admin-address"
            className="input"
            placeholder={localizedText("ui.gAddress")}
            value={proposeAdminForm.address}
            onChange={(event) =>
              setProposeAdminForm({ address: event.target.value })
            }
          />
          <button
            className="btn btn--primary"
            type="submit"
            disabled={loading === "propose-admin"}
          >
            {loading === "propose-admin" ? (
              <>
                <Spinner />{" "}<LocalizedMessage id="ui.proposing" /></>
            ) : (
              <LocalizedMessage id="ui.proposeAdmin" />
            )}
          </button>
        </form>
      )}
      {publicKey && publicKey === adminState.pendingAdmin && (
        <div style={{ marginTop: 12 }}>
          <p className="muted" style={{ marginBottom: 8 }}><LocalizedMessage id="ui.youAreThePendingAdminAcceptToBecomeTheLiveAdmin" /></p>
          <button
            className="btn btn--primary"
            type="button"
            onClick={onAcceptAdmin}
            disabled={loading === "accept-admin"}
          >
            {loading === "accept-admin" ? (
              <>
                <Spinner />{" "}<LocalizedMessage id="ui.accepting" /></>
            ) : (
              <LocalizedMessage id="ui.acceptAdmin" />
            )}
          </button>
        </div>
      )}
    </div>
  );
}
