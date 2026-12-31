import Spinner from "../../Spinner.jsx";
import { useWalletSelector } from "../../walletStore.jsx";

const FEE_PERCENTILES = [{ key: "mode", label: "Mode" }, { key: "p10", label: "10th percentile" }, { key: "p99", label: "99th percentile" }];

/** Horizon fee statistics, the fee the next transaction uses, and the Soroban fee controls. */
export default function FeesView({
  feeSetting,
  feeStats,
  feeStatsError,
  onRefresh,
  onApplyPreset,
  customFee,
  onCustomFeeChange,
  onCustomFeeSubmit,
  sorobanFeeControls,
  onSorobanFeeControlsChange,
  onSaveSorobanFeeControls,
}) {
  const loading = useWalletSelector((state) => state.loading);
  return (
    <div className="section">
      <div className="section__row">
        <h2>Network fee</h2>
        <button
          className="btn btn--secondary"
          type="button"
          onClick={onRefresh}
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
          <p className="muted" style={{ marginTop: 6 }}>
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
                  onClick={() => onApplyPreset(key)}
                >
                  Use {label}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <form className="form" onSubmit={onCustomFeeSubmit}>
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
          onChange={(e) => onCustomFeeChange(e.target.value)}
        />
        <button className="btn btn--secondary" type="submit">
          Use custom fee
        </button>
      </form>

      <form className="form" onSubmit={onSaveSorobanFeeControls}>
        <h3 className="subhead">Soroban resource margins and ceiling</h3>
        <p className="muted">
          Contract calls use the fee above, with an optional contract-call
          override, safety margins, and a total fee ceiling. Resource fees
          come from simulation and include the margin.
        </p>
        <label className="label" htmlFor="contract-fee-override">
          Contract-call inclusion fee override (stroops)
        </label>
        <input
          id="contract-fee-override"
          className="input"
          type="number"
          min="1"
          step="1"
          placeholder="Use the network fee"
          value={sorobanFeeControls.contractFee ?? ""}
          onChange={(e) =>
            onSorobanFeeControlsChange({
              ...sorobanFeeControls,
              contractFee: e.target.value,
            })
          }
        />
        <label className="label" htmlFor="instruction-margin">
          Instruction safety margin (%)
        </label>
        <input
          id="instruction-margin"
          className="input"
          type="number"
          min="0"
          max="100"
          step="1"
          value={sorobanFeeControls.instructionMarginPercent}
          onChange={(e) =>
            onSorobanFeeControlsChange({
              ...sorobanFeeControls,
              instructionMarginPercent: e.target.value,
            })
          }
        />
        <label className="label" htmlFor="resource-margin">
          Resource fee safety margin (%)
        </label>
        <input
          id="resource-margin"
          className="input"
          type="number"
          min="0"
          max="100"
          step="1"
          value={sorobanFeeControls.resourceMarginPercent}
          onChange={(e) =>
            onSorobanFeeControlsChange({
              ...sorobanFeeControls,
              resourceMarginPercent: e.target.value,
            })
          }
        />
        <label className="label" htmlFor="fee-ceiling">
          Total fee ceiling (stroops)
        </label>
        <input
          id="fee-ceiling"
          className="input"
          type="number"
          min="1"
          step="1"
          placeholder="No ceiling"
          value={sorobanFeeControls.maxFee ?? ""}
          onChange={(e) =>
            onSorobanFeeControlsChange({
              ...sorobanFeeControls,
              maxFee: e.target.value,
            })
          }
        />
        <button className="btn btn--secondary" type="submit">
          Save Soroban fee controls
        </button>
      </form>
    </div>
  );
}
