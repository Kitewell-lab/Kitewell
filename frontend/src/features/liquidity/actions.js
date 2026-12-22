import { AppError, messageRef } from "../../i18n/core.js";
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
  if (!publicKey) return showToast(messageRef("shell.connectFirst"), "error");
  const poolId = liquidityForm.poolId.trim();
  if (!/^[0-9a-f]{64}$/i.test(poolId)) {
    return showToast(messageRef("activity.poolId"), "error");
  }
  const operationType =
    liquidityForm.mode === "withdraw"
      ? "liquidityPoolWithdraw"
      : "liquidityPoolDeposit";
  setLoading("liquidity");
  try {
    const pool = await getLiquidityPool(poolId);
    if (!Array.isArray(pool.reserves) || pool.reserves.length !== 2) {
      throw new AppError("HORIZON_DID_NOT_RETURN_BOTH_POOL_RESERVES");
    }
    if (pool.reserves[0].asset === pool.reserves[1].asset) {
      throw new AppError("A_PAIR_OF_THE_SAME_ASSET_IS_NOT_SUPPORTED");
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
        throw new AppError("MINIMUM_PRICE_CANNOT_EXCEED_MAXIMUM_PRICE");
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
      throw new AppError("CHOOSE_DEPOSIT_OR_WITHDRAW");
    }
    const unsignedXdr = await buildUnsignedEnvelope(publicKey, [operation]);
    const result = await submitEnvelopeWithFreighter(unsignedXdr, publicKey);
    showToast(
      messageRef("activity.liquidityModeSubmittedValue2", { mode: String(liquidityForm.mode), value2: String(result.hash.slice(0, 12)) }),
      "success",
      explorerTxUrl(result.hash),
    );
    trackSubmission(result.hash, "liquidity");
    startTxWatch(result.hash);
    try {
      setBalances(await getAccountBalances(publicKey));
    } catch (refreshError) {
      showToast(
        messageRef("activity.transactionSubmittedButBalancesCouldNotRefreshMessage", { message: String(refreshError.message) }),
        "error",
        explorerTxUrl(result.hash),
      );
    }
  } catch (err) {
    trackFailedSubmit(operationType, err);
    showToast(err?.message ? err : messageRef("activity.liquidityFailed"), "error");
  } finally {
    setLoading("");
  }
}
