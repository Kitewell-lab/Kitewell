import { useState } from "react";
import { loadFeeSetting } from "../../appSupport.jsx";
export function useFeesState() {
  const [feeSetting, setFeeSetting] = useState(loadFeeSetting);
  const [customFee, setCustomFee] = useState(
    () => loadFeeSetting()?.stroops ?? "",
  );
  const [feeStats, setFeeStats] = useState(null);
  const [feeStatsError, setFeeStatsError] = useState(null);
  return {
    feeSetting,
    setFeeSetting,
    customFee,
    setCustomFee,
    feeStats,
    setFeeStats,
    feeStatsError,
    setFeeStatsError,
  };
}
