import { Spinner } from "../../appSupport.jsx";
export default function LiquidityView({
  handleLiquidity,
  liquidityForm,
  loading,
  setLiquidityForm,
}) {
  return (
    <>
      <div className="section">
        <div className="section__row">
          <h2>Liquidity Pool</h2>
          <p className="muted">
            Deposit into or withdraw from a constant-product pool.
          </p>
        </div>
        <form className="form" onSubmit={handleLiquidity}>
          <label className="label" htmlFor="liquidity-pool-id">
            Pool ID
          </label>
          <input
            id="liquidity-pool-id"
            className="input"
            type="text"
            maxLength={64}
            pattern="[0-9a-fA-F]{64}"
            placeholder="64 hexadecimal characters"
            value={liquidityForm.poolId}
            onChange={(e) =>
              setLiquidityForm({
                ...liquidityForm,
                poolId: e.target.value,
              })
            }
            required
          />
          <label className="label" htmlFor="liquidity-mode">
            Operation
          </label>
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
            <option value="deposit">Deposit</option>
            <option value="withdraw">Withdraw</option>
          </select>

          {liquidityForm.mode === "deposit" ? (
            <>
              <p className="muted">
                Reserve A/B amounts follow the order returned by Horizon.
              </p>
              <label className="label" htmlFor="liquidity-max-amount-a">
                Maximum amount A
              </label>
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
              <label className="label" htmlFor="liquidity-max-amount-b">
                Maximum amount B
              </label>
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
              <label className="label" htmlFor="liquidity-min-price">
                Minimum price
              </label>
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
              <label className="label" htmlFor="liquidity-max-price">
                Maximum price
              </label>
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
              <label className="label" htmlFor="liquidity-share-amount">
                Pool shares to withdraw
              </label>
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
              <label className="label" htmlFor="liquidity-min-amount-a">
                Minimum amount A out
              </label>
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
              <label className="label" htmlFor="liquidity-min-amount-b">
                Minimum amount B out
              </label>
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
                <Spinner /> Submitting…
              </>
            ) : (
              "Sign and submit"
            )}
          </button>
        </form>
      </div>
    </>
  );
}
