import {
  getLiquidityPool,
  validatePositivePrice,
  liquidityPoolDeposit,
  validatePaymentAmount,
  liquidityPoolWithdraw,
  buildUnsignedEnvelope,
  submitEnvelopeWithFreighter,
  explorerTxUrl,
  getAccountBalances,
} from "../../appSupport.jsx";
export async function handleLiquidity(
  {
    liquidityForm,
    publicKey,
    setBalances,
    setLoading,
    showToast,
    startTxWatch,
    trackFailedSubmit,
    trackSubmission,
  },
  e,
) {
  e.preventDefault();
  if (!publicKey) return showToast("Connect Freighter first.", "error");
  const poolId = liquidityForm.poolId.trim();
  if (!/^[0-9a-f]{64}$/i.test(poolId)) {
    return showToast("Pool ID must be 64 hexadecimal characters.", "error");
  }
  const operationType =
    liquidityForm.mode === "withdraw"
      ? "liquidityPoolWithdraw"
      : "liquidityPoolDeposit";
  setLoading("liquidity");
  try {
    const pool = await getLiquidityPool(poolId);
    if (!Array.isArray(pool.reserves) || pool.reserves.length !== 2) {
      throw new Error("Horizon did not return both pool reserves.");
    }
    if (pool.reserves[0].asset === pool.reserves[1].asset) {
      throw new Error("A pair of the same asset is not supported.");
    }
    let operation;
    if (liquidityForm.mode === "deposit") {
      const minPrice = validatePositivePrice(
        liquidityForm.minPrice,
        "Minimum price",
      );
      const maxPrice = validatePositivePrice(
        liquidityForm.maxPrice,
        "Maximum price",
      );
      if (Number(minPrice) > Number(maxPrice)) {
        throw new Error("Minimum price cannot exceed maximum price.");
      }
      operation = liquidityPoolDeposit(
        poolId,
        validatePaymentAmount(liquidityForm.maxAmountA, "Maximum amount A"),
        validatePaymentAmount(liquidityForm.maxAmountB, "Maximum amount B"),
        minPrice,
        maxPrice,
      );
    } else if (liquidityForm.mode === "withdraw") {
      operation = liquidityPoolWithdraw(
        poolId,
        validatePaymentAmount(liquidityForm.amount, "Share amount"),
        validatePaymentAmount(liquidityForm.minAmountA, "Minimum amount A"),
        validatePaymentAmount(liquidityForm.minAmountB, "Minimum amount B"),
      );
    } else {
      throw new Error("Choose deposit or withdraw.");
    }
    const unsignedXdr = await buildUnsignedEnvelope(publicKey, [operation]);
    const result = await submitEnvelopeWithFreighter(unsignedXdr, publicKey);
    showToast(
      `Liquidity ${liquidityForm.mode} submitted · ${result.hash.slice(0, 12)}…`,
      "success",
      explorerTxUrl(result.hash),
    );
    trackSubmission(result.hash, "liquidity");
    startTxWatch(result.hash);
    try {
      setBalances(await getAccountBalances(publicKey));
    } catch (refreshError) {
      showToast(
        `Transaction submitted, but balances could not refresh: ${refreshError.message}`,
        "error",
        explorerTxUrl(result.hash),
      );
    }
  } catch (err) {
    trackFailedSubmit(operationType, err);
    showToast(err.message || "Liquidity operation failed.", "error");
  } finally {
    setLoading("");
  }
}
