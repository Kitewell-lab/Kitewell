import { useLocale } from "../../i18n/localeContext.js";
import { LocalizedMessage } from "../../i18n/LocalizedMessage.jsx";
import { Spinner } from "../../appSupport.jsx";
export default function LiquidityView({
  handleLiquidity,
  liquidityForm,
  loading,
  setLiquidityForm,
}) {
  const { t: localizedText } = useLocale();
  return (
    <>
      <div className="section">
        <div className="section__row">
          <h2><LocalizedMessage id="ui.liquidityPool" /></h2>
          <p className="muted"><LocalizedMessage id="ui.depositIntoOrWithdrawFromAConstantProductPool" /></p>
        </div>
        <form className="form" onSubmit={handleLiquidity}>
          <label className="label" htmlFor="liquidity-pool-id"><LocalizedMessage id="ui.poolID" /></label>
          <input
            id="liquidity-pool-id"
            className="input"
            type="text"
            maxLength={64}
            pattern="[0-9a-fA-F]{64}"
            placeholder={localizedText("ui.64HexadecimalCharacters")}
            value={liquidityForm.poolId}
            onChange={(e) =>
              setLiquidityForm({
                ...liquidityForm,
                poolId: e.target.value,
              })
            }
            required
          />
          <label className="label" htmlFor="liquidity-mode"><LocalizedMessage id="ui.operation" /></label>
          <select
            id="liquidity-mode"
            className="input"
            value={liquidityForm.mode}
            onChange={(e) =>
              setLiquidityForm({
                ...liquidityForm,
                mode: e.target.value,
              })
            }
          >
            <option value="deposit"><LocalizedMessage id="ui.deposit" /></option>
            <option value="withdraw"><LocalizedMessage id="ui.withdraw" /></option>
          </select>

          {liquidityForm.mode === "deposit" ? (
            <>
              <p className="muted"><LocalizedMessage id="ui.reserveABAmountsFollowTheOrderReturnedByHorizon" /></p>
              <label className="label" htmlFor="liquidity-max-amount-a"><LocalizedMessage id="ui.maximumAmountA" /></label>
              <input
                id="liquidity-max-amount-a"
                className="input"
                type="number"
                min="0.0000001"
                step="0.0000001"
                value={liquidityForm.maxAmountA}
                onChange={(e) =>
                  setLiquidityForm({
                    ...liquidityForm,
                    maxAmountA: e.target.value,
                  })
                }
                required
              />
              <label className="label" htmlFor="liquidity-max-amount-b"><LocalizedMessage id="ui.maximumAmountB" /></label>
              <input
                id="liquidity-max-amount-b"
                className="input"
                type="number"
                min="0.0000001"
                step="0.0000001"
                value={liquidityForm.maxAmountB}
                onChange={(e) =>
                  setLiquidityForm({
                    ...liquidityForm,
                    maxAmountB: e.target.value,
                  })
                }
                required
              />
              <label className="label" htmlFor="liquidity-min-price"><LocalizedMessage id="ui.minimumPrice" /></label>
              <input
                id="liquidity-min-price"
                className="input"
                type="number"
                min="0"
                step="any"
                value={liquidityForm.minPrice}
                onChange={(e) =>
                  setLiquidityForm({
                    ...liquidityForm,
                    minPrice: e.target.value,
                  })
                }
                required
              />
              <label className="label" htmlFor="liquidity-max-price"><LocalizedMessage id="ui.maximumPrice" /></label>
              <input
                id="liquidity-max-price"
                className="input"
                type="number"
                min="0"
                step="any"
                value={liquidityForm.maxPrice}
                onChange={(e) =>
                  setLiquidityForm({
                    ...liquidityForm,
                    maxPrice: e.target.value,
                  })
                }
                required
              />
            </>
          ) : (
            <>
              <label className="label" htmlFor="liquidity-share-amount"><LocalizedMessage id="ui.poolSharesToWithdraw" /></label>
              <input
                id="liquidity-share-amount"
                className="input"
                type="number"
                min="0.0000001"
                step="0.0000001"
                value={liquidityForm.amount}
                onChange={(e) =>
                  setLiquidityForm({
                    ...liquidityForm,
                    amount: e.target.value,
                  })
                }
                required
              />
              <label className="label" htmlFor="liquidity-min-amount-a"><LocalizedMessage id="ui.minimumAmountAOut" /></label>
              <input
                id="liquidity-min-amount-a"
                className="input"
                type="number"
                min="0.0000001"
                step="0.0000001"
                value={liquidityForm.minAmountA}
                onChange={(e) =>
                  setLiquidityForm({
                    ...liquidityForm,
                    minAmountA: e.target.value,
                  })
                }
                required
              />
              <label className="label" htmlFor="liquidity-min-amount-b"><LocalizedMessage id="ui.minimumAmountBOut" /></label>
              <input
                id="liquidity-min-amount-b"
                className="input"
                type="number"
                min="0.0000001"
                step="0.0000001"
                value={liquidityForm.minAmountB}
                onChange={(e) =>
                  setLiquidityForm({
                    ...liquidityForm,
                    minAmountB: e.target.value,
                  })
                }
                required
              />
            </>
          )}
          <button
            className="btn btn--primary"
            type="submit"
            disabled={loading === "liquidity"}
          >
            {loading === "liquidity" ? (
              <>
                <Spinner />{" "}<LocalizedMessage id="ui.submitting" /></>
            ) : (
              <LocalizedMessage id="ui.signAndSubmit" />
            )}
          </button>
        </form>
      </div>
    </>
  );
}
