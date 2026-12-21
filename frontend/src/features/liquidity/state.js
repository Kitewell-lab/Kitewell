import { useState } from "react";
export function useLiquidityState() {
  const [liquidityForm, setLiquidityForm] = useState({
    poolId: "",
    mode: "deposit",
    maxAmountA: "",
    maxAmountB: "",
    minPrice: "",
    maxPrice: "",
    amount: "",
    minAmountA: "",
    minAmountB: "",
  });
  return {
    liquidityForm,
    setLiquidityForm,
  };
}
