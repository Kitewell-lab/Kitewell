export default function MuxedView({
  handleBuildMuxed,
  handleSplitMuxed,
  muxedBuildForm,
  muxedBuildResult,
  muxedError,
  muxedSplitForm,
  muxedSplitResult,
  setMuxedBuildForm,
  setMuxedSplitForm,
}) {
  return (
    <>
      <div className="section">
        <h2>Muxed accounts</h2>
        <p className="muted">
          An M… address combines a G… base account with an unsigned 64-bit id. A
          payment to the M… address still credits the base account.
        </p>

        {muxedError && (
          <div className="info-box info-box--warning" role="alert">
            <span className="eyebrow">Muxed address</span>
            <p className="muted">{muxedError}</p>
          </div>
        )}

        <form className="form" onSubmit={handleBuildMuxed}>
          <div className="subhead">Build an M address</div>
          <label className="label" htmlFor="muxed-base-address">
            Base account (G…)
          </label>
          <input
            id="muxed-base-address"
            className="input"
            type="text"
            placeholder="G…"
            value={muxedBuildForm.gAddress}
            onChange={(e) =>
              setMuxedBuildForm({
                ...muxedBuildForm,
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
            value={muxedBuildForm.id}
            onChange={(e) =>
              setMuxedBuildForm({
                ...muxedBuildForm,
                id: e.target.value,
              })
            }
          />
          <button className="btn btn--secondary" type="submit">
            Build M address
          </button>
        </form>

        {muxedBuildResult && (
          <div className="info-box">
            <span className="eyebrow">Muxed address</span>
            <code>{muxedBuildResult}</code>
          </div>
        )}

        <form className="form" onSubmit={handleSplitMuxed}>
          <div className="subhead">Split an M address</div>
          <label className="label" htmlFor="muxed-address">
            Muxed address (M…)
          </label>
          <input
            id="muxed-address"
            className="input"
            type="text"
            placeholder="M…"
            value={muxedSplitForm.mAddress}
            onChange={(e) =>
              setMuxedSplitForm({
                mAddress: e.target.value,
              })
            }
          />
          <button className="btn btn--secondary" type="submit">
            Split M address
          </button>
        </form>

        {muxedSplitResult && (
          <div className="info-box">
            <span className="eyebrow">Base account and id</span>
            <div className="metadata-grid">
              <div>
                <span className="metadata-label">Base account</span>
                <span className="metadata-value">
                  {muxedSplitResult.gAddress}
                </span>
              </div>
              <div>
                <span className="metadata-label">Id</span>
                <span className="metadata-value">{muxedSplitResult.id}</span>
              </div>
            </div>
            <p
              className="muted"
              style={{
                marginTop: 6,
              }}
            >
              Payments to this M address arrive at the base account above.
            </p>
          </div>
        )}
      </div>
    </>
  );
}
