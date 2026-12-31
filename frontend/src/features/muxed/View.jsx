/** Build an M… address from a base account and id, or split one back into both. */
export default function MuxedView({
  error,
  buildForm,
  onBuildFormChange,
  buildResult,
  onBuild,
  splitForm,
  onSplitFormChange,
  splitResult,
  onSplit,
}) {
  return (
    <div className="section">
      <h2>Muxed accounts</h2>
      <p className="muted">
        An M… address combines a G… base account with an unsigned 64-bit
        id. A payment to the M… address still credits the base account.
      </p>

      {error && (
        <div className="info-box info-box--warning" role="alert">
          <span className="eyebrow">Muxed address</span>
          <p className="muted">{error}</p>
        </div>
      )}

      <form className="form" onSubmit={onBuild}>
        <div className="subhead">Build an M address</div>
        <label className="label" htmlFor="muxed-base-address">
          Base account (G…)
        </label>
        <input
          id="muxed-base-address"
          className="input"
          type="text"
          placeholder="G…"
          value={buildForm.gAddress}
          onChange={(e) =>
            onBuildFormChange({
              ...buildForm,
              gAddress: e.target.value,
            })
          }
        />
        <label className="label" htmlFor="muxed-id">
          Id (unsigned 64-bit)
        </label>
        <input
          id="muxed-id"
          className="input"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          placeholder="0"
          value={buildForm.id}
          onChange={(e) =>
            onBuildFormChange({
              ...buildForm,
              id: e.target.value,
            })
          }
        />
        <button className="btn btn--secondary" type="submit">
          Build M address
        </button>
      </form>

      {buildResult && (
        <div className="info-box">
          <span className="eyebrow">Muxed address</span>
          <code>{buildResult}</code>
        </div>
      )}

      <form className="form" onSubmit={onSplit}>
        <div className="subhead">Split an M address</div>
        <label className="label" htmlFor="muxed-address">
          Muxed address (M…)
        </label>
        <input
          id="muxed-address"
          className="input"
          type="text"
          placeholder="M…"
          value={splitForm.mAddress}
          onChange={(e) =>
            onSplitFormChange({ mAddress: e.target.value })
          }
        />
        <button className="btn btn--secondary" type="submit">
          Split M address
        </button>
      </form>

      {splitResult && (
        <div className="info-box">
          <span className="eyebrow">Base account and id</span>
          <div className="metadata-grid">
            <div>
              <span className="metadata-label">Base account</span>
              <span className="metadata-value">
                {splitResult.gAddress}
              </span>
            </div>
            <div>
              <span className="metadata-label">Id</span>
              <span className="metadata-value">
                {splitResult.id}
              </span>
            </div>
          </div>
          <p className="muted" style={{ marginTop: 6 }}>
            Payments to this M address arrive at the base account above.
          </p>
        </div>
      )}
    </div>
  );
}
