import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
import { useEffect, useEffectEvent } from "react";
import { FEE_PERCENTILES, Spinner } from "../../appSupport.jsx";
export default function FeesView({
  applyFeePreset,
  customFee,
  feeSetting,
  feeStats,
  feeStatsError,
  handleCustomFee,
  loadFeeStats,
  loading,
  setCustomFee,
}) {
  const enter = useEffectEvent(() => {
    loadFeeStats();
  });
  useEffect(() => {
    enter();
  }, []);
  return (
    <>
      <div className="section">
        <div className="section__row">
          <h2><LocalizedMessage id="ui.networkFee" /></h2>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={loadFeeStats}
            disabled={loading === "feestats"}
          >
            {loading === "feestats" ? (
              <>
                <Spinner />{" "}<LocalizedMessage id="activity.loading" /></>
            ) : (
              <LocalizedMessage id="ui.refreshStats" />
            )}
          </button>
        </div>
        <p className="muted"><LocalizedMessage id="ui.horizonReportsTheFeesChargedInTheLastLedgerPickOne" /></p>

        <div className="info-box">
          <span className="eyebrow"><LocalizedMessage id="ui.currentFee" /></span>
          <code>
            {feeSetting
              ? <LocalizedMessage id="ui.stroopsStroopsPerOperation" params={{ stroops: String(feeSetting.stroops) }} />
              : <LocalizedMessage id="ui.sdkDefault100StroopsPerOperation" />}
          </code>
          {feeSetting && (
            <p
              className="muted"
              style={{
                marginTop: 6,
              }}
            ><LocalizedMessage id="ui.source2" />{" "}
              {feeSetting.source === "custom"
                ? <LocalizedMessage id="ui.custom" />
                : <LocalizedMessage id="ui.horizonSource" params={{ source: String(feeSetting.source) }} />}
            </p>
          )}
        </div>

        {feeStatsError && (
          <div className="info-box info-box--warning" role="alert">
            <span className="eyebrow"><LocalizedMessage id="ui.feeStats" /></span>
            <p className="muted">{feeStatsError}</p>
          </div>
        )}

        {feeStats && (
          <div className="info-box">
            <span className="eyebrow"><LocalizedMessage id="ui.lastLedger" />{feeStats.lastLedger ? <LocalizedMessage id="ui.lastledger" params={{ lastLedger: String(feeStats.lastLedger) }} /> : ""}
            </span>
            <div className="metadata-grid">
              {FEE_PERCENTILES.map(({ key, label }) => (
                <div key={key}>
                  <span className="metadata-label">{label}</span>
                  <span className="metadata-value">
                    {feeStats[key]}{" "}<LocalizedMessage id="ui.stroops" /></span>
                  <button
                    className="btn btn--secondary"
                    type="button"
                    onClick={() => applyFeePreset(key)}
                  ><LocalizedMessage id="ui.use" />{" "}{label}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <form className="form" onSubmit={handleCustomFee}>
          <label className="label" htmlFor="custom-fee"><LocalizedMessage id="ui.customFeeStroopsPerOperation" /></label>
          <input
            id="custom-fee"
            className="input"
            type="number"
            min="1"
            step="1"
            placeholder="e.g. 500"
            value={customFee}
            onChange={(e) => setCustomFee(e.target.value)}
          />
          <button className="btn btn--secondary" type="submit"><LocalizedMessage id="ui.useCustomFee" /></button>
        </form>
      </div>
    </>
  );
}
