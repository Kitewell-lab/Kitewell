import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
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
        <h2><LocalizedMessage id="ui.muxedAccounts" /></h2>
        <p className="muted"><LocalizedMessage id="ui.anMAddressCombinesAGBaseAccountWithAnUnsigned" /></p>

        {muxedError && (
          <div className="info-box info-box--warning" role="alert">
            <span className="eyebrow"><LocalizedMessage id="ui.muxedAddress" /></span>
            <p className="muted">{muxedError}</p>
          </div>
        )}

        <form className="form" onSubmit={handleBuildMuxed}>
          <div className="subhead"><LocalizedMessage id="ui.buildAnMAddress" /></div>
          <label className="label" htmlFor="muxed-base-address"><LocalizedMessage id="ui.baseAccountG" /></label>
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
          <label className="label" htmlFor="muxed-id"><LocalizedMessage id="ui.idUnsigned64Bit" /></label>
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
          <button className="btn btn--secondary" type="submit"><LocalizedMessage id="ui.buildMAddress" /></button>
        </form>

        {muxedBuildResult && (
          <div className="info-box">
            <span className="eyebrow"><LocalizedMessage id="ui.muxedAddress" /></span>
            <code>{muxedBuildResult}</code>
          </div>
        )}

        <form className="form" onSubmit={handleSplitMuxed}>
          <div className="subhead"><LocalizedMessage id="ui.splitAnMAddress" /></div>
          <label className="label" htmlFor="muxed-address"><LocalizedMessage id="ui.muxedAddressM" /></label>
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
          <button className="btn btn--secondary" type="submit"><LocalizedMessage id="ui.splitMAddress" /></button>
        </form>

        {muxedSplitResult && (
          <div className="info-box">
            <span className="eyebrow"><LocalizedMessage id="ui.baseAccountAndId" /></span>
            <div className="metadata-grid">
              <div>
                <span className="metadata-label"><LocalizedMessage id="ui.baseAccount" /></span>
                <span className="metadata-value">
                  {muxedSplitResult.gAddress}
                </span>
              </div>
              <div>
                <span className="metadata-label"><LocalizedMessage id="ui.id" /></span>
                <span className="metadata-value">{muxedSplitResult.id}</span>
              </div>
            </div>
            <p
              className="muted"
              style={{
                marginTop: 6,
              }}
            ><LocalizedMessage id="ui.paymentsToThisMAddressArriveAtTheBaseAccountAbove" /></p>
          </div>
        )}
      </div>
    </>
  );
}
