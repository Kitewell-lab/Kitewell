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
          <h2>Network fee</h2>
          <button
            className="btn btn--secondary"
            type="button"
            onClick={loadFeeStats}
            disabled={loading === "feestats"}
          >
            {loading === "feestats" ? (
              <>
                <Spinner /> Loading…
              </>
            ) : (
              "Refresh stats"
            )}
          </button>
        </div>
        <p className="muted">
          Horizon reports the fees charged in the last ledger. Pick one of its
          percentiles or type your own; the next payment, trustline, or path
          payment uses that fee per operation.
        </p>

        <div className="info-box">
          <span className="eyebrow">Current fee</span>
          <code>
            {feeSetting
              ? `${feeSetting.stroops} stroops per operation`
              : "SDK default (100 stroops per operation)"}
          </code>
          {feeSetting && (
            <p
              className="muted"
              style={{
                marginTop: 6,
              }}
            >
              Source:{" "}
              {feeSetting.source === "custom"
                ? "custom"
                : `Horizon ${feeSetting.source}`}
            </p>
          )}
        </div>

        {feeStatsError && (
          <div className="info-box info-box--warning" role="alert">
            <span className="eyebrow">Fee stats</span>
            <p className="muted">{feeStatsError}</p>
          </div>
        )}

        {feeStats && (
          <div className="info-box">
            <span className="eyebrow">
              Last ledger
              {feeStats.lastLedger ? ` · ${feeStats.lastLedger}` : ""}
            </span>
            <div className="metadata-grid">
              {FEE_PERCENTILES.map(({ key, label }) => (
                <div key={key}>
                  <span className="metadata-label">{label}</span>
                  <span className="metadata-value">
                    {feeStats[key]} stroops
                  </span>
                  <button
                    className="btn btn--secondary"
                    type="button"
                    onClick={() => applyFeePreset(key)}
                  >
                    Use {label}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <form className="form" onSubmit={handleCustomFee}>
          <label className="label" htmlFor="custom-fee">
            Custom fee (stroops per operation)
          </label>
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
          <button className="btn btn--secondary" type="submit">
            Use custom fee
          </button>
        </form>
      </div>
    </>
  );
}
