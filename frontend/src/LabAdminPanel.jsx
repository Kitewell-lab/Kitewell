export default function LabAdminPanel({
  adminState,
  publicKey,
  proposeAdminForm,
  setProposeAdminForm,
  onProposeAdmin,
  onAcceptAdmin,
  loading,
  Spinner,
  pauseForm,
  setPauseForm,
  onSetPause,
  onClearPause,
}) {
  if (!adminState) return null;

  const isAdmin = Boolean(publicKey && adminState.admin && publicKey === adminState.admin);

  return (
    <div className="info-box">
      <span className="eyebrow">Admin</span>
      <div style={{ marginBottom: 12 }}>
        <span className="metadata-label">Current admin</span>
        <code style={{ display: "block", marginTop: 4, overflowWrap: "anywhere" }}>
          {adminState.admin || "Unset"}
        </code>
      </div>
      <p className="muted">
        {!adminState.admin
          ? "The contract admin is unset."
          : !publicKey
            ? "Connect a wallet to check whether it is the admin."
            : isAdmin
              ? "Connected wallet is the contract admin."
              : "Connected wallet is not the contract admin."}
      </p>
      {adminState.pendingAdmin && (
        <div style={{ marginBottom: 12 }}>
          <span className="metadata-label">Pending admin</span>
          <code style={{ display: "block", marginTop: 4, overflowWrap: "anywhere" }}>
            {adminState.pendingAdmin}
          </code>
        </div>
      )}
      {isAdmin && (
        <form onSubmit={onProposeAdmin} style={{ marginTop: 12 }}>
          <label className="label" htmlFor="propose-admin-address">
            Propose successor admin
          </label>
          <input
            id="propose-admin-address"
            className="input"
            placeholder="G… address"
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
                <Spinner /> Proposing…
              </>
            ) : (
              "Propose admin"
            )}
          </button>
        </form>
      )}
      {isAdmin && pauseForm && (
        <form onSubmit={onSetPause} style={{ marginTop: 16 }}>
          <span className="metadata-label">Pause scopes</span>
          {[
            ["register", "Pause register"],
            ["rename", "Pause rename"],
            ["unregister", "Pause unregister"],
            ["all", "Pause all builder writes"],
          ].map(([key, label]) => (
            <label key={key} className="label" style={{ display: "block", marginTop: 6 }}>
              <input
                type="checkbox"
                checked={Boolean(pauseForm[key])}
                onChange={(event) =>
                  setPauseForm({ ...pauseForm, [key]: event.target.checked })
                }
              />{" "}
              {label}
            </label>
          ))}
          <label className="label" htmlFor="pause-until-ledger" style={{ marginTop: 8 }}>
            Expiry ledger (optional)
          </label>
          <input
            id="pause-until-ledger"
            className="input"
            inputMode="numeric"
            placeholder="Ledger number, or leave blank"
            value={pauseForm.untilLedger}
            onChange={(event) =>
              setPauseForm({ ...pauseForm, untilLedger: event.target.value })
            }
          />
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <button
              className="btn btn--primary"
              type="submit"
              disabled={loading === "set-pause"}
            >
              {loading === "set-pause" ? (
                <>
                  <Spinner /> Pausing…
                </>
              ) : (
                "Pause selected scopes"
              )}
            </button>
            <button
              className="btn btn--secondary"
              type="button"
              onClick={onClearPause}
              disabled={loading === "clear-pause"}
            >
              {loading === "clear-pause" ? (
                <>
                  <Spinner /> Unpausing…
                </>
              ) : (
                "Unpause selected scopes"
              )}
            </button>
          </div>
        </form>
      )}
      {publicKey && publicKey === adminState.pendingAdmin && (
        <div style={{ marginTop: 12 }}>
          <p className="muted" style={{ marginBottom: 8 }}>
            You are the pending admin. Accept to become the live admin.
          </p>
          <button
            className="btn btn--primary"
            type="button"
            onClick={onAcceptAdmin}
            disabled={loading === "accept-admin"}
          >
            {loading === "accept-admin" ? (
              <>
                <Spinner /> Accepting…
              </>
            ) : (
              "Accept admin"
            )}
          </button>
        </div>
      )}
    </div>
  );
}
